/**
 * /api/songs on Cloudflare: the catalog, a song's detail and what it plays (stored answers, made
 * by the runner), song requests and their jobs, and audio uploads. The rules mirror
 * server/songs/routes.ts; the answers are stored text with a few fields added, never re-derived.
 */
import { newJob, QUEUE_CAP, waiting } from '../server/songs/jobState';
import { asksForChange, requestKey, siteTrouble, validateRequest, type Pinned, type SongRequest } from '../server/songs/validate';
import { trackIdFor } from '../server/trackId';
import { people, tidyNames, type Names } from '../src/lib/guess';
import { uploadsOn, type Env } from './env';
import { anySongOn } from './guess';
import { refuseType } from './guard';
import { ApiError, error, json, jsonText, randomHex, readJson, withFields, withText } from './http';
import { catalogJobs, checksOf, jobRow, jobView, pendingRequest, queueJob, SONGS_ACTIVE, toJob, type JobRow, type RequestPart } from './jobs';
import { isAdmin, type Who } from './session';

/** Song requests one session may make in a day. */
export const REQUESTS_PER_DAY = 5;
/** Uploads one session may make in a day. */
export const UPLOADS_PER_DAY = 5;
export const UPLOAD_MAX = 60 * 1024 * 1024;
/** The most all waiting uploads (not yet used or swept) may take together. */
export const UPLOADS_SPACE = 2 * 1024 * 1024 * 1024;
const DAY = 24 * 3600_000;

const SONG_ID = /^[a-z0-9-]{1,100}$/;
const ACTIVE_COLS = 'id, kind, target, state, sid, uid, request, request_key, view, created_at, started_at, ended_at, lease_until, attempts';

/** GET /api/songs */
export async function catalogRoute(env: Env, who: Who): Promise<Response> {
  const [songs, requests, active] = await env.DB.batch([
    env.DB.prepare(
      `SELECT id, entry, json_extract(entry, '$.artist') AS artist, json_extract(entry, '$.title') AS title, (SELECT iif(json_type(p.body, '$.tab') = 'object', 2, 1) FROM plays p JOIN tracks t ON t.id = songs.track_id WHERE p.song_id = songs.id AND p.key = 'ear' AND json_extract(p.body, '$.audio') = t.audio_key) AS ear FROM songs`,
    ),
    // Only what the catalog can show: requests still queued or running, and this session's failed
    // ones that are their song's latest (not every request of the last 14 days).
    env.DB.prepare(
      `SELECT ${ACTIVE_COLS} FROM jobs j
       WHERE kind = 'request' AND dismissed_at IS NULL
         AND (state IN ('queued', 'running') OR (state = 'failed' AND sid = ?1))
         AND NOT EXISTS (SELECT 1 FROM jobs l WHERE l.kind = 'request' AND l.target = j.target AND l.dismissed_at IS NULL
                           AND (l.created_at > j.created_at OR (l.created_at = j.created_at AND l.id > j.id)))
       ORDER BY created_at, id`,
    ).bind(who.sid),
    env.DB.prepare(`SELECT id, kind, target, state, created_at FROM jobs WHERE ${SONGS_ACTIVE} ORDER BY created_at, id`),
  ]);
  const rows = songs.results as { id: string; entry: string; artist: string | null; title: string | null; /** 1: it has chords by ear; 2: a tab made from them too. */ ear: number | null }[];
  const activeRows = active.results as JobRow[];
  // The local order: by artist, then title.
  rows.sort((a, b) => String(a.artist ?? '').localeCompare(String(b.artist ?? '')) || String(a.title ?? '').localeCompare(String(b.title ?? '')));
  const ids = new Set(rows.map((r) => r.id));
  const list = rows.map((r) => withFields(r.entry, { job: pendingRequest(activeRows, r.id)?.id ?? null, ...(r.ear ? { ear: true } : {}), ...(r.ear === 2 ? { earTab: true } : {}) }));
  const jobs = catalogJobs(requests.results as JobRow[], activeRows, ids, who.sid);
  return jsonText(`{"songs":[${list.join(',')}],"jobs":${JSON.stringify(jobs)}}`);
}

