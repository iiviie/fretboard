import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { hrefFor, parseRoute } from './routes';
import { parseMe } from './session';
import { SteadyClock } from './videoDeck';
import { toDrop } from './videoFiles';
import { clockWords, forgetVideo, jobWords, myVideos, noteEnded, plainName, problemWith, rememberVideo, removeVideo, sizeWords, videoJob, videoType } from './videos';

const ID = 'ab12'.repeat(8);
const here = { maxMb: 95, maxSec: 180 };

describe('routes', () => {
  it('goes to the page, and to one video by its id only', () => {
    expect(parseRoute(hrefFor.video())).toEqual({ name: 'video' });
    expect(parseRoute(hrefFor.video(ID))).toEqual({ name: 'video', id: ID });
    expect(parseRoute('#/video/../secrets')).toEqual({ name: 'home' });
    expect(parseRoute(`#/video/${ID}0`)).toEqual({ name: 'home' });
  });
});

describe('what may be sent', () => {
  it('is off unless the server says on', () => {
    expect(parseMe({}).videos.on).toBe(false);
    expect(parseMe({ videos: { on: true, maxMb: 50, maxSec: 60, left: 0, why: 'that’s all for today' } }).videos).toEqual({ on: true, maxMb: 50, maxSec: 60, left: 0, why: 'that’s all for today' });
    expect(parseMe({ videos: { on: true, maxMb: 'lots', left: -2 } }).videos).toEqual({ on: true, maxMb: 95, maxSec: 180, left: 0 });
  });
  it('says in plain words what is wrong with a file', () => {
    expect(problemWith({ size: 12e6 }, 37, here)).toBeNull();
    expect(problemWith({ size: 12e6 }, 180.3, here)).toBeNull();
    expect(problemWith({ size: 12e6 }, 1, here)).toMatch(/under 3 seconds/);
    expect(problemWith({ size: 12e6 }, 252, here)).toMatch(/4:12 long · up to 3:00/);
    expect(problemWith({ size: 210e6 }, 60, here)).toMatch(/210 MB · up to 95 MB/);
  });
  it('knows a video by its type, or by its name when the browser gives none', () => {
    expect(videoType({ name: 'a.mov', type: 'video/quicktime' })).toBe('video/quicktime');
    expect(videoType({ name: 'a.MKV', type: '' })).toBe('video/x-matroska');
    expect(videoType({ name: 'a.mp3', type: 'audio/mpeg' })).toBeNull();
    expect(videoType({ name: 'notes', type: '' })).toBeNull();
  });
});

describe('words', () => {
  it('for times, sizes and names', () => {
    expect([0.4, 37.2, 59.7, 180].map(clockWords)).toEqual(['0:00', '0:37', '1:00', '3:00']);
    expect(sizeWords(37, 12.3e6)).toBe('0:37 · 12 MB');
    expect(plainName('my riff.final.MOV')).toBe('my riff.final');
    expect(plainName('.mp4')).toBe('.mp4');
  });
  it('for where a video is', () => {
    const j = { state: 'queued' as const, position: 2, text: '' };
    expect(jobWords(j)).toBe('waiting · 2 videos ahead');
    expect(jobWords({ ...j, position: 1 })).toBe('waiting · 1 video ahead');
    expect(jobWords({ ...j, position: 0 })).toBe('starting');
    expect(jobWords({ ...j, state: 'running', text: 'listening' })).toBe('listening');
    expect(jobWords({ ...j, state: 'failed', error: 'no guitar in it' })).toBe('no guitar in it');
  });
});

describe('which kept files go', () => {
  const kept = [1, 2, 3].map((n) => ({ id: String(n), at: n, size: 100 }));
  it('none while there is room', () => expect(toDrop(kept, 100, 4, 400)).toEqual([]));
  it('the oldest when there are too many, or too much', () => {
    expect(toDrop(kept, 100, 3, 1000)).toEqual(['1']);
    expect(toDrop(kept, 250, 9, 400)).toEqual(['2', '1']);
    expect(toDrop(kept, 9999, 9, 400)).toEqual(['3', '2', '1']);
  });
});

