import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { KEEP_MS } from '../server/songs/jobState';
import { INCLUDED, PRICE } from './budget';
import { sign } from './cookies';
import { sweep } from './cron';
import { readerPass, whoRuns } from './guard';
import { LEASE_MS } from './jobs';
import { call, ctx, RUNNER, SECRET, testEnv, type TestEnv } from './testkit';
import { MONTH_FULL, networkOf, QUEUE_FULL, SENDING_MS, videoRules } from './videoLimits';
import { endRun, keyedId, READ_MAX_MS, startsLikeVideo, sweepVideos, TAB_KEEP_MS, videoLine } from './videos';
import worker from './index';

const MP4 = '\0\0\0\x20ftypisom and then the rest of a video';
const HOUR = 3600_000;
const DAY = 24 * HOUR;

/** Time stands still here, and moves when a test says so. */
let now = Date.UTC(2026, 11, 10, 12);
beforeEach(() => {
  now = Date.UTC(2026, 11, 10, 12);
  vi.spyOn(Date, 'now').mockImplementation(() => now);
});
afterEach(() => vi.restoreAllMocks());

const on = (over: Partial<TestEnv> = {}) => testEnv({ ALLOW_VIDEOS: 'on', ...over });

async function send(env: TestEnv, who: { sid?: string; uid?: string; ip?: string } = {}, how: { q?: string; body?: string; type?: string; length?: string | null; key?: string } = {}) {
  const body = how.body ?? MP4;
  const exp = now + HOUR;
  const cookie = [`fb_h=${await sign({ sid: who.sid ?? 's1', exp }, SECRET)}`, who.uid ? `fb_u=${await sign({ uid: who.uid, exp }, SECRET)}` : ''].filter(Boolean).join('; ');
  const headers: Record<string, string> = { origin: 'https://app.example', cookie, 'content-type': how.type ?? 'video/mp4', 'cf-connecting-ip': who.ip ?? '203.0.113.7' };
  if (how.key) headers['x-video-key'] = how.key;
  if (how.length !== null) headers['content-length'] = how.length ?? String(body.length);
  const res = await worker.fetch(new Request(`https://app.example/api/videos${how.q ?? '?name=lesson.mp4&seconds=40&alone=1'}`, { method: 'POST', headers, body }), env, ctx);
  return { status: res.status, body: (await res.json()) as any };
}

/** Uploads that stay on their way until the test lets them arrive, or cuts them off. */
function slowUploads(env: TestEnv) {
  const put = env.UPLOADS.put.bind(env.UPLOADS);
  const waiting: ((arrives: boolean) => void)[] = [];
  env.UPLOADS.put = (async (k: string, ...rest: [any, any]) => {
    if (k.startsWith('videos/') && !(await new Promise<boolean>((ok) => waiting.push(ok)))) throw new Error('Network connection lost');
    return put(k, ...rest);
  }) as typeof env.UPLOADS.put;
  vi.spyOn(console, 'error').mockImplementation(() => {});
  /** Until `n` are on their way. */
  const on = async (n: number) => {
    for (let i = 0; i < 200 && waiting.length < n; i++) await new Promise((ok) => setImmediate(ok));
    expect(waiting.length).toBe(n);
  };
  return { on, end: (arrives: boolean, n = waiting.length) => waiting.splice(0, n).forEach((f) => f(arrives)) };
}

/** What /api/me says of videos. */
const mine = async (env: TestEnv, sid = 's1', ip = '203.0.113.7') => {
  const cookie = `fb_h=${await sign({ sid, exp: now + HOUR }, SECRET)}`;
  const res = await worker.fetch(new Request('https://app.example/api/me', { headers: { cookie, 'cf-connecting-ip': ip } }), env, ctx);
  return ((await res.json()) as { videos: { left: number; why?: string } }).videos;
};

const TAB = {
  version: 1,
  seconds: 40,
  tuning: [40, 45, 50, 55, 59, 64],
  tuningName: 'standard',
  frets: 'sure',
  fretsWords: 'the frets were read from the picture',
  bpm: null,
  beats: [],
  guitars: [''],
  notes: [{ t: 1, off: 2, string: 0, fret: 3, midi: 43, how: 'pick', conf: 0.9, g: 0 }],
};

const claim = async (env: TestEnv, runner: true | string = true, q = '?kinds=video') => (await call(env, 'POST', `/api/runner/claim${q}`, { runner })).body?.job;
const finish = (env: TestEnv, job: { id: string; attempts: number }, over: object = {}, runner: true | string = true) =>
  call(env, 'POST', `/api/runner/jobs/${job.id}/finish`, { runner, body: { state: 'done', view: { progress: 1, text: 'done' }, attempts: job.attempts, tab: TAB, cost: { cpuSec: 100, wallSec: 60, memGb: 8 }, ...over } });
const usage = (env: TestEnv) => env.DB.raw.prepare('SELECT * FROM usage').get() as { month: string; cpu_sec: number; gb_sec: number; disk_gb_sec: number; jobs: number } | undefined;
const spend = (env: TestEnv, usd: number, month = '2026-12') => env.DB.raw.prepare('INSERT INTO usage (month, cpu_sec) VALUES (?, ?)').run(month, INCLUDED.cpuSec + usd / PRICE.cpuSec);

