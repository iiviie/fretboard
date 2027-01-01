/**
 * /api/runner/*: a runner (a container started for one job, or your own machine) claims jobs,
 * reports progress, uploads what the pipeline made (media to R2, the catalog's stored answers and
 * the song's recipe and report to D1), and reads back what an earlier job for the song left.
 * `Authorization: Bearer RUNNER_TOKEN`.
 * A video's reader speaks the same API (docs/video-tabs.md), in a container with a pass of its own
 * that opens only the routes a video needs, for the videos it claimed.
 */
import { sitesNow } from '../server/sources';
import { isTrackId } from '../server/trackId';
import { readEar, type Ear } from '../src/lib/ear';
import type { LyricSyncInfo } from '../src/lib/songs';
import type { Env } from './env';
import type { Runner } from './guard';
import { ApiError, error, json, jsonText, readJson } from './http';
import { claim, endJob, jobRow, LEASE_MS, releaseJob, runnerView, SONG_KINDS, type JobRow, type Kind } from './jobs';
import { TAB_MAX } from './videoTab';
import { fileKey, finishVideo, giveUpVideo, isReadersVideo, mayRead, readTooLong } from './videos';

/** Media keys: content-hashed, so a key's bytes never change (served immutable). */
export const MEDIA_KEY = /^(audio\/[a-z0-9-]{1,100}\.[0-9a-f]{16}\.m4a|multi\/[a-z0-9-]{1,100}\.[0-9a-f]{16}\.webm)$/;
export const IMMUTABLE = 'public, max-age=31536000, immutable';
/** Workers take request bodies up to 100 MB (free plan). */
const MEDIA_MAX = 100 * 1024 * 1024;
/** A song's stored answers, all plays included. */
const SONG_MAX = 8 * 1024 * 1024;
const VIEW_MAX = 256 * 1024;
/** A song's chords by ear: 10 to 30 KB. */
const EAR_MAX = 512 * 1024;
/** chords, the song's own tab and its parts, and each other tab it keeps with its parts (playKey in songs.ts asks for these). */
const PLAY_KEY = /^(chords|tab(@(songsterr|flat):[A-Za-z0-9_-]{1,64})?(:\d{1,3})?)$/;

/**
 * What this API can do: a runner asks before its first claim and doesn't start on an older one
 * (server/cloud/client.ts). 2: give a job back, read a song and its recipe, a track and media.
 */
export const RUNNER_API = 3;

export const mediaType = (key: string) => (key.endsWith('.m4a') ? 'audio/mp4' : 'audio/webm');

/** The track a media key belongs to. */
export const keyTrack = (key: string) => key.slice(key.indexOf('/') + 1).replace(/\.[0-9a-f]{16}\.(m4a|webm)$/, '');

function claimed(r: JobRow) {
  const view = JSON.parse(r.view) as { artist?: string; title?: string };
  return {
    id: r.id,
    kind: r.kind,
    target: r.target,
    artist: view.artist ?? null,
    title: view.title ?? null,
    request: r.request ? JSON.parse(r.request) : null,
    view,
    attempts: r.attempts,
    leaseUntil: r.lease_until,
  };
}

interface TrackKeys {
  id: string;
  info: string;
  audio_key: string;
  multi_key: string | null;
}
/** A track as JSON text (its info is stored text and stays it). */
const trackText = (t: TrackKeys | null | undefined) =>
  t ? `{"id":${JSON.stringify(t.id)},"info":${t.info},"audioKey":${JSON.stringify(t.audio_key)},"multiKey":${JSON.stringify(t.multi_key)}}` : 'null';

/** A stored answer: JSON text as it is (validated as an object), or an object written as text. */
function storedJson(v: unknown, what: string): string {
  if (typeof v === 'string') {
    const t = v.trim();
    if (!t.startsWith('{') || !t.endsWith('}')) throw new ApiError(400, `${what} must be a JSON object`);
    return t;
  }
  if (!v || typeof v !== 'object' || Array.isArray(v)) throw new ApiError(400, `${what} must be a JSON object`);
  return JSON.stringify(v);
}

/** When a write may happen: SQL that every statement of it carries, with its values, and what to say when it may not. */
interface While {
  sql: string;
  args: unknown[];
  why: string;
}

