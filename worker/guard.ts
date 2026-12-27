/** Who may do what: same-origin writes, the runner's token, a body of the right type. */
import { sign, verify } from './cookies';
import type { Env } from './env';

const WRITES = new Set(['POST', 'PUT', 'DELETE', 'PATCH']);

/**
 * A state-changing request must say it comes from this app: Origin present and equal to
 * APP_ORIGIN (or http://localhost:8787 when the request itself is to localhost, for wrangler dev).
 * Null: fine.
 */
export function refuseOrigin(req: Request, env: Pick<Env, 'APP_ORIGIN'>): string | null {
  if (!WRITES.has(req.method)) return null;
  const origin = req.headers.get('origin');
  if (!origin) return 'requests come from this app only';
  if (origin === env.APP_ORIGIN) return null;
  const host = new URL(req.url).hostname;
  if ((host === 'localhost' || host === '127.0.0.1') && origin === 'http://localhost:8787') return null;
  return 'requests come from this app only';
}

/** A body must be of the type the route takes (like the local server's refuse()). */
export function refuseType(req: Request, type: 'json' | 'audio' | 'video'): string | null {
  const ct = (req.headers.get('content-type') ?? '').toLowerCase();
  if (type === 'json' && !/^application\/json\b/.test(ct)) return 'send JSON (Content-Type: application/json)';
  if (type === 'audio' && !/^audio\//.test(ct)) return 'send the audio file itself (Content-Type: audio/…)';
  if (type === 'video' && !/^video\/[a-z0-9.+-]+/.test(ct)) return 'send the video file itself (Content-Type: video/…)';
  return null;
}

const enc = new TextEncoder();

/** Equal strings, compared in time that doesn't depend on where they differ. */
export function sameSecret(a: string, b: string): boolean {
  const x = enc.encode(a);
  const y = enc.encode(b);
  let diff = x.length ^ y.length;
  for (let i = 0; i < Math.max(x.length, y.length); i++) diff |= (x[i] ?? 0) ^ (y[i] ?? 0);
  return diff === 0;
}

/** The runner's `Authorization: Bearer <RUNNER_TOKEN>`; never when no token is set. */
export function isRunner(req: Request, env: Pick<Env, 'RUNNER_TOKEN'>): boolean {
  const token = env.RUNNER_TOKEN;
  if (!token) return false;
  const m = /^Bearer (.+)$/.exec(req.headers.get('authorization') ?? '');
  return !!m && sameSecret(m[1], token);
}

/** Who is calling the runner's API. */
export interface Runner {
  /** A container's reader, by name: only videos, and only the ones it claimed. Null: the runner itself, which may do everything. */
  reader: string | null;
  /** When its pass ends (never, for the runner's own token). */
  until: number;
}

/** How long a container's pass is good for. */
export const PASS_MS = 12 * 3600_000;

/**
 * What a container gets instead of the runner's token: a pass signed with it, naming the reader. The
 * container opens strangers' files, so what it holds must not be able to touch the catalog, and
 * must stop working by itself.
 */
export const readerPass = (reader: string, token: string, now: number): Promise<string> => sign({ reader, exp: now + PASS_MS }, token);

export async function whoRuns(req: Request, env: Pick<Env, 'RUNNER_TOKEN'>, now = Date.now()): Promise<Runner | null> {
  if (isRunner(req, env)) return { reader: null, until: Infinity };
  const m = /^Bearer (\S+)$/.exec(req.headers.get('authorization') ?? '');
  const pass = m && (await verify<{ reader: string; exp: number }>(m[1], env.RUNNER_TOKEN, now));
  return pass && typeof pass.reader === 'string' && pass.reader ? { reader: pass.reader, until: pass.exp } : null;
}
