/**
 * The job queue in D1, and the job views the page sees. The queue rules are the local server's
 * (server/songs/jobState.ts: position, pendingFor, latestBySong); only the storage differs. A
 * claimed job holds a lease the runner renews; one whose lease ran out is claimed again, at most
 * three times. Videos wait in the same table but in a line of their own: other runners read them, so
 * they never count in a song's place, nor songs in theirs.
 */
import { failJob, latestBySong, newJob, pendingFor, position, type Job } from '../server/songs/jobState';
import type { SongRequest } from '../server/songs/validate';

export const LEASE_MS = 10 * 60_000;
export const MAX_ATTEMPTS = 3;
/** Give-backs (a runner told to stop) that don't count as tries: a job can't go round for ever. */
export const MAX_RELEASES = 3;
export const GAVE_UP = 'it was tried three times and couldn’t finish · ask for it again';

export type Kind = 'request' | 'stems' | 'video';
/** What a runner that doesn't say gets: one from before videos must never be handed one. */
export const SONG_KINDS: Kind[] = ['request', 'stems'];

/** A video is tried twice, not three times: each try costs money, and a file that broke the reader once may do it again. */
export const attemptsOf = (kind: Kind) => (kind === 'video' ? 2 : MAX_ATTEMPTS);
export const gaveUpWords = (kind: Kind) => (kind === 'video' ? 'it couldn’t be read, twice · try a shorter part of it, or another video' : GAVE_UP);
export type RequestPart = Omit<SongRequest, 'artist' | 'title'>;

export interface JobRow {
  id: string;
  kind: Kind;
  target: string;
  state: Job['state'];
  sid: string | null;
  uid: string | null;
  request: string | null;
  request_key: string | null;
  view: string;
  created_at: number;
  started_at: number | null;
  ended_at: number | null;
  lease_until: number | null;
  attempts: number;
  /** How many of those attempts a runner gave back (it was told to stop). */
  released?: number;
  /** Set when the person who asked took the finished request off their list (hidden from then on). */
  dismissed_at?: number | null;
}

/** A stems job's view: a split for the mixer. */
export interface StemsView {
  id: string;
  kind: 'stems';
  songId: string;
  artist: string;
  title: string;
  state: Job['state'];
  createdAt: number;
  startedAt?: number;
  endedAt?: number;
  progress: number;
  error?: string;
}

/** What is kept of a video's job view: how far it is, in words, and why it failed. The rest is in its row (worker/videos.ts). */
export interface VideoWork {
  progress: number;
  text: string;
  error?: string;
}

/** Words from a reader, for the page: one line of plain text. */
const line = (v: unknown, max: number): string =>
  // eslint-disable-next-line no-control-regex
  typeof v === 'string' ? v.replace(/[\u0000-\u001f\u007f]+/g, ' ').trim().slice(0, max) : '';

/** A view from the reader, with only what is kept of it. */
export function videoWork(view: unknown, state: Job['state']): VideoWork {
  const v = (view && typeof view === 'object' ? view : {}) as Record<string, unknown>;
  const p = Number(v.progress);
  const work: VideoWork = { progress: state === 'done' ? 1 : Number.isFinite(p) ? Math.min(0.99, Math.max(0, p)) : 0, text: line(v.text, 200) };
  if (state !== 'failed') return work;
  const error = line(v.error, 300) || 'it couldn’t be read · try another video';
  return { ...work, error, text: error };
}

/** A row as the local Job (its view, with the row's own state and times, and its request). */
export function toJob(r: JobRow): Job {
  const v = JSON.parse(r.view) as Job;
  const job: Job = { ...v, id: r.id, songId: r.target, state: r.state, createdAt: r.created_at };
  if (r.started_at != null) job.startedAt = r.started_at;
  if (r.ended_at != null) job.endedAt = r.ended_at;
  if (r.request) job.request = JSON.parse(r.request) as RequestPart;
  return job;
}

/**
 * Only what queue order needs (no view parsed): position() and pendingFor() look at nothing else.
 * `kind` is the D1 kind; a stems job counts in the queue like any other.
 */
export const queueJob = (r: Pick<JobRow, 'id' | 'kind' | 'target' | 'state' | 'created_at'>): Job =>
  ({ id: r.id, kind: r.kind, songId: r.target, state: r.state, createdAt: r.created_at }) as unknown as Job;

