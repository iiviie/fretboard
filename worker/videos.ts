/**
 * /api/videos: someone sends a guitar video and gets its tab (docs/video-tabs.md is the contract).
 * The file is streamed to the private bucket and waits in the job queue; a reader (worker/reader.ts
 * starts it) claims it through the runner's API, and its tab is kept under the video's link. The
 * file itself is removed the moment its job ends, whichever way it ends.
 *
 * In R2 (fretboard-uploads, private): videos/<token> the file, tabs/<id>.json the tab.
 */
import { KEEP_MS, newJobId } from '../server/songs/jobState';
import { idleUse, jobUse, monthOf, usdBeyond, usdFull, type Use } from './budget';
import type { Env } from './env';
import { refuseType, type Runner } from './guard';
import { ApiError, error, json, jsonText, randomHex } from './http';
import { attemptsOf, failedView, gaveUpWords, videoWork, type GiveUp, type JobRow, type VideoWork } from './jobs';
import { isAdmin, type Who } from './session';
import { displayName } from './songs';
import { addressKey, MONTH_FULL, monthIsOver, readerSize, refusal, roomNow, SENDING_MS, takePlace, VIDEO_MIN_SEC, VIDEO_QUEUE, videoRules } from './videoLimits';
import { storedTab } from './videoTab';

const DAY = 24 * 3600_000;
/** A tab stays under its link this long. */
export const TAB_KEEP_MS = 180 * DAY;
/** The longest one video may be read for: past it the reader is stuck, or the file is made to keep it busy. */
export const READ_MAX_MS = 15 * 60_000;
const TOO_LONG = 'it took too long to read · try a shorter part of it';
const VIDEOS_OFF = 'tabs from videos are switched off for now';

export const fileKey = (token: string) => `videos/${token}`;
export const tabKey = (id: string) => `tabs/${id}.json`;

interface VideoRow {
  id: string;
  token: string;
  job: string | null;
  sid: string | null;
  uid: string | null;
  name: string;
  seconds: number;
  alone: number;
  reader: string | null;
}

/* ---------------- sending one ---------------- */

const minutes = (sec: number) => (sec % 60 || sec < 60 ? `${sec} seconds` : sec === 60 ? 'a minute' : `${sec / 60} minutes`);

const ascii = (b: Uint8Array, from: number, to: number) => String.fromCharCode(...b.slice(from, to));

/** Whether a file starts like a video does (mp4 and mov, webm and mkv, avi, flv, wmv, mpeg). Anything else would only start a container to be told no. */
export function startsLikeVideo(b: Uint8Array): boolean {
  if (['ftyp', 'moov', 'mdat', 'wide', 'free', 'skip', 'pnot'].includes(ascii(b, 4, 8))) return true;
  if (ascii(b, 0, 4) === 'RIFF' && ascii(b, 8, 12) === 'AVI ') return true;
  if (ascii(b, 0, 3) === 'FLV' || ascii(b, 0, 4) === 'OggS') return true;
  const at = (i: number, ...bytes: number[]) => bytes.every((x, k) => b[i + k] === x);
  return at(0, 0x1a, 0x45, 0xdf, 0xa3) || at(0, 0x30, 0x26, 0xb2, 0x75) || at(0, 0, 0, 1, 0xba) || at(0, 0, 0, 1, 0xb3) || at(0, 0x47) || at(4, 0x47);
}

/** What a video must be before anything is asked of the database: 4xx in plain words. */
function checkFile(req: Request, env: Env, u: URL): { bytes: number; seconds: number } {
  const rules = videoRules(env);
  if (!rules.on) throw new ApiError(403, VIDEOS_OFF);
  const no = refuseType(req, 'video');
  if (no) throw new ApiError(403, no);
  const raw = req.headers.get('content-length');
  const bytes = Number(raw);
  if (!raw || !Number.isInteger(bytes) || bytes < 0) throw new ApiError(411, 'the file’s size is missing (Content-Length)');
  if (bytes > rules.maxMb * 1024 * 1024) throw new ApiError(413, `that video is over ${rules.maxMb} MB · cut it to the part you want, or save it smaller`);
  if (!bytes || !req.body) throw new ApiError(400, 'the file was empty');
  const seconds = Number(u.searchParams.get('seconds') || NaN);
  if (!Number.isFinite(seconds) || seconds <= 0) throw new ApiError(400, 'the video’s length is missing');
  if (seconds < VIDEO_MIN_SEC) throw new ApiError(400, `that’s under ${VIDEO_MIN_SEC} seconds · send a longer part`);
  // A video cut at exactly the limit measures a few hundredths over it.
  if (seconds > rules.maxSec + 0.5) throw new ApiError(400, `that’s over ${minutes(rules.maxSec)} · cut it to the part you want the tab of`);
  return { bytes, seconds };
}

