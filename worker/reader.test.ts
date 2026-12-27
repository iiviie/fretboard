import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { INCLUDED, PRICE } from './budget';
import { sign } from './cookies';
import { whoRuns } from './guard';
import { LEASE_MS } from './jobs';
import { restMs, VideoReader, wakeReaders } from './reader';
import { call, ctx as plain, RUNNER, SECRET, testEnv, type TestEnv } from './testkit';
import { MONTH_FULL } from './videoLimits';
import { READ_MAX_MS } from './videos';
import worker from './index';

const MIN = 60_000;
let now = 0;
beforeEach(() => {
  now = Date.UTC(2026, 11, 10, 12);
  vi.spyOn(Date, 'now').mockImplementation(() => now);
  vi.spyOn(console, 'error').mockImplementation(() => {});
});
afterEach(() => vi.restoreAllMocks());

/** Lets every promise already on its way finish. */
const settle = async () => {
  for (let i = 0; i < 30; i++) await new Promise((ok) => setImmediate(ok));
};

/** A Durable Object's ctx: storage, one alarm, and a container that runs until told otherwise. */
function fakeObject(running = false, images: Record<string, string> = { reader: 'registry/video-reader@sha256:1' }) {
  const kept = new Map<string, unknown>();
  let over: { resolve: () => void; reject: (e: unknown) => void } | null = null;
  const starts: any[] = [];
  const at = { alarm: null as number | null, timeout: 0 };
  const box = {
    running,
    images,
    start(o: unknown) {
      if (box.running) throw new Error('already running');
      box.running = true;
      starts.push(o);
    },
    monitor: () => new Promise<void>((resolve, reject) => (over = { resolve, reject })),
    async destroy(e?: unknown) {
      box.running = false;
      if (e) over?.reject(e);
      else over?.resolve();
    },
    async setInactivityTimeout(ms: number) {
      at.timeout = ms;
    },
  };
  const storage = {
    get: async (k: string) => structuredClone(kept.get(k)),
    put: async (k: string | Record<string, unknown>, v?: unknown) => void (typeof k === 'string' ? kept.set(k, v) : Object.entries(k).forEach(([a, b]) => kept.set(a, b))),
    delete: async (k: string) => kept.delete(k),
    getAlarm: async () => at.alarm,
    setAlarm: async (t: number) => void (at.alarm = t),
  };
  return {
    ctx: { container: box, storage, waitUntil() {} } as unknown as DurableObjectState,
    box,
    starts,
    kept,
    at,
    async exit(e?: unknown) {
      box.running = false;
      if (e) over?.reject(e);
      else over?.resolve();
      await settle();
    },
  };
}

/** An env whose READER namespace makes objects by name, over the stand-ins above. */
function withReaders(over: Partial<TestEnv> = {}, make = () => fakeObject()) {
  const env = testEnv({ ALLOW_VIDEOS: 'on', ...over });
  const objects = new Map<string, ReturnType<typeof fakeObject> & { reader: VideoReader }>();
  env.READER = {
    idFromName: (n: string) => n,
    get(n: string) {
      if (!objects.has(n)) {
        const o = make();
        objects.set(n, { ...o, reader: new VideoReader(o.ctx, env) });
      }
      return { fetch: (u: string) => objects.get(n)!.reader.fetch(new Request(u)) };
    },
  } as unknown as DurableObjectNamespace;
  /** The object's alarm goes off, as it was set. */
  const ring = async (n = 'reader-0') => {
    const o = objects.get(n)!;
    expect(o.at.alarm).not.toBeNull();
    now = Math.max(now, o.at.alarm!);
    o.at.alarm = null;
    await o.reader.alarm();
    await settle();
  };
  return { env, objects, ring };
}

let sent = 0;
async function send(env: TestEnv): Promise<string> {
  const body = '\0\0\0\x20ftypisom';
  const headers = { origin: 'https://app.example', cookie: `fb_h=${await sign({ sid: `s${sent++}`, exp: now + MIN }, SECRET)}`, 'content-type': 'video/mp4', 'content-length': String(body.length) };
  const later: Promise<unknown>[] = [];
  const res = await worker.fetch(new Request('https://app.example/api/videos?seconds=40', { method: 'POST', headers, body }), env, { ...plain, waitUntil: (p: Promise<unknown>) => void later.push(p) } as ExecutionContext);
  expect(res.status).toBe(202);
  await Promise.all(later);
  return ((await res.json()) as { id: string }).id;
}