/** A job as the page sees it (no pid, no upload token): the stored view + request links + position + song. */
export function jobView(j: Job, active: Job[], inCatalog: boolean) {
  const { pid: _p, request, ...rest } = j;
  const req = request ? { chordsUrl: request.chordsUrl, tabUrl: request.tabUrl, audioUrl: request.audioUrl, audioUpload: !!request.audioUpload, refresh: request.refresh } : undefined;
  return { ...rest, request: req, position: position(j, active), song: inCatalog ? j.songId : null };
}

export type JobView = ReturnType<typeof jobView>;

const COLS = 'id, kind, target, state, sid, uid, request, request_key, view, created_at, started_at, ended_at, lease_until, attempts, released, dismissed_at';

/** Songs' jobs still to finish: the line a song waits in. */
export const SONGS_ACTIVE = `kind <> 'video' AND state IN ('queued', 'running')`;

export async function jobRow(db: D1Database, id: string): Promise<JobRow | null> {
  if (!/^[0-9a-f]{16}$/.test(id)) return null;
  return (await db.prepare(`SELECT ${COLS} FROM jobs WHERE id = ?`).bind(id).first<JobRow>()) ?? null;
}

/**
 * The catalog's `jobs`: the latest request of each song that is queued or running (everyone's), or
 * failed for a song not in the catalog (only the asking session's).
 */
export function catalogJobs(requests: JobRow[], active: JobRow[], songIds: Set<string>, sid: string | null) {
  const latest = latestBySong(requests.map(queueJob), 'request');
  const byId = new Map(requests.map((r) => [r.id, r]));
  const activeJobs = active.map(queueJob);
  return [...latest.values()]
    .map((q) => byId.get(q.id)!)
    .filter((r) => r.state === 'queued' || r.state === 'running' || (r.state === 'failed' && !songIds.has(r.target) && !!sid && r.sid === sid))
    .sort((a, b) => b.created_at - a.created_at)
    .map((r) => jobView(toJob(r), activeJobs, songIds.has(r.target)));
}

/** The pending request for a song (the catalog's and the detail's `job`). */
export const pendingRequest = (active: JobRow[], songId: string) => pendingFor(active.map(queueJob), songId, 'request');

/**
 * Requests for this song that were measured but kept out of it (the song keeps what it had): which
 * links they tried and what they found, newest first. server/songs/routes.ts's checksOf over D1 rows.
 */
export function checksOf(all: Job[], songId: string) {
  return all
    .filter((j) => j.songId === songId && j.kind === 'request' && j.state === 'done' && (j.notes ?? []).some((n) => /the song keeps/.test(n)))
    .sort((a, b) => (b.endedAt ?? 0) - (a.endedAt ?? 0))
    .map((j) => ({ chordsUrl: j.request?.chordsUrl ?? null, tabUrl: j.request?.tabUrl ?? null, note: (j.notes ?? []).filter((n) => /the song keeps/.test(n)).pop()!, at: j.endedAt ?? 0 }));
}

/* ---------------- the runner's side ---------------- */

/**
 * Claims the oldest job that is queued, or running with its lease run out, in one statement (two
 * runners can't both get it): running, lease now + 10 min, one more attempt. A job whose song
 * another runner is working on waits: two at once would put one's recording under the other's times.
 * A video whose reader left it stands behind those that already waited then: one that breaks readers
 * mustn't hold up the rest. `run`: the container that asks (worker/maker.ts), if one does.
 * `ear`: it can make a song by ear alone; one that can't (or is from before those) is never handed one.
 */
export async function claimOne(db: D1Database, now: number, kinds: Kind[] = SONG_KINDS, run: string | null = null, ear = false): Promise<JobRow | null> {
  const free = `kind IN (${kinds.map((k) => `'${k}'`).join(', ')})${ear ? '' : ` AND NOT (kind = 'request' AND coalesce(json_extract(request, '$.ear'), 0))`} AND (state = 'queued' OR (state = 'running' AND lease_until < ?1))`;
  const row = await db
    .prepare(
      `UPDATE jobs SET state = 'running', started_at = ?1, lease_until = ?2, attempts = attempts + 1, run = ?3,
         view = CASE kind
           WHEN 'request' THEN json_set(view, '$.state', 'running', '$.startedAt', ?1, '$.text', 'starting')
           WHEN 'video' THEN json_object('progress', 0, 'text', 'starting')
           ELSE json_set(view, '$.state', 'running', '$.startedAt', ?1) END
       WHERE id = (SELECT id FROM jobs WHERE ${free}
                     AND target NOT IN (SELECT target FROM jobs WHERE state = 'running' AND lease_until >= ?1)
                   ORDER BY CASE WHEN kind = 'video' AND state = 'running' THEN lease_until ELSE created_at END, id LIMIT 1) AND ${free}
       RETURNING ${COLS}`,
    )
    .bind(now, now + LEASE_MS, run)
    .first<JobRow>();
  return row ?? null;
}