/** GET /api/songs/:id */
export async function detailRoute(env: Env, id: string): Promise<Response> {
  const [song, active, done] = await env.DB.batch([
    env.DB.prepare('SELECT detail FROM songs WHERE id = ?').bind(id),
    env.DB.prepare(`SELECT id, kind, target, state, created_at FROM jobs WHERE ${SONGS_ACTIVE} AND target = ?`).bind(id),
    env.DB.prepare(`SELECT * FROM jobs WHERE target = ? AND kind = 'request' AND state = 'done' AND dismissed_at IS NULL AND view LIKE '%the song keeps%'`).bind(id),
  ]);
  const row = song.results[0] as { detail: string } | undefined;
  if (!row) return error(404, 'that song isn’t in the catalog');
  const job = pendingRequest(active.results as JobRow[], id)?.id ?? null;
  const checks = checksOf((done.results as JobRow[]).map(toJob), id);
  return jsonText(withFields(row.detail, { job, checks }));
}

/** Where a track's media is served from: absolute URLs on MEDIA_BASE. */
export const mediaUrl = (env: Env, key: string) => `${env.MEDIA_BASE.replace(/\/$/, '')}/${key}`;

export interface TrackRow {
  info: string;
  audio_key: string;
  multi_key: string | null;
}

export function trackOverlay(env: Env, t: TrackRow) {
  const info = JSON.parse(t.info);
  // (A visitor's own sound isn't here: server/cloud/publish.ts soundOf.)
  return { ...info, stemsReady: !!t.multi_key, audioSrc: info.notKept ? null : mediaUrl(env, t.audio_key), multiSrc: t.multi_key ? mediaUrl(env, t.multi_key) : null };
}

/**
 * Which stored play a view asks for, or why it can't be one (the local partCheck's words). `tab`:
 * one of the song's other tabs (`flat:<id>`, `songsterr:<id>`), stored as `tab@<tab>[:<n>]`; the
 * song's own tab named that way is the plain `tab` (`own`).
 */
export function playKey(view: string | null, part: string | null, tab: string | null = null, own: string | null = null): { ok: true; key: string; part: number | null } | { ok: false; status: number; error: string } {
  if (view !== 'chords' && view !== 'tab') return { ok: false, status: 400, error: 'view is chords or tab' };
  if (tab && view === 'tab' && tab !== own && !/^(songsterr|flat):[A-Za-z0-9_-]{1,64}$/.test(tab)) return { ok: false, status: 400, error: 'tab is songsterr:<id> or flat:<id>' };
  const prefix = view === 'tab' && tab && tab !== own ? `tab@${tab}` : view;
  if (part === null || part === '') return { ok: true, key: prefix, part: null };
  if (view !== 'tab') return { ok: false, status: 400, error: 'part is for the tab' };
  if (!/^\d{1,3}$/.test(part)) return { ok: false, status: 400, error: 'part is a whole number, 0 or more' };
  return { ok: true, key: `${prefix}:${Number(part)}`, part: Number(part) };
}

/** GET /api/songs/:id/play?view=ear: the song's chords by ear and the recording they were heard on, whatever other views it has. */
async function earPlay(env: Env, id: string): Promise<Response> {
  const r = await env.DB.prepare(
    `SELECT json_extract(s.detail, '$.verdicts.recording') AS recording, json_extract(s.detail, '$.provenance') AS provenance, json_extract(s.detail, '$.offPitch') AS off, p.body AS ear, t.info, t.audio_key, t.multi_key
     FROM songs s LEFT JOIN tracks t ON t.id = s.track_id LEFT JOIN plays p ON p.song_id = s.id AND p.key = 'ear' AND json_extract(p.body, '$.audio') = t.audio_key
     WHERE s.id = ?`,
  )
    .bind(id)
    .first<TrackRow & { recording: string | null; provenance: string | null; off: number | null; ear: string | null }>();
  if (!r) return error(404, 'that song isn’t in the catalog');
  if (!r.ear) return error(404, 'this song has no chords by ear');
  const play = { recording: r.recording ?? 'unverified', sync: null, follow: 'none', why: null, ...(r.provenance ? { provenance: JSON.parse(r.provenance) } : {}), ...(r.off ? { offPitch: true } : {}), track: trackOverlay(env, r) };
  return jsonText(withText(JSON.stringify(play), 'ear', r.ear));
}

