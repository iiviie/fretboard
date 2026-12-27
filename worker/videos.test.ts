import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { KEEP_MS } from '../server/songs/jobState';
import { INCLUDED, PRICE } from './budget';
import { sign } from './cookies';
import { sweep } from './cron';
import { readerPass, whoRuns } from './guard';
import { LEASE_MS } from './jobs';
import { call, ctx, RUNNER, SECRET, testEnv, type TestEnv } from './testkit';
import { MONTH_FULL, networkOf, SENDING_MS, videoRules } from './videoLimits';
import { endRun, READ_MAX_MS, startsLikeVideo, sweepVideos, TAB_KEEP_MS, videoLine } from './videos';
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

async function send(env: TestEnv, who: { sid?: string; uid?: string; ip?: string } = {}, how: { q?: string; body?: string; type?: string; length?: string | null } = {}) {
  const body = how.body ?? MP4;
  const exp = now + HOUR;
  const cookie = [`fb_h=${await sign({ sid: who.sid ?? 's1', exp }, SECRET)}`, who.uid ? `fb_u=${await sign({ uid: who.uid, exp }, SECRET)}` : ''].filter(Boolean).join('; ');
  const headers: Record<string, string> = { origin: 'https://app.example', cookie, 'content-type': how.type ?? 'video/mp4', 'cf-connecting-ip': who.ip ?? '203.0.113.7' };
  if (how.length !== null) headers['content-length'] = how.length ?? String(body.length);
  const res = await worker.fetch(new Request(`https://app.example/api/videos${how.q ?? '?name=lesson.mp4&seconds=40&alone=1'}`, { method: 'POST', headers, body }), env, ctx);
  return { status: res.status, body: (await res.json()) as any };
}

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

  it('isn’t queued when it is no video at all, and still counts toward the day', async () => {
    const env = on();
    const r = await send(env, {}, { body: '<html>hello</html>' });
    expect(r).toMatchObject({ status: 400, body: { error: expect.stringMatching(/isn’t a video/) } });
    expect(env.UPLOADS.objects.size).toBe(0);
    expect(await claim(env)).toBeUndefined();
    expect((await call(env, 'GET', '/api/me', { sid: 's1' })).body.videos.left).toBe(4);
    expect(await videoLine(env, now)).toEqual({ free: 0, running: 0 });
  });

  it('knows the files phones and computers make', () => {
    const b = (...x: number[]) => new Uint8Array([...x, ...Array(16 - x.length).fill(0)]);
    const s = (t: string) => b(...[...t].map((c) => c.charCodeAt(0)));
    for (const good of [s('\0\0\0\x20ftypqt  '), s('\0\0\0\x08wide'), b(0x1a, 0x45, 0xdf, 0xa3), s('RIFF\0\0\0\0AVI '), s('FLV\x01'), b(0x30, 0x26, 0xb2, 0x75), b(0, 0, 1, 0xba)]) expect(startsLikeVideo(good)).toBe(true);
    for (const bad of [s('<!DOCTYPE html>'), s('RIFF\0\0\0\0WAVE'), s('ID3\x04'), s('PK\x03\x04'), new Uint8Array(0), b(0xff, 0xd8, 0xff)]) expect(startsLikeVideo(bad)).toBe(false);
  });

  it('gives the place back when the file can’t be stored', async () => {
    const env = on();
    vi.spyOn(console, 'error').mockImplementation(() => {});
    env.UPLOADS.put = async () => {
      throw new Error('r2 down');
    };
    expect(await send(env)).toEqual({ status: 500, body: { error: 'something went wrong here · try again' } });
    expect(env.DB.raw.prepare('SELECT count(*) AS n FROM videos').get()).toEqual({ n: 0 });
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

  it('holds under parallel requests: five of twelve get in, and the queue takes forty', async () => {
    const env = on();
    const all = await Promise.all(Array.from({ length: 12 }, () => send(env, { sid: 'p' })));
    expect(all.filter((r) => r.status === 202).length).toBe(5);
    expect(all.filter((r) => r.status === 429).length).toBe(7);
    const more = await Promise.all(Array.from({ length: 40 }, (_, i) => send(env, { sid: `q${i}`, ip: `198.51.100.${i}` })));
    expect(more.filter((r) => r.status === 202).length).toBe(35);
    expect(more.find((r) => r.status === 429)!.body.error).toBe('40 videos are already waiting · try again in a few minutes');
    expect(env.UPLOADS.objects.size).toBe(40);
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
    expect((await claim(env, true, '')).kind).toBe('request');
    expect(await claim(env, true, '')).toBeUndefined();
    expect((await claim(env, true, '?kinds=request,stems,video')).kind).toBe('video');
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
    const song = await claim(env, true, '?kinds=request');
    expect((await call(env, 'POST', `/api/runner/jobs/${song.id}/finish`, { runner, body: { state: 'failed', view: {}, attempts: 1 } })).status).toBe(404);
    for (const [m, path] of [
      ['GET', 'state'],
      ['DELETE', 'songs/a-b'],
      ['PUT', 'songs/a-b'],
      ['PUT', 'tracks/a-b'],
      ['PUT', 'media/audio/a-b.0123456789abcdef.m4a'],
    ])
      expect((await call(env, m, `/api/runner/${path}`, { runner, body: m === 'PUT' ? {} : undefined })).status, path).toBe(403);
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
