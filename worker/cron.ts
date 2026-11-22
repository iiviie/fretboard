/** The daily sweep: finished jobs and uploads older than 14 days (rows and R2 objects). */
import { KEEP_MS } from '../server/songs/jobState';
import type { Env } from './env';

export async function sweep(env: Env, now = Date.now()): Promise<{ jobs: number; uploads: number }> {
  const before = now - KEEP_MS;
  const jobs = await env.DB.prepare(`DELETE FROM jobs WHERE state IN ('done', 'failed') AND coalesce(ended_at, created_at) < ?`).bind(before).run();
  let uploads = 0;
  for (;;) {
    const old = (await env.DB.prepare('SELECT token FROM uploads WHERE created_at < ? LIMIT 500').bind(before).all<{ token: string }>()).results;
    if (!old.length) break;
    await env.UPLOADS.delete(old.map((r) => `uploads/${r.token}`));
    await env.DB.batch(old.map((r) => env.DB.prepare('DELETE FROM uploads WHERE token = ?').bind(r.token)));
    uploads += old.length;
    if (old.length < 500) break;
  }
  return { jobs: jobs.meta.changes ?? 0, uploads };
}