/** GET /api/songs/:id/play?view=…[&part=n] */
export async function playRoute(env: Env, id: string, u: URL): Promise<Response> {
  if (u.searchParams.get('view') === 'ear') return earPlay(env, id);
  const tabQ = u.searchParams.get('tab') || null;
  // The song's own tab, named as a page names it: its plain stored plays.
  const own = tabQ ? ((await env.DB.prepare(`SELECT json_extract(detail, '$.chosen.tab.source') || ':' || json_extract(detail, '$.chosen.tab.id') AS own FROM songs WHERE id = ?`).bind(id).first<{ own: string | null }>())?.own ?? null) : null;
  const k = playKey(u.searchParams.get('view'), u.searchParams.get('part'), tabQ, own);
  if (!k.ok) return error(k.status, k.error);
  const alt = k.key.startsWith('tab@');
  const [song, play, track] = await env.DB.batch([
    env.DB.prepare(`SELECT json_extract(detail, '$.chosen.tab.partIndex') AS pinned, json_type(detail, '$.chosen.tab') = 'object' AS hasTab FROM songs WHERE id = ?`).bind(id),
    // (With the chords, the song's chords by ear, if it has them.)
    env.DB.prepare('SELECT key, body FROM plays WHERE song_id = ?1 AND key IN (?2, ?3)').bind(id, k.key, k.key === 'chords' ? 'ear' : k.part === null ? k.key : 'tab'),
    env.DB.prepare('SELECT t.info, t.audio_key, t.multi_key FROM tracks t JOIN songs s ON s.track_id = t.id WHERE s.id = ?').bind(id),
  ]);
  const s = song.results[0] as { pinned: number | null; hasTab: number | null } | undefined;
  if (!s) return error(404, 'that song isn’t in the catalog');
  const plays = play.results as { key: string; body: string }[];
  let body = plays.find((p) => p.key === k.key)?.body;
  // The pinned part asked for by number is the tab itself (the runner may store it only as `tab`).
  if (!body && !alt && k.part !== null && s.pinned === k.part) body = plays.find((p) => p.key === 'tab')?.body;
  if (!body && alt) return error(404, k.part !== null ? 'this tab has no such part' : 'this song has no such tab');
  if (!body) {
    if (k.part !== null && s.hasTab) return error(404, 'this tab has no such part');
    return error(404, `this song has no ${k.key === 'chords' ? 'chord sheet' : 'tab'}`);
  }
  const t = track.results[0] as TrackRow | undefined;
  if (!t) return jsonText(body);
  const text = withFields(body, { track: trackOverlay(env, t) });
  const ear = k.key === 'chords' ? plays.find((p) => p.key === 'ear')?.body : undefined;
  // Only beside the recording they were heard on (src/lib/ear.ts: they name it).
  return jsonText(ear && ear.includes(`"audio":${JSON.stringify(t.audio_key)}`) ? withText(text, 'ear', ear) : text);
}

/**
 * Why a new request can't be queued now, in the local order: a pending request for the song (the
 * same one is joined, a different one waits), this session's day, the queue's cap. Null: it can.
 * `anyWay`: whatever recording the one that is pending has will do, so it is joined too.
 */
