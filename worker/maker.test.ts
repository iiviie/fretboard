/** Songs without a Mac: when a container starts, what its end means, and what it costs. */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { newJob } from '../server/songs/jobState';
import { usdFull } from './budget';
import { LEASE_MS } from './jobs';
import maker, { budgetShare, freeSongs, SongMaker, SONGS_FULL, wakeMakers, type MakerEnv } from './maker';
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
          // (One that throws is Cloudflare's to ring again; the cron comes by anyway.)
          await o.maker.alarm().catch(() => {});
        }
      const later: Promise<unknown>[] = [];
      await maker.scheduled({ cron: '* * * * *' } as ScheduledController, env, { waitUntil: (p: Promise<unknown>) => void later.push(p) } as ExecutionContext);
      await Promise.all(later);
      await settle();
    }
  };
  /** The next job, claimed as an object's container does (its last start's), or by a runner started by hand. */
  const claim = async (o?: { starts: { env: { FRETBOARD_RUN: string } }[] }) =>
    (await call(site, 'POST', `/api/runner/claim?sites=1${o ? `&run=${o.starts.at(-1)!.env.FRETBOARD_RUN}` : ''}`, { runner: true })).body?.job as { id: string; attempts: number; target: string } | undefined;
  /** What a runner at work does: its lease, renewed. */
  const alive = (j: { id: string }) => site.DB.raw.prepare('UPDATE jobs SET lease_until = ? WHERE id = ?').run(now + LEASE_MS, j.id);
  const starts = () => [...objects.values()].reduce((n, o) => n + o.starts.length, 0);
  return { site, env, objects, minute, starts, claim, alive };
}

let asked = 0;
/** A visitor's request for a song, as the site puts it in the line. */
async function ask(site: TestEnv, title = `Song ${asked}`): Promise<string> {
  now += 7;
  const r = await call(site, 'POST', '/api/songs', { sid: `s${asked++}`, body: { artist: 'A', title } });
  expect(r.status).toBe(202);
  return r.body.job.id;
}
const report = (site: TestEnv, j: { id: string; attempts: number }, what: string, body: object = {}) => call(site, 'POST', `/api/runner/jobs/${j.id}/${what}`, { runner: true, body: { attempts: j.attempts, ...body } });
const finish = (site: TestEnv, j: { id: string; attempts: number }) => report(site, j, 'finish', { state: 'done', view: { state: 'done' } });
const exit = (code: number) => Object.assign(new Error(`exit ${code}`), { exitCode: code });
const row = (env: MakerEnv, id: string) => (env as unknown as TestEnv).DB.raw.prepare('SELECT * FROM jobs WHERE id = ?').get(id) as { state: string; view: string; attempts: number };

describe('starting a container for a song', () => {
  it('a song asked for starts one within the minute, with its size, the site’s address and the runner’s token', async () => {
    const { site, objects, minute, claim } = world({ SONG_VCPU: '4', SONG_MEM_MIB: '4096', SONG_DISK_MB: '8000', SONG_THREADS: '2', SONG_MAX_MIN: '180' });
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
        env: { FRETBOARD_API: 'https://app.example', FRETBOARD_RUNNER_TOKEN: RUNNER, FRETBOARD_RUN: expect.stringMatching(/^[\w-]{36}$/), FRETBOARD_HTDEMUCS_THREADS: '2', FRETBOARD_JOB_MINUTES: '180', NEW_SONGS_BY_EAR: 'off' },
      },
    ]);
    // While it starts, and while it works: no other for the same job.
    await minute();
    await claim(objects.get('maker-0')!);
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
    expect(await freeSongs(env, now)).toBe(3);
    expect(await wakeMakers({ ...env, MAKE_SONGS: undefined })).toBe(0);
    for (let i = 0; i < 3; i++) await ask(site);
    await minute();
    expect([...objects.keys()].sort()).toEqual(['maker-0', 'maker-1', 'maker-2']);
    await minute();
    expect(starts()).toBe(3);
  });

  it('a song by ear alone starts one only where they are made, and it is told so', async () => {
    const { site, env, objects, minute, starts } = world();
    Object.assign(site, { ANY_SONG: 'on', READ_ULTIMATE_GUITAR: 'off', READ_SONGSTERR: 'off' });
    await ask(site);
    await minute(3);
    expect([await freeSongs(env, now), starts()]).toEqual([0, 0]);
    env.NEW_SONGS_BY_EAR = 'on';
    expect(await freeSongs(env, now)).toBe(1);
    await minute();
    expect(objects.get('maker-0')!.starts.at(-1)!.env).toMatchObject({ NEW_SONGS_BY_EAR: 'on' });
  });

  it('a claim and the line agree about what is free', async () => {
    const { site, env, claim } = world();
    for (let i = 0; i < 3; i++) await ask(site);
    for (let free = 3; free > 0; free--) {
      expect(await freeSongs(env, now)).toBe(free);
      expect(await claim()).toBeTruthy();
    }
    expect(await freeSongs(env, now)).toBe(0);
    expect(await claim()).toBeUndefined();
    now += LEASE_MS + 1;
    expect(await freeSongs(env, now)).toBe(3);
  });
});