const claim = async (env: TestEnv, pass: string) => (await call(env, 'POST', '/api/runner/claim', { runner: pass })).body?.job;
const fail = (env: TestEnv, pass: string, job: { id: string; attempts: number }) => call(env, 'POST', `/api/runner/jobs/${job.id}/finish`, { runner: pass, body: { state: 'failed', view: { error: 'no guitar' }, attempts: job.attempts, cost: { cpuSec: 50 } } });
const look = async (env: TestEnv, id: string) => (await call(env, 'GET', `/api/videos/${id}`, { sid: 'x' })).body;

describe('starting the container', () => {
  it('a video sent starts one, with the size, the API and a pass of its own, never the runner’s token', async () => {
    const { env, objects } = withReaders({ READER_VCPU: '2', READER_MEM_MIB: '6144' });
    await send(env);
    const o = objects.get('reader-0')!;
    expect(o.starts).toHaveLength(1);
    const { env: given, ...how } = o.starts[0];
    expect(how).toEqual({ image: 'registry/video-reader@sha256:1', instance: { vcpu: 2, memoryMib: 6144, diskMb: 10_000 }, enableInternet: true });
    expect(Object.keys(given).sort()).toEqual(['FRETBOARD_API', 'FRETBOARD_RUNNER_TOKEN']);
    expect(given.FRETBOARD_API).toBe('https://app.example');
    expect(given.FRETBOARD_RUNNER_TOKEN).not.toContain(RUNNER);
    expect(await whoRuns(new Request('https://x', { headers: { authorization: `Bearer ${given.FRETBOARD_RUNNER_TOKEN}` } }), env, now)).toMatchObject({ reader: 'reader-0' });
    expect(o.at).toEqual({ alarm: now + MIN, timeout: 5 * MIN });
  });

  it('as many as there are videos, up to the limit, and none twice', async () => {
    const { env, objects } = withReaders({ VIDEO_READERS: '2' });
    await send(env);
    expect([...objects.keys()]).toEqual(['reader-0']);
    for (let i = 0; i < 3; i++) await send(env);
    expect([...objects.keys()].sort()).toEqual(['reader-0', 'reader-1']);
    for (const o of objects.values()) expect(o.starts).toHaveLength(1);
    // Two wakes at the same moment.
    const o = fakeObject();
    const r = new VideoReader(o.ctx, env);
    await Promise.all([1, 2, 3].map(() => r.fetch(new Request('https://reader/wake?name=reader-2'))));
    expect(o.starts).toHaveLength(1);
  });

  it('none without work, with videos off, or without the binding', async () => {
    const { env, objects } = withReaders();
    expect(await wakeReaders(env)).toBe(0);
    await send({ ...env, READER: undefined });
    expect(objects.size).toBe(0);
    expect(await wakeReaders({ ...env, ALLOW_VIDEOS: undefined })).toBe(0);
    expect(await wakeReaders(env)).toBe(1);
  });

  it('none once the month is over: whoever waits is told', async () => {
    const { env, objects } = withReaders();
    const id = await send({ ...env, READER: undefined });
    env.DB.raw.prepare('INSERT INTO usage (month, cpu_sec) VALUES (?, ?)').run('2026-12', INCLUDED.cpuSec + 5 / PRICE.cpuSec);
    await wakeReaders(env);
    expect(objects.get('reader-0')!.starts).toHaveLength(0);
    expect(await look(env, id)).toMatchObject({ state: 'failed', error: MONTH_FULL });
  });

  it('a broken object never breaks the sending', async () => {
    const { env } = withReaders();
    env.READER!.get = () => {
      throw new Error('no such namespace');
    };
    await send(env);
  });

  it('the cron starts one for a video nobody is reading', async () => {
    const { env, objects } = withReaders();
    await send({ ...env, READER: undefined });
    const later: Promise<unknown>[] = [];
    await worker.scheduled({ cron: '*/5 * * * *' } as ScheduledController, env, { waitUntil: (p: Promise<unknown>) => void later.push(p) } as ExecutionContext);
    await Promise.all(later);
    expect(objects.get('reader-0')!.starts).toHaveLength(1);
  });
});