/** POST /api/videos?name=&seconds=[&alone=1]: the file itself, streamed to the private bucket, then queued. */
export async function sendRoute(req: Request, env: Env, who: Who, u: URL, now = Date.now()): Promise<Response> {
  const { bytes, seconds } = checkFile(req, env, u);
  const rules = videoRules(env);
  const addr = await addressKey(req, env, now);
  const room = await roomNow(env, who.sid, addr, now);
  const full = refusal(room, rules, seconds);
  if (full) return error(429, full);
  const v = { id: randomHex(16), token: randomHex(32), sid: who.sid, uid: who.uid, addr, name: displayName(u.searchParams.get('name') ?? 'a video'), seconds, alone: u.searchParams.get('alone') === '1', bytes };
  if (!(await takePlace(env, v, room, now))) {
    // Another video got in first: say why as the check above would have.
    return error(429, refusal(await roomNow(env, who.sid, addr, now), rules, seconds) ?? `${VIDEO_QUEUE} videos are already waiting · try again in a few minutes`);
  }
  try {
    const contentType = req.headers.get('content-type')!.split(';')[0].trim().toLowerCase();
    await env.UPLOADS.put(fileKey(v.token), req.body, { httpMetadata: { contentType }, customMetadata: { name: v.name } });
  } catch (e) {
    await env.DB.prepare('DELETE FROM videos WHERE id = ?').bind(v.id).run();
    throw e;
  }
  const head = await env.UPLOADS.get(fileKey(v.token), { range: { offset: 0, length: 16 } });
  if (!head || !startsLikeVideo(new Uint8Array(await new Response(head.body).arrayBuffer()))) {
    // It still counts toward the day: sending junk is not free of charge.
    await dropFile(env, v.token, now);
    return error(400, 'that file isn’t a video this can read · try an mp4, mov or webm');
  }
  return json(await queueVideo(env, v, now), 202);
}

/** The file is there: its job goes in the line. Returns the job view. */
async function queueVideo(env: Env, v: { id: string; token: string; seconds: number; alone: boolean; sid: string | null; uid: string | null; name: string }, sentAt: number) {
  const job = newJobId();
  // Its place in the line is from when it arrived, not from when it started to.
  const at = Math.max(sentAt, Date.now());
  const work: VideoWork = { progress: 0, text: 'waiting for its turn' };
  const request = { upload: v.token, alone: v.alone, seconds: v.seconds, maxSec: videoRules(env).maxSec };
  await env.DB.batch([
    env.DB.prepare(`INSERT INTO jobs (id, kind, target, state, sid, uid, request, view, created_at, attempts) VALUES (?1, 'video', ?2, 'queued', ?3, ?4, ?5, ?6, ?7, 0)`).bind(
      job,
      v.id,
      v.sid,
      v.uid,
      JSON.stringify(request),
      JSON.stringify(work),
      at,
    ),
    env.DB.prepare('UPDATE videos SET job = ?2 WHERE id = ?1').bind(v.id, job),
  ]);
  return { id: v.id, state: 'queued', name: v.name, seconds: v.seconds, alone: v.alone, position: await position(env, 'queued', at), ...work, createdAt: at, mine: true };
}

/* ---------------- looking at one ---------------- */

/** Videos being read or waiting before one queued then (0: it is being read, or next). */
async function position(env: Env, state: JobRow['state'], at: number): Promise<number> {
  if (state !== 'queued') return 0;
  const r = await env.DB.prepare(`SELECT count(*) AS n FROM jobs WHERE kind = 'video' AND (state = 'running' OR (state = 'queued' AND created_at < ?))`).bind(at).first<{ n: number }>();
  return r?.n ?? 0;
}