/**
 * A song or a track is written for the claim it was made under (`claim`): a runner that slept past its
 * lease must not put its result over the next one's. By hand (`unlessBuiltAfter`), it isn't put over a song
 * that was built later. Asked by the write itself, so nothing comes in between. With neither (an
 * older runner, `publish --force`): always.
 */
function whileOurs(b: Record<string, unknown> | null, song: string): While {
  if (b?.claim !== undefined) {
    const c = b.claim as { id?: unknown; attempts?: unknown } | null;
    if (typeof c?.id !== 'string' || !Number.isInteger(c.attempts)) throw new ApiError(400, 'claim is { id, attempts }');
    return { sql: `EXISTS (SELECT 1 FROM jobs WHERE id = ? AND state = 'running' AND attempts = ?)`, args: [c.id, c.attempts], why: 'that job is no longer this claim’s' };
  }
  if (typeof b?.unlessBuiltAfter === 'string')
    return { sql: `NOT EXISTS (SELECT 1 FROM songs WHERE id = ? AND json_extract(detail, '$.builtAt') > ?)`, args: [song, b.unlessBuiltAfter], why: 'the one online was built later' };
  return { sql: '1', args: [], why: '' };
}

interface TrackIn {
  id: string;
  info: string;
  audioKey: string;
  multiKey: string | null;
}

/** A track as the runner sends it: keys of its own, and never media that isn't there. */
async function trackIn(env: Env, id: string, v: unknown): Promise<TrackIn> {
  const b = (v && typeof v === 'object' ? v : {}) as Record<string, unknown>;
  const audioKey = b.audioKey;
  const multiKey = b.multiKey ?? null;
  if (typeof audioKey !== 'string' || !audioKey.startsWith('audio/') || !MEDIA_KEY.test(audioKey) || keyTrack(audioKey) !== id) throw new ApiError(400, 'audioKey must be audio/<this track>.<sha256-16>.m4a');
  if (multiKey !== null && (typeof multiKey !== 'string' || !multiKey.startsWith('multi/') || !MEDIA_KEY.test(multiKey) || keyTrack(multiKey) !== id))
    throw new ApiError(400, 'multiKey must be multi/<this track>.<sha256-16>.webm or null');
  const info = storedJson(b.info, 'info');
  // A visitor's own sound isn't kept (server/cloud/publish.ts soundOf): its key only names what was heard.
  const notKept = !!(JSON.parse(info) as { notKept?: unknown } | null)?.notKept;
  if (notKept && multiKey !== null) throw new ApiError(400, 'a recording that isn’t kept has no parts');
  const [a, mu] = await Promise.all([notKept ? true : env.MEDIA.head(audioKey), multiKey ? env.MEDIA.head(multiKey) : Promise.resolve(true)]);
  if (!a || !mu) throw new ApiError(409, 'upload the media first (PUT /api/runner/media/<key>)');
  return { id, info, audioKey, multiKey };
}

/** The statements that store a track, for a batch: the first answers with the keys it had. */
const putTrack = (env: Env, t: TrackIn, ours: While, now: number) => [
  env.DB.prepare('SELECT audio_key, multi_key FROM tracks WHERE id = ?').bind(t.id),
  env.DB.prepare(
    `INSERT INTO tracks (id, info, audio_key, multi_key, updated_at) SELECT ?, ?, ?, ?, ? WHERE ${ours.sql}
     ON CONFLICT (id) DO UPDATE SET info = excluded.info, audio_key = excluded.audio_key, multi_key = excluded.multi_key, updated_at = excluded.updated_at
     RETURNING id`,
  ).bind(t.id, t.info, t.audioKey, t.multiKey, now, ...ours.args),
];

/** Once a track is stored, the media it no longer names is removed (keys are per track, so nothing else uses them). */
async function dropReplaced(env: Env, had: unknown, t: TrackIn) {
  const before = had as { audio_key: string | null; multi_key: string | null } | undefined;
  const replaced = [before?.audio_key, before?.multi_key].filter((k): k is string => !!k && k !== t.audioKey && k !== t.multiKey);
  if (replaced.length) await env.MEDIA.delete(replaced);
}