function refusal(activeRows: JobRow[], mine: number, id: string, key: string, inCatalog: boolean, anyWay = false): Response | null {
  const all = activeRows.map(queueJob);
  const pendingRow = activeRows.find((j) => j.target === id && j.kind === 'request');
  // The same request again joins it; a different one waits until it ends (its links are never dropped silently).
  if (pendingRow) {
    if (pendingRow.request_key === key || anyWay) return json({ job: jobView(toJob(pendingRow), all, inCatalog), joined: true }, 202);
    return json({ error: 'a request for this song is already running · try again when it ends', job: pendingRow.id }, 409);
  }
  if (mine >= REQUESTS_PER_DAY) return error(429, `that’s ${REQUESTS_PER_DAY} songs asked for from here today · ask again tomorrow`);
  if (waiting(all) >= QUEUE_CAP) return error(429, `${QUEUE_CAP} songs are already waiting · try again in a few minutes`);
  return null;
}

/** The queue as a request sees it: every unfinished job, and this session's requests in the last day. */
async function queueNow(env: Env, sid: string | null, now: number) {
  const [active, mine] = await env.DB.batch([
    env.DB.prepare(`SELECT ${ACTIVE_COLS} FROM jobs WHERE ${SONGS_ACTIVE} ORDER BY created_at, id`),
    env.DB.prepare(`SELECT count(*) AS n FROM jobs WHERE sid = ? AND kind = 'request' AND created_at > ?`).bind(sid, now - DAY),
  ]);
  return { activeRows: active.results as JobRow[], mine: (mine.results[0] as { n: number } | undefined)?.n ?? 0 };
}

const NO_MORE_BY_EAR = 'songs can’t be made by ear here right now';

/**
 * Whether a request is for a song by ear alone: one that names no sheet and no tab, for a new song where such songs are
 * taken, or for one that has no chord sheet and no tab. Or why it can't be: the recording of a song that was made so is
 * only for who had it made (or an admin) to change, whatever else the request brings, since nothing would tell a worse
 * one from the one it has. Who had it made: whose request by ear was the last to end well. One that failed, or that
 * was for a tab, gives no say in it. One that came from somebody's own recording, which nothing tells to be this song
 * (`unproved`), is in nobody's way.
 */
async function byEar(env: Env, who: Who, r: SongRequest, id: string, song: Pinned | null, { unproved, notKept }: { unproved: boolean; notKept: boolean }): Promise<boolean | Response> {
  const links = !!(r.chordsUrl || r.tabUrl);
  if (!song) return !links && anySongOn(env);
  if (song.chords) return false;
  const made = await env.DB.prepare(`SELECT 1 FROM plays WHERE song_id = ? AND key = 'ear'`).bind(id).first();
  if (!made && song.tab) return false;
  const field = r.audioUpload ? 'audioUpload' : r.audioUrl ? 'audioUrl' : 'refresh';
  const no = (error: string) => json({ error, field, errors: [{ field, error }] }, 400);
  // (A tab alone is anybody's to give: it is lined up with the recording the song has, or kept out.)
  if (links && !r.audioUpload && !r.audioUrl && !r.refresh.length) return false;
  // (Where the sound it was heard in isn't kept, a tab brings the recording to line it up with; the two stay only if they fit.)
  if (links && notKept && !song.tab) return false;
  // (Once a tab stands beside it too, another recording would leave one of the two behind: an admin's to decide.)
  const last = who.sid && !song.tab ? await env.DB.prepare(`SELECT sid FROM jobs WHERE target = ? AND kind = 'request' AND state = 'done' AND json_extract(request, '$.ear') ORDER BY ended_at DESC LIMIT 1`).bind(id).first<{ sid: string | null }>() : null;
  const theirs = (unproved && !song.tab) || (last && last.sid === who.sid);
  if (!theirs && !(await isAdmin(env, who))) return no('this song is here already, with a recording of its own');
  if (links || song.tab) return false;
  return anySongOn(env) ? true : no(NO_MORE_BY_EAR);
}