type Shown = VideoRow & Pick<JobRow, 'state' | 'view' | 'started_at' | 'ended_at' | 'attempts'> & { queued_at: number };

async function videoRow(env: Env, id: string): Promise<Shown | null> {
  if (!/^[0-9a-f]{32}$/.test(id)) return null;
  return await env.DB.prepare(
    `SELECT v.id, v.token, v.job, v.sid, v.uid, v.name, v.seconds, v.alone, v.reader, j.state, j.view, j.started_at, j.ended_at, j.attempts, j.created_at AS queued_at
     FROM videos v JOIN jobs j ON j.id = v.job WHERE v.id = ? AND v.deleted_at IS NULL`,
  )
    .bind(id)
    .first<Shown>();
}

const isMine = (v: VideoRow, who: Who) => (!!v.sid && v.sid === who.sid) || (!!v.uid && v.uid === who.uid);

const NO_VIDEO = 'there’s no tab at this link · it was removed, or it’s over six months old';

/** GET /api/videos/:id: anyone with the link. */
export async function videoRoute(env: Env, who: Who, id: string): Promise<Response> {
  const v = await videoRow(env, id);
  if (!v) return error(404, NO_VIDEO);
  const work = JSON.parse(v.view) as VideoWork;
  const view = {
    id: v.id,
    state: v.state,
    name: v.name,
    seconds: v.seconds,
    alone: !!v.alone,
    position: await position(env, v.state, v.queued_at),
    ...work,
    createdAt: v.queued_at,
    ...(v.started_at === null ? {} : { startedAt: v.started_at }),
    ...(v.ended_at === null ? {} : { endedAt: v.ended_at }),
    mine: isMine(v, who),
  };
  if (v.state !== 'done') return json(view);
  const tab = await env.UPLOADS.get(tabKey(v.id));
  if (!tab) return error(404, NO_VIDEO);
  // The stored text goes through as it is, never parsed again.
  return jsonText(`${JSON.stringify(view).slice(0, -1)},"tab":${await new Response(tab.body).text()}}`);
}

/** DELETE /api/videos/:id: the session or the signed-in person who sent it (or an admin). Its row stays, unnamed: it still counts toward their day. */
export async function removeVideoRoute(env: Env, who: Who, id: string, now = Date.now()): Promise<Response> {
  const v = await videoRow(env, id);
  if (!v) return error(404, NO_VIDEO);
  if (!isMine(v, who) && !(await isAdmin(env, who))) return error(403, 'only the one who sent it can remove it');
  // A video being read is paid for up to here; the reader is told it's over at its next word.
  if (v.state === 'running') await endVideo(env, { id: v.job!, attempts: v.attempts, started_at: v.started_at }, 'failed', { progress: 0, text: 'removed', error: 'removed' }, now);
  await env.DB.batch([
    env.DB.prepare(`UPDATE jobs SET state = 'failed', ended_at = ?2, lease_until = NULL WHERE id = ?1 AND state IN ('queued', 'running')`).bind(v.job, now),
    env.DB.prepare(`UPDATE videos SET deleted_at = ?2, gone_at = coalesce(gone_at, ?2), name = '' WHERE id = ?1`).bind(v.id, now),
  ]);
  await env.UPLOADS.delete([fileKey(v.token), tabKey(v.id)]);
  return json({ ok: true });
}

/** GET /api/videos/usage: what this month cost so far, for an admin. */
export async function usageRoute(env: Env, who: Who, now = Date.now()): Promise<Response> {
  if (!(await isAdmin(env, who))) return error(403, 'only an admin can see that');
  const rules = videoRules(env);
  const room = await roomNow(env, null, null, now);
  const months = (await env.DB.prepare('SELECT month, jobs, cpu_sec AS cpuSec, gb_sec AS gbSec, disk_gb_sec AS diskGbSec FROM usage ORDER BY month DESC LIMIT 12').all<Use & { month: string; jobs: number }>()).results;
  const cents = (usd: number) => Math.round(usd * 1e4) / 1e4;
  return json({
    on: rules.on,
    month: monthOf(now),
    ...room.used,
    usd: cents(usdBeyond(room.used)),
    budgetUsd: rules.budgetUsd,
    // What one video costs with nothing included, going by this month.
    usdPerVideo: room.used.jobs ? cents(usdFull(room.used) / room.used.jobs) : null,
    secondsLeft: Math.max(0, Math.floor(room.monthSec - room.waitingSec)),
    waiting: room.waiting,
    months: months.map((m) => ({ ...m, usd: cents(usdBeyond(m)) })),
  });
}