describe('when it ends', () => {
  it('done: its time is charged, and the next song starts at once', async () => {
    const { site, objects, minute, claim } = world({ SONG_BOXES: '1' });
    await ask(site);
    await ask(site);
    await minute();
    const o = objects.get('maker-0')!;
    const j = (await claim(o))!;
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
    const { site, env, objects, minute, starts, claim } = world({ SONG_BOXES: '1' });
    const id = await ask(site);
    await minute();
    expect(await claim(objects.get('maker-0'))).toMatchObject({ id, attempts: 1 });
    await minute(5);
    await objects.get('maker-0')!.exit(exit(137));
    // Its lease still runs: nobody could claim the job, so nothing starts for it.
    await minute(4);
    expect(starts()).toBe(1);
    await minute(2);
    expect(starts()).toBe(2);
    const second = (await claim(objects.get('maker-0')))!;
    expect(second).toMatchObject({ id, attempts: 2 });
    await finish(site, second);
    await objects.get('maker-0')!.exit();
    expect(row(env, id)).toMatchObject({ state: 'done', attempts: 2 });
    await minute(3);
    expect(starts()).toBe(2);
  });

  it('dying on the same song every time: three tries, a minute’s rest, and the others’ songs go on', async () => {
    const { site, env, objects, minute, claim } = world({ SONG_BOXES: '1' });
    const bad = await ask(site);
    const good = await ask(site);
    let done = 0;
    let died = 0;
    for (let i = 0; i < 90 && row(env, bad).state !== 'failed'; i++) {
      await minute();
      const o = objects.get('maker-0')!;
      if (!o.box.running) continue;
      const j = await claim(o);
      now += 20_000;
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
    const { site, objects, minute, claim } = world({ SONG_BOXES: '1' });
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
    await finish(site, (await claim(o))!);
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
    const { site, env, objects, minute, claim } = world({ SONG_BOXES: '1' });
    await ask(site);
    await minute();
    const o = objects.get('maker-0')!;
    await claim(o);
    await minute(3);
    // The object and its watcher are gone, and so is the container; two hours later it comes back.
    o.box.running = false;
    now += 120 * MIN;
    await new SongMaker(o.ctx, env).alarm();
    expect(site.DB.raw.prepare('SELECT gb_sec, jobs FROM usage').get()).toEqual({ gb_sec: 4 * 60 * 4, jobs: 1 });
  });
});

describe('when the database takes no writes', () => {
  /** D1 whose writes to `usage` fail while told so; the rest goes on. */
  function refusing(env: MakerEnv) {
    const how = { down: true };
    const db = env.DB;
    env.DB = {
      prepare: (sql: string) => {
        if (how.down && /INSERT INTO usage/.test(sql)) throw new Error('D1_ERROR: storage operation exceeded timeout');
        return db.prepare(sql);
      },
      batch: (s: D1PreparedStatement[]) => db.batch(s),
    } as D1Database;
    return how;
  }

  it('what a run cost is kept, and counted once they go through; until then nothing starts', async () => {
    const { site, env, objects, minute, starts, claim } = world({ SONG_BOXES: '1' });
    await ask(site);
    await minute();
    const o = objects.get('maker-0')!;
    const j = (await claim(o))!;
    now += 9 * MIN;
    await finish(site, j);
    await ask(site);
    const how = refusing(env);
    await o.exit();
    await minute(3);
    expect(starts()).toBe(1);
    how.down = false;
    await minute();
    expect(starts()).toBe(2);
    expect(site.DB.raw.prepare('SELECT gb_sec, jobs FROM usage').all().map((x) => ({ ...x }))).toEqual([{ gb_sec: expect.closeTo(9 * 60 * 4, 0), jobs: 1 }]);
    await minute(2);
    expect(site.DB.raw.prepare('SELECT jobs FROM usage').get()).toEqual({ jobs: 1 });
  });

  it('one that can’t begin has its growing rest all the same', async () => {
    const { site, env, objects, minute, starts } = world({ SONG_BOXES: '1' });
    refusing(env);
    await ask(site);
    for (let i = 0; i < 60; i++) {
      await minute();
      const o = objects.get('maker-0')!;
      if (o.box.running) await o.exit(exit(1));
    }
    expect(starts()).toBe(1);
    expect(objects.get('maker-0')!.kept.get('fails')).toBe(1);
  });
});

describe('one that hangs, and a month that is full', () => {
  it('one that never gets to a job is a failure however long it took, also while others work', async () => {
    for (const others of [false, true]) {
      const { site, minute, starts, claim, alive } = world({ SONG_BOXES: '1' });
      await ask(site);
      // On another machine, for hours.
      const j = others ? (await claim())! : null;
      if (j) await ask(site);
      const at: number[] = [];
      for (let i = 0; i < 240; i++) {
        await minute();
        if (j) alive(j);
        if (starts() > at.length) at.push(i);
      }
      // Stopped after 21 minutes each time, then 1, 2, 4 … minutes of rest.
      expect(at.slice(1).map((t, i) => t - at[i])).toEqual([22, 23, 25, 29, 37, 53]);
    }
  });

  it('a song goes to the next object when the first is at work, hangs or rests', async () => {
    const { site, objects, minute, claim, alive } = world({ SONG_BOXES: '3' });
    await ask(site);
    await ask(site);
    await minute();
    await claim(objects.get('maker-0'));
    const b = (await claim(objects.get('maker-1')))!;
    expect(objects.size).toBe(2);
    // The first says nothing any more: its song is free again after its lease.
    for (let i = 0; i < 12; i++) {
      await minute();
      alive(b);
    }
    expect([...objects.keys()]).toContain('maker-2');
    expect(objects.get('maker-2')!.box.running).toBe(true);
    expect(await claim(objects.get('maker-2'))).toMatchObject({ attempts: 2 });
  });

  it('a rest doesn’t outlive what it was for: the token set, or another image, is tried at once', async () => {
    const { site, env, objects, minute, starts } = world({ SONG_BOXES: '1', RUNNER_TOKEN: undefined });
    await ask(site);
    await minute(300);
    const o = objects.get('maker-0')!;
    expect(o.kept.get('fails')).toBeGreaterThan(6);
    // Right after a failure, with an hour's rest ahead.
    while ((o.kept.get('restUntil') as number) - now < 59 * MIN) await minute();
    env.RUNNER_TOKEN = RUNNER;
    await minute();
    expect(starts()).toBe(1);
    await o.exit(exit(1));
    expect(o.kept.get('fails')).toBe(1);
    o.box.images.songs = 'registry/fretboard-songs@sha256:2';
    now -= MIN - 1;
    await minute();
    expect(starts()).toBe(2);
  });

  it('stopped after the longest a job may take, or when no job hears from it for a whole lease', async () => {
    const { site, objects, minute, starts, claim, alive } = world({ SONG_BOXES: '1', SONG_MAX_MIN: '60' });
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
    const j = (await claim(objects.get('maker-0')))!;
    for (let i = 0; i < 65; i++) {
      await minute();
      alive(j);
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

  it('a few days can’t spend the month: what waits then goes on the next day, and isn’t failed', async () => {
    expect([1, 2, 15, 28, 29, 31].map((d) => +budgetShare(Date.UTC(2026, 11, d)).toFixed(3))).toEqual([0.097, 0.129, 0.548, 0.968, 1, 1]);
    const { site, env, minute, starts } = world({ SONG_BUDGET_USD: '31' });
    // Twelve dollars of thirty-one may be gone on the 10th.
    site.DB.raw.prepare('INSERT INTO usage (month, cpu_sec) VALUES (?, ?)').run('songs:2026-12', 12.01 / 0.00002);
    const id = await ask(site);
    await minute(5);
    expect([starts(), row(env, id).state]).toEqual([0, 'queued']);
    now = Date.UTC(2026, 11, 11, 0, 1);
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