describe('when it stops', () => {
  it('having done its work: the time is charged, and nothing starts again', async () => {
    const { env, objects, ring } = withReaders();
    await send(env);
    const o = objects.get('reader-0')!;
    const pass = o.starts[0].env.FRETBOARD_RUNNER_TOKEN;
    now += 10_000;
    const job = await claim(env, pass);
    now += 20_000;
    await fail(env, pass, job);
    now += 20_000;
    await o.exit();
    expect(o.starts).toHaveLength(1);
    expect(env.DB.raw.prepare('SELECT cpu_sec, gb_sec, jobs FROM usage').get()).toEqual({ cpu_sec: 60, gb_sec: 400, jobs: 1 });
    // The alarm set before finds nothing, and sets no other.
    await ring();
    expect(o.at.alarm).toBeNull();
    expect(o.starts).toHaveLength(1);
  });

  it('starts again at once for a video that came while it was leaving', async () => {
    const { env, objects } = withReaders();
    await send(env);
    const o = objects.get('reader-0')!;
    const pass = o.starts[0].env.FRETBOARD_RUNNER_TOKEN;
    await fail(env, pass, await claim(env, pass));
    await send(env);
    expect(o.starts).toHaveLength(1);
    now += 1000;
    await o.exit();
    expect(o.starts).toHaveLength(2);
  });

  it('dying with a video: back in the line at once, and read by the next container a minute later', async () => {
    const { env, objects, ring } = withReaders({ VIDEO_READERS: '1' });
    const id = await send(env);
    const o = objects.get('reader-0')!;
    await claim(env, o.starts[0].env.FRETBOARD_RUNNER_TOKEN);
    now += 30_000;
    await o.exit(new Error('out of memory'));
    expect(await look(env, id)).toMatchObject({ state: 'queued', text: 'it stopped part-way · starting again' });
    expect(o.starts).toHaveLength(1);
    expect(o.at.alarm).toBe(now + MIN);
    await ring();
    expect(o.starts).toHaveLength(2);
    expect(await claim(env, o.starts[1].env.FRETBOARD_RUNNER_TOKEN)).toMatchObject({ target: id, attempts: 2 });
  });

  it('failing over and over: longer and longer rests, never a loop', async () => {
    const { env, objects, ring } = withReaders({ VIDEO_READERS: '1' });
    await send(env);
    const o = objects.get('reader-0')!;
    const rests: number[] = [];
    for (let i = 0; i < 9; i++) {
      // Even one that leaves politely without touching the work.
      await o.exit(i % 2 ? undefined : new Error('exit 1'));
      rests.push((o.at.alarm! - now) / MIN);
      // Sending more, and the cron, don't shorten it.
      await wakeReaders(env);
      expect(o.starts).toHaveLength(i + 1);
      await ring();
      expect(o.starts).toHaveLength(i + 2);
    }
    expect(rests).toEqual([1, 2, 4, 8, 16, 32, 60, 60, 60]);
    // One that works clears it.
    const pass = o.starts.at(-1).env.FRETBOARD_RUNNER_TOKEN;
    await fail(env, pass, await claim(env, pass));
    await o.exit();
    expect(o.kept.get('fails')).toBe(0);
  });

  it('dying on videos one after another: a minute each time, the others’ video soon, and the bad ones last', async () => {
    for (const readers of [1, 2]) {
      const { env, objects } = withReaders({ VIDEO_READERS: String(readers) });
      const all: string[] = [];
      for (let i = 0; i < 6; i++, now += 10) all.push(await send(env));
      const good = all[5];
      const bad = new Set(all.slice(0, 5));
      const t0 = now;
      let readAt = 0;
      const tries: string[] = [];
      const busy = new Map<string, number>();
      // Ten seconds at a time: each container takes a video 20 s after it starts; a bad one kills it on the spot.
      for (; now < t0 + 3 * 60 * MIN && tries.length < 11; now += 10_000) {
        for (const [name, o] of objects) {
          if (o.at.alarm !== null && o.at.alarm <= now) {
            o.at.alarm = null;
            await o.reader.alarm();
            await settle();
          }
          if (!o.box.running) continue;
          const since = busy.get(name) ?? busy.set(name, now).get(name)!;
          if (now - since < 20_000) continue;
          const pass = o.starts.at(-1).env.FRETBOARD_RUNNER_TOKEN;
          const job = await claim(env, pass);
          if (job) tries.push(job.target);
          busy.delete(name);
          if (job && bad.has(job.target)) await o.exit(new Error('killed'));
          else if (job) {
            readAt = now;
            await fail(env, pass, job);
          } else await o.exit();
        }
      }
      expect(readAt, `${readers} readers`).toBeGreaterThan(0);
      expect(readAt - t0).toBeLessThan((readers === 1 ? 10 : 5) * MIN);
      // Every bad one had its first try before any had its second, and none a third.
      expect(tries.slice(0, 6)).toEqual(all);
      expect(tries.slice(6).sort()).toEqual([...bad].sort());
    }
  });

  it('an image that isn’t there is a failure like the others', async () => {
    const { env, objects } = withReaders({}, () => fakeObject(false, {}));
    await send(env);
    const o = objects.get('reader-0')!;
    expect(o.starts).toHaveLength(0);
    expect(o.kept.get('fails')).toBe(1);
    expect(o.at.alarm).toBe(now + MIN);
  });

  it('while nobody watched: found by the alarm, paid up to when it was last seen', async () => {
    const { env, objects, ring } = withReaders({ VIDEO_READERS: '1' });
    const id = await send(env);
    const o = objects.get('reader-0')!;
    await claim(env, o.starts[0].env.FRETBOARD_RUNNER_TOKEN);
    await ring();
    // The object and its watcher are gone, and so is the container; two hours later it comes back.
    o.box.running = false;
    now += 120 * MIN;
    const again = new VideoReader(o.ctx, env);
    await again.alarm();
    // Seen at one minute, and one look more: two minutes of 8 GiB.
    expect(env.DB.raw.prepare('SELECT gb_sec FROM usage').get()).toEqual({ gb_sec: 2 * 60 * 8 });
    expect((await look(env, id)).state).toBe('queued');
  });
});

