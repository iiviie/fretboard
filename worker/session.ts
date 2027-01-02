/**
 * Who is asking: a human check (Turnstile → the `fb_h` cookie, for this browser session) and an
 * optional Google login (`fb_u`, 30 days). /api/me, /api/session and /api/auth/*.
 */
import { sitesOff } from '../server/sources';
import { clearCookie, cookies, setCookie, sign, verify } from './cookies';
import { uploadsOn, type Env } from './env';
import { anySongOn } from './guess';
import { hearOn } from '../src/lib/hearOn';
import { ApiError, json, randomHex, readJson } from './http';
import { videoRules, videosFor } from './videoLimits';

export const HUMAN_MS = 12 * 3600_000;
export const LOGIN_S = 30 * 24 * 3600;
const OAUTH_MS = 10 * 60_000;

export interface Who {
  /** The human check's session id (null: not checked). */
  sid: string | null;
  /** The signed-in user's id (null: not signed in). */
  uid: string | null;
}

export async function whoIs(req: Request, env: Env, now = Date.now()): Promise<Who> {
  const c = cookies(req);
  const [h, u] = await Promise.all([
    verify<{ sid: string; exp: number }>(c.fb_h, env.SESSION_SECRET, now),
    c.fb_u ? verify<{ uid: string; exp: number }>(c.fb_u, env.SESSION_SECRET, now) : null,
  ]);
  return { sid: h && typeof h.sid === 'string' ? h.sid : null, uid: u && typeof u.uid === 'string' ? u.uid : null };
}

export const loginEnabled = (env: Env) => !!(env.GOOGLE_CLIENT_ID && env.GOOGLE_CLIENT_SECRET);

export const isAdminEmail = (env: Env, email: string | null | undefined) =>
  !!email &&
  (env.ADMIN_EMAILS ?? '')
    .split(',')
    .map((e) => e.trim().toLowerCase())
    .filter(Boolean)
    .includes(email.toLowerCase());

export interface User {
  id: string;
  email: string | null;
  name: string | null;
  picture: string | null;
}

export async function userOf(env: Env, uid: string | null): Promise<User | null> {
  if (!uid) return null;
  return (await env.DB.prepare('SELECT id, email, name, picture FROM users WHERE id = ?').bind(uid).first<User>()) ?? null;
}

export async function isAdmin(env: Env, who: Who): Promise<boolean> {
  return isAdminEmail(env, (await userOf(env, who.uid))?.email);
}

async function me(req: Request, env: Env, who: Who) {
  const [user, videos] = await Promise.all([userOf(env, who.uid), videosFor(req, env, who.sid)]);
  return {
    human: !!who.sid,
    user: user ? { name: user.name, email: user.email, picture: user.picture } : null,
    admin: isAdminEmail(env, user?.email),
    loginEnabled: loginEnabled(env),
    uploads: uploadsOn(env),
    videos,
    anySong: anySongOn(env),
    hear: hearOn(env),
    refused: sitesOff(),
    turnstileSiteKey: env.TURNSTILE_SITE_KEY || null,
  };
}

/** GET /api/me: always 200 (the page reads a 404 as "an older local server"); a failed user lookup is no user. */
export async function meRoute(req: Request, env: Env, who: Who): Promise<Response> {
  try {
    return json(await me(req, env, who));
  } catch (e) {
    console.error('[me]', e);
    return json({ human: !!who.sid, user: null, admin: false, loginEnabled: loginEnabled(env), uploads: uploadsOn(env), videos: { on: false, maxMb: videoRules(env).maxMb, maxSec: videoRules(env).maxSec, left: 0 }, anySong: anySongOn(env), hear: hearOn(env), refused: sitesOff(), turnstileSiteKey: env.TURNSTILE_SITE_KEY || null });
  }
}

/** Turnstile's answer for this token (Cloudflare's siteverify). */
export async function turnstileOk(env: Env, token: string, ip: string | null): Promise<boolean> {
  if (!env.TURNSTILE_SECRET) return false;
  const form = new FormData();
  form.set('secret', env.TURNSTILE_SECRET);
  form.set('response', token);
  if (ip) form.set('remoteip', ip);
  try {
    const res = await fetch('https://challenges.cloudflare.com/turnstile/v0/siteverify', { method: 'POST', body: form });
    const out = (await res.json()) as { success?: boolean };
    return out.success === true;
  } catch {
    return false;
  }
}

/** POST /api/session { token }: a passed human check sets `fb_h` (keeping the session id while the old cookie is good). */
export async function sessionRoute(req: Request, env: Env, who: Who, now = Date.now()): Promise<Response> {
  if (!env.SESSION_SECRET) throw new ApiError(503, 'this server isn’t set up yet · try again later');
  const body = (await readJson(req, 4096)) as { token?: unknown } | null;
  const token = body && typeof body.token === 'string' ? body.token : '';
  if (!token || token.length > 2048) throw new ApiError(400, 'the human check’s answer is missing', { verify: true });
  if (!(await turnstileOk(env, token, req.headers.get('cf-connecting-ip')))) throw new ApiError(403, 'the human check didn’t pass · try again', { verify: true });
  const sid = who.sid ?? randomHex(16);
  const cookie = await sign({ sid, exp: now + HUMAN_MS }, env.SESSION_SECRET);
  return json(await me(req, env, { sid, uid: who.uid }), 200, { 'Set-Cookie': setCookie('fb_h', cookie) });
}

/* ---------------- Google sign-in (authorization code flow) ---------------- */

const callbackUrl = (env: Env) => `${env.APP_ORIGIN}/api/auth/google/callback`;