describe('sending a video', () => {
  it('is streamed to the private bucket and queued, and the answer never shows its token', async () => {
    const env = on();
    const r = await send(env);
    expect(r.status).toBe(202);
    expect(r.body).toEqual({ id: expect.stringMatching(/^[0-9a-f]{32}$/), state: 'queued', name: 'lesson.mp4', seconds: 40, alone: true, position: 0, progress: 0, text: 'waiting for its turn', createdAt: now, mine: true });
    const [key] = [...env.UPLOADS.objects.keys()];
    expect(key).toMatch(/^videos\/[0-9a-f]{64}$/);
    expect(JSON.stringify(r.body)).not.toContain(key.slice(7));
    expect(env.UPLOADS.objects.get(key)!.contentType).toBe('video/mp4');
    expect(env.MEDIA.objects.size).toBe(0);
    // The stream itself was handed on, not a copy of it.
    const put = vi.spyOn(env.UPLOADS, 'put');
    await send(env, { sid: 's2' });
    expect(put.mock.calls[0][1]).toBeInstanceOf(ReadableStream);
  });

  it('is refused in the contract’s order, in plain words, before anything is stored', async () => {
    const env = on();
    expect((await send(testEnv(), {}, { type: 'text/html' })).body.error).toMatch(/switched off/);
    const cases: [Parameters<typeof send>[2], number, RegExp][] = [
      [{ type: 'audio/mpeg', length: null }, 403, /video file itself/],
      [{ length: null }, 411, /size is missing/],
      [{ length: '-1' }, 411, /size is missing/],
      [{ length: String(95 * 1024 * 1024 + 1) }, 413, /over 95 MB/],
      [{ length: '0' }, 400, /empty/],
      [{ q: '?name=x' }, 400, /length is missing/],
      [{ q: '?seconds=abc' }, 400, /length is missing/],
      [{ q: '?seconds=2.9' }, 400, /under 3 seconds/],
      [{ q: '?seconds=181' }, 400, /over 3 minutes/],
    ];
    for (const [how, status, words] of cases) {
      const r = await send(env, {}, how);
      expect([r.status, r.body.error], JSON.stringify(how)).toEqual([status, expect.stringMatching(words)]);
    }
    expect(env.UPLOADS.objects.size).toBe(0);
    expect(env.DB.raw.prepare('SELECT count(*) AS n FROM videos').get()).toEqual({ n: 0 });
    // Cut at exactly three minutes: a few hundredths over is still three minutes.
    expect((await send(env, {}, { q: '?seconds=180.04' })).status).toBe(202);
  });

  it('needs the human check, and comes from this app only', async () => {
    const env = on();
    expect((await call(env, 'GET', `/api/videos/${'a'.repeat(32)}`)).status).toBe(401);
    const res = await worker.fetch(new Request('https://app.example/api/videos?seconds=10', { method: 'POST', headers: { origin: 'https://evil.example', 'content-type': 'video/mp4', 'content-length': '3' }, body: 'abc' }), env, ctx);
    expect(res.status).toBe(403);
  });

  it('isn’t queued when it is no video at all, and counts toward the day from the third on', async () => {
    const env = on();
    const r = await send(env, {}, { body: '<html>hello</html>' });
    expect(r).toMatchObject({ status: 400, body: { error: expect.stringMatching(/isn’t a video/) } });
    expect(env.UPLOADS.objects.size).toBe(0);
    expect(await claim(env)).toBeUndefined();
    expect((await mine(env)).left).toBe(5);
    await send(env, {}, { body: 'Good morning, this is no video' });
    await send(env, {}, { body: 'GIF89a' });
    expect((await mine(env)).left).toBe(4);
    expect(env.UPLOADS.objects.size).toBe(0);
    expect(await videoLine(env, now)).toEqual({ free: 0, running: 0 });
  });

  it('knows the files phones and computers make', () => {
    const b = (...x: number[]) => new Uint8Array([...x, ...Array(16 - x.length).fill(0)]);
    const s = (t: string) => b(...[...t].map((c) => c.charCodeAt(0)));
    for (const good of [s('\0\0\0\x20ftypqt  '), s('\0\0\0\x08wide'), b(0x1a, 0x45, 0xdf, 0xa3), s('RIFF\0\0\0\0AVI '), s('FLV\x01'), b(0x30, 0x26, 0xb2, 0x75), b(0, 0, 1, 0xba)]) expect(startsLikeVideo(good)).toBe(true);
    for (const bad of [s('<!DOCTYPE html>'), s('RIFF\0\0\0\0WAVE'), s('ID3\x04'), s('PK\x03\x04'), new Uint8Array(0), b(0xff, 0xd8, 0xff)]) expect(startsLikeVideo(bad)).toBe(false);
  });

  it('knows an MPEG stream by two of its packets, not by a letter G', () => {
    const packets = (first: number, size: number) => Uint8Array.from({ length: 200 }, (_, i) => (i === first || i === first + size ? 0x47 : 0xff));
    expect(startsLikeVideo(packets(0, 188))).toBe(true);
    expect(startsLikeVideo(packets(4, 192))).toBe(true);
    const text = (s: string) => new TextEncoder().encode(s.padEnd(200, ' and more'));
    for (const bad of [text('GIF89a'), text('Good morning'), text('the Guitar'), packets(0, 188).slice(0, 100)]) expect(startsLikeVideo(bad)).toBe(false);
  });

  it('gives the place back when the file can’t be stored', async () => {
    const env = on();
    vi.spyOn(console, 'error').mockImplementation(() => {});
    env.UPLOADS.put = async () => {
      throw new Error('r2 down');
    };
    expect(await send(env)).toEqual({ status: 500, body: { error: 'something went wrong here · try again' } });
    expect(await mine(env)).toEqual({ on: true, maxMb: 95, maxSec: 180, left: 5 });
    expect(env.DB.raw.prepare('SELECT name, gone_at FROM videos').get()).toEqual({ name: '', gone_at: now });
  });

  it('is kept alive when whoever sends it disconnects: cut off it gives its place back, all here it is queued', async () => {
    const env = on();
    const up = slowUploads(env);
    const kept: Promise<unknown>[] = [];
    const wait = vi.spyOn(ctx, 'waitUntil').mockImplementation((p) => void kept.push(p));
    // One after the other: started together, either could arrive first.
    const a = send(env);
    await up.on(1);
    const b = send(env, { sid: 's2' });
    await up.on(2);
    // Handed to the runtime before the file is there, not after.
    expect(kept).toHaveLength(2);
    up.end(false, 1);
    up.end(true);
    await Promise.all(kept);
    expect((await a).status).toBe(500);
    expect((await b).status).toBe(202);
    wait.mockRestore();
  });
});

describe('the tuning and the capo', () => {
  const Q = '?name=lesson.mp4&seconds=40&alone=1';
  const said = (o: { tuning?: string; capo?: string }) => ({ q: `${Q}&${new URLSearchParams(o as Record<string, string>)}` });

  it('go to the reader and stand in the job view, before and after it is read', async () => {
    const env = on();
    const r = await send(env, {}, said({ tuning: ' dadgbe ', capo: '2' }));
    expect(r).toMatchObject({ status: 202, body: { tuning: 'drop D', capo: 2 } });
    const job = await claim(env);
    expect(job.request).toEqual({ upload: expect.stringMatching(/^[0-9a-f]{64}$/), alone: true, seconds: 40, maxSec: 180, tuning: 'drop D', capo: 2 });
    const look = async () => (await call(env, 'GET', `/api/videos/${r.body.id}`, { sid: 'friend' })).body;
    expect(await look()).toMatchObject({ state: 'running', tuning: 'drop D', capo: 2 });
    await finish(env, job, { tab: { ...TAB, tuning: [38, 45, 50, 55, 59, 64], tuningName: 'drop D', capo: 2 } });
    now += 100 * DAY;
    await sweepVideos(env, now);
    await sweep(env, now);
    expect(await look()).toMatchObject({ state: 'done', tuning: 'drop D', capo: 2, tab: { tuningName: 'drop D', capo: 2 } });
  });

  it('nobody spoke of are in neither: the reader looks for itself', async () => {
    const env = on();
    for (const how of [{ q: Q }, said({ tuning: '', capo: '' }), said({ tuning: '  ' })]) {
      const r = await send(env, { sid: Math.random().toString(36) }, how);
      expect(r.status).toBe(202);
      expect(r.body).not.toHaveProperty('tuning');
      expect(r.body).not.toHaveProperty('capo');
      expect(Object.keys((await claim(env)).request).sort()).toEqual(['alone', 'maxSec', 'seconds', 'upload']);
      const view = (await call(env, 'GET', `/api/videos/${r.body.id}`, { sid: 's1' })).body;
      expect(view).not.toHaveProperty('tuning');
      expect(view).not.toHaveProperty('capo');
    }
  });

  it('may be said one without the other; standard and no capo are something said too', async () => {
    const env = on();
    await send(env, {}, said({ capo: '0' }));
    const capo = (await claim(env)).request;
    expect(capo).toMatchObject({ capo: 0 });
    expect(capo).not.toHaveProperty('tuning');
    await send(env, {}, said({ tuning: 'E A D G B E' }));
    const tuning = (await claim(env)).request;
    expect(tuning).toMatchObject({ tuning: 'standard' });
    expect(tuning).not.toHaveProperty('capo');
  });

  it('that make no sense are refused in plain words, and nothing is stored nor counted', async () => {
    const env = on();
    const cases: [{ tuning?: string; capo?: string }, RegExp][] = [
      [{ tuning: 'very low' }, /isn’t clear · say its six strings/],
      [{ tuning: 'E B G D A E' }, /another order/],
      [{ tuning: 'E '.repeat(40) }, /too long/],
      [{ tuning: '<script>' }, /isn’t clear/],
      [{ capo: '12' }, /from 1 to 11/],
      [{ capo: '-1' }, /from 1 to 11/],
      [{ capo: '2.5' }, /from 1 to 11/],
    ];
    for (const [o, words] of cases) expect(await send(env, {}, said(o)), JSON.stringify(o)).toEqual({ status: 400, body: { error: expect.stringMatching(words) } });
    expect(env.UPLOADS.objects.size).toBe(0);
    expect((await mine(env)).left).toBe(5);
    expect(env.DB.raw.prepare('SELECT count(*) AS n FROM videos').get()).toEqual({ n: 0 });
  });

  it('a reader from before them leaves them alone: its tab is taken as ever', async () => {
    const env = on();
    const r = await send(env, {}, said({ tuning: 'open G', capo: '3' }));
    expect((await finish(env, await claim(env))).status).toBe(200);
    const view = (await call(env, 'GET', `/api/videos/${r.body.id}`, { sid: 's1' })).body;
    expect(view).toMatchObject({ state: 'done', tuning: 'open G', capo: 3, tab: { tuningName: 'standard' } });
    expect(view.tab).not.toHaveProperty('capo');
  });
});

