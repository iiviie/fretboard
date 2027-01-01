/**
 * One start, one job (`npm run runner -- once`; a container's whole life, container/songs/):
 * claim, work, publish, exit with a code that says how it went.
 *
 * - The lease is renewed while it works (Mirror, ./runner.ts).
 * - SIGTERM or SIGINT: the work is stopped and the job given back to the queue, free at once and
 *   not counted as a try. A result that is on its way online was paid for: it gets some minutes to
 *   arrive (FINISH_MS), over the time limit too. One that is online is only reported as finished.
 * - A time limit (FRETBOARD_JOB_MINUTES) and a memory limit (FRETBOARD_JOB_MEMORY_MB; in the
 *   container, just under what the machine has): the work is stopped and the job failed in plain
 *   words, since another try would end the same way.
 * - In the container (FRETBOARD_PRIVATE) it first closes its own environment and memory, where the
 *   runner's token is, to the programs it starts, makes sure of it, and doesn't start otherwise.
 *
 * The last line it logs is `@@usage {…}`: what the job took (./meter.ts), and on which processor.
 */
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { cpus, totalmem } from 'node:os';
import { stopSplit } from '../audio';
import { toolEnv } from '../proc';
import { TOO_BIG } from '../songs/common';
import { failJob, killWorker, STAGES, type Job } from '../songs/jobs';
import { PATIENCE_MS, RunnerApiError, type ClaimedJob, type RunnerClient } from './client';
import { localJobId } from './decide';
import { hearsNewSongs } from './ear';
import { Meter } from './meter';
import { localJobs, type Log } from './publish';
import { failedView, processJob, type JobNow, type Outcome } from './runner';

/** Exit codes of one start. */
export const EXIT = {
  /** A job ended, done or failed (also when the system stopped a program of it for lack of memory), and the queue knows which and why. */
  finished: 0,
  /** Something is wrong here: no token, the site can't be reached or is older than this runner, the token isn't safe. */
  error: 1,
  /** Nothing was queued. */
  idle: 3,
  /** Told to stop: the job was given back. */
  givenBack: 4,
  /** The runner's own time or memory limit: the job was stopped and is failed in the queue. */
  limit: 5,
  /** The job was no longer this start's (its lease ran out and another took it). */
  lost: 6,
} as const;

export interface Limits {
  minutes: number | null;
  memoryMb: number | null;
}

/** The memory this machine or container has, in megabytes. */
const machineMb = () => Math.min(process.constrainedMemory() || Infinity, totalmem()) / 1024 / 1024;

/** The limits from the environment (none unless set). A value that isn't a positive number is an error, not "no limit". */
export function limitsFrom(env: NodeJS.ProcessEnv = process.env, machine = machineMb): Limits {
  const n = (k: string) => {
    const v = env[k];
    if (v === undefined || v === '') return null;
    if (!(Number(v) > 0) || !Number.isFinite(Number(v))) throw new Error(`${k} is not a number above 0: ${v}`);
    return Number(v);
  };
  return { minutes: n('FRETBOARD_JOB_MINUTES'), memoryMb: n('FRETBOARD_JOB_MEMORY_MB') ?? (env.FRETBOARD_PRIVATE ? Math.floor(0.92 * machine()) : null) };
}

export const TOO_LONG = (minutes: number) => `it took longer than ${minutes} minutes and was stopped · a shorter recording may work`;

type Why = 'signal' | 'time' | 'memory';

/** How long a finished result may still take to get online once the job was told to stop, or is over its time. */
const FINISH_MS = 5 * 60_000;

/** The job's work on this machine, stopped: its worker, everything that started, and a split under way. */
export async function stopWork(job: ClaimedJob) {
  if (job.kind === 'request') killWorker(localJobs().read(localJobId(job.id))?.pid);
  // What was just killed takes a moment to be gone, and a split whose owner is still there is left alone.
  for (let i = 0; i < 20 && !stopSplit(); i++) await new Promise((ok) => setTimeout(ok, 100));
}

/** The local record of a job that was given back: gone, so that a later claim of it here starts afresh. */
function forget(job: ClaimedJob) {
  if (job.kind !== 'request') return;
  const store = localJobs();
  const id = localJobId(job.id);
  const j = store.read(id);
  if (!j) return;
  store.write(failJob(j, Date.now(), 'given back'));
  store.remove(id);
}

const activeStage = (j: Job | null) => (j && ([...STAGES, 'words'] as const).find((s) => j.stages[s]?.state === 'active')) ?? 'start';

/** The end of a failed job's own log: a container's disk goes with it, so it is said here. */
function sayLog(job: ClaimedJob, log: Log, lines = 40) {
  if (job.kind !== 'request') return;
  try {
    const text = readFileSync(localJobs().logFile(localJobId(job.id)), 'utf8').trimEnd().split('\n');
    log(`  the end of the job’s log:`);
    for (const l of text.slice(-lines)) log(`  | ${l}`);
  } catch {
    /* it never started */
  }
}

export interface BoxOptions {
  limits?: Limits;
  /** How the work itself is done (processJob; tests hand in their own). */
  work?: (client: RunnerClient, job: ClaimedJob, log: Log, now: JobNow) => Promise<Outcome>;
  /** Where the signals come from (process; tests hand in their own). */
  signals?: Pick<NodeJS.Process, 'on' | 'off'>;
  finishMs?: number;
}

