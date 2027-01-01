/**
 * Audio on Cloudflare: the media itself is on R2's public domain (MEDIA_BASE), so these routes only
 * point there, say how a split for the mixer is going, and queue one.
 */
import { STEMS } from '../src/lib/stems';
import { newJobId, QUEUE_CAP, waiting } from '../server/songs/jobState';
import { isTrackId } from '../server/trackId';
import type { Env } from './env';
import { error, json } from './http';
import { queueJob, SONGS_ACTIVE, type JobRow, type StemsView } from './jobs';
import { mediaUrl } from './songs';

/** Splits one session may ask for in a day: each keeps a machine at work for half an hour, and is paid for. */
export const SPLITS_PER_DAY = 5;
/** Splits of one track that may fail in a day: asked for again, it would most likely fail again. */
export const SPLIT_FAILURES = 2;
const DAY = 24 * 3600_000;

/** GET /api/audio/:track[/multi] → the media URL (for links made before media moved to R2). */
export async function audioRoute(env: Env, rest: string): Promise<Response> {
  const [id, stem, more] = rest.split('/');
  if (!isTrackId(id ?? '') || more !== undefined || (stem !== undefined && stem !== 'multi')) return error(404, 'Unknown track');
  const t = await env.DB.prepare(`SELECT audio_key, multi_key FROM tracks WHERE id = ? AND json_type(info, '$.notKept') IS NULL`).bind(id).first<{ audio_key: string; multi_key: string | null }>();
  const key = t && (stem === 'multi' ? t.multi_key : t.audio_key);
  if (!key) return error(404, stem === 'multi' ? 'the stems aren’t split yet' : 'Unknown track');
  return new Response(null, { status: 302, headers: { Location: mediaUrl(env, key), 'Cache-Control': 'no-store' } });
}

type StemState = 'none' | 'running' | 'ready' | 'error';

/** The mixer's status for a track: ready once the runner uploaded its split, else its stems job's. */
export function stemStatusOf(multiKey: string | null, job: { state: JobRow['state']; view: string } | null, multiSrc: string | null = null) {
  const stems = [...STEMS];
  if (multiKey) return { state: 'ready' as StemState, progress: 1, stems, multiSrc };
  if (!job || job.state === 'done') return { state: 'none' as StemState, progress: 0, stems };
  const v = JSON.parse(job.view) as Partial<StemsView>;
  if (job.state === 'failed') return { state: 'error' as StemState, progress: 0, stems, ...(v.error ? { error: v.error } : {}) };
  const p = Number(v.progress);
  return { state: 'running' as StemState, progress: Number.isFinite(p) ? Math.max(0, Math.min(0.99, p)) : 0, stems };
}

async function status(env: Env, id: string) {
  const [track, job] = await env.DB.batch([
    env.DB.prepare('SELECT info, multi_key FROM tracks WHERE id = ?').bind(id),
    // (Of two in the same millisecond the later row: ids are random.)
    env.DB.prepare(`SELECT state, view FROM jobs WHERE kind = 'stems' AND target = ? ORDER BY created_at DESC, rowid DESC LIMIT 1`).bind(id),
  ]);
  const t = track.results[0] as { info: string; multi_key: string | null } | undefined;
  const multi = t?.multi_key ?? null;
  return { track: t ?? null, kept: !t || !(JSON.parse(t.info) as { notKept?: unknown }).notKept, status: stemStatusOf(multi, (job.results[0] as { state: JobRow['state']; view: string }) ?? null, multi ? mediaUrl(env, multi) : null) };
}

/** GET /api/stems/:track */
export async function stemsGet(env: Env, id: string): Promise<Response> {
  if (!isTrackId(id)) return error(400, 'Bad track');
  const s = await status(env, id);
  if (!s.track) return error(404, 'Unknown track');
  return json(s.kept ? s.status : { ...s.status, never: true });
}