describe('a video’s key', () => {
  const KEY = 'c0'.repeat(32);
  /** The first half of the key's SHA-256, as the page works it out. */
  const idOf = async (key: string) => Buffer.from(await crypto.subtle.digest('SHA-256', Buffer.from(key))).toString('hex').slice(0, 32);
  const withKey = async (env: TestEnv, method: string, id: string, key: string, sid = 'tomorrow') => {
    const res = await worker.fetch(new Request(`https://app.example/api/videos/${id}`, { method, headers: { origin: 'https://app.example', cookie: `fb_h=${await sign({ sid, exp: now + HOUR }, SECRET)}`, 'x-video-key': key } }), env, ctx);
    return { status: res.status, body: (await res.json()) as any };
  };

  it('says the video’s id, and is never stored nor answered', async () => {
    const env = on();
    const r = await send(env, {}, { key: KEY });
    expect(r).toMatchObject({ status: 202, body: { id: await idOf(KEY) } });
    expect(await keyedId(new Request('https://x', { headers: { 'x-video-key': KEY } }))).toBe(r.body.id);
    expect(JSON.stringify([r.body, env.DB.raw.prepare('SELECT * FROM videos').all(), env.DB.raw.prepare('SELECT * FROM jobs').all()])).not.toContain(KEY);
    for (const key of ['short', KEY.toUpperCase(), `${KEY}0`]) expect((await send(env, {}, { key })).status).toBe(400);
  });

  it('removes its tab long after the session is over; the link alone, or another key, doesn’t', async () => {
    const env = on();
    const { id } = (await send(env, {}, { key: KEY })).body;
    await finish(env, await claim(env));
    now += 100 * DAY;
    expect((await call(env, 'DELETE', `/api/videos/${id}`, { sid: 'tomorrow' })).status).toBe(403);
    expect((await withKey(env, 'DELETE', id, id + id)).status).toBe(403);
    expect((await withKey(env, 'GET', id, KEY)).body).toMatchObject({ state: 'done', mine: true });
    expect((await withKey(env, 'GET', id, 'a'.repeat(64))).body.mine).toBe(false);
    expect((await withKey(env, 'DELETE', id, KEY)).body).toEqual({ ok: true });
    expect((await withKey(env, 'GET', id, KEY)).status).toBe(404);
    expect(env.UPLOADS.objects.size).toBe(0);
  });

  it('sent again when only the answer was lost: the same video, not a second one, even with the day used up', async () => {
    const env = on({ VIDEOS_PER_DAY: '1' });
    const first = await send(env, {}, { key: KEY });
    const put = vi.spyOn(env.UPLOADS, 'put');
    expect(await send(env, {}, { key: KEY })).toMatchObject({ body: { id: first.body.id, state: 'queued', mine: true } });
    await finish(env, await claim(env));
    expect((await send(env, {}, { key: KEY })).body).toMatchObject({ state: 'done', tab: TAB });
    expect(put).toHaveBeenCalledTimes(1);
    expect(env.DB.raw.prepare('SELECT count(*) AS n FROM jobs').get()).toEqual({ n: 1 });
  });

  it('sent again while the first is still arriving, or after it was cut off: only the last is read', async () => {
    const env = on();
    const up = slowUploads(env);
    const first = send(env, {}, { key: KEY });
    await up.on(1);
    const second = send(env, {}, { key: KEY });
    await up.on(2);
    up.end(true, 1);
    expect(await first).toMatchObject({ status: 409, body: { error: expect.stringMatching(/sent again/) } });
    up.end(false);
    expect((await second).status).toBe(500);
    const third = send(env, {}, { key: KEY });
    await up.on(1);
    up.end(true);
    expect(await third).toMatchObject({ status: 202, body: { id: await idOf(KEY) } });
    expect(env.UPLOADS.objects.size).toBe(1);
    expect(await videoLine(env, now)).toEqual({ free: 1, running: 0 });
  });

  it('sent twice at the same moment: one of them', async () => {
    const env = on();
    const all = await Promise.all(Array.from({ length: 4 }, () => send(env, {}, { key: KEY })));
    expect(all.filter((r) => r.status === 202)).toHaveLength(1);
    expect(all.every((r) => r.status !== 500)).toBe(true);
    expect(env.DB.raw.prepare('SELECT count(*) AS n FROM jobs').get()).toEqual({ n: 1 });
    expect(env.UPLOADS.objects.size).toBe(1);
  });

  it('stops one still on its way, or just arrived without anyone knowing: it is never read', async () => {
    const env = on();
    const up = slowUploads(env);
    const id = await idOf(KEY);
    const a = send(env, {}, { key: KEY });
    await up.on(1);
    expect((await withKey(env, 'GET', id, KEY)).status).toBe(404);
    expect((await call(env, 'DELETE', `/api/videos/${id}`, { sid: 'other' })).status).toBe(403);
    expect((await withKey(env, 'DELETE', id, KEY)).status).toBe(200);
    // Its last byte came all the same.
    up.end(true);
    expect((await a).status).toBe(409);
    expect(env.UPLOADS.objects.size).toBe(0);
    const b = send(env, {}, { key: KEY });
    await up.on(1);
    up.end(true);
    await b;
    expect((await withKey(env, 'DELETE', id, KEY)).status).toBe(200);
    expect(await claim(env)).toBeUndefined();
    expect(env.UPLOADS.objects.size).toBe(0);
  });

  it('stops one that gets in the line while it is being stopped', async () => {
    const env = on();
    const up = slowUploads(env);
    const a = send(env, {}, { key: KEY });
    await up.on(1);
    // The stop has looked it up; before it writes, the upload arrives and is queued.
    const batch = env.DB.batch.bind(env.DB);
    env.DB.batch = (async (stmts: D1PreparedStatement[]) => {
      env.DB.batch = batch;
      up.end(true);
      expect((await a).status).toBe(202);
      return batch(stmts);
    }) as typeof env.DB.batch;
    expect((await withKey(env, 'DELETE', await idOf(KEY), KEY)).status).toBe(200);
    expect(await videoLine(env, now)).toEqual({ free: 0, running: 0 });
    expect(env.UPLOADS.objects.size).toBe(0);
  });
});