/** `?kinds=video` or `?kinds=request,stems`; without it songs only, so a runner from before videos never gets one. */
function kindsOf(raw: string | null): Kind[] {
  if (!raw) return SONG_KINDS;
  const kinds = [...new Set(raw.split(','))];
  if (!kinds.every((k) => k === 'request' || k === 'stems' || k === 'video')) throw new ApiError(400, 'kinds are request, stems and video');
  return kinds as Kind[];
}

/**
 * `sites=1`: this runner asks only the sites it is told it may (`sites`, below and in `version`). One that
 * doesn't say so is from before that, and would ask every site for a song's sheet and tab: it gets no requests.
 * `ear=1`: it can make a song by ear alone (`request.ear`); one that doesn't say so gets none of those.
 */
async function claimRoute(env: Env, by: Runner, q: URLSearchParams, now: number): Promise<Response> {
  const none = new Response(null, { status: 204 });
  // A container reads videos and nothing else, whatever it asks for.
  if (by.reader !== null && !(await mayRead(env, by, now))) return none;
  const run = q.get('run');
  if (run !== null && !/^[\w-]{1,64}$/.test(run)) return error(400, 'run is the name a container was given');
  const kinds = by.reader === null ? kindsOf(q.get('kinds')).filter((k) => k !== 'request' || q.get('sites') === '1') : (['video'] satisfies Kind[]);
  if (!kinds.length) return none;
  const row = await claim(
    env.DB,
    now,
    kinds,
    async (r, view) => (r.kind === 'video' ? giveUpVideo(env, now)(r, view) : endJob(env.DB, r.id, 'failed', view, now, r.attempts)),
    run,
    q.get('ear') === '1',
  );
  if (!row) return none;
  if (row.kind === 'video') await env.DB.prepare('UPDATE videos SET reader = ? WHERE job = ?').bind(by.reader, row.id).run();
  return json({ job: claimed(row), sites: sitesNow() });
}

/** An upload in the private bucket: audio under uploads/, a video under videos/ (a container only its own). */
async function uploadKeys(env: Env, by: Runner, token: string): Promise<string[]> {
  const video = await isReadersVideo(env, by, 'token', token);
  if (by.reader !== null) return video ? [fileKey(token)] : [];
  return [video ? fileKey(token) : `uploads/${token}`];
}

/**
 * A song's chords by ear (src/lib/ear.ts), one row of `plays` and nothing else of the song: read, put there, or
 * taken back. They go to a song that is there, has a page for its chords (or no page but this one), and plays the recording they were heard on.
 */
async function earRoute(req: Request, env: Env, id: string): Promise<Response> {
  const online = await env.DB.prepare(
    `SELECT t.audio_key AS audio, EXISTS (SELECT 1 FROM plays WHERE song_id = s.id AND key = 'chords') AS chords, json_array_length(s.entry, '$.views') = 0 AS bare, (SELECT body FROM plays WHERE song_id = s.id AND key = 'ear') AS ear
     FROM songs s LEFT JOIN tracks t ON t.id = s.track_id WHERE s.id = ?`,
  )
    .bind(id)
    .first<{ audio: string | null; chords: number; bare: number | null; ear: string | null }>();
  if (!online) return error(404, 'no such song');
  if (req.method === 'GET') return jsonText(`{"audio":${JSON.stringify(online.audio)},"chords":${!!online.chords},"ear":${online.ear ?? 'null'}}`);
  if (req.method === 'DELETE') {
    const { meta } = await env.DB.prepare(`DELETE FROM plays WHERE song_id = ? AND key = 'ear'`).bind(id).run();
    return json({ ok: true, had: meta.changes > 0 });
  }
  if (req.method !== 'PUT') return error(404, 'Not found');
  let ear: Ear;
  const body = await readJson(req, EAR_MAX);
  try {
    // What is stored is what was read: nothing else that came along.
    ear = readEar(body);
  } catch (e) {
    return error(400, (e as Error).message);
  }
  if (!online.chords && !online.bare) return error(409, 'that song has no page for its chords');
  const put = await env.DB.prepare(
    `INSERT INTO plays (song_id, key, body) SELECT s.id, 'ear', ?2 FROM songs s JOIN tracks t ON t.id = s.track_id WHERE s.id = ?1 AND t.audio_key = ?3
     ON CONFLICT (song_id, key) DO UPDATE SET body = excluded.body RETURNING song_id`,
  )
    .bind(id, JSON.stringify(ear), ear.audio)
    .first();
  return put ? json({ ok: true }) : error(412, 'that song plays another recording than the one these were heard on');
}