/** The ids one song may have, by who it is said to be by: "Praagya & Jvstsayin", or either of them alone. */
const idsOf = ({ artist, title }: Names): string[] => [...new Set([trackIdFor(artist, title), ...people(artist).slice(0, 8).map((p) => trackIdFor(p, title))])];

/** Which of these songs were taken away. One made by ear alone stays away then, whichever of its people it is asked for by: only an admin may have it made again. */
export async function takenAway<T extends Names>(env: Env, songs: T[]): Promise<Set<T>> {
  const ids = songs.map(idsOf);
  const all = [...new Set(ids.flat())];
  if (!all.length) return new Set();
  const { results } = await env.DB.prepare(`SELECT song_id FROM removed WHERE song_id IN (${all.map(() => '?').join()})`).bind(...all).all<{ song_id: string }>();
  const gone = new Set(results.map((r) => r.song_id));
  return new Set(songs.filter((_, i) => ids[i].some((id) => gone.has(id))));
}
const STAYS_AWAY = 'this song was taken away from here, and isn’t made again';
const NO_LETTERS = 'a title needs a letter or a number in it here';

/**
 * POST /api/songs: the local rules (validate, existing, join, 409, queue cap) plus a daily limit per
 * session. The checks are read first for their answers, and made again by the INSERT itself (one
 * conditional statement), so parallel requests can't pass them; when it inserts nothing, the queue
 * is read again to say why.
 */
