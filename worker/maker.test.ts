/** Songs without a Mac: when a container starts, what its end means, and what it costs. */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { newJob } from '../server/songs/jobState';
import { usdFull } from './budget';
import { LEASE_MS } from './jobs';
import maker, { SongMaker, songLine, SONGS_FULL, wakeMakers, type MakerEnv } from './maker';
import { call, fakeObject, RUNNER, settle, testEnv, type TestEnv } from './testkit';

const MIN = 60_000;
let now = 0;
beforeEach(() => {
  now = Date.UTC(2026, 11, 10, 12);
  vi.spyOn(Date, 'now').mockImplementation(() => now);
  vi.spyOn(console, 'error').mockImplementation(() => {});
});
afterEach(() => vi.restoreAllMocks());

/** The site's own Worker and the songs' starter over one database, as deployed. */
function world(over: Partial<MakerEnv> = {}, make = () => fakeObject(false, { songs: 'registry/fretboard-songs@sha256:1' })) {
  const site = testEnv();
  const objects = new Map<string, ReturnType<typeof fakeObject> & { maker: SongMaker }>();
  const env: MakerEnv = { DB: site.DB, APP_ORIGIN: 'https://app.example', RUNNER_TOKEN: RUNNER, MAKE_SONGS: 'on', ...over };
  env.MAKER = {
    idFromName: (n: string) => n,
    get(n: string) {
      if (!objects.has(n)) {
        const o = make();
        objects.set(n, { ...o, maker: new SongMaker(o.ctx, env) });
      }
      return { fetch: (u: string) => objects.get(n)!.maker.fetch(new Request(u)) };
    },
  } as unknown as DurableObjectNamespace;
  /** The minute's cron, and whatever alarm is due. */
  const minute = async (n = 1) => {
    for (let i = 0; i < n; i++) {
      now += MIN;
      for (const o of objects.values())
        if (o.at.alarm !== null && o.at.alarm <= now) {
          o.at.alarm = null;
          await o.maker.alarm();
        }
      const later: Promise<unknown>[] = [];
      await maker.scheduled({ cron: '* * * * *' } as ScheduledController, env, { waitUntil: (p: Promise<unknown>) => void later.push(p) } as ExecutionContext);
      await Promise.all(later);
      await settle();
    }
  };
  const starts = () => [...objects.values()].reduce((n, o) => n + o.starts.length, 0);
  return { site, env, objects, minute, starts };
}

let asked = 0;
/** A visitor's request for a song, as the site puts it in the line. */
async function ask(site: TestEnv, title = `Song ${asked}`): Promise<string> {
  now += 7;
  const r = await call(site, 'POST', '/api/songs', { sid: `s${asked++}`, body: { artist: 'A', title } });
  expect(r.status).toBe(202);
  return r.body.job.id;
}
const claim = async (site: TestEnv) => (await call(site, 'POST', '/api/runner/claim', { runner: true })).body?.job as { id: string; attempts: number; target: string } | undefined;
const report = (site: TestEnv, j: { id: string; attempts: number }, what: string, body: object = {}) => call(site, 'POST', `/api/runner/jobs/${j.id}/${what}`, { runner: true, body: { attempts: j.attempts, ...body } });
const finish = (site: TestEnv, j: { id: string; attempts: number }) => report(site, j, 'finish', { state: 'done', view: { state: 'done' } });
const exit = (code: number) => Object.assign(new Error(`exit ${code}`), { exitCode: code });
const row = (env: MakerEnv, id: string) => (env as unknown as TestEnv).DB.raw.prepare('SELECT * FROM jobs WHERE id = ?').get(id) as { state: string; view: string; attempts: number };