/** What was measured of a song's words (server/pipeline/lyricsAlign.ts): only a certain place, field by field, or an error in words. */
export function readPlaced(v: unknown): { audio: string; lyricSync: LyricSyncInfo } {
  const o = (v ?? {}) as { audio?: unknown; lyricSync?: Record<string, unknown> };
  const l = o.lyricSync ?? {};
  const w = (l.words ?? {}) as Record<string, unknown>;
  const bad = (what: string): never => {
    throw new Error(`this isn’t where a song’s words belong: ${what}`);
  };
  const num = (x: unknown, what: string, min: number, max: number) => (typeof x === 'number' && x >= min && x <= max ? x : bad(what));
  return {
    audio: typeof o.audio === 'string' && MEDIA_KEY.test(o.audio) && o.audio.startsWith('audio/') ? o.audio : bad('the recording isn’t named'),
    lyricSync: {
      status: l.status === 'matched' || l.status === 'cover-aligned' ? l.status : bad('it isn’t certain'),
      offsetSec: num(l.offsetSec, 'the shift', -30, 30),
      scale: num(l.scale, 'the tempo', 0.8, 1.25),
      overlap: num(l.overlap, 'the overlap', 0, 1),
      lift: num(l.lift, 'the lift', -1, 1),
      vocalDuty: num(l.vocalDuty, 'how much is sung', 0, 1),
      note: typeof l.note === 'string' && l.note.length <= 200 ? l.note : bad('the note'),
      words: { lines: num(w.lines, 'how many lines', 1, 5000), first: num(w.first, 'when the first begins', 0, 7200) },
    },
  };
}

/**
 * Where a song's words belong on its recording, put into its tabs' stored answers or taken out of them, and nothing else
 * of the song: for songs whose tab can't be read again, so that they can't be published anew.
 */
async function wordsRoute(req: Request, env: Env, id: string): Promise<Response> {
  if (req.method !== 'PUT' && req.method !== 'DELETE') return error(404, 'Not found');
  const online = await env.DB.prepare('SELECT t.audio_key AS audio FROM songs s LEFT JOIN tracks t ON t.id = s.track_id WHERE s.id = ?').bind(id).first<{ audio: string | null }>();
  if (!online) return error(404, 'no such song');
  if (req.method === 'DELETE') {
    const { meta } = await env.DB.prepare(`UPDATE plays SET body = json_remove(body, '$.lyricSync') WHERE song_id = ? AND key LIKE 'tab%' AND json_type(body, '$.lyricSync') IS NOT NULL`).bind(id).run();
    return json({ ok: true, plays: meta.changes });
  }
  const body = await readJson(req, 16 * 1024);
  let placed: ReturnType<typeof readPlaced>;
  try {
    placed = readPlaced(body);
  } catch (e) {
    return error(400, (e as Error).message);
  }
  if (online.audio !== placed.audio) return error(412, 'that song plays another recording than the one this was measured on');
  const { meta } = await env.DB.prepare(
    `UPDATE plays SET body = json_set(body, '$.lyricSync', json(?2)) WHERE song_id = ?1 AND key LIKE 'tab%'
     AND EXISTS (SELECT 1 FROM songs s JOIN tracks t ON t.id = s.track_id WHERE s.id = ?1 AND t.audio_key = ?3)`,
  )
    .bind(id, JSON.stringify(placed.lyricSync), placed.audio)
    .run();
  return json({ ok: true, plays: meta.changes });
}