/** Where to go back to: a path on this site only (never another host). */
export function safeReturn(raw: string | null): string {
  if (!raw || raw.length > 2000 || !raw.startsWith('/') || raw.startsWith('//') || raw.startsWith('/\\') || /[\u0000-\u001f\u007f]/.test(raw)) return '/';
  return raw;
}

/**
 * A return path as a Location header can carry it: anything outside printable ASCII is
 * percent-encoded (encodeURI), so a non-Latin-1 path can't make the header throw; the rest,
 * existing %-escapes included, is kept as it is. A path that can't be encoded (a lone surrogate) is `/`.
 */
export function locationPath(path: string): string {
  try {
    return path.replace(/[^\x21-\x7e]+/g, (s) => encodeURI(s));
  } catch {
    return '/';
  }
}

export async function googleStart(req: Request, env: Env, now = Date.now()): Promise<Response> {
  if (!loginEnabled(env) || !env.SESSION_SECRET) throw new ApiError(404, 'signing in isn’t set up here');
  const ret = safeReturn(new URL(req.url).searchParams.get('return'));
  const state = randomHex(16);
  const q = new URLSearchParams({
    client_id: env.GOOGLE_CLIENT_ID!,
    redirect_uri: callbackUrl(env),
    response_type: 'code',
    scope: 'openid email profile',
    state,
    prompt: 'select_account',
  });
  const cookie = await sign({ state, ret, exp: now + OAUTH_MS }, env.SESSION_SECRET);
  const h = new Headers({ Location: `https://accounts.google.com/o/oauth2/v2/auth?${q}`, 'Cache-Control': 'no-store' });
  h.append('Set-Cookie', setCookie('fb_o', cookie, { path: '/api/auth', maxAge: OAUTH_MS / 1000 }));
  return new Response(null, { status: 302, headers: h });
}

/** The id_token's claims. It came straight from Google's token endpoint over TLS, so its signature isn't checked again. */
export function idClaims(idToken: string, clientId: string, now = Date.now()): { sub: string; email: string | null; name: string | null; picture: string | null } | null {
  const part = idToken.split('.')[1];
  if (!part) return null;
  let c: Record<string, unknown>;
  try {
    const bin = atob(part.replace(/-/g, '+').replace(/_/g, '/') + '='.repeat((4 - (part.length % 4)) % 4));
    c = JSON.parse(new TextDecoder().decode(Uint8Array.from(bin, (ch) => ch.charCodeAt(0))));
  } catch {
    return null;
  }
  const aud = c.aud;
  if (aud !== clientId && !(Array.isArray(aud) && aud.includes(clientId))) return null;
  if (c.iss !== 'https://accounts.google.com' && c.iss !== 'accounts.google.com') return null;
  if (typeof c.exp === 'number' && c.exp * 1000 < now) return null;
  if (typeof c.sub !== 'string' || !c.sub) return null;
  const email = typeof c.email === 'string' && c.email_verified !== false ? c.email : null;
  return { sub: c.sub, email, name: typeof c.name === 'string' ? c.name : null, picture: typeof c.picture === 'string' ? c.picture : null };
}

export async function googleCallback(req: Request, env: Env, now = Date.now()): Promise<Response> {
  if (!loginEnabled(env) || !env.SESSION_SECRET) throw new ApiError(404, 'signing in isn’t set up here');
  const u = new URL(req.url);
  const saved = await verify<{ state: string; ret: string; exp: number }>(cookies(req).fb_o, env.SESSION_SECRET, now);
  const code = u.searchParams.get('code');
  if (!saved || !code || u.searchParams.get('state') !== saved.state) throw new ApiError(400, 'signing in didn’t work · try again');
  const res = await fetch('https://oauth2.googleapis.com/token', {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ code, client_id: env.GOOGLE_CLIENT_ID!, client_secret: env.GOOGLE_CLIENT_SECRET!, redirect_uri: callbackUrl(env), grant_type: 'authorization_code' }),
  });
  const tok = (res.ok ? await res.json() : null) as { id_token?: string } | null;
  const claims = tok?.id_token ? idClaims(tok.id_token, env.GOOGLE_CLIENT_ID!, now) : null;
  if (!claims) throw new ApiError(400, 'signing in didn’t work · try again');
  const row = await env.DB.prepare(
    `INSERT INTO users (id, google_sub, email, name, picture, created_at, last_seen) VALUES (?, ?, ?, ?, ?, ?, ?)
     ON CONFLICT (google_sub) DO UPDATE SET email = excluded.email, name = excluded.name, picture = excluded.picture, last_seen = excluded.last_seen
     RETURNING id`,
  )
    .bind(randomHex(16), claims.sub, claims.email, claims.name, claims.picture, now, now)
    .first<{ id: string }>();
  if (!row) throw new ApiError(500, 'signing in didn’t work · try again');
  const cookie = await sign({ uid: row.id, exp: now + LOGIN_S * 1000 }, env.SESSION_SECRET);
  const h = new Headers({ Location: `${env.APP_ORIGIN}${locationPath(safeReturn(saved.ret))}`, 'Cache-Control': 'no-store' });
  h.append('Set-Cookie', setCookie('fb_u', cookie, { maxAge: LOGIN_S }));
  h.append('Set-Cookie', clearCookie('fb_o', '/api/auth'));
  return new Response(null, { status: 302, headers: h });
}

export async function logoutRoute(req: Request, env: Env, who: Who): Promise<Response> {
  return json(await me(req, env, { ...who, uid: null }), 200, { 'Set-Cookie': clearCookie('fb_u') });
}
