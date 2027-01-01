/**
 * The daily sweep: finished jobs (dismissed ones too) older than 14 days; an upload's file once it
 * has waited a day unused (unless a waiting request still names it); upload rows after 14 days.
 * Videos have a sweep of their own (worker/videos.ts).
 */
import { KEEP_MS } from '../server/songs/jobState';
import type { Env } from './env';
import { anySongOn } from './guess';

/** An upload nobody used is kept this long. */
export const UPLOAD_KEEP_MS = 24 * 3600_000;
/** A song by ear waits this long at most; an hour once such songs aren't taken any more: nothing may be there to make it. (It would hold a place in the line for good.) */
const EAR_WAIT_MS = 3 * 24 * 3600_000;
const EAR_OFF_MS = 3600_000;
const EAR_LATE = `UPDATE jobs SET state = 'failed', ended_at = ?1, lease_until = NULL, view = json_set(view, '$.state', 'failed', '$.endedAt', ?1, '$.text', ?2, '$.error', ?2)
  WHERE kind = 'request' AND state = 'queued' AND created_at < ?3 AND json_extract(request, '$.ear')`;
const NOBODY = 'nothing here could make it in time · ask for it again later';

export async function sweep(env: Env, now = Date.now()): Promise<{ jobs: number; uploads: number; rows: number }> {
  const late = now - (anySongOn(env) ? EAR_WAIT_MS : EAR_OFF_MS);
  await env.DB.prepare(EAR_LATE).bind(now, NOBODY, late).run();
  const jobs = await env.DB.prepare(`DELETE FROM jobs WHERE kind <> 'video' AND state IN ('done', 'failed') AND coalesce(ended_at, created_at) < ?`).bind(now - KEEP_MS).run();
  let uploads = 0;
  for (;;) {
    const old = (
      await env.DB.prepare(
        `SELECT token FROM uploads u WHERE gone_at IS NULL AND created_at < ?1
           AND NOT EXISTS (SELECT 1 FROM jobs j WHERE j.kind = 'request' AND j.state IN ('queued', 'running') AND json_extract(j.request, '$.audioUpload') = u.token)
         LIMIT 500`,
      )
        .bind(now - UPLOAD_KEEP_MS)
        .all<{ token: string }>()
    ).results;
    if (!old.length) break;
    await env.UPLOADS.delete(old.map((r) => `uploads/${r.token}`));
    await env.DB.batch(old.map((r) => env.DB.prepare('UPDATE uploads SET gone_at = ? WHERE token = ?').bind(now, r.token)));
    uploads += old.length;
    if (old.length < 500) break;
  }
  let rows = 0;
  for (;;) {
    const old = (await env.DB.prepare('SELECT token FROM uploads WHERE created_at < ? LIMIT 500').bind(now - KEEP_MS).all<{ token: string }>()).results;
    if (!old.length) break;
    // A file still there (a request named it for two weeks) goes with its row.
    await env.UPLOADS.delete(old.map((r) => `uploads/${r.token}`));
    await env.DB.batch(old.map((r) => env.DB.prepare('DELETE FROM uploads WHERE token = ?').bind(r.token)));
    rows += old.length;
    if (old.length < 500) break;
  }
  return { jobs: jobs.meta.changes ?? 0, uploads, rows };
}