export async function runnerApi(req: Request, env: Env, path: string, by: Runner, now = Date.now()): Promise<Response> {
  const m = req.method;

  if (path === '/api/runner/version' && m === 'GET') {
    // And the database: a Worker deployed before its migration would fail in the middle of a job.
    try {
      await env.DB.batch(['SELECT released, run FROM jobs LIMIT 1', 'SELECT song_id FROM recipes LIMIT 1'].map((q) => env.DB.prepare(q)));
    } catch {
      return error(503, 'the database is older than the site · npm run cf:migrate');
    }
    return json({ api: RUNNER_API, sites: sitesNow(), ear: true });
  }

  if (path === '/api/runner/claim' && m === 'POST') return claimRoute(env, by, new URL(req.url).searchParams, now);

  const jm = /^\/api\/runner\/jobs\/([0-9a-f]{16})\/(progress|finish|release)$/.exec(path);
  if (jm && m === 'POST') {
    const row = await jobRow(env.DB, jm[1]);
    if (!row || (by.reader !== null && !(await isReadersVideo(env, by, 'job', row.id)))) return error(404, 'no such job');
    const video = row.kind === 'video';
    if (row.state !== 'running') return error(409, `that job is ${row.state}, not running`);
    const body = (await readJson(req, video && jm[2] === 'finish' ? TAB_MAX + VIEW_MAX : VIEW_MAX)) as { view?: unknown; state?: unknown; attempts?: unknown; tried?: unknown; tab?: unknown; cost?: unknown } | null;
    // Only the current claim may report: `attempts` as the claim gave it.
    const attempts = body?.attempts;
    if (typeof attempts !== 'number' || !Number.isInteger(attempts)) return error(400, 'attempts (the claim’s) is needed');
    if (attempts !== row.attempts) return error(409, 'that job was claimed again since');
    if (jm[2] === 'progress') {
      if (video && (await readTooLong(env, row, now))) return error(409, 'that video took too long: its job is over');
      const view = runnerView(row, body?.view, 'running', now);
      const ok = await env.DB.prepare(`UPDATE jobs SET view = ?2, lease_until = ?3 WHERE id = ?1 AND state = 'running' AND attempts = ?4 RETURNING id`)
        .bind(row.id, view, now + LEASE_MS, attempts)
        .first();
      return ok ? json({ ok: true, leaseUntil: now + LEASE_MS }) : error(409, 'that job is no longer this claim’s');
    }
    if (jm[2] === 'release' && video) return error(400, 'a song’s job can be given back, a video’s can’t');
    if (jm[2] === 'release') return (await releaseJob(env.DB, row, attempts, body?.tried === true)) ? json({ ok: true }) : error(409, 'that job is no longer this claim’s');
    const state = body?.state;
    if (state !== 'done' && state !== 'failed') return error(400, 'state is done or failed');
    if (video) return finishVideo(env, row, body!, now);
    const ok = await endJob(env.DB, row.id, state, runnerView(row, body?.view, state, now), now, attempts);
    return ok ? json({ ok: true }) : error(409, 'that job is no longer this claim’s');
  }

  const um = /^\/api\/runner\/uploads\/([0-9a-f]{64})$/.exec(path);
  if (um && m === 'GET') {
    const [key] = await uploadKeys(env, by, um[1]);
    const obj = key ? await env.UPLOADS.get(key) : null;
    if (!obj) return error(404, 'no such upload');
    const h = new Headers({ 'Content-Type': obj.httpMetadata?.contentType ?? 'application/octet-stream', 'Content-Length': String(obj.size) });
    h.set('x-upload-name', encodeURIComponent(obj.customMetadata?.name ?? 'uploaded recording'));
    return new Response(obj.body, { headers: h });
  }
  if (um && m === 'DELETE') {
    // The file goes; its row stays (until the sweep) so it still counts toward the session's day.
    // (A video keeps its place in the queue until its job ends, which removes the file anyway.)
    await env.UPLOADS.delete(await uploadKeys(env, by, um[1]));
    await env.DB.prepare('UPDATE uploads SET gone_at = ? WHERE token = ? AND gone_at IS NULL').bind(now, um[1]).run();
    return json({ ok: true });
  }

  // From here on it is the catalog: the runner's own, never a container's that opens strangers' files.
  if (by.reader !== null) return error(403, 'a video’s reader can’t do that');

  if (path.startsWith('/api/runner/media/') && m === 'PUT') {
    const key = path.slice('/api/runner/media/'.length);
    if (!MEDIA_KEY.test(key)) return error(400, 'media keys are audio/<track>.<sha256-16>.m4a or multi/<track>.<sha256-16>.webm');
    const len = Number(req.headers.get('content-length'));
    if (!req.headers.get('content-length') || !Number.isFinite(len) || len <= 0) return error(411, 'Content-Length is needed');
    if (len > MEDIA_MAX) return error(413, 'that file is too large');
    if (!req.body) return error(400, 'no body');
    await env.MEDIA.put(key, req.body, { httpMetadata: { contentType: mediaType(key), cacheControl: IMMUTABLE } });
    return json({ ok: true, key });
  }

  if (path.startsWith('/api/runner/media/') && m === 'GET') {
    const key = path.slice('/api/runner/media/'.length);
    if (!MEDIA_KEY.test(key)) return error(400, 'media keys are audio/<track>.<sha256-16>.m4a or multi/<track>.<sha256-16>.webm');
    const obj = await env.MEDIA.get(key);
    if (!obj) return error(404, 'no such media');
    return new Response(obj.body, { headers: { 'Content-Type': mediaType(key), 'Content-Length': String(obj.size) } });
  }

  const tm = /^\/api\/runner\/tracks\/([^/]+)$/.exec(path);
  if (tm && m === 'GET') {
    const t = await env.DB.prepare('SELECT id, info, audio_key, multi_key FROM tracks WHERE id = ?').bind(tm[1]).first<TrackKeys>();
    return t ? jsonText(`{"track":${trackText(t)}}`) : error(404, 'no such track');
  }
  if (tm && m === 'PUT') {
    const id = tm[1];
    if (!isTrackId(id)) return error(400, 'bad track id');
    const b = (await readJson(req, 64 * 1024)) as Record<string, unknown> | null;
    const ours = whileOurs(b, id);
    const t = await trackIn(env, id, b);
    const [had, put] = await env.DB.batch(putTrack(env, t, ours, now));
    if (!put.results.length) return error(412, ours.why);
    await dropReplaced(env, had.results[0], t);
    return json({ ok: true });
  }

  const em = /^\/api\/runner\/songs\/([^/]+)\/ear$/.exec(path);
  if (em) return earRoute(req, env, em[1]);

  const wm = /^\/api\/runner\/songs\/([^/]+)\/words$/.exec(path);
  if (wm) return wordsRoute(req, env, wm[1]);

  const sm = /^\/api\/runner\/songs\/([^/]+)$/.exec(path);
  if (sm && m === 'GET') {
    const [song, kept, track] = await env.DB.batch([
      env.DB.prepare(`SELECT id, updated_at, json_extract(detail, '$.builtAt') AS built_at FROM songs WHERE id = ?`).bind(sm[1]),
      // Only those of this very result: an older site stores a song and leaves the recipe of the one before it.
      env.DB.prepare('SELECT r.recipe, r.report FROM recipes r JOIN songs s ON s.id = r.song_id WHERE r.song_id = ? AND r.updated_at >= s.updated_at').bind(sm[1]),
      env.DB.prepare('SELECT t.id, t.info, t.audio_key, t.multi_key FROM tracks t JOIN songs s ON s.track_id = t.id WHERE s.id = ?').bind(sm[1]),
    ]);
    const s = song.results[0] as { id: string; updated_at: number; built_at: string | null } | undefined;
    if (!s) return error(404, 'no such song');
    const k = kept.results[0] as { recipe: string; report: string } | undefined;
    return jsonText(`{"id":${JSON.stringify(s.id)},"updatedAt":${s.updated_at},"builtAt":${JSON.stringify(s.built_at)},"recipe":${k?.recipe ?? 'null'},"report":${k?.report ?? 'null'},"track":${trackText(track.results[0] as TrackKeys | undefined)}}`);
  }
  if (sm && m === 'PUT') {
    const id = sm[1];
    if (!isTrackId(id)) return error(400, 'bad song id');
    const b = (await readJson(req, SONG_MAX)) as Record<string, unknown> | null;
    const entry = storedJson(b?.entry, 'entry');
    const detail = storedJson(b?.detail, 'detail');
    const trackId = b?.trackId ?? null;
    if (trackId !== null && (typeof trackId !== 'string' || !isTrackId(trackId))) return error(400, 'trackId must be a track id or null');
    const plays = b?.plays ?? {};
    if (!plays || typeof plays !== 'object' || Array.isArray(plays)) return error(400, 'plays must be an object of { key: play }');
    const rows: [string, string][] = [];
    for (const [k, v] of Object.entries(plays as Record<string, unknown>)) {
      if (!PLAY_KEY.test(k)) return error(400, `play keys are chords, tab[:<part>] or tab@<tab>[:<part>] (not ${k.slice(0, 20)})`);
      const body = storedJson(v, `plays.${k}`);
      if (/"preparing"\s*:/.test(body)) return error(400, `plays.${k} is still preparing: upload a finished answer`);
      rows.push([k, body]);
    }
    if ((b?.recipe == null) !== (b?.report == null)) return error(400, 'recipe and report go together');
    // A song made by ear alone comes with its chords, all or nothing: without them it would have no page.
    let ear: Ear | null = null;
    if (b?.ear != null) {
      try {
        ear = readEar(b.ear);
      } catch (e) {
        return error(400, (e as Error).message);
      }
      if (trackId === null || b.track == null) return error(400, 'ear goes with the track it was heard on');
    }
    const kept = b?.recipe == null ? null : { recipe: storedJson(b.recipe, 'recipe'), report: storedJson(b.report, 'report') };
    const ours = whileOurs(b, id);
    // Its track goes with it, all or nothing: never one recording under the times of another.
    const track = trackId !== null && b?.track != null ? await trackIn(env, trackId, b.track) : null;
    if (ear && ear.audio !== track?.audioKey) return error(412, 'these were heard on another recording than the one sent with them');
    const done = await env.DB.batch([
      ...(track ? putTrack(env, track, ours, now) : []),
      // (Chords by ear that don't come along stay while the recording they were heard on does.)
      env.DB.prepare(`DELETE FROM plays WHERE song_id = ? AND (key <> 'ear' OR json_extract(body, '$.audio') <> ?) AND ${ours.sql}`).bind(id, ear ? null : (track?.audioKey ?? null), ...ours.args),
      ...(ear ? [env.DB.prepare(`DELETE FROM plays WHERE song_id = ? AND key = 'ear' AND ${ours.sql}`).bind(id, ...ours.args), env.DB.prepare(`INSERT INTO plays (song_id, key, body) SELECT ?, 'ear', ? WHERE ${ours.sql}`).bind(id, JSON.stringify(ear), ...ours.args)] : []),
      ...rows.map(([k, body]) => env.DB.prepare(`INSERT INTO plays (song_id, key, body) SELECT ?, ?, ? WHERE ${ours.sql}`).bind(id, k, body, ...ours.args)),
      // What the next job for the song starts from. A runner that doesn't send them leaves none:
      // older ones would describe another result than the plays just stored.
      env.DB.prepare(`DELETE FROM recipes WHERE song_id = ? AND ${ours.sql}`).bind(id, ...ours.args),
      ...(kept ? [env.DB.prepare(`INSERT INTO recipes (song_id, recipe, report, updated_at) SELECT ?, ?, ?, ? WHERE ${ours.sql}`).bind(id, kept.recipe, kept.report, now, ...ours.args)] : []),
      // Last: the statements before it ask about the song that was there.
      env.DB.prepare(
        `INSERT INTO songs (id, entry, detail, track_id, updated_at) SELECT ?, ?, ?, ?, ? WHERE ${ours.sql}
         ON CONFLICT (id) DO UPDATE SET entry = excluded.entry, detail = excluded.detail, track_id = excluded.track_id, updated_at = excluded.updated_at
         RETURNING id`,
      ).bind(id, entry, detail, trackId, now, ...ours.args),
    ]);
    if (!done.at(-1)!.results.length) return error(412, ours.why);
    if (track) await dropReplaced(env, done[0].results[0], track);
    return json({ ok: true, plays: rows.length });
  }
  if (sm && m === 'DELETE') {
    await env.DB.batch(['DELETE FROM plays WHERE song_id = ?', 'DELETE FROM recipes WHERE song_id = ?', 'DELETE FROM songs WHERE id = ?'].map((q) => env.DB.prepare(q).bind(sm[1])));
    return json({ ok: true });
  }

  if (path === '/api/runner/state' && m === 'GET') {
    const [songs, tracks] = await env.DB.batch([
      env.DB.prepare('SELECT id, updated_at AS updatedAt FROM songs ORDER BY id'),
      env.DB.prepare('SELECT id, audio_key AS audioKey, multi_key AS multiKey FROM tracks ORDER BY id'),
    ]);
    return json({ songs: songs.results, tracks: tracks.results });
  }

  return error(404, 'Not found');
}
