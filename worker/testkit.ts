/** For tests only: the Worker with stand-ins for D1 and R2, and a way to call it as someone. */
import { sign } from './cookies';
import { fakeD1 } from './d1fake';
import type { Env } from './env';
import worker from './index';

export const SECRET = 'test-secret-0123456789';
export const RUNNER = 'runner-token-for-tests';

/** An R2 stand-in: put, get (bytes and metadata, or their start), head, delete, list. */
export function fakeBucket() {
  const objects = new Map<string, { bytes: Uint8Array; contentType?: string; customMetadata?: Record<string, string>; uploaded: Date }>();
  return {
    objects,
    async put(k: string, body: ReadableStream | string, o: { httpMetadata?: { contentType?: string }; customMetadata?: Record<string, string> } = {}) {
      objects.set(k, { bytes: new Uint8Array(await new Response(body).arrayBuffer()), contentType: o.httpMetadata?.contentType, customMetadata: o.customMetadata, uploaded: new Date() });
    },
    async get(k: string, how: { range?: { offset: number; length: number } } = {}) {
      const o = objects.get(k);
      if (!o) return null;
      const bytes = how.range ? o.bytes.slice(how.range.offset, how.range.offset + how.range.length) : o.bytes;
      return { body: new Response(bytes).body, size: o.bytes.length, httpMetadata: { contentType: o.contentType }, customMetadata: o.customMetadata };
    },
    async head(k: string) {
      return objects.has(k) ? {} : null;
    },
    async delete(k: string | string[]) {
      for (const x of [k].flat()) objects.delete(x);
    },
    async list({ prefix = '' }: { prefix?: string } = {}) {
      return { objects: [...objects].filter(([k]) => k.startsWith(prefix)).map(([key, o]) => ({ key, uploaded: o.uploaded })), truncated: false };
    },
  };
}

export type TestEnv = Env & { DB: ReturnType<typeof fakeD1>; MEDIA: R2Bucket & ReturnType<typeof fakeBucket>; UPLOADS: R2Bucket & ReturnType<typeof fakeBucket> };

export function testEnv(over: Partial<Env> = {}): TestEnv {
  return {
    DB: fakeD1(),
    MEDIA: fakeBucket() as unknown as TestEnv['MEDIA'],
    UPLOADS: fakeBucket() as unknown as TestEnv['UPLOADS'],
    ASSETS: { fetch: async () => new Response('asset') } as unknown as Fetcher,
    MEDIA_BASE: 'https://media.example',
    APP_ORIGIN: 'https://app.example',
    TURNSTILE_SITE_KEY: 'site',
    SESSION_SECRET: SECRET,
    RUNNER_TOKEN: RUNNER,
    ALLOW_UPLOADS: 'on',
    ...over,
  } as TestEnv;
}

export const ctx = { waitUntil() {}, passThroughOnException() {} } as unknown as ExecutionContext;

export interface As {
  body?: unknown;
  /** The human check's session, and a signed-in user. */
  sid?: string;
  uid?: string;
  /** The runner's own token (true), or a container's pass. */
  runner?: boolean | string;
}

export async function call(env: Env, method: string, path: string, opts: As = {}) {
  const headers: Record<string, string> = { origin: 'https://app.example' };
  const exp = Date.now() + 60_000;
  const cookies = [opts.sid && `fb_h=${await sign({ sid: opts.sid, exp }, SECRET)}`, opts.uid && `fb_u=${await sign({ uid: opts.uid, exp }, SECRET)}`].filter(Boolean);
  if (cookies.length) headers.cookie = cookies.join('; ');
  if (opts.runner) headers.authorization = `Bearer ${opts.runner === true ? RUNNER : opts.runner}`;
  if (opts.body !== undefined) {
    headers['content-type'] = 'application/json';
    headers['content-length'] = String(new TextEncoder().encode(JSON.stringify(opts.body)).length);
  }
  const res = await worker.fetch(new Request(`https://app.example${path}`, { method, headers, body: opts.body === undefined ? undefined : JSON.stringify(opts.body) }), env, ctx);
  const text = await res.text();
  return { status: res.status, body: text ? JSON.parse(text) : null };
}