/* ---------------- ending one ---------------- */

/** Adds to this month's use. `when`: only if this holds (SQL over ?6 and on, with its values). */
function charge(env: Env, use: Use, jobs: number, now: number, when = '1 = 1', values: unknown[] = []): D1PreparedStatement {
  return env.DB.prepare(
    `INSERT INTO usage (month, cpu_sec, gb_sec, disk_gb_sec, jobs) SELECT ?1, ?2, ?3, ?4, ?5 WHERE ${when}
     ON CONFLICT (month) DO UPDATE SET cpu_sec = cpu_sec + excluded.cpu_sec, gb_sec = gb_sec + excluded.gb_sec, disk_gb_sec = disk_gb_sec + excluded.disk_gb_sec, jobs = jobs + excluded.jobs`,
  ).bind(monthOf(now), use.cpuSec, use.gbSec, use.diskGbSec, jobs, ...values);
}

/** The file goes, and its place in the queue with it. A file that couldn't be removed now is found by the sweep. */
async function dropFile(env: Env, token: string, now: number): Promise<void> {
  await env.DB.prepare('UPDATE videos SET gone_at = ?2 WHERE token = ?1 AND gone_at IS NULL').bind(token, now).run();
  await env.UPLOADS.delete(fileKey(token)).catch((e) => console.error('[videos] a file was not removed', e));
}

/**
 * Ends a video's job for this claim, with what it cost added to the month, all in one go; then its
 * file is removed. False: that claim is over (it was claimed again, or removed).
 */
export async function endVideo(env: Env, job: Pick<JobRow, 'id' | 'attempts' | 'started_at'>, state: 'done' | 'failed', work: VideoWork, now: number, cost: unknown = null, tabBytes: number | null = null): Promise<boolean> {
  const v = await env.DB.prepare('SELECT token, reader FROM videos WHERE job = ?').bind(job.id).first<{ token: string; reader: string | null }>();
  const said = (cost && typeof cost === 'object' ? cost : {}) as { cpuSec?: unknown; memGb?: unknown };
  const size = readerSize(env);
  // A runner started by hand says how big its machine is; a container is as big as it was started.
  if (!v?.reader && typeof said.memGb === 'number' && said.memGb > 0 && said.memGb <= 24) size.memGb = said.memGb;
  const wall = Math.max(0, now - (job.started_at ?? now)) / 1000;
  const use = jobUse(size, wall, said.cpuSec);
  const ended = `EXISTS (SELECT 1 FROM jobs WHERE id = ?6 AND state = ?7 AND ended_at = ?8 AND attempts = ?9)`;
  const [done] = await env.DB.batch([
    env.DB.prepare(`UPDATE jobs SET state = ?2, ended_at = ?3, lease_until = NULL, view = ?4 WHERE id = ?1 AND state = 'running' AND attempts = ?5 RETURNING id`).bind(job.id, state, now, JSON.stringify(work), job.attempts),
    charge(env, use, 1, now, ended, [job.id, state, now, job.attempts]),
    env.DB.prepare(`UPDATE videos SET wall_sec = ?1, cpu_sec = ?2, gb_sec = ?3, disk_gb_sec = ?4, tab_bytes = ?5 WHERE job = ?6 AND ${ended}`).bind(wall, use.cpuSec, use.gbSec, use.diskGbSec, tabBytes, job.id, state, now, job.attempts),
  ]);
  if (!done.results.length) return false;
  if (v) await dropFile(env, v.token, now);
  return true;
}

/** How a video that was tried as often as it may be ends (jobs.ts's claim). */
export const giveUpVideo =
  (env: Env, now: number): GiveUp =>
  (row, view) =>
    endVideo(env, row, 'failed', JSON.parse(view) as VideoWork, now);