describe('the limits', () => {
  it('five a day from one session, whatever became of them', async () => {
    const env = on();
    for (let i = 0; i < 5; i++) expect((await send(env)).status).toBe(202);
    const sixth = await send(env);
    expect(sixth).toMatchObject({ status: 429, body: { error: 'that’s 5 videos from here today · send the next one tomorrow' } });
    expect((await call(env, 'GET', '/api/me', { sid: 's1' })).body.videos).toMatchObject({ on: true, left: 0, why: sixth.body.error });
    now += DAY + 1;
    expect((await send(env)).status).toBe(202);
  });

  it('hold under parallel requests: one of twelve gets the day’s last place', async () => {
    const env = on();
    for (let i = 0; i < 4; i++) await send(env);
    const all = await Promise.all(Array.from({ length: 12 }, () => send(env)));
    expect(all.filter((r) => r.status === 202).length).toBe(1);
    expect(all.filter((r) => r.status === 429).length).toBe(11);
    expect(env.UPLOADS.objects.size).toBe(5);
  });

  it('the queue takes forty', async () => {
    const env = on();
    for (let i = 0; i < 40; i++) expect((await send(env, { sid: `q${i}`, ip: `198.51.100.${i}` })).status).toBe(202);
    expect(await send(env)).toMatchObject({ status: 429, body: { error: QUEUE_FULL } });
    await claim(env);
    expect((await send(env)).status).toBe(429);
  });

  it('two at once from a session, four from an address, forty from everyone, at the same moment too', async () => {
    const env = on({ VIDEO_BUDGET_USD: '100' });
    const up = slowUploads(env);
    const from = (n: number, sid: (i: number) => string, ip: (i: number) => string) => Array.from({ length: n }, (_, i) => send(env, { sid: sid(i), ip: ip(i) }));
    const a = from(6, () => 'a', () => '10.0.0.1');
    await up.on(2);
    const b = from(9, (i) => `b${i}`, () => '10.0.0.1');
    await up.on(4);
    expect((await mine(env, 'a', '10.0.0.1')).why).toMatch(/2 videos are still on their way up from here/);
    expect((await mine(env, 'z', '10.0.0.1')).why).toMatch(/from this network/);
    expect((await mine(env, 'z', '10.0.0.2')).left).toBe(5);
    const c = from(50, (i) => `c${i}`, (i) => `10.0.1.${i}`);
    await up.on(40);
    expect((await mine(env, 'z', '10.0.0.2')).why).toMatch(/many videos are on their way/);
    up.end(true);
    const all = await Promise.all([...a, ...b, ...c]);
    expect(all.filter((r) => r.status === 202)).toHaveLength(40);
    expect(all.filter((r) => r.status === 429)).toHaveLength(25);
  });

  it('uploads that never finish take nobody else’s place, and their own day ends', async () => {
    const env = on();
    const up = slowUploads(env);
    let places = 0;
    for (let round = 0; round < 12; round++) {
      const slow = Array.from({ length: 15 }, (_, i) => send(env, { sid: `r${round}-${i % 5}`, ip: `10.0.0.${i % 3}` }));
      const refused = slow.map((p) => p.then((r) => r.status === 429));
      // Every one is either on its way up or was refused.
      for (let i = 0; i < 100; i++) await new Promise((ok) => setImmediate(ok));
      expect(await mine(env, 'honest', '198.51.100.7')).toMatchObject({ left: 5 });
      up.end(false);
      places += (await Promise.all(refused)).filter((no) => !no).length;
    }
    // Fifteen a day and the two forgiven, from each of the three addresses.
    expect(places).toBe(3 * 17);
    expect((await mine(env, 'new', '10.0.0.1')).why).toMatch(/from this network today/);
    // Nobody else's day is any shorter.
    expect(env.DB.raw.prepare('SELECT count(*) AS n FROM videos WHERE job IS NOT NULL OR gone_at IS NULL').get()).toEqual({ n: 0 });
    now += DAY + 1;
    expect((await mine(env, 'new', '10.0.0.1')).left).toBe(5);
  });

  it('forgives two that were cut off, not a third', async () => {
    const env = on();
    const put = env.UPLOADS.put;
    vi.spyOn(console, 'error').mockImplementation(() => {});
    const left: number[] = [];
    for (let i = 0; i < 4; i++) {
      env.UPLOADS.put = async () => Promise.reject(new Error('Network connection lost'));
      await send(env);
      left.push((await mine(env)).left);
    }
    expect(left).toEqual([5, 5, 4, 3]);
    env.UPLOADS.put = put;
    expect((await send(env)).status).toBe(202);
    expect((await mine(env)).left).toBe(2);
  });

  it('a new session from the same address doesn’t start a new day', async () => {
    const env = on({ VIDEOS_PER_DAY_ADDRESS: '3' });
    for (let i = 0; i < 3; i++) expect((await send(env, { sid: `a${i}`, ip: `2001:db8:1:2::${i + 1}` })).status).toBe(202);
    expect((await send(env, { sid: 'a9', ip: '2001:db8:1:2:ffff::9' })).body.error).toMatch(/from this network today/);
    expect((await send(env, { sid: 'a9', ip: '2001:db8:1:3::1' })).status).toBe(202);
    // What is kept can't be read back, and is another the next day.
    const kept = env.DB.raw.prepare('SELECT DISTINCT addr FROM videos').all() as { addr: string }[];
    expect(kept).toHaveLength(2);
    expect(kept[0].addr).toMatch(/^[0-9a-f]{24}$/);
    now += DAY;
    await send(env, { sid: 'b', ip: '2001:db8:1:2::1' });
    expect(env.DB.raw.prepare('SELECT DISTINCT addr FROM videos').all()).toHaveLength(3);
  });

  it('reads an address’s network', () => {
    expect(networkOf('203.0.113.7')).toBe('203.0.113.7');
    expect(networkOf('2001:0db8:0001:0002:aaaa:bbbb:cccc:dddd')).toBe('2001:db8:1:2');
    expect(networkOf('2001:db8::1')).toBe('2001:db8:0:0');
    expect(networkOf('::1')).toBe('0:0:0:0');
  });

  it('a day has an end for everyone together', async () => {
    const env = on({ VIDEOS_PER_DAY_ALL: '2' });
    for (let i = 0; i < 2; i++) await send(env, { sid: `s${i}`, ip: `10.0.0.${i}` });
    expect((await send(env, { sid: 'z', ip: '10.0.0.9' })).body.error).toBe('that’s all the videos for today · send yours tomorrow');
  });

  it('stops when the month has cost its budget, and starts again on the 1st', async () => {
    const env = on();
    spend(env, 5);
    expect(await send(env)).toMatchObject({ status: 429, body: { error: MONTH_FULL } });
    expect((await call(env, 'GET', '/api/me', { sid: 's1' })).body.videos).toMatchObject({ left: 0, why: MONTH_FULL });
    now = Date.UTC(2027, 0, 1);
    expect((await send(env)).status).toBe(202);
  });

  it('counts what is waiting against the month, under parallel requests too', async () => {
    // Room for the guess of about 100 seconds of video (~$0.000226 each): two of forty seconds, not three.
    const env = on({ VIDEO_BUDGET_USD: '1' });
    env.DB.raw.prepare('INSERT INTO usage (month, cpu_sec, gb_sec, disk_gb_sec) VALUES (?, ?, ?, ?)').run('2026-12', INCLUDED.cpuSec + (1 - 0.0226) / PRICE.cpuSec, INCLUDED.gbSec, INCLUDED.diskGbSec);
    const all = await Promise.all(Array.from({ length: 5 }, (_, i) => send(env, { sid: `m${i}` })));
    expect(all.filter((r) => r.status === 202).length).toBe(2);
    expect(new Set(all.filter((r) => r.status === 429).map((r) => r.body.error))).toEqual(new Set([MONTH_FULL]));
  });

  it('a file that never arrived holds its place for a while only', async () => {
    const env = on();
    env.DB.raw.prepare(`INSERT INTO videos (id, token, name, seconds, alone, bytes, created_at) VALUES ('x', 'y', 'n', 1e9, 0, 1, ?)`).run(now);
    expect((await send(env)).body.error).toBe(MONTH_FULL);
    now += SENDING_MS + 1;
    expect((await send(env)).status).toBe(202);
  });

  it('has defaults, and a var that is no number is the default', () => {
    expect(videoRules(testEnv())).toMatchObject({ on: false, maxMb: 95, maxSec: 180, perDay: 5, budgetUsd: 5, size: { vcpu: 4, memGb: 8, diskGb: 10 } });
    expect(videoRules(testEnv({ VIDEO_MAX_MB: '500', VIDEOS_PER_DAY: 'lots', VIDEO_BUDGET_USD: '-3' }))).toMatchObject({ maxMb: 100, perDay: 5, budgetUsd: 0 });
  });
});

