/**
 * The runner: claims jobs from the Worker's queue and does them with the local pipeline, unchanged.
 *
 * A request becomes a local job with the same id (the local supervisor runs it: server/songs/
 * worker.ts in its own process, one at a time), mirrored to the cloud while it runs and published
 * when it ends. A stems job splits a track for the mixer here and uploads the file.
 *
 * A runner that dies mid-job loses nothing: the local worker keeps going, the cloud lease runs out,
 * the job is claimed again, and `decide` picks up where things are (mirror, publish, or finish).
 * What an earlier job for the song left (recipe, report, recording) is brought here first when it
 * isn't here (./restore.ts), so a machine with an empty disk does any job. ./box.ts runs one job
 * with its limits, for a container.
 */
import { randomBytes } from 'node:crypto';
import { mkdirSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { forgetSound, run, stemStatus, trackInfo } from '../audio';
import { candidateDir } from '../pipeline/recording';
import { SONGS } from '../pipeline/song';
import { readSong } from '../songs/catalog';
import { displayName, plainError, UPLOADS, uploadFile } from '../songs/common';
import { failJob, newJob, type Job } from '../songs/jobs';
import { judgeProbe, UPLOAD } from '../songs/upload';
import { isOutage, isTooLate, PATIENCE_MS, RunnerApiError, type ClaimedJob, type JobClaim, type RunnerClient } from './client';
import { decide, keptOld, localJobId, shouldSend } from './decide';
import { hearsNewSongs } from './ear';
import { ensureMixer, kick, localJobs, mediaOf, MIXER_MAX_SEC, publish, stripLocalPaths, viewOf, type Log } from './publish';
import { bringRecording, bringSong, keepsAnother, newer, NO_RECIPE } from './restore';

const sleep = (ms: number) => new Promise<void>((ok) => setTimeout(ok, ms));

/** The cloud said no to a job's progress (4xx): another runner has it, or it is gone. Left alone. */
export class LeaseLost extends Error {}

/**
 * Sends a job's view to the cloud: looked at every `everyMs`, sent when it changed or when the lease
 * wants renewing. A network failure (after the client's retries), or too many calls (429), is logged and
 * tried on the next tick; another 4xx means the job isn't this runner's any more.
 */
export class Mirror {
  private last: { text: string; at: number } | null = null;
  private timer: ReturnType<typeof setInterval> | null = null;
  private busy = false;
  lost: RunnerApiError | null = null;

  constructor(
    private client: RunnerClient,
    private job: JobClaim,
    private source: () => unknown,
    private log: Log,
    private everyMs = 2000,
  ) {}

  async tick(force = false) {
    if (this.busy || this.lost) return;
    const view = this.source();
    const text = JSON.stringify(view);
    const now = Date.now();
    if (!force && !shouldSend(this.last, text, now)) return;
    this.busy = true;
    try {
      await this.client.progress(this.job, view);
      this.last = { text, at: now };
    } catch (e) {
      if (e instanceof RunnerApiError && e.status >= 400 && e.status < 500 && e.status !== 429) this.lost = e;
      else this.log(`  progress not sent: ${e instanceof Error ? e.message : String(e)}`);
    } finally {
      this.busy = false;
    }
  }

  start() {
    this.timer ??= setInterval(() => void this.tick(), this.everyMs);
    return this.tick(true);
  }

  stop() {
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
  }

  check() {
    if (this.lost) throw new LeaseLost(`the cloud no longer gives this runner the job (${this.lost.message})`);
  }
}

/**
 * How a job ended: the queue was told `done` or `failed`; it was no longer ours (`lost`); or the site
 * couldn't be reached for minutes (`outage`): nothing was said of the job, which is tried again.
 */
export type Outcome = 'done' | 'failed' | 'lost' | 'outage';

/** Where a job is, for whoever runs it (./box.ts): `song` means the local job's own stage. */
export interface JobNow {
  stage: 'start' | 'song' | 'stems' | 'publish';
  /** The result is online: only the queue has to be told. */
  online: boolean;
}

/* ---------------- uploads ---------------- */

/**
 * A cloud upload into the local uploads store, as uploadFile(token) finds it: <token>.<container>
 * and a <token>.json sidecar, after the same ffprobe judge as a local upload. Ok, or why not.
 */
export async function fetchUpload(client: RunnerClient, token: string, log: Log): Promise<{ ok: true } | { ok: false; why: string }> {
  if (uploadFile(token)) return { ok: true };
  if (!/^[0-9a-f]{64}$/.test(token)) return { ok: false, why: 'that upload can’t be read (a bad token)' };
  mkdirSync(UPLOADS, { recursive: true });
  const part = join(UPLOADS, `${randomBytes(8).toString('hex')}.part`);
  try {
    let got: { name: string | null; bytes: number };
    try {
      got = await client.getUpload(token, part);
    } catch (e) {
      if (e instanceof RunnerApiError && e.status === 404) return { ok: false, why: 'the uploaded file is gone (uploads are kept 14 days) · drop it again' };
      throw e;
    }
    log(`  upload ${token.slice(0, 8)}…: ${(got.bytes / 1024 / 1024).toFixed(1)} MB`);
    if (got.bytes === 0) return { ok: false, why: 'the file was empty' };
    if (got.bytes > UPLOAD.maxBytes) return { ok: false, why: `that file is over ${UPLOAD.maxBytes / 1024 / 1024} MB` };
    let probe: unknown;
    try {
      probe = JSON.parse(await run('ffprobe', ['-v', 'error', '-show_entries', 'stream=codec_type:format=format_name,duration', '-of', 'json', part], undefined, 60_000));
    } catch {
      return { ok: false, why: 'that file isn’t audio this server can read' };
    }
    const j = judgeProbe(probe as Parameters<typeof judgeProbe>[0]);
    if (!j.ok) return { ok: false, why: j.why };
    renameSync(part, join(UPLOADS, `${token}.${j.ext}`));
    writeFileSync(join(UPLOADS, `${token}.json`), JSON.stringify({ name: displayName(got.name), durationSec: j.durationSec, bytes: got.bytes }));
    return { ok: true };
  } finally {
    rmSync(part, { force: true });
  }
}

/* ---------------- a request ---------------- */

const createdAtOf = (job: ClaimedJob) => {
  const c = Number((job.view as { createdAt?: unknown } | null)?.createdAt);
  return Number.isFinite(c) && c > 0 ? c : Date.now();
};

/** The local job a claimed request becomes (same id; the supervisor starts it). */
export function localJobFor(job: ClaimedJob, now = Date.now()): Job {
  const r = job.request ?? {};
  const request: Job['request'] = {
    ...(r.chordsUrl ? { chordsUrl: r.chordsUrl } : {}),
    ...(r.tabUrl ? { tabUrl: r.tabUrl } : {}),
    ...(r.audioUrl ? { audioUrl: r.audioUrl } : {}),
    ...(r.audioUpload ? { audioUpload: r.audioUpload } : {}),
    ...(r.take ? { take: true as const } : {}),
    ...(r.ear ? { ear: true as const } : {}),
    refresh: (r.refresh ?? []) as NonNullable<Job['request']>['refresh'],
  };
  const createdAt = job.view ? createdAtOf(job) : now;
  return newJob('request', { id: job.target, artist: job.artist, title: job.title }, request, createdAt, localJobId(job.id));
}

async function processRequest(client: RunnerClient, job: ClaimedJob, log: Log, now: JobNow): Promise<Outcome> {
  const store = localJobs();
  const localId = localJobId(job.id);
  const target = job.target;
  const token = job.request?.audioUpload;
  let local = store.read(localId);
  const here = async (j: Job | null) => ({
    songExists: !!readSong(SONGS, target),
    // Only asked when it matters (a request that kept the old song).
    cloudHasSong: j?.state === 'done' && keptOld(j) ? !!(await client.song(target)) : true,
  });
  let action = decide(local, await here(local));
  if (local) log(`  local job ${localId} is ${local.state}: ${action.do}`);

  if (action.do === 'create') {
    const refused = async (why: string): Promise<Outcome> => {
      log(`  refused: ${why}`);
      await client.finish(job, 'failed', viewOf(failJob(localJobFor(job), Date.now(), why), job.id));
      return 'failed';
    };
    const r = job.request;
    if (r?.ear && !hearsNewSongs()) return refused('songs can’t be made by ear here right now');
    const keepsRecording = !r?.audioUrl && !token && !(r?.refresh ?? []).includes('recording');
    if (!(await bringSong(client, target, await client.song(target), keepsRecording, log))) return refused(NO_RECIPE);
    if (token) {
      const u = await fetchUpload(client, token, log);
      if (!u.ok) return refused(u.why);
    }
    local = localJobFor(job);
    store.write(local);
    kick();
    log(`  local job ${localId} queued`);
    action = { do: 'mirror' };
  }

  if (action.do === 'mirror') {
    now.stage = 'song';
    let said = '';
    const m = new Mirror(client, job, () => viewOf(store.read(localId) ?? local!, job.id), log);
    try {
      await m.start();
      for (;;) {
        m.check();
        const j = store.read(localId);
        if (!j) throw new Error('the local job went missing');
        const line = `${j.state}: ${j.text}`;
        if (line !== said) log(`  ${line}`);
        said = line;
        if (j.state === 'done' || j.state === 'failed') {
          local = j;
          break;
        }
        await sleep(2000);
      }
    } finally {
      m.stop();
    }
    action = decide(local, await here(local));
  }

  const ended = local!;
  now.stage = 'publish';
  if (action.do === 'publish') {
    // Still "running" to the cloud while it goes up: the song isn't there until it has.
    const m = new Mirror(client, job, () => ({ ...viewOf(ended, job.id), state: 'running', text: 'putting the song online', endedAt: undefined }), log);
    await m.start();
    try {
      m.check();
      await publish(target, { client, log, claim: job, check: () => m.check() });
    } catch (e) {
      if (isOutage(e) || isLost(e)) throw e;
      const why = `couldn’t put the song online · ${wordsFor(e, log)}`;
      log(`  ${why}`);
      await client.finish(job, 'failed', viewOf(failJob(ended, Date.now(), why), job.id));
      return 'failed';
    } finally {
      m.stop();
    }
    now.online = true;
    await client.finish(job, 'done', viewOf(ended, job.id));
    log(`  finished: done`);
    return 'done';
  }
  if (action.do !== 'finish') throw new Error(`nothing to do with a job that is to ${action.do}`);
  const view = action.error ? viewOf(failJob(ended, Date.now(), action.error), job.id) : viewOf(ended, job.id);
  await client.finish(job, action.state, view);
  log(`  finished: ${action.state}${action.state === 'failed' ? ` (${(view as { error?: string }).error ?? ''})` : ''}`);
  return action.state;
}

/* ---------------- a stems job ---------------- */

const SPLITTING = 'splitting the recording into parts';

async function processStems(client: RunnerClient, job: ClaimedJob, log: Log, now: JobNow): Promise<Outcome> {
  const id = job.target;
  const fail = async (error: string): Promise<Outcome> => {
    log(`  failed: ${error}`);
    await client.finish(job, 'failed', { state: 'error', progress: stemStatus(id).progress, text: error, error });
    return 'failed';
  };
  // The recording the pages play is the one online: that is what gets split, wherever this runs.
  const online = await client.track(id);
  if (!online) return fail('that song has no recording online');
  const seconds = Number((online.info as { duration?: number } | null)?.duration);
  if (seconds > MIXER_MAX_SEC) return fail(`this recording is ${Math.round(seconds / 60)} minutes long · the mixer takes up to ${Math.floor(MIXER_MAX_SEC / 60)}`);
  if (await keepsAnother(online)) {
    // An older copy gives way to the song online, as it does for a request; a newer one stays.
    const song = await client.song(id);
    if (newer(readSong(SONGS, id), song) !== 'online') return fail('the machine that took this keeps this song with another recording · it was left as it is');
    await bringSong(client, id, song, true, log);
  }
  await bringRecording(client, online, log);
  if (!trackInfo(id)) return fail('that recording isn’t on the machine that splits songs');
  now.stage = 'stems';
  let progress = stemStatus(id).progress;
  const m = new Mirror(client, job, () => ({ state: 'running', progress: Math.round(progress * 100) / 100, text: SPLITTING }), log);
  let shown = -1;
  try {
    await m.start();
    const r = await ensureMixer(id, (p) => {
      progress = p;
      m.check();
      const pct = Math.floor(p * 10) * 10;
      if (pct !== shown) log(`  split ${pct}%`);
      shown = pct;
    });
    m.check();
    if (!r.ok) return fail(r.error);
    progress = 1;
    now.stage = 'publish';
    const media = await mediaOf(id);
    if (!media.multi) return fail('the split finished but its file isn’t there');
    const have = new Set([online.audioKey, online.multiKey]);
    for (const f of [media.audio, media.multi]) {
      if (!f) continue;
      if (have.has(f.key)) {
        log(`  ${f.key}: already there`);
        continue;
      }
      m.check();
      log(`  ${f.key}: uploading ${(f.bytes / 1024 / 1024).toFixed(1)} MB`);
      await client.putMedia(f.key, f.file, f.contentType);
    }
    m.check();
    await client.putTrack(id, stripLocalPaths({ info: trackInfo(id), audioKey: media.audio?.key ?? null, multiKey: media.multi.key }).value, { claim: job });
  } finally {
    m.stop();
  }
  now.online = true;
  await client.finish(job, 'done', { state: 'ready', progress: 1, text: 'ready' });
  log(`  finished: ready`);
  return 'done';
}

/* ---------------- one job, the loop ---------------- */

/** A job's view when it failed with these words (its stages as far as they got here). */
export function failedView(job: ClaimedJob, error: string): Record<string, unknown> {
  if (job.kind === 'stems') return { state: 'error', progress: 0, text: error, error };
  return viewOf(failJob(localJobs().read(localJobId(job.id)) ?? localJobFor(job), Date.now(), error), job.id);
}

/**
 * One claimed job, whatever happens: an exception finishes it failed in plain words (never a local
 * path), unless the site couldn't be reached (the job goes back to the queue) or the result is
 * already online (a song that is there never says it failed).
 */
export async function processJob(client: RunnerClient, job: ClaimedJob, log: Log, now: JobNow = { stage: 'start', online: false }): Promise<Outcome> {
  log(`job ${job.id}: ${job.kind} ${job.target} (${job.artist} – ${job.title})${job.attempts > 1 ? `, attempt ${job.attempts}` : ''}`);
  let end: Outcome;
  try {
    if (job.kind === 'stems') end = await processStems(client, job, log, now);
    else if (job.kind === 'request') end = await processRequest(client, job, log, now);
    else throw new Error(`a job of a kind this runner doesn’t know (${String(job.kind)})`);
  } catch (e) {
    end = await endedBy(e, client, job, log, now);
  }
  // Only once the queue knows the job has ended: until then the next try still needs the file.
  const token = job.request?.audioUpload;
  if (token && (end === 'done' || end === 'failed'))
    await client.deleteUpload(token).then(
      () => log(`  cloud upload removed`),
      (e) => log(`  cloud upload not removed: ${e instanceof Error ? e.message : String(e)}`),
    );
  // Of a song made by ear from it nothing keeps a visitor's sound (publish.ts soundOf): this machine neither.
  const up = token && job.request?.ear && (end === 'done' || end === 'failed') ? uploadFile(token) : null;
  if (up) {
    for (const f of [up.file, join(UPLOADS, `${token}.json`), candidateDir(job.target)]) rmSync(f, { recursive: true, force: true });
    forgetSound(job.target);
    log('  its sound deleted here');
  }
  return end;
}

/** The job is another runner's by now: nothing of this one goes online, and nothing is said of it. */
const isLost = (e: unknown): boolean => e instanceof LeaseLost || isTooLate(e);

/** An error as a visitor reads it: what the site said to the runner is for the log. */
function wordsFor(e: unknown, log: Log): string {
  if (!(e instanceof RunnerApiError)) return plainError(e);
  log(`  ${e.message}`);
  return 'the site wouldn’t take it · ask for it again';
}

async function endedBy(e: unknown, client: RunnerClient, job: ClaimedJob, log: Log, now: JobNow): Promise<Outcome> {
  if (isLost(e)) {
    log(`  left alone: ${(e as Error).message}`);
    return 'lost';
  }
  if (now.online) {
    log(`  it is online, but the queue couldn’t be told: ${e instanceof Error ? e.message : String(e)}`);
    return e instanceof RunnerApiError && e.status === 409 ? 'lost' : 'outage';
  }
  if (isOutage(e)) {
    log(`  the site can’t take it now: ${(e as Error).message}`);
    try {
      await client.release(job, true);
      log('  given back to the queue');
    } catch (e2) {
      log(`  not given back either: ${e2 instanceof Error ? e2.message : String(e2)} (its lease runs out by itself)`);
    }
    return 'outage';
  }
  const error = wordsFor(e, log);
  log(`  failed: ${error}`);
  try {
    await client.finish(job, 'failed', failedView(job, error));
    return 'failed';
  } catch (e2) {
    log(`  couldn’t say so to the cloud: ${e2 instanceof Error ? e2.message : String(e2)}`);
    return e2 instanceof RunnerApiError && e2.status === 409 ? 'lost' : 'outage';
  }
}

export interface LoopOptions {
  /** True once the runner should stop (checked between jobs and while idle). */
  stopping: () => boolean;
  idleMs?: number;
}

/** Claim → process → repeat; every `idleMs` when nothing is queued. (One job and out: ./box.ts.) */
export async function loop(client: RunnerClient, log: Log, o: LoopOptions) {
  const idle = async (ms: number) => {
    for (let t = 0; t < ms && !o.stopping(); t += 250) await sleep(250);
  };
  let quiet = false;
  // Asked again after any trouble with the site: it may have come back as an older version, which would fail every job.
  let checked = false;
  while (!o.stopping()) {
    let job: ClaimedJob | null;
    try {
      if (!checked) await client.checkVersion();
      checked = true;
      job = await client.claim(undefined, hearsNewSongs());
    } catch (e) {
      if (e instanceof RunnerApiError && [401, 403, 426].includes(e.status)) throw e;
      checked = false;
      log(`claim failed: ${e instanceof Error ? e.message : String(e)}`);
      await idle(o.idleMs ?? 5000);
      continue;
    }
    if (!job) {
      if (!quiet) log('nothing queued · waiting');
      quiet = true;
      await idle(o.idleMs ?? 5000);
      continue;
    }
    quiet = false;
    if ((await processJob(client.another({ patienceMs: PATIENCE_MS }), job, log)) === 'outage') checked = false;
  }
}
