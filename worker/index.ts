/**
 * Fretboard's Worker: /api/* on Cloudflare (static assets are served before it is called).
 * docs/deploy.md is the contract: routes, shapes, the human check and the runner's API.
 */
import type { Env } from './env';
import { useSites } from '../server/sources';
import { guessRoute, privacyPage } from './guess';
import { refuseOrigin, whoRuns } from './guard';
import { ApiError, error } from './http';
import { audioRoute, devMedia, stemsGet, stemsPost } from './media';
import { proxied, proxy } from './proxy';
import { runnerApi } from './runner';
import { googleCallback, googleStart, logoutRoute, meRoute, sessionRoute, whoIs } from './session';
import { catalogRoute, detailRoute, dismissRoute, jobRoute, playRoute, removeRoute, requestRoute, songId, uploadRoute } from './songs';
import { sweep } from './cron';
import { READER_CRON, wakeReaders } from './reader';
import { keyedId, removeVideoRoute, sendRoute, sweepVideos, usageRoute, videoRoute } from './videos';

export { VideoReader } from './reader';

const HUMAN_FIRST = { error: 'please confirm you’re human first', verify: true };

async function route(req: Request, env: Env, ctx: ExecutionContext): Promise<Response> {
  // Before anything else: which sites may be asked at all.
  useSites(env);
  const u = new URL(req.url);
  const p = u.pathname;
  const m = req.method;

  if (p.startsWith('/__media/') && m === 'GET') {
    let key: string;
    try {
      key = decodeURIComponent(p.slice('/__media/'.length));
    } catch {
      return new Response('Not found', { status: 404 });
    }
    return devMedia(req, env, key);
  }
  if (/^\/privacy(\.html)?$/.test(p)) return privacyPage(req, env);
  if (!p.startsWith('/api/')) return env.ASSETS.fetch(req);

  if (p.startsWith('/api/runner/')) {
    const by = await whoRuns(req, env);
    if (!by) return error(401, 'the runner’s token is missing or wrong');
    return runnerApi(req, env, p, by);
  }

  // Everything else: a state-changing request comes from this app only.
  const bad = refuseOrigin(req, env);
  if (bad) return error(403, bad);
  const who = await whoIs(req, env);

  if (p === '/api/me' && m === 'GET') return meRoute(req, env, who);
  if (p === '/api/session' && m === 'POST') return sessionRoute(req, env, who);
  if (p === '/api/auth/google' && m === 'GET') return googleStart(req, env);
  if (p === '/api/auth/google/callback' && m === 'GET') return googleCallback(req, env);
  if (p === '/api/auth/logout' && m === 'POST') return logoutRoute(req, env, who);
  if (p.startsWith('/api/auth/')) return error(404, 'Not found');

  if (!who.sid) return new Response(JSON.stringify(HUMAN_FIRST), { status: 401, headers: { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' } });

  if (p === '/api/songs') {
    if (m === 'GET') return catalogRoute(env, who);
    if (m === 'POST') return requestRoute(req, env, who);
  }
  if (p === '/api/guess' && m === 'GET') return guessRoute(env, u, ctx);
  if (p === '/api/songs/uploads' && m === 'POST') return uploadRoute(req, env, who, u);
  const jm = /^\/api\/songs\/jobs\/([^/]+)$/.exec(p);
  if (jm) {
    if (m === 'GET') return jobRoute(env, jm[1], who.sid);
    if (m === 'DELETE') return dismissRoute(env, who, jm[1]);
  }
  const sm = /^\/api\/songs\/([^/]+)(\/play)?$/.exec(p);
  if (sm) {
    const id = songId(sm[1]);
    if (!sm[2] && m === 'GET') return detailRoute(env, id);
    if (!sm[2] && m === 'DELETE') return removeRoute(env, who, id);
    if (sm[2] && m === 'GET') return playRoute(env, id, u);
  }
  if (p === '/api/videos' && m === 'POST') {
    const sent = sendRoute(req, env, who, u);
    // Also when whoever sends it disconnects: a file cut off gives its place back, one that is all here is queued and read.
    ctx.waitUntil(sent.then((r) => (r.status === 202 ? wakeReaders(env) : 0)).catch(() => 0));
    return await sent;
  }
  if (p === '/api/videos/usage' && m === 'GET') return usageRoute(env, who);
  const vm = /^\/api\/videos\/([^/]+)$/.exec(p);
  if (vm) {
    const keyed = await keyedId(req);
    if (m === 'GET') return videoRoute(env, who, vm[1], keyed);
    if (m === 'DELETE') return removeVideoRoute(env, who, vm[1], keyed);
  }
  if (p.startsWith('/api/stems/')) {
    const id = p.slice('/api/stems/'.length);
    if (m === 'GET') return stemsGet(env, id);
    if (m === 'POST') return stemsPost(env, id, who.sid, who.uid);
  }
  if (p.startsWith('/api/audio/') && m === 'GET') return audioRoute(env, p.slice('/api/audio/'.length));
  // Shifting a take needs Python and minutes of CPU: the page says so and keeps recording and listening.
  if (p === '/api/retune' || p === '/api/retune/methods') return error(501, 'this site can’t shift recordings yet', { unavailable: true });
  if (p.startsWith('/api/mix/') || p === '/api/mix') return error(410, 'mixes are made in your browser now');
  if (m === 'GET') {
    const px = proxied(u);
    if (px instanceof Response) return px;
    if (px) return proxy(px, ctx);
  }
  return error(404, 'Not found');
}

export default {
  async fetch(req: Request, env: Env, ctx: ExecutionContext): Promise<Response> {
    try {
      return await route(req, env, ctx);
    } catch (e) {
      if (e instanceof ApiError) return error(e.status, e.message, e.extra);
      // Plain words only: never a stack or an internal message.
      console.error('[fretboard]', req.method, new URL(req.url).pathname, e);
      return error(500, 'something went wrong here · try again');
    }
  },

  async scheduled(event: ScheduledController, env: Env, ctx: ExecutionContext): Promise<void> {
    // Every few minutes (only where there are containers): a video waiting with nobody reading starts one.
    ctx.waitUntil(wakeReaders(env));
    if (event.cron === READER_CRON) return;
    for (const [name, job] of [
      ['sweep', sweep],
      ['sweep videos', sweepVideos],
    ] as const)
      ctx.waitUntil(
        job(env).then(
          (r) => console.log(`[${name}]`, r),
          (e) => console.error(`[${name}]`, e),
        ),
      );
  },
} satisfies ExportedHandler<Env>;