describe('a video and a song keep to their own', () => {
  it('a video’s token is no audio upload, and an audio upload’s no video', async () => {
    const env = on();
    await send(env);
    const token = [...env.UPLOADS.objects.keys()][0].slice('videos/'.length);
    const r = await call(env, 'POST', '/api/songs', { sid: 's1', body: { artist: 'A', title: 'B', audioUpload: token } });
    expect(r).toMatchObject({ status: 400, body: { field: 'audioUpload' } });
    // Audio still goes where it went, and is read from there.
    const headers = { origin: 'https://app.example', cookie: `fb_h=${await sign({ sid: 's1', exp: now + HOUR }, SECRET)}`, 'content-type': 'audio/mpeg', 'content-length': '3' };
    const audio = (await (await worker.fetch(new Request('https://app.example/api/songs/uploads', { method: 'POST', headers, body: 'abc' }), env, ctx)).json()) as { upload: string };
    expect(env.UPLOADS.objects.has(`uploads/${audio.upload}`)).toBe(true);
    const get = async (t: string, bearer: string) => (await worker.fetch(new Request(`https://app.example/api/runner/uploads/${t}`, { headers: { authorization: `Bearer ${bearer}` } }), env, ctx)).status;
    expect(await get(audio.upload, RUNNER)).toBe(200);
    expect(await get(token, RUNNER)).toBe(200);
    // A container opens only the videos it claimed: not another's, never audio.
    const pass = await readerPass('reader-0', RUNNER, now);
    expect(await get(audio.upload, pass)).toBe(404);
    expect(await get(token, pass)).toBe(404);
    await claim(env, pass);
    expect(await get(token, pass)).toBe(200);
    expect(await get(token, await readerPass('reader-1', RUNNER, now))).toBe(404);
  });

  it('waiting videos never fill a song’s queue, nor its place in it', async () => {
    const env = on();
    for (let i = 0; i < 10; i++) await send(env, { sid: `v${i}` });
    now += 5;
    const song = await call(env, 'POST', '/api/songs', { sid: 's1', body: { artist: 'A', title: 'B' } });
    expect(song).toMatchObject({ status: 202, body: { job: { position: 0 } } });
    now += 5;
    expect((await send(env, { sid: 'last' })).body.position).toBe(10);
    // A runner from before videos asks without kinds: the song, then nothing.
    expect((await claim(env, true, '?sites=1')).kind).toBe('request');
    expect(await claim(env, true, '?sites=1')).toBeUndefined();
    expect((await claim(env, true, '?kinds=request,stems,video&sites=1')).kind).toBe('video');
    expect((await call(env, 'POST', '/api/runner/claim?kinds=all', { runner: true })).status).toBe(400);
  });
});