/** POST /api/stems/:track: queues a split (once; one that failed is queued again, SPLIT_FAILURES times a day). */
export async function stemsPost(env: Env, id: string, sid: string | null, uid: string | null, now = Date.now()): Promise<Response> {
  if (!isTrackId(id)) return error(400, 'Bad track');
  const s = await status(env, id);
  if (!s.track) return error(404, 'Unknown track');
  if (!s.kept) return error(409, 'this recording isn’t kept here, so it can’t be split');
  if (s.status.state === 'ready' || s.status.state === 'running') return json(s.status);
  const active = (await env.DB.prepare(`SELECT id, kind, target, state, created_at FROM jobs WHERE ${SONGS_ACTIVE}`).all<JobRow>()).results;
  if (waiting(active.map(queueJob)) >= QUEUE_CAP) return error(429, `${QUEUE_CAP} songs are already waiting · try again in a few minutes`);
  const today = await env.DB.prepare(`SELECT count(CASE WHEN sid = ?1 THEN 1 END) AS mine, count(CASE WHEN target = ?2 AND state = 'failed' THEN 1 END) AS failed FROM jobs WHERE kind = 'stems' AND created_at > ?3`)
    .bind(sid, id, now - DAY)
    .first<{ mine: number; failed: number }>();
  if ((today?.failed ?? 0) >= SPLIT_FAILURES) return error(429, 'splitting this recording failed twice today · try again tomorrow');
  if ((today?.mine ?? 0) >= SPLITS_PER_DAY) return error(429, `that’s ${SPLITS_PER_DAY} recordings split from here today · ask again tomorrow`);
  const info = JSON.parse(s.track.info) as { artist?: string; title?: string; source?: { title?: string } };
  const jobId = newJobId();
  const view: StemsView = { id: jobId, kind: 'stems', songId: id, artist: info.artist ?? '', title: info.title ?? info.source?.title ?? id, state: 'queued', createdAt: now, progress: 0 };
  // Inserted only when no split for this track is waiting or running (two clicks queue one), and within the session's day (many at once).
  await env.DB.prepare(
    `INSERT INTO jobs (id, kind, target, state, sid, uid, view, created_at, attempts)
     SELECT ?1, 'stems', ?2, 'queued', ?3, ?4, ?5, ?6, 0
     WHERE NOT EXISTS (SELECT 1 FROM jobs WHERE kind = 'stems' AND target = ?2 AND state IN ('queued', 'running'))
       AND (SELECT count(*) FROM jobs WHERE kind = 'stems' AND sid = ?3 AND created_at > ?7) < ?8`,
  )
    .bind(jobId, id, sid, uid, JSON.stringify(view), now, now - DAY, SPLITS_PER_DAY)
    .run();
  return json((await status(env, id)).status);
}

/** wrangler dev only (APP_ORIGIN on localhost): R2 objects under /__media/<key>, standing in for R2's public domain. */
export async function devMedia(req: Request, env: Env, key: string): Promise<Response> {
  if (!env.APP_ORIGIN.startsWith('http://localhost')) return new Response('Not found', { status: 404 });
  if (key.startsWith('uploads/')) return new Response('Not found', { status: 404 });
  const range = req.headers.get('range');
  const obj = await env.MEDIA.get(key, range ? { range: req.headers } : undefined);
  if (!obj) return new Response('Not found', { status: 404 });
  const h = new Headers();
  obj.writeHttpMetadata(h);
  h.set('Accept-Ranges', 'bytes');
  h.set('ETag', obj.httpEtag);
  const r = (obj as R2ObjectBody & { range?: { offset?: number; length?: number } }).range;
  if (range && r && r.offset !== undefined && r.length !== undefined) {
    h.set('Content-Range', `bytes ${r.offset}-${r.offset + r.length - 1}/${obj.size}`);
    h.set('Content-Length', String(r.length));
    return new Response(obj.body, { status: 206, headers: h });
  }
  h.set('Content-Length', String(obj.size));
  return new Response(obj.body, { headers: h });
}
