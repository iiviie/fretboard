/**
 * Audio on Cloudflare. Recordings now play from their YouTube video, embedded in the page, so the
 * site serves no audio and no stems: /api/audio answers 410 and the mixer's status is always "not
 * split" (a split can't be queued). The old routes stay so links made before this get a clear answer.
 */
/** Splits for the mixer: off while recordings play from YouTube (the stems would be served copies). */
const SPLITS = false as boolean;
const NO_MEDIA = 'recordings play from YouTube now · this site doesn’t serve audio';
import { STEMS } from '../src/lib/stems';
import { newJobId, QUEUE_CAP, waiting } from '../server/songs/jobState';
import { isTrackId } from '../server/trackId';
import type { Env } from './env';
import { error, json } from './http';
import { queueJob, type JobRow, type StemsView } from './jobs';
import { mediaUrl } from './songs';

/** GET /api/audio/:track[/multi] → the media URL (for links made before media moved to R2). */
export async function audioRoute(_env: Env, rest: string): Promise<Response> {
  const [id, stem, more] = rest.split('/');
  if (!isTrackId(id ?? '') || more !== undefined || (stem !== undefined && stem !== 'multi')) return error(404, 'Unknown track');
  return error(410, NO_MEDIA);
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
    env.DB.prepare(`SELECT state, view FROM jobs WHERE kind = 'stems' AND target = ? ORDER BY created_at DESC, id DESC LIMIT 1`).bind(id),
  ]);
  const t = track.results[0] as { info: string; multi_key: string | null } | undefined;
  const multi = t?.multi_key ?? null;
  return { track: t ?? null, status: stemStatusOf(multi, (job.results[0] as { state: JobRow['state']; view: string }) ?? null, multi ? mediaUrl(env, multi) : null) };
}

/** GET /api/stems/:track */
export async function stemsGet(env: Env, id: string): Promise<Response> {
  if (!isTrackId(id)) return error(400, 'Bad track');
  const s = await status(env, id);
  if (!s.track) return error(404, 'Unknown track');
  return json(stemStatusOf(null, null));
}

/** POST /api/stems/:track: queues a split (once; a failed one is queued again). */
export async function stemsPost(env: Env, id: string, sid: string | null, uid: string | null, now = Date.now()): Promise<Response> {
  if (!isTrackId(id)) return error(400, 'Bad track');
  if (!SPLITS) return error(410, NO_MEDIA);
  const s = await status(env, id);
  if (!s.track) return error(404, 'Unknown track');
  if (s.status.state === 'ready' || s.status.state === 'running') return json(s.status);
  const active = (await env.DB.prepare(`SELECT id, kind, target, state, created_at FROM jobs WHERE state IN ('queued', 'running')`).all<JobRow>()).results;
  if (waiting(active.map(queueJob)) >= QUEUE_CAP) return error(429, `${QUEUE_CAP} songs are already waiting · try again in a few minutes`);
  const info = JSON.parse(s.track.info) as { artist?: string; title?: string; source?: { title?: string } };
  const jobId = newJobId();
  const view: StemsView = { id: jobId, kind: 'stems', songId: id, artist: info.artist ?? '', title: info.title ?? info.source?.title ?? id, state: 'queued', createdAt: now, progress: 0 };
  // Inserted only when no split for this track is waiting or running (two clicks queue one).
  await env.DB.prepare(
    `INSERT INTO jobs (id, kind, target, state, sid, uid, view, created_at, attempts)
     SELECT ?1, 'stems', ?2, 'queued', ?3, ?4, ?5, ?6, 0
     WHERE NOT EXISTS (SELECT 1 FROM jobs WHERE kind = 'stems' AND target = ?2 AND state IN ('queued', 'running'))`,
  )
    .bind(jobId, id, sid, uid, JSON.stringify(view), now)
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