describe('reading a video', () => {
  it('goes from the queue to a tab at its link, and the video is gone', async () => {
    const env = on();
    const { id } = (await send(env)).body;
    const job = await claim(env);
    expect(job).toMatchObject({ kind: 'video', target: id, attempts: 1, request: { upload: expect.stringMatching(/^[0-9a-f]{64}$/), alone: true, seconds: 40, maxSec: 180 } });
    expect((await call(env, 'GET', `/api/videos/${id}`, { sid: 'x' })).body).toMatchObject({ state: 'running', text: 'starting', progress: 0, startedAt: now, mine: false });
    now += 30_000;
    const said = await call(env, 'POST', `/api/runner/jobs/${job.id}/progress`, { runner: true, body: { attempts: 1, view: { progress: 0.4, text: 'listening\nto it', pid: 3, path: '/work' } } });
    expect(said.body).toEqual({ ok: true, leaseUntil: now + LEASE_MS });
    expect((await call(env, 'GET', `/api/videos/${id}`, { sid: 'x' })).body).toMatchObject({ progress: 0.4, text: 'listening to it' });
    now += 30_000;
    expect(await finish(env, job)).toEqual({ status: 200, body: { ok: true } });
    expect([...env.UPLOADS.objects.keys()]).toEqual([`tabs/${id}.json`]);
    const done = (await call(env, 'GET', `/api/videos/${id}`, { sid: 's1' })).body;
    expect(done).toEqual({ id, state: 'done', name: 'lesson.mp4', seconds: 40, alone: true, position: 0, progress: 1, text: 'done', createdAt: now - 60_000, startedAt: now - 60_000, endedAt: now, mine: true, tab: TAB });
    // A minute of a container of 8 GiB, with the CPU the reader said.
    expect(usage(env)).toEqual({ month: '2026-12', cpu_sec: 100, gb_sec: 480, disk_gb_sec: 600, jobs: 1 });
    expect((await finish(env, job)).status).toBe(409);
    expect(usage(env)!.jobs).toBe(1);
  });

  it('refuses a tab that isn’t one, and the job goes on', async () => {
    const env = on();
    const { id } = (await send(env)).body;
    const job = await claim(env);
    expect(await finish(env, job, { tab: { ...TAB, frets: 'maybe' } })).toMatchObject({ status: 400, body: { error: expect.stringMatching(/^tab: frets/) } });
    expect(await finish(env, job, { tab: undefined })).toMatchObject({ status: 400 });
    expect(await finish(env, job, { attempts: 7 })).toMatchObject({ status: 409 });
    expect((await call(env, 'GET', `/api/videos/${id}`, { sid: 's1' })).body.state).toBe('running');
    expect((await finish(env, job)).status).toBe(200);
  });

  it('says why it failed, in the reader’s words, and the video is gone', async () => {
    const env = on();
    const { id } = (await send(env)).body;
    const job = await claim(env);
    expect((await finish(env, job, { state: 'failed', tab: undefined, view: { text: 'x', error: 'there’s no guitar in this' } })).status).toBe(200);
    expect((await call(env, 'GET', `/api/videos/${id}`, { sid: 's1' })).body).toMatchObject({ state: 'failed', error: 'there’s no guitar in this', text: 'there’s no guitar in this' });
    expect(env.UPLOADS.objects.size).toBe(0);
  });

  it('a claim that was left is made again, once; then it fails in plain words', async () => {
    const env = on();
    const { id } = (await send(env)).body;
    await claim(env);
    expect(await claim(env)).toBeUndefined();
    now += LEASE_MS + 1;
    expect(await claim(env)).toMatchObject({ attempts: 2 });
    now += LEASE_MS + 1;
    expect(await claim(env)).toBeUndefined();
    expect((await call(env, 'GET', `/api/videos/${id}`, { sid: 's1' })).body).toMatchObject({ state: 'failed', error: expect.stringMatching(/couldn’t be read, twice/) });
    expect(env.UPLOADS.objects.size).toBe(0);
  });

  it('ends one that takes too long, whatever the reader says', async () => {
    const env = on();
    const { id } = (await send(env)).body;
    const job = await claim(env);
    const say = () => call(env, 'POST', `/api/runner/jobs/${job.id}/progress`, { runner: true, body: { attempts: 1, view: { progress: 0.1, text: 'still' } } });
    now += READ_MAX_MS / 2;
    expect((await say()).status).toBe(200);
    now += READ_MAX_MS / 2;
    expect((await say()).status).toBe(409);
    expect((await call(env, 'GET', `/api/videos/${id}`, { sid: 's1' })).body).toMatchObject({ state: 'failed', error: expect.stringMatching(/too long/) });
    // No word on the CPU: every core for the quarter of an hour.
    expect(usage(env)).toMatchObject({ cpu_sec: 4 * 900, gb_sec: 8 * 900 });
  });

  it('knows how long it really was: a wrong length doesn’t make the next ones look dear', async () => {
    const env = on();
    const real = { ...TAB, seconds: 180 };
    const ids: string[] = [];
    for (let i = 0; i < 10; i++) {
      ids.push((await send(env, { sid: `s${i}`, ip: `10.0.0.${i}` }, { q: '?seconds=3' })).body.id);
      const job = await claim(env);
      now += 9 * 60_000;
      await finish(env, job, { tab: real, cost: { cpuSec: 1500 } });
    }
    expect((await call(env, 'GET', `/api/videos/${ids[0]}`, { sid: 'x' })).body).toMatchObject({ seconds: 180, tab: { seconds: 180 } });
    // Nine minutes of 8 GiB for three of video: still room for well over a hundred of them.
    env.DB.raw.prepare(`INSERT INTO users (id, google_sub, email, created_at) VALUES ('boss', '1', 'boss@example.com', 1)`).run();
    const u = (await call({ ...env, ADMIN_EMAILS: 'boss@example.com' }, 'GET', '/api/videos/usage', { sid: 's', uid: 'boss' })).body;
    expect(u.secondsLeft).toBeGreaterThan(100 * 180);
    // And no reader's word goes past what may be sent.
    await send(env, { sid: 'z', ip: '10.0.1.1' });
    await finish(env, await claim(env), { tab: { ...TAB, seconds: 3600 } });
    expect(env.DB.raw.prepare('SELECT max(seconds) AS s FROM videos').get()).toEqual({ s: 180 });
  });

  it('without a single note it ends as failed, in plain words, and no empty tab is kept', async () => {
    const env = on();
    const { id } = (await send(env)).body;
    const job = await claim(env);
    now += 60_000;
    expect((await finish(env, job, { tab: { ...TAB, notes: [] } })).status).toBe(200);
    expect((await call(env, 'GET', `/api/videos/${id}`, { sid: 's1' })).body).toMatchObject({ state: 'failed', error: expect.stringMatching(/no notes were found/) });
    expect(env.UPLOADS.objects.size).toBe(0);
    expect(usage(env)).toMatchObject({ cpu_sec: 100, jobs: 1 });
  });

  it('a second try waits behind the videos already there, whoever noticed that the first one ended', async () => {
    const env = on();
    const pass = await readerPass('reader-0', RUNNER, now);
    const a = (await send(env)).body.id;
    now += 1000;
    const b = (await send(env)).body.id;
    now += 1000;
    expect((await claim(env, pass)).target).toBe(a);
    const c = (await send(env)).body.id;
    now += 1000;
    await endRun(env, 'reader-0', now - 2000, now);
    now += 1000;
    const d = (await send(env)).body.id;
    const order: string[] = [];
    for (let i = 0; i < 4; i++) order.push((await claim(env)).target);
    expect(order).toEqual([b, c, a, d]);
    // Left by a runner nobody watches: behind what waited when its lease ran out.
    env.DB.raw.prepare(`UPDATE jobs SET state = 'done' WHERE target <> ?`).run(b);
    const e = (await send(env, { sid: 's2' })).body.id;
    now += LEASE_MS + 1;
    expect((await claim(env)).target).toBe(e);
    expect(await claim(env)).toMatchObject({ target: b, attempts: 2 });
  });

  it('a wrong report can’t make the month look free, or full', async () => {
    const env = on();
    await send(env);
    const a = await claim(env);
    now += 60_000;
    await finish(env, a, { cost: { cpuSec: 0, wallSec: 0, memGb: 0 } });
    expect(usage(env)).toMatchObject({ cpu_sec: 240, gb_sec: 480 });
    await send(env);
    const b = await claim(env);
    now += 60_000;
    await finish(env, b, { cost: { cpuSec: 1e12, wallSec: 1e12, memGb: 1e12 } });
    expect(usage(env)).toMatchObject({ cpu_sec: 480, gb_sec: 960, jobs: 2 });
    // Next to nothing isn't believed either, and the log says who said it.
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    await send(env);
    const c = await claim(env);
    now += 60_000;
    await finish(env, c, { cost: { cpuSec: 0.001 } });
    expect(usage(env)).toMatchObject({ cpu_sec: 540, jobs: 3 });
    expect(warn.mock.calls[0][0]).toMatch(/said 0\.001 s of CPU for 60 s: 60 counted/);
  });
});