export async function requestRoute(req: Request, env: Env, who: Who, now = Date.now()): Promise<Response> {
  const no = refuseType(req, 'json');
  if (no) return error(403, no);
  const v = validateRequest(await readJson(req));
  if (!v.ok) return json({ error: v.error, field: v.field, errors: v.errors }, 400);
  const r = v.value;
  let id = trackIdFor(r.artist, r.title);
  const songAt = (at: string) =>
    env.DB.prepare(`SELECT json_extract(detail, '$.artist') AS artist, json_extract(detail, '$.title') AS title, json_extract(detail, '$.chosen') AS chosen, json_extract(entry, '$.unproved') AS unproved, (SELECT json_type(info, '$.notKept') IS NOT NULL FROM tracks WHERE id = songs.track_id) AS notKept FROM songs WHERE id = ?`)
      .bind(at)
      .first<{ artist: string | null; title: string | null; chosen: string | null; unproved: number | null; notKept: number | null }>();
  let existing = await songAt(id);
  // By its names alone one new song comes in many spellings: "Wonderwall - Remastered 2014" is "Wonderwall".
  if (!existing && anySongOn(env) && !r.chordsUrl && !r.tabUrl) {
    Object.assign(r, tidyNames(r));
    const tidied = trackIdFor(r.artist, r.title);
    if (tidied !== id) existing = await songAt((id = tidied));
  }
  const song = existing ?? undefined;
  const change = asksForChange(r);
  if (song && !change) {
    if (!song.unproved || !anySongOn(env) || (who.sid && (await env.DB.prepare(`SELECT 1 FROM jobs WHERE target = ? AND kind = 'request' AND sid = ?`).bind(id, who.sid).first()))) return json({ song: id, existing: true });
    // (Looked for anew, as if it weren't here: the sound it was made from isn't.)
    r.refresh = ['reference', 'recording'];
  }
  const pinned = song ? ((song.chosen ? JSON.parse(song.chosen) : { chords: null, tab: null }) as Pinned) : null;
  const ear = await byEar(env, who, r, id, pinned, { unproved: !!song?.unproved, notKept: !!song?.notKept });
  if (ear instanceof Response) return ear;
  if (ear) r.ear = true;
  // (Names made of signs alone would all be one song.)
  if (!song && ear && !/[\p{L}\p{N}]/u.test(r.title)) return json({ error: NO_LETTERS, field: 'title', errors: [{ field: 'title', error: NO_LETTERS }] }, 400);
  if (!song && anySongOn(env) && (await takenAway(env, [r])).size && !(await isAdmin(env, who))) return json({ error: STAYS_AWAY, field: 'title', errors: [{ field: 'title', error: STAYS_AWAY }] }, 400);
  const alone = song?.notKept && !r.audioUrl && !r.audioUpload && !r.refresh.includes('recording');
  const trouble = ear ? null : alone ? { field: 'audioUrl', error: 'the recording this song was heard in isn’t kept, so nothing can be made of it again · give a recording too' } : siteTrouble(r, pinned);
  if (trouble) return json({ error: trouble.error, field: trouble.field, errors: [{ field: trouble.field, error: trouble.error }] }, 400);
  const { artist, title, ...request } = r;
  const key = requestKey(request);
  const q = await queueNow(env, who.sid, now);
  const anyWay = ear && !change;
  // Their own song still waits, and here is its recording: the same place in the line, with that.
  const waits = ear && request.audioUpload && who.sid ? q.activeRows.find((j) => j.target === id && j.kind === 'request' && j.state === 'queued' && j.sid === who.sid && !!(JSON.parse(j.request ?? '{}') as RequestPart).ear) : undefined;
  const no2 = waits ? null : refusal(q.activeRows, q.mine, id, key, !!song, anyWay);
  if (no2) return no2;
  if (request.audioUpload && !uploadsOn(env)) return json({ error: UPLOADS_OFF, field: 'audioUpload', errors: [{ field: 'audioUpload', error: UPLOADS_OFF }] }, 400);
  if (request.audioUpload && !(await env.DB.prepare('SELECT 1 FROM uploads WHERE token = ? AND gone_at IS NULL').bind(request.audioUpload).first()))
    return json({ error: 'that uploaded file is gone (an upload is kept a day until it is used) · upload it again', field: 'audioUpload', errors: [{ field: 'audioUpload', error: 'that uploaded file is gone' }] }, 400);
  if (waits) {
    // (Unless it was begun meanwhile.)
    const put = await env.DB.prepare(`UPDATE jobs SET request = ?2, request_key = ?3 WHERE id = ?1 AND state = 'queued' RETURNING id`).bind(waits.id, JSON.stringify(request), key).first();
    if (!put) return json({ error: 'the song is being looked for right now · if that fails, give the recording then', job: waits.id }, 409);
    return json({ job: jobView(toJob({ ...waits, request: JSON.stringify(request) }), q.activeRows.map(queueJob), !!song), joined: true }, 202);
  }
  // An existing song keeps its names (the catalog's; the runner reads the recipe's own). The same id either way.
  const names = song?.artist && song?.title ? { artist: song.artist, title: song.title } : { artist, title };
  const job = newJob('request', { id, ...names }, request, now);
  const { request: _r, ...view } = job;
  const put = await env.DB.prepare(
    `INSERT INTO jobs (id, kind, target, state, sid, uid, request, request_key, view, created_at, attempts)
     SELECT ?1, 'request', ?2, 'queued', ?3, ?4, ?5, ?6, ?7, ?8, 0
     WHERE NOT EXISTS (SELECT 1 FROM jobs WHERE kind = 'request' AND target = ?2 AND state IN ('queued', 'running'))
       AND (SELECT count(*) FROM jobs WHERE state = 'queued' AND kind <> 'video') < ?9
       AND (SELECT count(*) FROM jobs WHERE sid = ?3 AND kind = 'request' AND created_at > ?10) < ?11`,
  )
    .bind(job.id, id, who.sid, who.uid, JSON.stringify(request), key, JSON.stringify(view), now, QUEUE_CAP, now - DAY, REQUESTS_PER_DAY)
    .run();
  if (!put.meta.changes) {
    // Another request got in first: say why as the checks above would have.
    const again = await queueNow(env, who.sid, now);
    return refusal(again.activeRows, again.mine, id, key, !!song, anyWay) ?? error(429, `${QUEUE_CAP} songs are already waiting · try again in a few minutes`);
  }
  return json({ job: jobView(job, [...q.activeRows.map(queueJob), job], !!song) }, 202);
}