describe('the videos of this browser, and the server', () => {
  const answers: [status: number, body: unknown][] = [];
  const asked: string[] = [];
  beforeEach(() => {
    const kept = new Map<string, string>();
    vi.stubGlobal('localStorage', { getItem: (k: string) => kept.get(k) ?? null, setItem: (k: string, v: string) => void kept.set(k, v), removeItem: (k: string) => void kept.delete(k) });
    vi.stubGlobal('fetch', async (url: string, init?: RequestInit) => {
      asked.push(`${init?.method ?? 'GET'} ${url}`);
      const [status, body] = answers.shift()!;
      return new Response(JSON.stringify(body), { status });
    });
    asked.length = answers.length = 0;
  });
  afterEach(() => vi.unstubAllGlobals());

  it('keeps a list, newest first, and how each ended', () => {
    rememberVideo({ id: ID, name: 'a.mp4', seconds: 10, at: 1 });
    rememberVideo({ id: '0'.repeat(32), name: 'b.mp4', seconds: 20, at: 2 });
    noteEnded(ID, 'done');
    expect(myVideos().map((v) => [v.name, v.ended])).toEqual([['b.mp4', undefined], ['a.mp4', 'done']]);
    forgetVideo(ID);
    expect(myVideos().map((v) => v.name)).toEqual(['b.mp4']);
  });
  it('reads a job, with its tab when it has one', async () => {
    answers.push([200, { id: ID, state: 'running', name: 'a.mp4', seconds: 10, progress: 1.7, text: 'listening' }], [200, { id: ID, state: 'done', tab: { notes: [] } }]);
    expect(await videoJob(ID)).toMatchObject({ state: 'running', progress: 1, position: 0, tab: null });
    expect((await videoJob(ID)).tab).toMatchObject({ notes: [], tuningName: 'standard' });
    expect(asked[0]).toBe(`GET /api/videos/${ID}`);
  });
  it('passes on the server’s plain words when there is none', async () => {
    answers.push([404, { error: 'no such video' }]);
    await expect(videoJob(ID)).rejects.toMatchObject({ message: 'no such video', status: 404 });
  });
  it('removing one takes it off the list, also when the server no longer has it', async () => {
    rememberVideo({ id: ID, name: 'a.mp4', seconds: 10, at: 1 });
    answers.push([500, { error: 'not now' }], [404, {}]);
    await expect(removeVideo(ID)).rejects.toThrow('not now');
    expect(myVideos().length).toBe(1);
    await removeVideo(ID);
    expect(myVideos()).toEqual([]);
    expect(asked).toEqual([`DELETE /api/videos/${ID}`, `DELETE /api/videos/${ID}`]);
  });
});

describe('the steady clock', () => {
  const FRAME = 1000 / 60;
  /** Runs it against a player that reports `heard(ms)`, a frame at a time. */
  const run = (c: SteadyClock, from: number, to: number, heard: (ms: number) => number, rate = 1) => {
    const out: { ms: number; t: number }[] = [];
    for (let ms = from; ms < to; ms += FRAME) out.push({ ms, t: c.tick(ms, heard(ms), rate) });
    return out;
  };
  it('waits for the player to move, then runs with it', () => {
    const c = new SteadyClock();
    c.hold(5);
    const out = run(c, 0, 1000, (ms) => (ms < 200 ? 5 : 5 + (ms - 200) / 1000));
    expect(out.filter((o) => o.ms < 200).every((o) => o.t === 5)).toBe(true);
    expect(out[out.length - 1].t).toBeCloseTo(5 + (out[out.length - 1].ms - 200) / 1000, 2);
  });
  it('glides over uneven reports: even steps, never back', () => {
    for (const rate of [1, 0.25]) {
      const c = new SteadyClock();
      c.hold(0);
      // Told only every 40 ms where it is, in steps.
      const out = run(c, 0, 10_000, (ms) => (Math.floor(ms / 40) * 40 * rate) / 1000, rate).slice(60);
      const steps = out.slice(1).map((o, i) => (o.t - out[i].t) * 1000);
      expect(Math.min(...steps)).toBeGreaterThan(FRAME * rate * 0.85);
      expect(Math.max(...steps)).toBeLessThan(FRAME * rate * 1.15);
      for (const o of out) expect(Math.abs(o.t - (o.ms * rate) / 1000)).toBeLessThan(0.045 * rate);
    }
  });
  it('jumps when the player jumped, and stops when it stopped', () => {
    const c = new SteadyClock();
    c.hold(0);
    const heard = (ms: number) => (ms < 1000 ? ms / 1000 : ms < 2000 ? 20 + (ms - 1000) / 1000 : 21);
    const out = run(c, 0, 3000, heard);
    expect(out.find((o) => o.ms >= 1000)!.t).toBeCloseTo(20, 1);
    expect(out[out.length - 1].t).toBe(21);
    expect(Math.max(...out.map((o) => o.t))).toBeLessThan(21.15);
  });
});