describe('removing one', () => {
  it('is for who sent it: that session, or that person signed in elsewhere; the day still counts it', async () => {
    const env = on();
    const { id } = (await send(env, { uid: 'u1' })).body;
    await finish(env, await claim(env));
    expect((await call(env, 'DELETE', `/api/videos/${id}`, { sid: 'other' })).status).toBe(403);
    expect((await call(env, 'DELETE', `/api/videos/${id}`, { sid: 'other', uid: 'u2' })).status).toBe(403);
    expect((await call(env, 'DELETE', `/api/videos/${id}`, { sid: 'other', uid: 'u1' })).body).toEqual({ ok: true });
    expect(env.UPLOADS.objects.size).toBe(0);
    expect((await call(env, 'GET', `/api/videos/${id}`, { sid: 's1' })).status).toBe(404);
    expect((await call(env, 'DELETE', `/api/videos/${id}`, { sid: 's1' })).status).toBe(404);
    expect((await call(env, 'GET', '/api/me', { sid: 's1' })).body.videos.left).toBe(4);
    expect(env.DB.raw.prepare('SELECT name FROM videos').get()).toEqual({ name: '' });
  });

  it('while it waits: nobody reads it; while it is read: the reader is told, and it is paid for', async () => {
    const env = on();
    const a = (await send(env)).body.id;
    expect((await call(env, 'DELETE', `/api/videos/${a}`, { sid: 's1' })).status).toBe(200);
    expect(await claim(env)).toBeUndefined();
    const b = (await send(env)).body.id;
    const job = await claim(env);
    now += 10_000;
    expect((await call(env, 'DELETE', `/api/videos/${b}`, { sid: 's1' })).status).toBe(200);
    expect(usage(env)).toMatchObject({ cpu_sec: 40, jobs: 1 });
    expect((await finish(env, job)).status).toBe(409);
    expect(env.UPLOADS.objects.size).toBe(0);
    expect(await videoLine(env, now)).toEqual({ free: 0, running: 0 });
  });

  it('keeps no tab of one removed just as it finished', async () => {
    const env = on();
    const { id } = (await send(env)).body;
    const job = await claim(env);
    const put = env.UPLOADS.put.bind(env.UPLOADS);
    env.UPLOADS.put = (async (k: string, ...rest: [any, any]) => {
      const r = await put(k, ...rest);
      if (k.startsWith('tabs/')) await call(env, 'DELETE', `/api/videos/${id}`, { sid: 's1' }).then(() => put(k, 'late'));
      return r;
    }) as typeof env.UPLOADS.put;
    expect((await finish(env, job)).status).toBe(409);
    expect(env.UPLOADS.objects.size).toBe(0);
  });

  it('says the same for a link that never was', async () => {
    const env = on();
    for (const id of ['a'.repeat(32), 'nope', "1' OR 1=1", 'A'.repeat(32)]) expect(await call(env, 'GET', `/api/videos/${encodeURIComponent(id)}`, { sid: 's' })).toEqual({ status: 404, body: { error: expect.stringMatching(/no tab at this link/) } });
  });
});

describe('a container’s pass', () => {
  it('is known by its signature, names its reader and ends by itself', async () => {
    const env = { RUNNER_TOKEN: RUNNER };
    const as = (t: string) => new Request('https://x', { headers: { authorization: `Bearer ${t}` } });
    const pass = await readerPass('reader-1', RUNNER, now);
    expect(pass).not.toContain(RUNNER);
    expect(await whoRuns(as(pass), env, now)).toMatchObject({ reader: 'reader-1' });
    expect(await whoRuns(as(pass), env, now + 12 * HOUR)).toBeNull();
    expect(await whoRuns(as(`${pass}x`), env, now)).toBeNull();
    expect(await whoRuns(as(await readerPass('reader-1', 'another', now)), env, now)).toBeNull();
    // A session's cookie is no pass, even were the two secrets the same.
    expect(await whoRuns(as(await sign({ sid: 's', exp: now + HOUR }, RUNNER)), env, now)).toBeNull();
    expect(await whoRuns(as(RUNNER), env, now)).toEqual({ reader: null, until: Infinity });
    expect(await whoRuns(as(pass), {}, now)).toBeNull();
  });

  it('opens videos only: not songs, tracks, media or the catalog', async () => {
    const env = on();
    const runner = await readerPass('reader-0', RUNNER, now);
    await call(env, 'POST', '/api/songs', { sid: 's1', body: { artist: 'A', title: 'B' } });
    expect((await call(env, 'POST', '/api/runner/claim?kinds=request', { runner })).status).toBe(204);
    const song = await claim(env, true, '?kinds=request&sites=1');
    expect((await call(env, 'POST', `/api/runner/jobs/${song.id}/finish`, { runner, body: { state: 'failed', view: {}, attempts: 1 } })).status).toBe(404);
    for (const [m, path] of [
      ['GET', 'state'],
      ['DELETE', 'songs/a-b'],
      ['PUT', 'songs/a-b'],
      ['PUT', 'tracks/a-b'],
      ['PUT', 'media/audio/a-b.0123456789abcdef.m4a'],
      ['GET', 'songs/a-b'],
      ['GET', 'tracks/a-b'],
      ['GET', 'media/audio/a-b.0123456789abcdef.m4a'],
    ])
      expect((await call(env, m, `/api/runner/${path}`, { runner, body: m === 'PUT' ? {} : undefined })).status, path).toBe(403);
  });

  it('gives back no song’s job, and a video’s job is not given back this way', async () => {
    const env = on();
    const runner = await readerPass('reader-0', RUNNER, now);
    await call(env, 'POST', '/api/songs', { sid: 's1', body: { artist: 'A', title: 'B' } });
    const song = await claim(env, true, '?kinds=request&sites=1');
    expect((await call(env, 'POST', `/api/runner/jobs/${song.id}/release`, { runner, body: { attempts: 1 } })).status).toBe(404);
    await send(env);
    const video = await claim(env, runner);
    expect((await call(env, 'POST', `/api/runner/jobs/${video.id}/release`, { runner, body: { attempts: 1 } })).status).toBe(400);
    expect((await call(env, 'POST', `/api/runner/jobs/${song.id}/release`, { runner: true, body: { attempts: 1 } })).status).toBe(200);
  });

  it('gets no more work in its last hour, when videos are off, or once the month is over', async () => {
    const env = on();
    const { id } = (await send(env)).body;
    const runner = await readerPass('reader-0', RUNNER, now);
    now += 11 * HOUR + 1;
    expect(await claim(env, runner)).toBeUndefined();
    const fresh = await readerPass('reader-0', RUNNER, now);
    expect(await claim({ ...env, ALLOW_VIDEOS: 'off' }, fresh)).toBeUndefined();
    spend(env, 5);
    expect(await claim(env, fresh)).toBeUndefined();
    expect((await call(env, 'GET', `/api/videos/${id}`, { sid: 's1' })).body).toMatchObject({ state: 'failed', error: MONTH_FULL });
    expect(env.UPLOADS.objects.size).toBe(0);
  });
});