/** GET /api/songs/jobs/:id; `yours`: this session asked for it, and may give a song by ear its recording while it waits. */
export async function jobRoute(env: Env, id: string, sid: string | null): Promise<Response> {
  const row = await jobRow(env.DB, id);
  if (!row || row.kind !== 'request' || row.dismissed_at != null) return error(404, 'no such request (requests are kept 14 days)');
  const [active, song] = await env.DB.batch([
    env.DB.prepare(`SELECT id, kind, target, state, created_at FROM jobs WHERE ${SONGS_ACTIVE}`),
    env.DB.prepare('SELECT 1 FROM songs WHERE id = ?').bind(row.target),
  ]);
  const view = jobView(toJob(row), (active.results as JobRow[]).map(queueJob), song.results.length > 0);
  return json(sid && row.sid === sid && view.ear ? { ...view, yours: true } : view);
}

/** DELETE /api/songs/jobs/:id: the asking session's finished request (or any, for an admin). */
export async function dismissRoute(env: Env, who: Who, id: string): Promise<Response> {
  const row = await jobRow(env.DB, id);
  if (!row || row.kind !== 'request' || row.dismissed_at != null) return error(404, 'no such request');
  if (!(row.sid && row.sid === who.sid) && !(await isAdmin(env, who))) return error(403, 'only the one who asked for it can dismiss it');
  if (row.state === 'queued' || row.state === 'running') return error(409, 'only a finished request can be dismissed');
  // Hidden, not deleted: it still counts toward the asking session's day (the sweep deletes it after 14 days).
  await env.DB.prepare(`UPDATE jobs SET dismissed_at = ? WHERE id = ? AND state IN ('done', 'failed')`).bind(Date.now(), id).run();
  return json({ ok: true });
}

/** DELETE /api/songs/:id: an admin only; never while a request for it runs. */
export async function removeRoute(env: Env, who: Who, id: string): Promise<Response> {
  if (!(await isAdmin(env, who))) return error(403, 'only an admin can remove a song');
  if (!(await env.DB.prepare('SELECT 1 FROM songs WHERE id = ?').bind(id).first())) return error(404, 'that song isn’t in your songs');
  if (await env.DB.prepare(`SELECT 1 FROM jobs WHERE target = ? AND state IN ('queued', 'running')`).bind(id).first())
    return error(409, 'it’s being worked on · remove it when that ends');
  await removeSong(env, id);
  return json({ ok: true });
}

/**
 * Takes a song away. One that was made by ear alone (it has no chord sheet) goes whole: its recording and the parts of it
 * may be a visitor's file, so they leave the public bucket too, and its id is kept so that nobody asks for it again at once.
 */
export async function removeSong(env: Env, id: string, now = Date.now()): Promise<void> {
  const track = await env.DB.prepare(
    `SELECT t.id, t.audio_key, t.multi_key, json_extract(s.detail, '$.artist') AS artist, json_extract(s.detail, '$.title') AS title FROM songs s JOIN tracks t ON t.id = s.track_id
     WHERE s.id = ?1 AND json_type(s.detail, '$.chosen.chords') IS NOT 'object' AND EXISTS (SELECT 1 FROM plays WHERE song_id = ?1 AND key = 'ear')
       AND NOT EXISTS (SELECT 1 FROM songs o WHERE o.track_id = t.id AND o.id <> ?1)`,
  )
    .bind(id)
    .first<{ id: string; audio_key: string; multi_key: string | null; artist: string | null; title: string | null }>();
  const ids = [...new Set([id, ...(track?.artist && track.title ? idsOf({ artist: track.artist, title: track.title }) : [])])];
  await env.DB.batch([
    ...['DELETE FROM plays WHERE song_id = ?', 'DELETE FROM recipes WHERE song_id = ?', 'DELETE FROM songs WHERE id = ?'].map((q) => env.DB.prepare(q).bind(id)),
    ...(track ? [env.DB.prepare('DELETE FROM tracks WHERE id = ?').bind(track.id), ...ids.map((x) => env.DB.prepare('INSERT INTO removed (song_id, at) VALUES (?, ?) ON CONFLICT (song_id) DO UPDATE SET at = excluded.at').bind(x, now))] : []),
  ]);
  if (track) await env.MEDIA.delete([track.audio_key, track.multi_key].filter((k): k is string => !!k));
}