/** A job's view, failed with plain words (its active stage marked failed, like the local failJob). */
export function failedView(r: JobRow, now: number, error: string): string {
  const v = JSON.parse(r.view);
  if (r.kind === 'request') {
    const { request: _r, ...rest } = failJob({ ...v, state: 'running' }, now, error);
    return JSON.stringify(rest);
  }
  if (r.kind === 'video') return JSON.stringify(videoWork({ ...v, error }, 'failed'));
  return JSON.stringify({ ...v, state: 'failed', endedAt: now, error });
}

/** A job's view as it was before anyone claimed it. */
export function waitingView(r: JobRow): string {
  const { startedAt: _s, endedAt: _e, error: _x, ...v } = JSON.parse(r.view);
  if (r.kind !== 'request') return JSON.stringify({ ...v, state: 'queued', progress: 0 });
  const { request: _r, stages, text, state } = newJob('request', { id: r.target, artist: v.artist, title: v.title }, r.request ? (JSON.parse(r.request) as RequestPart) : undefined, r.created_at, r.id);
  return JSON.stringify({ ...v, stages, text, state });
}

/**
 * The claim that made `attempts` gives its job back: queued again, in its old place, free at once.
 * Its runner was told to stop, and it isn't counted as a try; or it couldn't get the result to the
 * site (`tried`), and it is: three of those cost three splits. False when it wasn't running under that claim.
 */
export async function releaseJob(db: D1Database, r: JobRow, attempts: number, tried = false): Promise<boolean> {
  const ok = await db
    .prepare(
      `UPDATE jobs SET state = 'queued', started_at = NULL, lease_until = NULL, released = released + ?4, view = ?2
       WHERE id = ?1 AND state = 'running' AND attempts = ?3 RETURNING id`,
    )
    .bind(r.id, waitingView(r), attempts, tried ? 0 : 1)
    .first();
  return !!ok;
}

/** Ends a job (done or failed) with this view, for the claim that made `attempts`. False when it wasn't running under that claim. */
export async function endJob(db: D1Database, id: string, state: 'done' | 'failed', view: string, now: number, attempts: number): Promise<boolean> {
  const r = await db
    .prepare(`UPDATE jobs SET state = ?2, ended_at = ?3, lease_until = NULL, view = ?4 WHERE id = ?1 AND state = 'running' AND attempts = ?5 RETURNING id`)
    .bind(id, state, now, view, attempts)
    .first();
  return !!r;
}

/** Fails a job that was tried as often as it may be. */
export type GiveUp = (row: JobRow, view: string) => Promise<unknown>;

/**
 * The claim the runner gets: the oldest free job of these kinds; one that has been tried as often as
 * it may be (not counting give-backs) is failed with plain words instead, and the next is claimed.
 * `giveUp`: how a job ends that has more to end than its row (a video's file goes too).
 */
export async function claim(db: D1Database, now = Date.now(), kinds: Kind[] = SONG_KINDS, giveUp: GiveUp = (row, view) => endJob(db, row.id, 'failed', view, now, row.attempts), run: string | null = null, ear = false): Promise<JobRow | null> {
  for (let i = 0; i < 20; i++) {
    const row = await claimOne(db, now, kinds, run, ear);
    if (!row) return null;
    if (row.attempts - Math.min(row.released ?? 0, MAX_RELEASES) <= attemptsOf(row.kind)) return row;
    await giveUp(row, failedView(row, now, gaveUpWords(row.kind)));
  }
  return null;
}

/** What a view from the runner may be: an object, with the row's identity and state written over it. */
export function runnerView(r: JobRow, view: unknown, state: Job['state'], now: number): string {
  if (r.kind === 'video') return JSON.stringify(videoWork(view, state));
  if (!view || typeof view !== 'object' || Array.isArray(view)) throw new Error('view must be an object');
  const { request: _r, pid: _p, ...rest } = view as Record<string, unknown>;
  const out: Record<string, unknown> = { ...rest, id: r.id, kind: r.kind, songId: r.target, state, createdAt: r.created_at };
  // (What the page shows of it goes by this: a runner that leaves it out changes nothing.)
  if (r.request && (JSON.parse(r.request) as RequestPart).ear) out.ear = true;
  if (r.started_at != null) out.startedAt = r.started_at;
  if (state === 'done' || state === 'failed') out.endedAt = now;
  return JSON.stringify(out);
}
