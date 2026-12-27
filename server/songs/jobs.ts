/**
 * Song jobs: a request (resolve → repair → build, written to data/songs only at the end) or a
 * build (a catalog song's recipe built again to fill an empty cache; never writes data/songs).
 *
 * Each job is a JSON file in .cache/jobs/, written atomically, so a page can re-attach by id after
 * a reload and a dev-server restart forgets nothing. Jobs run one at a time (Demucs takes the GPU)
 * in a detached worker process (server/songs/worker.ts) that survives the dev server restarting.
 *
 * The state machine (stages, lines, queue order) is pure and tested (./jobState.ts, shared with the
 * Cloudflare Worker); the store and the supervisor that starts workers are the only parts that
 * touch the disk or processes.
 */
import { execFileSync, spawn } from 'node:child_process';
import { mkdirSync, openSync, readdirSync, readFileSync, renameSync, rmSync, statSync, writeFileSync, closeSync } from 'node:fs';
import { join, resolve } from 'node:path';

export * from './jobState';
import { scriptCommand, stopFirst, toolEnv } from '../proc';
import { failJob, isJobId, KEEP_MS, nextToRun, type Job } from './jobState';

/* ---------------- store ---------------- */

export class JobStore {
  constructor(readonly dir: string) {}
  file = (id: string) => join(this.dir, `${id}.json`);
  logFile = (id: string) => join(this.dir, `${id}.log`);

  read(id: string): Job | null {
    if (!isJobId(id)) return null;
    try {
      return JSON.parse(readFileSync(this.file(id), 'utf8')) as Job;
    } catch {
      return null;
    }
  }

  write(job: Job) {
    mkdirSync(this.dir, { recursive: true });
    const tmp = `${this.file(job.id)}.${process.pid}.tmp`;
    writeFileSync(tmp, JSON.stringify(job, null, 1));
    renameSync(tmp, this.file(job.id));
  }

  list(): Job[] {
    let files: string[] = [];
    try {
      files = readdirSync(this.dir).filter((f) => /^[0-9a-f]{16}\.json$/.test(f));
    } catch {
      return [];
    }
    return files.map((f) => this.read(f.slice(0, 16))).filter((j): j is Job => !!j);
  }

  /** Jobs (and their logs) that ended more than KEEP_MS ago. Never throws. */
  /** When the job's file was last written (its worker's last progress), or null. */
  touched(id: string): number | null {
    try {
      return statSync(this.file(id)).mtimeMs;
    } catch {
      return null;
    }
  }

  /** A finished job's record, gone (a failed request dismissed from the list). Never a running one. */
  remove(id: string): boolean {
    const j = this.read(id);
    if (!j || j.state === 'queued' || j.state === 'running') return false;
    rmSync(this.file(id), { force: true });
    rmSync(this.logFile(id), { force: true });
    return true;
  }

  sweep(now = Date.now()) {
    for (const j of this.list()) {
      if ((j.state === 'done' || j.state === 'failed') && now - (j.endedAt ?? j.createdAt) > KEEP_MS) {
        rmSync(this.file(j.id), { force: true });
        rmSync(this.logFile(j.id), { force: true });
      }
    }
  }
}

/* ---------------- the supervisor ---------------- */

/** A running job's worker is stuck when its job file hasn't changed for this long (no progress line). */
export const STALL_MS = (Number(process.env.FRETBOARD_STALL_MINUTES) || 30) * 60_000;

/**
 * Whether this process looks after the queue. Not a job's own: the pipeline imports the server's code
 * too, and a job that judged itself stuck would kill itself with the queue's lock in its hand.
 */
export const supervises = (env: NodeJS.ProcessEnv = process.env) => !env.VITEST && !env.FRETBOARD_IN_JOB;

/** When a process started (ms), or null if there is none / it can't be told. */
function processStart(pid: number): number | null {
  try {
    const out = execFileSync('ps', ['-o', 'lstart=', '-p', String(pid)], { encoding: 'utf8', timeout: 2000 }).trim();
    const t = Date.parse(out);
    return Number.isFinite(t) ? t : null;
  } catch {
    return null;
  }
}

export type WorkerState = 'ok' | 'gone' | 'stalled';

/**
 * Is a running job's worker still doing it: its pid alive and started no later than the job (a
 * reused pid after a reboot is another process), and its job file written within STALL_MS.
 */
export function workerState(job: Job, store: JobStore, now = Date.now()): WorkerState {
  const pid = job.pid;
  if (!pid) return 'gone';
  try {
    process.kill(pid, 0);
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code !== 'EPERM') return 'gone';
  }
  const started = processStart(pid);
  // ps gives whole seconds: a little slack before calling it another process.
  if (started !== null && job.startedAt && started > job.startedAt + 5000) return 'gone';
  const touched = store.touched(job.id);
  if (touched !== null && now - touched > STALL_MS) return 'stalled';
  return 'ok';
}