export async function oneJob(client: RunnerClient, log: Log, o: BoxOptions = {}): Promise<number> {
  const limits = o.limits ?? limitsFrom();
  const signals = o.signals ?? process;
  let halt: (why: Why) => void = () => {};
  const halted = new Promise<Why>((ok) => (halt = ok));
  let told = false;
  const onSignal = () => {
    if (!told) log('told to stop');
    told = true;
    halt('signal');
  };
  signals.on('SIGTERM', onSignal);
  signals.on('SIGINT', onSignal);
  let timer: ReturnType<typeof setTimeout> | null = null;
  let last: ReturnType<typeof setTimeout> | null = null;
  try {
    let job: ClaimedJob | null;
    try {
      await client.checkVersion();
      job = await client.claim(process.env.FRETBOARD_RUN, hearsNewSongs());
    } catch (e) {
      log(`couldn’t claim a job: ${e instanceof Error ? e.message : String(e)}`);
      return EXIT.error;
    }
    if (!job) {
      log('nothing queued');
      return EXIT.idle;
    }
    if (limits.minutes) timer = setTimeout(() => halt('time'), limits.minutes * 60_000);

    const now: JobNow = { stage: 'start', online: false };
    const at = () => (now.stage === 'song' ? activeStage(localJobs().read(localJobId(job.id))) : now.stage);
    const meter = Meter.start(at, (mb) => limits.memoryMb && mb > limits.memoryMb && halt('memory'));
    // The work holds a client of its own: closed when the work is stopped, so nothing of it that is
    // still awake can finish the job, delete its upload or publish half of it.
    const own = client.another({ patienceMs: PATIENCE_MS });
    let stopped = false;
    const work = (o.work ?? processJob)(own, job, (l) => stopped || log(l), now);
    let end: Outcome | Why = await Promise.race([work, halted]);
    if ((end === 'signal' || end === 'time') && now.stage === 'publish') {
      const why = end;
      log('  its result is on its way online: that is finished first');
      end = await Promise.race([work, new Promise<Why>((ok) => (last = setTimeout(() => ok(why), o.finishMs ?? FINISH_MS)))]);
    }
    // Already online: telling the queue is all that is left, and it takes a moment.
    if ((end === 'signal' || end === 'time' || end === 'memory') && now.online) end = await work;

    let code: number;
    if (end === 'signal' || end === 'time' || end === 'memory') {
      stopped = true;
      own.close();
      work.catch(() => {});
      await stopWork(job);
      code = end === 'signal' ? await giveBack(client, job, log) : await stopFor(client, job, end, limits, log);
    } else code = end === 'lost' ? EXIT.lost : end === 'outage' ? EXIT.error : EXIT.finished;
    if (end !== 'done' && end !== 'signal') sayLog(job, log);
    if (end === 'signal') forget(job);
    const used = meter?.stop();
    if (used) console.log(`@@usage ${JSON.stringify({ job: job.id, kind: job.kind, song: job.target, end, code, cpu: cpus()[0]?.model, cpus: cpus().length, ...used })}`);
    return code;
  } finally {
    if (timer) clearTimeout(timer);
    if (last) clearTimeout(last);
    signals.off('SIGTERM', onSignal);
    signals.off('SIGINT', onSignal);
  }
}

async function giveBack(client: RunnerClient, job: ClaimedJob, log: Log): Promise<number> {
  try {
    await client.release(job);
    log('  given back to the queue');
    return EXIT.givenBack;
  } catch (e) {
    log(`  couldn’t give it back: ${e instanceof Error ? e.message : String(e)} (its lease runs out by itself)`);
    return e instanceof RunnerApiError && e.status === 409 ? EXIT.lost : EXIT.error;
  }
}

async function stopFor(client: RunnerClient, job: ClaimedJob, why: 'time' | 'memory', limits: Limits, log: Log): Promise<number> {
  const words = why === 'time' ? TOO_LONG(limits.minutes!) : TOO_BIG;
  log(`  stopped: ${words}`);
  try {
    await client.finish(job, 'failed', failedView(job, words));
    // The job has ended, so its upload is of no more use (the daily sweep would take it otherwise).
    if (job.request?.audioUpload) await client.deleteUpload(job.request.audioUpload).catch(() => {});
    return EXIT.limit;
  } catch (e) {
    log(`  couldn’t say so to the cloud: ${e instanceof Error ? e.message : String(e)}`);
    return e instanceof RunnerApiError && e.status === 409 ? EXIT.lost : EXIT.error;
  }
}

/**
 * Closes this process to every other program of the same user (container/songs/private.c). They get
 * no token in their environment (server/proc.ts), but /proc/<pid>/environ keeps what a process was
 * started with, whatever it deletes later, and a program that opens a stranger's file could look.
 */
export function closeToOthers(addon: string) {
  createRequire(import.meta.url)(addon);
}

/** Can a program this process starts read `secret` out of its environment? Asked of a real one. */
export function readableByTools(secret: string, pid = process.pid): boolean {
  if (process.platform !== 'linux') return false;
  try {
    return execFileSync('cat', [`/proc/${pid}/environ`], { env: toolEnv(), stdio: ['ignore', 'pipe', 'ignore'] }).includes(secret);
  } catch {
    return false;
  }
}
