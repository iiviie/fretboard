/**
 * /api/runner/*: the runner on your own machine claims jobs, reports progress, and uploads what the
 * pipeline made (the catalog's stored answers and each track's info to D1). Recordings play from their
 * YouTube video, so a runner puts no media on R2 any more; the media route stays for one from before.
 * `Authorization: Bearer RUNNER_TOKEN`.
 */
import { isTrackId } from '../server/trackId';
import type { Env } from './env';
import { ApiError, error, json, readJson } from './http';
import { claim, endJob, jobRow, LEASE_MS, runnerView, type JobRow } from './jobs';

/** Media keys: content-hashed, so a key's bytes never change (served immutable). */
export const MEDIA_KEY = /^(audio\/[a-z0-9-]{1,100}\.[0-9a-f]{16}\.m4a|multi\/[a-z0-9-]{1,100}\.[0-9a-f]{16}\.webm)$/;
export const IMMUTABLE = 'public, max-age=31536000, immutable';
/** Workers take request bodies up to 100 MB (free plan). */
const MEDIA_MAX = 100 * 1024 * 1024;
/** A song's stored answers, all plays included. */
const SONG_MAX = 8 * 1024 * 1024;
const VIEW_MAX = 256 * 1024;
const PLAY_KEY = /^(chords|tab|tab:\d{1,3})$/;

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

