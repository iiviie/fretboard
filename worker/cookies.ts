/**
 * Signed cookies: base64url(JSON payload) + "." + base64url(HMAC-SHA256 over that text) with
 * SESSION_SECRET. A payload carries `exp` (ms); a cookie past it, or with any byte changed, is no
 * cookie at all.
 */

const enc = new TextEncoder();
const keys = new Map<string, Promise<CryptoKey>>();

function key(secret: string): Promise<CryptoKey> {
  let k = keys.get(secret);
  if (!k) {
    k = crypto.subtle.importKey('raw', enc.encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign', 'verify']);
    keys.set(secret, k);
  }
  return k;
}

function b64url(bytes: Uint8Array): string {
  let s = '';
  for (const b of bytes) s += String.fromCharCode(b);
  return btoa(s).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

function unb64url(s: string): Uint8Array | null {
  if (!/^[A-Za-z0-9_-]*$/.test(s)) return null;
  try {
    const bin = atob(s.replace(/-/g, '+').replace(/_/g, '/') + '='.repeat((4 - (s.length % 4)) % 4));
    return Uint8Array.from(bin, (c) => c.charCodeAt(0));
  } catch {
    return null;
  }
}

/** The keyed hash of a text: the same text gives the same bytes, and nobody without the secret can tell which text it was. */
export async function keyedHash(text: string, secret: string): Promise<Uint8Array> {
  return new Uint8Array(await crypto.subtle.sign('HMAC', await key(secret), enc.encode(text)));
}

export async function sign(payload: { exp: number } & Record<string, unknown>, secret: string): Promise<string> {
  const body = b64url(enc.encode(JSON.stringify(payload)));
  return `${body}.${b64url(await keyedHash(body, secret))}`;
}

/** The payload of a cookie this secret signed and that hasn't expired; null otherwise. */
export async function verify<T extends { exp: number }>(value: string | undefined | null, secret: string | undefined, now = Date.now()): Promise<T | null> {
  if (!value || !secret || value.length > 2048) return null;
  const dot = value.indexOf('.');
  if (dot <= 0) return null;
  const body = value.slice(0, dot);
  const mac = unb64url(value.slice(dot + 1));
  if (!mac || mac.length !== 32) return null;
  // crypto.subtle.verify compares in constant time.
  if (!(await crypto.subtle.verify('HMAC', await key(secret), mac, enc.encode(body)))) return null;
  const raw = unb64url(body);
  if (!raw) return null;
  let p: unknown;
  try {
    p = JSON.parse(new TextDecoder().decode(raw));
  } catch {
    return null;
  }
  if (!p || typeof p !== 'object' || typeof (p as T).exp !== 'number' || (p as T).exp <= now) return null;
  return p as T;
}

export function cookies(req: Request): Record<string, string> {
  const out: Record<string, string> = {};
  for (const part of (req.headers.get('cookie') ?? '').split(';')) {
    const i = part.indexOf('=');
    if (i < 0) continue;
    const k = part.slice(0, i).trim();
    if (k && !(k in out)) out[k] = part.slice(i + 1).trim();
  }
  return out;
}

export interface CookieOpts {
  /** Seconds; absent: a browser-session cookie. 0 clears it. */
  maxAge?: number;
  path?: string;
}

export function setCookie(name: string, value: string, o: CookieOpts = {}): string {
  const parts = [`${name}=${value}`, `Path=${o.path ?? '/'}`, 'HttpOnly', 'Secure', 'SameSite=Lax'];
  if (o.maxAge !== undefined) parts.push(`Max-Age=${o.maxAge}`);
  return parts.join('; ');
}

export const clearCookie = (name: string, path = '/') => setCookie(name, '', { maxAge: 0, path });