/**
 * Ends every video still waiting (or left behind by a runner) that was queued before `before`, with
 * these words: the month is over, or nobody came to read it.
 */
export async function failWaiting(env: Env, words: string, now: number, before = now + 1): Promise<number> {
  const r = await env.DB.prepare(
    `UPDATE jobs SET state = 'failed', ended_at = ?1, lease_until = NULL, view = json_object('progress', 0, 'text', ?2, 'error', ?2)
     WHERE kind = 'video' AND (state = 'queued' OR (state = 'running' AND lease_until < ?1)) AND created_at < ?3 RETURNING id`,
  )
    .bind(now, words, before)
    .all();
  await dropEnded(env, now);
  return r.results.length;
}

/** Removes the file of every video whose job is over. */
async function dropEnded(env: Env, now: number): Promise<number> {
  const left = (await env.DB.prepare(`SELECT v.token FROM videos v JOIN jobs j ON j.id = v.job WHERE v.gone_at IS NULL AND j.state IN ('done', 'failed') LIMIT 500`).all<{ token: string }>()).results;
  for (const v of left) await dropFile(env, v.token, now);
  return left.length;
}

/* ---------------- the reader's side (worker/runner.ts, worker/reader.ts) ---------------- */

/** Whether a container's reader gets work: not once the month is over (what waits is told so), nor when its pass is about to end. */
export async function mayRead(env: Env, by: Runner, now: number): Promise<boolean> {
  if (!videoRules(env).on || by.until - now < 60 * 60_000) return false;
  if (!(await monthIsOver(env, now))) return true;
  await failWaiting(env, MONTH_FULL, now);
  return false;
}

/** Who may report on, or read the file of, a video: the container that claimed it, or a runner started by hand. */
export async function isReadersVideo(env: Env, by: Runner, col: 'job' | 'token', value: string): Promise<boolean> {
  const v = await env.DB.prepare(`SELECT reader FROM videos WHERE ${col} = ?`).bind(value).first<{ reader: string | null }>();
  return !!v && (by.reader === null || v.reader === by.reader);
}

/** A progress report past the longest a video may take: it ends there. True when it did. */
export async function readTooLong(env: Env, row: JobRow, now: number): Promise<boolean> {
  if (now - (row.started_at ?? now) < READ_MAX_MS) return false;
  await endVideo(env, row, 'failed', { progress: 0, text: TOO_LONG, error: TOO_LONG }, now);
  return true;
}

/** POST /api/runner/jobs/:id/finish for a video: its tab checked and kept, its cost counted, its file removed. */
export async function finishVideo(env: Env, row: JobRow, body: { state?: unknown; view?: unknown; tab?: unknown; cost?: unknown }, now: number): Promise<Response> {
  const over = 'that job is no longer this claim’s';
  const state = body.state as 'done' | 'failed';
  const work = videoWork(body.view, state);
  if (state === 'failed') return (await endVideo(env, row, 'failed', work, now, body.cost)) ? json({ ok: true }) : error(409, over);
  const tab = storedTab(body.tab);
  await env.UPLOADS.put(tabKey(row.target), tab, { httpMetadata: { contentType: 'application/json' } });
  if (await endVideo(env, row, 'done', work, now, body.cost, tab.length)) return json({ ok: true });
  // Removed, or claimed again, while it was finishing: its tab isn't kept, unless the other claim already put its own.
  if (!(await env.DB.prepare(`SELECT 1 FROM jobs WHERE id = ? AND state = 'done'`).bind(row.id).first())) await env.UPLOADS.delete(tabKey(row.target));
  return error(409, over);
}

/** Videos free to be claimed, and being read now. */
export async function videoLine(env: Env, now: number): Promise<{ free: number; running: number }> {
  const r = await env.DB.prepare(
    `SELECT coalesce(sum(state = 'queued' OR lease_until < ?1), 0) AS free, coalesce(sum(state = 'running' AND lease_until >= ?1), 0) AS running
     FROM jobs WHERE kind = 'video' AND state IN ('queued', 'running')`,
  )
    .bind(now)
    .first<{ free: number; running: number }>();
  return r ?? { free: 0, running: 0 };
}

