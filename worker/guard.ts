/** Who may do what: same-origin writes, the runner's token, a body of the right type. */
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
export function refuseType(req: Request, type: 'json' | 'audio'): string | null {
  const ct = (req.headers.get('content-type') ?? '').toLowerCase();
  if (type === 'json' && !/^application\/json\b/.test(ct)) return 'send JSON (Content-Type: application/json)';
  if (type === 'audio' && !/^audio\//.test(ct)) return 'send the audio file itself (Content-Type: audio/…)';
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