describe('a container that stopped', () => {
  it('gives its video back to the line at once, and pays for the time', async () => {
    const env = on();
    const { id } = (await send(env)).body;
    const pass = await readerPass('reader-0', RUNNER, now);
    const start = now;
    now += 20_000;
    await claim(env, pass);
    now += 40_000;
    expect(await endRun(env, 'reader-0', start, now)).toEqual({ ended: 0, left: 1 });
    expect(usage(env)).toMatchObject({ cpu_sec: 240, gb_sec: 480, disk_gb_sec: 600, jobs: 0 });
    expect((await call(env, 'GET', `/api/videos/${id}`, { sid: 's1' })).body).toMatchObject({ state: 'queued', text: 'it stopped part-way · starting again', position: 0 });
    // Its second try, the last: it ends there, and its time isn't counted twice.
    const again = now;
    await claim(env, pass);
    now += 30_000;
    expect(await endRun(env, 'reader-0', again, now)).toEqual({ ended: 0, left: 1 });
    expect(usage(env)).toMatchObject({ cpu_sec: 360, gb_sec: 720, jobs: 1 });
    expect((await call(env, 'GET', `/api/videos/${id}`, { sid: 's1' })).body.state).toBe('failed');
    expect(env.UPLOADS.objects.size).toBe(0);
  });

  it('pays for starting and waiting, and leaves other readers’ videos alone', async () => {
    const env = on();
    await send(env);
    await send(env);
    const start = now;
    now += 10_000;
    const mine = await claim(env, await readerPass('reader-0', RUNNER, start));
    const hand = await claim(env);
    now += 50_000;
    await finish(env, mine);
    now += 20_000;
    expect(await endRun(env, 'reader-0', start, now)).toEqual({ ended: 1, left: 0 });
    // 80 s of a container: 50 of them the video's, 30 starting and waiting with a little CPU.
    expect(usage(env)).toMatchObject({ cpu_sec: 110, gb_sec: 640, disk_gb_sec: 800 });
    expect((await finish(env, hand)).status).toBe(200);
  });
});

describe('what it cost', () => {
  it('is for an admin', async () => {
    const env = on({ ADMIN_EMAILS: 'boss@example.com' });
    env.DB.raw.prepare(`INSERT INTO users (id, google_sub, email, created_at) VALUES ('boss', '1', 'boss@example.com', 1), ('other', '2', 'other@example.com', 1)`).run();
    expect((await call(env, 'GET', '/api/videos/usage', { sid: 's' })).status).toBe(403);
    expect((await call(env, 'GET', '/api/videos/usage', { sid: 's', uid: 'other' })).status).toBe(403);
    env.DB.raw.prepare('INSERT INTO usage (month, cpu_sec, gb_sec, jobs) VALUES (?, ?, ?, ?)').run('2026-12', INCLUDED.cpuSec + 50_000, 1000, 500);
    spend(env, 2, '2026-11');
    const u = (await call(env, 'GET', '/api/videos/usage', { sid: 's', uid: 'boss' })).body;
    expect(u).toMatchObject({ on: true, month: '2026-12', usd: 1, budgetUsd: 5, jobs: 500, waiting: 0, usdPerVideo: 0.0029 });
    expect(u.secondsLeft).toBeGreaterThan(10_000);
    expect(u.months.map((m: { month: string; usd: number }) => [m.month, m.usd])).toEqual([
      ['2026-12', 1],
      ['2026-11', 2],
    ]);
  });
});

describe('the daily sweep of videos', () => {
  it('removes a video nobody read within a day, and says so', async () => {
    const env = on();
    const { id } = (await send(env)).body;
    now += DAY - 1;
    const fresh = (await send(env, { sid: 's2' })).body.id;
    now += 2;
    expect(await sweepVideos(env, now)).toEqual({ late: 1, files: 0, old: 0 });
    expect((await call(env, 'GET', `/api/videos/${id}`, { sid: 's1' })).body).toMatchObject({ state: 'failed', error: expect.stringMatching(/within a day/) });
    expect((await call(env, 'GET', `/api/videos/${fresh}`, { sid: 's1' })).body.state).toBe('queued');
    expect(env.UPLOADS.objects.size).toBe(1);
  });

  it('forgets the addresses once their day can’t be asked about any more', async () => {
    const env = on();
    await send(env);
    now += DAY;
    await send(env);
    now += DAY + 1;
    await sweepVideos(env, now);
    expect(env.DB.raw.prepare('SELECT addr FROM videos ORDER BY created_at').all()).toEqual([{ addr: null }, { addr: expect.stringMatching(/^[0-9a-f]{24}$/) }]);
  });

  it('removes a file whatever lost track of it, and nothing that isn’t a video', async () => {
    const env = on();
    for (const k of ['videos/lost', 'videos/new', 'tabs/x.json', 'uploads/y']) await env.UPLOADS.put(k, 'x');
    for (const [k, o] of env.UPLOADS.objects) o.uploaded = new Date(k === 'videos/new' ? now : now - 3 * DAY);
    env.DB.raw.prepare(`INSERT INTO videos (id, token, name, seconds, alone, bytes, created_at) VALUES ('h', 'half', 'n', 5, 0, 1, ?)`).run(now - HOUR);
    await env.UPLOADS.put('videos/half', 'x');
    expect((await sweepVideos(env, now)).files).toBe(2);
    expect([...env.UPLOADS.objects.keys()].sort()).toEqual(['tabs/x.json', 'uploads/y', 'videos/new']);
  });

  it('keeps a tab for half a year and a failed one two weeks; the songs’ sweep touches neither', async () => {
    const env = on();
    const good = (await send(env)).body.id;
    await finish(env, await claim(env));
    const bad = (await send(env)).body.id;
    await finish(env, await claim(env), { state: 'failed' });
    now += KEEP_MS + 1;
    await sweep(env, now);
    expect((await call(env, 'GET', `/api/videos/${bad}`, { sid: 's1' })).status).toBe(200);
    expect((await sweepVideos(env, now)).old).toBe(1);
    expect((await call(env, 'GET', `/api/videos/${bad}`, { sid: 's1' })).status).toBe(404);
    expect((await call(env, 'GET', `/api/videos/${good}`, { sid: 's1' })).body.tab).toEqual(TAB);
    now += TAB_KEEP_MS;
    expect((await sweepVideos(env, now)).old).toBe(1);
    expect((await call(env, 'GET', `/api/videos/${good}`, { sid: 's1' })).status).toBe(404);
    expect(env.UPLOADS.objects.size).toBe(0);
    expect(env.DB.raw.prepare('SELECT count(*) AS n FROM jobs').get()).toEqual({ n: 0 });
  });
});

describe('without videos', () => {
  it('everything is as before: off, not mentioned by a limit, no container woken', async () => {
    const env = testEnv();
    expect((await call(env, 'GET', '/api/me', { sid: 's1' })).body.videos).toEqual({ on: false, maxMb: 95, maxSec: 180, left: 0 });
    expect((await send(env)).status).toBe(403);
  });
});