/** Stop a worker and everything it started (it leads its own process group: it was spawned detached). */
export function killWorker(pid: number | undefined) {
  if (!pid) return;
  for (const target of [-pid, pid])
    try {
      process.kill(target, 'SIGKILL');
    } catch {
      /* gone */
    }
}

/**
 * Run `fn` holding the queue's lock (an O_EXCL file), so two servers sharing a checkout never pick
 * and start jobs at the same time. A lock older than 30 s is a crashed pass's: taken over. Null when
 * another pass holds it.
 */
export function withPumpLock<T>(dir: string, fn: () => T, now = Date.now()): T | null {
  mkdirSync(dir, { recursive: true });
  const lock = join(dir, 'pump.lock');
  let fd: number;
  try {
    fd = openSync(lock, 'wx');
  } catch {
    try {
      if (now - statSync(lock).mtimeMs <= 30_000) return null;
      rmSync(lock, { force: true });
      fd = openSync(lock, 'wx');
    } catch {
      return null;
    }
  }
  closeSync(fd);
  try {
    return fn();
  } finally {
    rmSync(lock, { force: true });
  }
}

/**
 * One pass, under the queue's lock: a running job whose worker is gone or stuck is failed (a stuck
 * one is killed); if nothing runs, the oldest queued job's worker is started and the job marked
 * running before the lock is let go. `start` spawns a worker and returns its pid; `check` says how
 * a running job's worker is (both parameters, for tests).
 */
export function pump(
  store: JobStore,
  start: (job: Job) => number | undefined,
  now = Date.now(),
  check: (job: Job) => WorkerState = (j) => workerState(j, store, now),
): Job | null {
  return withPumpLock(
    store.dir,
    () => {
      for (const j of store.list()) {
        if (j.state !== 'running' || now - (j.startedAt ?? 0) <= 5000) continue;
        const st = check(j);
        if (st === 'ok') continue;
        // Read again: the worker may have finished between the listing and now.
        const fresh = store.read(j.id);
        if (!fresh || fresh.state !== 'running') continue;
        if (st === 'stalled') killWorker(fresh.pid);
        store.write(failJob(fresh, now, st === 'stalled' ? `stopped: no progress for ${STALL_MS / 60_000} minutes · retry` : 'stopped before it finished · retry'));
      }
      const next = nextToRun(store.list());
      if (!next) return null;
      const pid = start(next);
      const started: Job = { ...next, state: 'running', pid, startedAt: now, text: next.kind === 'build' ? 'lining it up' : 'starting' };
      store.write(pid ? started : failJob(started, now, 'couldn’t start the worker'));
      return started;
    },
    now,
  );
}

/** The real worker: a detached process, argv only, no secrets in its environment, its output in .cache/jobs/<id>.log. */
export function spawnWorker(store: JobStore) {
  return (job: Job): number | undefined => {
    mkdirSync(store.dir, { recursive: true });
    const out = openSync(store.logFile(job.id), 'a');
    try {
      const c = scriptCommand('server/songs/worker.ts', [job.id]);
      const p = spawn(c.cmd, c.args, {
        cwd: resolve('.'),
        detached: true,
        stdio: ['ignore', out, out],
        env: toolEnv({ FRETBOARD_JOBS: store.dir, FRETBOARD_IN_JOB: '1' }),
      });
      stopFirst(p.pid);
      p.on('error', (e) => console.error('[jobs] worker failed to start', e));
      p.unref();
      return p.pid;
    } finally {
      closeSync(out);
    }
  };
}

/** Files in `dir` untouched for KEEP_MS (uploads). Never throws. */
export function sweepOld(dir: string, now = Date.now()) {
  try {
    for (const f of readdirSync(dir)) {
      const p = join(dir, f);
      try {
        if (now - statSync(p).mtimeMs > KEEP_MS) rmSync(p, { force: true });
      } catch {
        /* gone */
      }
    }
  } catch {
    /* no dir */
  }
}

export const jobsDir = (cache: string) => process.env.FRETBOARD_JOBS || join(cache, 'jobs');

/**
 * Scratch folders (a request's own cache, server/pipeline/scratch.ts) whose request is no longer
 * running: a worker that died leaves one. Ones younger than 10 minutes are left (a job just started).
 */
export function sweepScratch(scratchDir: string, jobs: Job[], now = Date.now()): string[] {
  const running = new Set(jobs.filter((j) => j.state === 'running' || j.state === 'queued').map((j) => j.songId));
  const gone: string[] = [];
  let names: string[] = [];
  try {
    names = readdirSync(scratchDir);
  } catch {
    return gone;
  }
  for (const n of names) {
    const m = /^(.+)-[0-9a-f]{12}$/.exec(n);
    if (m && running.has(m[1])) continue;
    const p = join(scratchDir, n);
    try {
      if (now - statSync(p).mtimeMs < 10 * 60_000) continue;
      rmSync(p, { recursive: true, force: true });
      gone.push(n);
    } catch {
      /* gone already */
    }
  }
  return gone;
}