export async function runnerApi(req: Request, env: Env, path: string, now = Date.now()): Promise<Response> {
  const m = req.method;

  if (path === '/api/runner/claim' && m === 'POST') {
    const row = await claim(env.DB, now);
    return row ? json({ job: claimed(row) }) : new Response(null, { status: 204 });
  }

  const jm = /^\/api\/runner\/jobs\/([0-9a-f]{16})\/(progress|finish)$/.exec(path);
  if (jm && m === 'POST') {
    const row = await jobRow(env.DB, jm[1]);
    if (!row) return error(404, 'no such job');
    if (row.state !== 'running') return error(409, `that job is ${row.state}, not running`);
    const body = (await readJson(req, VIEW_MAX)) as { view?: unknown; state?: unknown; attempts?: unknown } | null;
    // Only the current claim may report: `attempts` as the claim gave it.
    const attempts = body?.attempts;
    if (typeof attempts !== 'number' || !Number.isInteger(attempts)) return error(400, 'attempts (the claim’s) is needed');
    if (attempts !== row.attempts) return error(409, 'that job was claimed again since');
    if (jm[2] === 'progress') {
      const view = runnerView(row, body?.view, 'running', now);
      const ok = await env.DB.prepare(`UPDATE jobs SET view = ?2, lease_until = ?3 WHERE id = ?1 AND state = 'running' AND attempts = ?4 RETURNING id`)
        .bind(row.id, view, now + LEASE_MS, attempts)
        .first();
      return ok ? json({ ok: true, leaseUntil: now + LEASE_MS }) : error(409, 'that job is no longer this claim’s');
    }
    const state = body?.state;
    if (state !== 'done' && state !== 'failed') return error(400, 'state is done or failed');
    const ok = await endJob(env.DB, row.id, state, runnerView(row, body?.view, state, now), now, attempts);
    return ok ? json({ ok: true }) : error(409, 'that job is no longer this claim’s');
  }

  const um = /^\/api\/runner\/uploads\/([0-9a-f]{64})$/.exec(path);
  if (um && m === 'GET') {
    const obj = await env.UPLOADS.get(`uploads/${um[1]}`);
    if (!obj) return error(404, 'no such upload');
    const h = new Headers({ 'Content-Type': obj.httpMetadata?.contentType ?? 'application/octet-stream', 'Content-Length': String(obj.size) });
    h.set('x-upload-name', encodeURIComponent(obj.customMetadata?.name ?? 'uploaded recording'));
    return new Response(obj.body, { headers: h });
  }
  if (um && m === 'DELETE') {
    // The file goes; its row stays (until the sweep) so it still counts toward the session's day.
    await env.UPLOADS.delete(`uploads/${um[1]}`);
    await env.DB.prepare('UPDATE uploads SET gone_at = ? WHERE token = ? AND gone_at IS NULL').bind(now, um[1]).run();
    return json({ ok: true });
  }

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

  const tm = /^\/api\/runner\/tracks\/([^/]+)$/.exec(path);
  if (tm && m === 'PUT') {
    const id = tm[1];
    if (!isTrackId(id)) return error(400, 'bad track id');
    const b = (await readJson(req, 64 * 1024)) as { info?: unknown; audioKey?: unknown; multiKey?: unknown } | null;
    // Recordings play from their YouTube video, so a track is normally its info alone (audioKey
    // null, multiKey null). Keys are still accepted (a runner from before that change).
    const audioKey = b?.audioKey ?? null;
    const multiKey = b?.multiKey ?? null;
    if (audioKey !== null && (typeof audioKey !== 'string' || !audioKey.startsWith('audio/') || !MEDIA_KEY.test(audioKey) || keyTrack(audioKey) !== id))
      return error(400, 'audioKey must be audio/<this track>.<sha256-16>.m4a or null');
    if (multiKey !== null && (typeof multiKey !== 'string' || !multiKey.startsWith('multi/') || !MEDIA_KEY.test(multiKey) || keyTrack(multiKey) !== id))
      return error(400, 'multiKey must be multi/<this track>.<sha256-16>.webm or null');
    if (multiKey !== null && audioKey === null) return error(400, 'multiKey needs an audioKey');
    const info = storedJson(b?.info, 'info');
    // Never point a track at media that isn't there (nothing to look for when it names none).
    const [a, mu] = await Promise.all([audioKey ? env.MEDIA.head(audioKey) : Promise.resolve(true), multiKey ? env.MEDIA.head(multiKey) : Promise.resolve(true)]);
    if (!a || !mu) return error(409, 'upload the media first (PUT /api/runner/media/<key>)');
    const before = await env.DB.prepare('SELECT audio_key, multi_key FROM tracks WHERE id = ?').bind(id).first<{ audio_key: string | null; multi_key: string | null }>();
    await env.DB.prepare(
      `INSERT INTO tracks (id, info, audio_key, multi_key, updated_at) VALUES (?1, ?2, ?3, ?4, ?5)
       ON CONFLICT (id) DO UPDATE SET info = excluded.info, audio_key = excluded.audio_key, multi_key = excluded.multi_key, updated_at = excluded.updated_at`,
    )
      .bind(id, info, audioKey, multiKey, now)
      .run();
    // Media a track no longer names is removed (keys are per track, so nothing else uses them): a
    // track put again without keys takes its old copies off R2.
    const replaced = [before?.audio_key, before?.multi_key].filter((k): k is string => !!k && k !== audioKey && k !== multiKey);
    if (replaced.length) await env.MEDIA.delete(replaced);
    return json({ ok: true });
  }

  const sm = /^\/api\/runner\/songs\/([^/]+)$/.exec(path);
  if (sm && m === 'PUT') {
    const id = sm[1];
    if (!isTrackId(id)) return error(400, 'bad song id');
    const b = (await readJson(req, SONG_MAX)) as { entry?: unknown; detail?: unknown; trackId?: unknown; plays?: unknown } | null;
    const entry = storedJson(b?.entry, 'entry');
    const detail = storedJson(b?.detail, 'detail');
    const trackId = b?.trackId ?? null;
    if (trackId !== null && (typeof trackId !== 'string' || !isTrackId(trackId))) return error(400, 'trackId must be a track id or null');
    const plays = b?.plays ?? {};
    if (!plays || typeof plays !== 'object' || Array.isArray(plays)) return error(400, 'plays must be an object of { key: play }');
    const rows: [string, string][] = [];
    for (const [k, v] of Object.entries(plays as Record<string, unknown>)) {
      if (!PLAY_KEY.test(k)) return error(400, `play keys are chords, tab or tab:<part> (not ${k.slice(0, 20)})`);
      const body = storedJson(v, `plays.${k}`);
      if (/"preparing"\s*:/.test(body)) return error(400, `plays.${k} is still preparing: upload a finished answer`);
      rows.push([k, body]);
    }
    await env.DB.batch([
      env.DB.prepare('DELETE FROM plays WHERE song_id = ?').bind(id),
      ...rows.map(([k, body]) => env.DB.prepare('INSERT INTO plays (song_id, key, body) VALUES (?, ?, ?)').bind(id, k, body)),
      env.DB.prepare(
        `INSERT INTO songs (id, entry, detail, track_id, updated_at) VALUES (?1, ?2, ?3, ?4, ?5)
         ON CONFLICT (id) DO UPDATE SET entry = excluded.entry, detail = excluded.detail, track_id = excluded.track_id, updated_at = excluded.updated_at`,
      ).bind(id, entry, detail, trackId, now),
    ]);
    return json({ ok: true, plays: rows.length });
  }
  if (sm && m === 'DELETE') {
    await env.DB.batch([env.DB.prepare('DELETE FROM plays WHERE song_id = ?').bind(sm[1]), env.DB.prepare('DELETE FROM songs WHERE id = ?').bind(sm[1])]);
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