describe('looking at it every minute', () => {
  it('leaves one that works alone', async () => {
    const { env, objects, ring } = withReaders();
    await send(env);
    const o = objects.get('reader-0')!;
    const pass = o.starts[0].env.FRETBOARD_RUNNER_TOKEN;
    const job = await claim(env, pass);
    for (let i = 0; i < 10; i++) {
      await ring();
      expect(o.box.running).toBe(true);
      await call(env, 'POST', `/api/runner/jobs/${job.id}/progress`, { runner: pass, body: { view: { progress: i / 10 }, attempts: 1 } });
    }
    expect(o.at.alarm).toBe(now + MIN);
  });

  it('stops one that says nothing for a whole lease, and its video is read again', async () => {
    const { env, objects, ring } = withReaders({ VIDEO_READERS: '1' });
    const id = await send(env);
    const o = objects.get('reader-0')!;
    await claim(env, o.starts[0].env.FRETBOARD_RUNNER_TOKEN);
    const t0 = now;
    while (o.box.running && now < t0 + 60 * MIN) await ring();
    expect(now - t0).toBeGreaterThan(LEASE_MS);
    expect(now - t0).toBeLessThanOrEqual(LEASE_MS + 2 * MIN);
    expect((await look(env, id)).state).toBe('queued');
  });

  it('stops one that keeps a video past its time, however much it talks', async () => {
    const { env, objects, ring } = withReaders({ VIDEO_READERS: '1' });
    await send(env);
    const o = objects.get('reader-0')!;
    await claim(env, o.starts[0].env.FRETBOARD_RUNNER_TOKEN);
    // Renewing the lease without the Worker's own check (which would have ended it).
    const t0 = now;
    while (o.box.running && now < t0 + 60 * MIN) {
      env.DB.raw.prepare('UPDATE jobs SET lease_until = ?').run(now + LEASE_MS);
      await ring();
    }
    expect(now - t0).toBeLessThanOrEqual(READ_MAX_MS + 3 * MIN);
  });

  it('stops one that stays with nothing to do', async () => {
    const { env, objects, ring } = withReaders();
    await send(env);
    const o = objects.get('reader-0')!;
    const pass = o.starts[0].env.FRETBOARD_RUNNER_TOKEN;
    await fail(env, pass, await claim(env, pass));
    const t0 = now;
    while (o.box.running && now < t0 + 60 * MIN) await ring();
    expect(now - t0).toBeLessThanOrEqual(5 * MIN);
    // Nothing waits, so nothing starts.
    expect(o.starts).toHaveLength(1);
  });

  it('watches again after a deploy, with its container still running', async () => {
    const { env } = withReaders();
    const o = fakeObject(true);
    o.kept.set('run', { startedAt: now - 5 * MIN, seenAt: now });
    new VideoReader(o.ctx, env);
    await settle();
    expect(o.at.timeout).toBe(5 * MIN);
    await o.exit();
    expect(env.DB.raw.prepare('SELECT gb_sec FROM usage').get()).toEqual({ gb_sec: 300 * 8 });
  });
});

it('rests a minute first, an hour at most', () => {
  expect([0, 1, 2, 5, 7, 40].map((n) => restMs(n) / MIN)).toEqual([1, 1, 2, 16, 60, 60]);
});