describe('starting a container for a song', () => {
  it('a song asked for starts one within the minute, with its size, the site’s address and the runner’s token', async () => {
    const { site, objects, minute } = world({ SONG_VCPU: '4', SONG_MEM_MIB: '4096', SONG_DISK_MB: '8000', SONG_THREADS: '2', SONG_MAX_MIN: '180' });
    await minute();
    expect(objects.size).toBe(0);
    await ask(site);
    await minute();
    expect([...objects.keys()]).toEqual(['maker-0']);
    expect(objects.get('maker-0')!.starts).toEqual([
      {
        image: 'registry/fretboard-songs@sha256:1',
        instance: { vcpu: 4, memoryMib: 4096, diskMb: 8000 },
        enableInternet: true,
        env: { FRETBOARD_API: 'https://app.example', FRETBOARD_RUNNER_TOKEN: RUNNER, FRETBOARD_HTDEMUCS_THREADS: '2', FRETBOARD_JOB_MINUTES: '180' },
      },
    ]);
    // While it starts, and while it works: no other for the same job.
    await minute();
    await claim(site);
    await minute(3);
    expect(objects.size).toBe(1);
    expect(objects.get('maker-0')!.starts).toHaveLength(1);
  });

  it('one for each song, up to the limit; a song asked for twice is one; none switched off, or for videos', async () => {
    const { site, env, objects, minute, starts } = world({ SONG_BOXES: '3' });
    for (let i = 0; i < 2; i++) await ask(site);
    const again = newJob('request', { id: 'a-x', artist: 'A', title: 'X' }, undefined, 1, 'aaaaaaaaaaaaaaaa');
    for (const id of ['aaaaaaaaaaaaaaaa', 'bbbbbbbbbbbbbbbb']) site.DB.raw.prepare(`INSERT INTO jobs (id, kind, target, state, view, created_at, attempts) VALUES (?, 'request', 'a-x', 'queued', ?, 1, 0)`).run(id, JSON.stringify(again));
    site.DB.raw.prepare(`INSERT INTO jobs (id, kind, target, state, view, created_at, attempts) VALUES ('cccccccccccccccc', 'video', 'v', 'queued', '{}', 1, 0)`).run();
    expect(await songLine(env, now)).toEqual({ free: 3, running: 0 });
    expect(await wakeMakers({ ...env, MAKE_SONGS: undefined })).toBe(0);
    for (let i = 0; i < 3; i++) await ask(site);
    await minute();
    expect([...objects.keys()].sort()).toEqual(['maker-0', 'maker-1', 'maker-2']);
    await minute();
    expect(starts()).toBe(3);
  });

  it('a claim and the line agree about what is free', async () => {
    const { site, env } = world();
    for (let i = 0; i < 3; i++) await ask(site);
    for (let free = 3; free > 0; free--) {
      expect(await songLine(env, now)).toEqual({ free, running: 3 - free });
      expect(await claim(site)).toBeTruthy();
    }
    expect(await songLine(env, now)).toEqual({ free: 0, running: 3 });
    expect(await claim(site)).toBeUndefined();
    now += LEASE_MS + 1;
    expect((await songLine(env, now)).free).toBe(3);
  });
});

describe('when it ends', () => {
  it('done: its time is charged, and the next song starts at once', async () => {
    const { site, env, objects, minute } = world({ SONG_BOXES: '1' });
    await ask(site);
    await ask(site);
    await minute();
    const o = objects.get('maker-0')!;
    const j = (await claim(site))!;
    now += 10 * MIN;
    await report(site, j, 'progress', { view: { state: 'running' } }).catch(() => {});
    site.DB.raw.prepare('UPDATE jobs SET lease_until = ? WHERE id = ?').run(now + LEASE_MS, j.id);
    await finish(site, j);
    await o.exit();
    expect(o.starts).toHaveLength(2);
    const u = site.DB.raw.prepare('SELECT * FROM usage').all() as { month: string; cpu_sec: number; gb_sec: number; disk_gb_sec: number; jobs: number }[];
    // Ten minutes of two busy threads, 4 GiB and 8 GB.
    expect(u.map((x) => ({ ...x }))).toEqual([{ month: 'songs:2026-12', cpu_sec: 1200, gb_sec: 2400, disk_gb_sec: 4800, jobs: 1 }]);
    expect(usdFull({ cpuSec: 1200, gbSec: 2400, diskGbSec: 4800 })).toBeCloseTo(0.0303, 4);
    // An admin sees it beside the videos', and neither counts in the other's.
    site.DB.raw.prepare(`INSERT INTO users (id, google_sub, email, created_at) VALUES ('boss', '1', 'boss@example.com', 1)`).run();
    const seen = (await call({ ...site, ADMIN_EMAILS: 'boss@example.com' }, 'GET', '/api/videos/usage', { sid: 's', uid: 'boss' })).body;
    expect(seen).toMatchObject({ jobs: 0, usd: 0, months: [], songs: [{ month: '2026-12', jobs: 1, usd: 0.0303 }] });
  });

  it('killed in the middle: the next one starts once the job’s lease has run out, and finishes it', async () => {
    const { site, env, objects, minute, starts } = world();
    const id = await ask(site);
    await minute();
    expect(await claim(site)).toMatchObject({ id, attempts: 1 });
    await minute(5);
    await objects.get('maker-0')!.exit(exit(137));
    // Its lease still runs: nobody could claim the job, so nothing starts for it.
    await minute(4);
    expect(starts()).toBe(1);
    await minute(2);
    expect(starts()).toBe(2);
    const second = (await claim(site))!;
    expect(second).toMatchObject({ id, attempts: 2 });
    await finish(site, second);
    await objects.get('maker-0')!.exit();
    expect(row(env, id)).toMatchObject({ state: 'done', attempts: 2 });
    await minute(3);
    expect(starts()).toBe(2);
  });

  it('dying on the same song every time: three tries, a minute’s rest, and the others’ songs go on', async () => {
    const { site, env, objects, minute } = world({ SONG_BOXES: '1' });
    const bad = await ask(site);
    const good = await ask(site);
    let done = 0;
    let died = 0;
    for (let i = 0; i < 90 && row(env, bad).state !== 'failed'; i++) {
      await minute();
      const o = objects.get('maker-0')!;
      if (!o.box.running) continue;
      const j = await claim(site);
      now += 3 * MIN;
      if (j?.id === bad) {
        died++;
        await o.exit(exit(137));
      } else if (j) {
        await finish(site, j);
        done++;
        await o.exit();
      } else await o.exit(exit(3));
    }
    expect({ died, done, bad: row(env, bad).state, good: row(env, good).state }).toEqual({ died: 3, done: 1, bad: 'failed', good: 'done' });
  });

  it('one that can’t even begin: longer and longer rests, never a loop; one that works clears them', async () => {
    const { site, objects, minute } = world({ SONG_BOXES: '1' });
    await ask(site);
    await minute();
    const o = objects.get('maker-0')!;
    const waits: number[] = [];
    for (let i = 0; i < 8; i++) {
      await o.exit(exit(1));
      const t = now;
      for (let m = 0; m < 70 && o.starts.length === i + 1; m++) await minute();
      waits.push((now - t) / MIN);
    }
    expect(waits).toEqual([1, 2, 4, 8, 16, 32, 60, 60]);
    await finish(site, (await claim(site))!);
    await o.exit();
    expect(o.kept.get('fails')).toBe(0);
  });

  it('nothing to do, or told to stop: no fault, no rest, and no start until the next minute', async () => {
    const { site, objects, minute } = world({ SONG_BOXES: '1' });
    await ask(site);
    await minute();
    const o = objects.get('maker-0')!;
    for (const code of [3, 4]) {
      const n = o.starts.length;
      await o.exit(exit(code));
      expect(o.kept.get('restUntil')).toBe(0);
      expect(o.starts).toHaveLength(n);
      await minute();
      expect(o.starts).toHaveLength(n + 1);
    }
  });

  it('while nobody watched: found by the next look, paid up to when it was last seen', async () => {
    const { site, env, objects, minute } = world({ SONG_BOXES: '1' });
    await ask(site);
    await minute();
    const o = objects.get('maker-0')!;
    await claim(site);
    await minute(3);
    // The object and its watcher are gone, and so is the container; two hours later it comes back.
    o.box.running = false;
    now += 120 * MIN;
    await new SongMaker(o.ctx, env).alarm();
    expect(site.DB.raw.prepare('SELECT gb_sec, jobs FROM usage').get()).toEqual({ gb_sec: 4 * 60 * 4, jobs: 1 });
  });
});