/** A display name for an uploaded file (server/songs/common.ts's displayName: only ever shown, never a path). */
export function displayName(raw: string | undefined | null): string {
  const s = (raw ?? '')
    .normalize('NFC')
    .split(/[\\/]/)
    .pop()!
    // eslint-disable-next-line no-control-regex
    .replace(/[\u0000-\u001f\u007f"<>|*?]/g, '')
    .trim()
    .slice(0, 120);
  return s || 'uploaded recording';
}

/**
 * POST /api/songs/uploads?name=: the file itself, streamed to the private bucket under an unguessable
 * name. The runner probes it. Its row is taken first, in one statement that also checks the
 * session's day and the space all waiting uploads take, so parallel uploads can't pass the limits.
 */
const UPLOADS_OFF = 'uploading files is switched off for now · paste a youtube or soundcloud link';

export async function uploadRoute(req: Request, env: Env, who: Who, u: URL, now = Date.now()): Promise<Response> {
  if (!uploadsOn(env)) return error(403, UPLOADS_OFF);
  const no = refuseType(req, 'audio');
  if (no) return error(403, no);
  const declared = Number(req.headers.get('content-length'));
  if (!req.headers.get('content-length') || !Number.isFinite(declared)) return error(411, 'the file’s size is missing (Content-Length)');
  if (declared > UPLOAD_MAX) return error(413, `that file is over ${UPLOAD_MAX / 1024 / 1024} MB`);
  if (declared === 0 || !req.body) return error(400, 'the file was empty');
  const token = randomHex(32);
  const name = displayName(u.searchParams.get('name'));
  const type = (req.headers.get('content-type') ?? 'audio/mpeg').split(';')[0].trim().toLowerCase();
  const taken = await env.DB.prepare(
    `INSERT INTO uploads (token, sid, name, bytes, created_at)
     SELECT ?1, ?2, ?3, ?4, ?5
     WHERE (SELECT count(*) FROM uploads WHERE sid = ?2 AND created_at > ?6) < ?7
       AND (SELECT coalesce(sum(bytes), 0) FROM uploads WHERE gone_at IS NULL) + ?4 <= ?8`,
  )
    .bind(token, who.sid, name, declared, now, now - DAY, UPLOADS_PER_DAY, UPLOADS_SPACE)
    .run();
  if (!taken.meta.changes) {
    const n = await env.DB.prepare('SELECT count(*) AS n FROM uploads WHERE sid = ? AND created_at > ?').bind(who.sid, now - DAY).first<{ n: number }>();
    if ((n?.n ?? 0) >= UPLOADS_PER_DAY) return error(429, `that’s ${UPLOADS_PER_DAY} files uploaded from here today · upload again tomorrow`);
    return error(429, 'there’s no room for more uploads right now · try again in a few hours');
  }
  try {
    await env.UPLOADS.put(`uploads/${token}`, req.body, { httpMetadata: { contentType: type }, customMetadata: { name, sid: who.sid ?? '' } });
  } catch (e) {
    await env.DB.prepare('DELETE FROM uploads WHERE token = ?').bind(token).run();
    throw e;
  }
  return json({ upload: token, name, durationSec: null });
}

/** Thrown for a song id that isn't one. */
export function songId(raw: string): string {
  if (!SONG_ID.test(raw)) throw new ApiError(404, 'that song isn’t in the catalog');
  return raw;
}
