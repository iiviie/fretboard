/**
 * Song jobs: a request (resolve → repair → build, written to data/songs only at the end) or a
 * build (a catalog song's recipe built again to fill an empty cache; never writes data/songs).
 *
 * Each job is a JSON file in .cache/jobs/, written atomically, so a page can re-attach by id after
 * a reload and a dev-server restart forgets nothing. Jobs run one at a time (Demucs takes the GPU)
 * in a detached worker process (server/songs/worker.ts) that survives the dev server restarting.
 *
 * The state machine (stages, lines, queue order) is pure and tested; the store and the supervisor
 * that starts workers are the only parts that touch the disk or processes.
 */
import { randomBytes } from 'node:crypto';
import { execFileSync, spawn } from 'node:child_process';
import { mkdirSync, openSync, readdirSync, readFileSync, renameSync, rmSync, statSync, writeFileSync, closeSync } from 'node:fs';
import { join, resolve } from 'node:path';
import type { Fix, Verdicts } from './catalog';
import type { SongRequest } from './validate';

export const STAGES = ['reference', 'recording', 'stems', 'chords', 'tab'] as const;
export type StageName = (typeof STAGES)[number];
export type StageState = 'waiting' | 'active' | 'done' | 'failed' | 'skipped';
export type JobState = 'queued' | 'running' | 'done' | 'failed';

export interface Job {
  id: string;
  kind: 'request' | 'build';
  songId: string;
  artist: string;
  title: string;
  request?: Omit<SongRequest, 'artist' | 'title'>;
  state: JobState;
  createdAt: number;
  startedAt?: number;
  endedAt?: number;
  pid?: number;
  stages: Record<StageName, { state: StageState; line: string; hint?: string }>;
  /** The latest progress line, for a status slot. */
  text: string;
  verdicts?: Verdicts;
  fixes?: Fix[];
  /** Plain words: why the job couldn't finish. */
  error?: string;
  /** A build job: which committed result it was building for (recipe hash + when built). */
  basis?: string;
  /** Said once, beside the result (a YouTube link that was kept as a reference only). */
  notes?: string[];
}

/** At most this many jobs wait behind the one running. */
export const QUEUE_CAP = 8;
/** Jobs, their logs and uploads are swept after this long. */
export const KEEP_MS = 14 * 24 * 3600_000;

/* ---------------- pure state machine ---------------- */

export const newJobId = () => randomBytes(8).toString('hex');
export const isJobId = (s: string) => /^[0-9a-f]{16}$/.test(s);

export function newJob(kind: Job['kind'], song: { id: string; artist: string; title: string }, request: Job['request'], now: number, id = newJobId()): Job {
  const stages = Object.fromEntries(STAGES.map((s) => [s, { state: 'waiting' as StageState, line: '' }])) as Job['stages'];
  const notes = request?.youtubeUrl ? ["YouTube's audio can't be fetched here, so the recording is looked for on SoundCloud instead · or drop an audio file"] : undefined;
  return { id, kind, songId: song.id, artist: song.artist, title: song.title, request, state: 'queued', createdAt: now, stages, text: kind === 'build' ? 'waiting to line it up' : 'waiting to start', ...(notes ? { notes } : {}) };
}

/** `name` is now being worked on; whatever was active before it is done. */
export function activate(job: Job, name: StageName, text?: string): Job {
  const stages = { ...job.stages };
  const at = STAGES.indexOf(name);
  for (const s of STAGES) {
    const i = STAGES.indexOf(s);
    if (s === name) stages[s] = { ...stages[s], state: 'active' };
    else if (stages[s].state === 'active' && i < at) stages[s] = { ...stages[s], state: 'done' };
  }
  return { ...job, stages, text: text ?? job.text };
}

export function settle(job: Job, name: StageName, state: Exclude<StageState, 'waiting' | 'active'>, line: string): Job {
  return { ...job, stages: { ...job.stages, [name]: { state, line } } };
}