describe('one that hangs, and a month that is full', () => {
  it('stopped after the longest a job may take, or when no job hears from it for a whole lease', async () => {
    const { site, objects, minute, starts } = world({ SONG_BOXES: '1', SONG_MAX_MIN: '60' });
    await ask(site);
    await minute();
    // It never claims.
    await minute(20);
    expect(objects.get('maker-0')!.box.running).toBe(true);
    await minute();
    expect(starts()).toBe(1);
    await minute(2);
    expect(starts()).toBe(2);
    // It claims, and keeps saying it is busy.
    const j = (await claim(site))!;
    for (let i = 0; i < 65; i++) {
      await minute();
      site.DB.raw.prepare('UPDATE jobs SET lease_until = ? WHERE id = ?').run(now + LEASE_MS, j.id);
    }
    expect(objects.get('maker-0')!.box.running).toBe(true);
    await minute(8);
    expect(objects.get('maker-0')!.box.running).toBe(false);
  });

  it('the month’s money is spent: nothing starts, and whoever waits is told in plain words', async () => {
    const { site, env, minute, starts } = world({ SONG_BUDGET_USD: '40' });
    site.DB.raw.prepare('INSERT INTO usage (month, cpu_sec) VALUES (?, ?)').run('songs:2026-12', 40 / 0.00002);
    const id = await ask(site);
    await minute();
    expect(starts()).toBe(0);
    expect(row(env, id).state).toBe('failed');
    expect(JSON.parse(row(env, id).view)).toMatchObject({ state: 'failed', error: SONGS_FULL });
    // A new month, a new budget.
    now = Date.UTC(2027, 0, 1, 0, 1);
    await ask(site);
    await minute();
    expect(starts()).toBe(1);
  });

  it('no token, or no image: a failure like the others, said in the log', async () => {
    for (const [over, make] of [[{ RUNNER_TOKEN: undefined }, undefined], [{}, () => fakeObject(false, {})]] as const) {
      const { site, objects, minute } = world(over, make);
      await ask(site);
      await minute();
      const o = objects.get('maker-0')!;
      expect(o.starts).toHaveLength(0);
      expect(o.kept.get('fails')).toBe(1);
    }
  });

  it('serves nothing to anyone', async () => {
    expect((await maker.fetch()).status).toBe(404);
  });
});