/** What a container is doing: the video it holds, and when it last ended one in this run. */
export async function readerWork(env: Env, reader: string, since: number) {
  const [held, ended] = await env.DB.batch([
    env.DB.prepare(`SELECT j.* FROM jobs j JOIN videos v ON v.job = j.id WHERE j.kind = 'video' AND j.state = 'running' AND v.reader = ?`).bind(reader),
    env.DB.prepare(`SELECT count(*) AS n, coalesce(sum(v.wall_sec), 0) AS sec, max(j.ended_at) AS last FROM videos v JOIN jobs j ON j.id = v.job WHERE v.reader = ? AND j.ended_at >= ?`).bind(reader, since),
  ]);
  const e = ended.results[0] as { n: number; sec: number; last: number | null };
  return { held: held.results as unknown as JobRow[], ended: e.n, endedSec: e.sec, last: e.last };
}

/**
 * A container stopped: the video it left behind goes back to the front of the line (or ends, when it
 * was its last try), and the time no video accounts for is added to the month. Returns how many
 * videos the run ended itself.
 */
export async function endRun(env: Env, reader: string, startedAt: number, now: number): Promise<{ ended: number; left: number }> {
  const { held, ended } = await readerWork(env, reader, startedAt);
  const again = held.filter((row) => row.attempts < attemptsOf(row.kind));
  for (const row of again)
    await env.DB.prepare(`UPDATE jobs SET state = 'queued', lease_until = NULL, view = json_object('progress', 0, 'text', 'it stopped part-way · starting again') WHERE id = ? AND state = 'running' AND attempts = ?`)
      .bind(row.id, row.attempts)
      .run();
  for (const row of held) if (!again.includes(row)) await endVideo(env, row, 'failed', JSON.parse(failedView(row, now, gaveUpWords(row.kind))) as VideoWork, now);
  // Asked again: a video just ended here is charged by itself, not twice.
  const { endedSec } = await readerWork(env, reader, startedAt);
  await charge(env, idleUse(readerSize(env), (now - startedAt) / 1000, endedSec, again.length > 0), 0, now).run();
  return { ended, left: held.length };
}

/* ---------------- the daily sweep ---------------- */

/**
 * Files nobody read within a day, tabs past their time, rows nothing needs any more. The bucket is
 * looked through as well, so a video is gone within two days whatever went wrong.
 */
export async function sweepVideos(env: Env, now = Date.now()): Promise<{ late: number; files: number; old: number }> {
  const late = await failWaiting(env, 'nobody could read it within a day · send it again', now, now - DAY);
  let files = await dropEnded(env, now);
  const half = (await env.DB.prepare('SELECT token FROM videos WHERE job IS NULL AND gone_at IS NULL AND created_at < ? LIMIT 500').bind(now - SENDING_MS).all<{ token: string }>()).results;
  for (const v of half) await dropFile(env, v.token, now);
  files += half.length;
  let cursor: string | undefined;
  do {
    const page = await env.UPLOADS.list({ prefix: 'videos/', cursor });
    const stale = page.objects.filter((o) => o.uploaded.getTime() < now - 2 * DAY).map((o) => o.key);
    if (stale.length) await env.UPLOADS.delete(stale);
    files += stale.length;
    cursor = page.truncated ? page.cursor : undefined;
  } while (cursor);
  // Tabs for half a year; everything without one as long as the other finished jobs.
  let old = 0;
  for (;;) {
    const rows = (await env.DB.prepare('SELECT id, job FROM videos WHERE gone_at IS NOT NULL AND created_at < CASE WHEN tab_bytes IS NOT NULL AND deleted_at IS NULL THEN ?1 ELSE ?2 END LIMIT 500').bind(now - TAB_KEEP_MS, now - KEEP_MS).all<{ id: string; job: string | null }>()).results;
    if (!rows.length) break;
    await env.UPLOADS.delete(rows.map((r) => tabKey(r.id)));
    await env.DB.batch(rows.flatMap((r) => [env.DB.prepare('DELETE FROM jobs WHERE id = ?').bind(r.job), env.DB.prepare('DELETE FROM videos WHERE id = ?').bind(r.id)]));
    old += rows.length;
    if (rows.length < 500) break;
  }
  return { late, files, old };
}