/** What a pipeline log line says about where the work is, if anything. */
export function stageFromLog(line: string, phase: 'resolve' | 'repair' | 'build'): StageName | null {
  const l = line.trim();
  if (phase === 'resolve') {
    if (/^(id |reference)/.test(l)) return 'reference';
    if (/^(recording…|finding a recording|the requester's recording)/.test(l)) return 'recording';
    return null;
  }
  if (phase === 'repair') {
    if (/^repairing the chords/.test(l)) return 'chords';
    if (/^repairing the tab/.test(l)) return 'tab';
    return null;
  }
  const m = /^(reference|recording|stems|chords|tab)…$/.exec(l);
  return m ? (m[1] as StageName) : null;
}

/** Progress words from a log line, shortened for one line; null to keep the last one. */
export function progressText(line: string): string | null {
  const l = line.trim().replace(/\s+/g, ' ');
  if (!l || /^id /.test(l)) return null;
  if (/^reference/.test(l)) return 'looking up the song’s known lengths';
  if (/^(recording…|finding a recording)/.test(l)) return 'looking for a recording on SoundCloud';
  if (/^the requester's recording/.test(l)) return 'reading the recording you gave';
  if (/^downloading/.test(l)) return 'downloading the recording';
  if (/^chords…$/.test(l)) return 'choosing a chord sheet';
  if (/^tab…$/.test(l)) return 'choosing a tab';
  if (/^repairing the chords/.test(l)) return 'lining the chords up';
  if (/^repairing the tab/.test(l)) return 'lining the tab up';
  if (/splitting/.test(l)) return 'splitting the recording into parts';
  if (/another version/.test(l)) return 'trying another version of the chords';
  if (/tab at .* tempo/.test(l)) return 'trying the tab at another tempo';
  if (/beat grid/.test(l)) return 'checking the beat';
  return null;
}

export function finish(job: Job, now: number, verdicts: Verdicts, lines: Partial<Record<StageName, { state: StageState; line: string; hint?: string }>>, fixes: Fix[]): Job {
  const stages = { ...job.stages };
  for (const s of STAGES) stages[s] = lines[s] ?? (stages[s].state === 'active' ? { ...stages[s], state: 'done' } : stages[s]);
  return { ...job, state: 'done', endedAt: now, stages, verdicts, fixes, text: 'done' };
}

export function failJob(job: Job, now: number, error: string): Job {
  const stages = { ...job.stages };
  for (const s of STAGES) if (stages[s].state === 'active') stages[s] = { ...stages[s], state: 'failed' };
  return { ...job, state: 'failed', endedAt: now, stages, error, text: error };
}

/** The next job to start: none while one runs; else the oldest queued. */
export function nextToRun(jobs: Job[]): Job | null {
  if (jobs.some((j) => j.state === 'running')) return null;
  return jobs.filter((j) => j.state === 'queued').sort((a, b) => a.createdAt - b.createdAt)[0] ?? null;
}

/** How many jobs run or wait before this one (0: it is running or next). */
export function position(job: Job, jobs: Job[]): number {
  if (job.state !== 'queued') return 0;
  return jobs.filter((j) => j.state === 'running' || (j.state === 'queued' && j.createdAt < job.createdAt)).length;
}

/** A job for the same song that is still to finish: a second request joins it. */
export const pendingFor = (jobs: Job[], songId: string, kind?: Job['kind']) =>
  jobs.find((j) => j.songId === songId && (j.state === 'queued' || j.state === 'running') && (!kind || j.kind === kind)) ?? null;

export const waiting = (jobs: Job[]) => jobs.filter((j) => j.state === 'queued').length;

/** The latest job of each song (the catalog shows a failed request as "couldn't be finished"). */
export function latestBySong(jobs: Job[], kind?: Job['kind']): Map<string, Job> {
  const m = new Map<string, Job>();
  for (const j of [...jobs].sort((a, b) => a.createdAt - b.createdAt)) if (!kind || j.kind === kind) m.set(j.songId, j);
  return m;
}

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
export const STALL_MS = 30 * 60_000;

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
        store.write(failJob(fresh, now, st === 'stalled' ? 'stopped: no progress for 30 minutes · retry' : 'stopped before it finished · retry'));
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

/** The real worker: a detached vite-node process, argv only, its output in .cache/jobs/<id>.log. */
export function spawnWorker(store: JobStore) {
  return (job: Job): number | undefined => {
    mkdirSync(store.dir, { recursive: true });
    const out = openSync(store.logFile(job.id), 'a');
    try {
      const p = spawn(process.execPath, [resolve('node_modules/vite-node/vite-node.mjs'), '-c', 'scripts/song.config.ts', 'server/songs/worker.ts', job.id], {
        cwd: resolve('.'),
        detached: true,
        stdio: ['ignore', out, out],
        env: { ...process.env, FRETBOARD_JOBS: store.dir },
      });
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
