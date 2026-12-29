/** The runner API client against a fake fetch: the token, retries on network errors and 5xx, none on 4xx. */
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { toolEnv } from '../proc';
import { afterAll, describe, expect, it } from 'vitest';
import { siteOn, useSites } from '../sources';
import { askOnly, isOutage, loadConfig, parseEnvFile, RUNNER_API, RunnerApiError, RunnerClient } from './client';

const dir = mkdtempSync(join(tmpdir(), 'runner-client-'));
afterAll(() => rmSync(dir, { recursive: true, force: true }));

type Call = { url: string; method: string; headers: Record<string, string>; body: string | null };

/** `tryMs`: how long each try takes before it is answered. */
function fake(answers: (Response | Error)[], tryMs = 0) {
  const calls: Call[] = [];
  const f = (async (url: string, init: RequestInit) => {
    let body: string | null = null;
    if (typeof init.body === 'string') body = init.body;
    else if (init.body) body = await new Response(init.body as ReadableStream).text();
    calls.push({ url, method: String(init.method), headers: init.headers as Record<string, string>, body });
    const a = answers.shift();
    if (!a) throw new Error('no more answers');
    if (a instanceof Error) throw a;
    return a;
  }) as unknown as typeof fetch;
  const sleeps: number[] = [];
  let clock = 0;
  const sleep = async (ms: number) => void (sleeps.push(ms), (clock += ms));
  const slow: typeof fetch = (...a) => ((clock += tryMs), f(...a));
  const client = new RunnerClient({ base: 'https://api.test/', token: 'secret', fetch: slow, sleep, now: () => clock, attempts: 4, backoffMs: 100 });
  return { client, calls, sleeps, clock: () => clock };
}

const json = (v: unknown, status = 200) => new Response(JSON.stringify(v), { status, headers: { 'content-type': 'application/json' } });

describe('config', () => {
  it('reads KEY=value lines, comments and quotes', () => {
    expect(parseEnvFile('# x\nFRETBOARD_API=https://a.test/\n\nexport FRETBOARD_RUNNER_TOKEN="t0k"\nbad line\n')).toEqual({ FRETBOARD_API: 'https://a.test/', FRETBOARD_RUNNER_TOKEN: 't0k' });
  });
  it('the environment wins over .env.runner; the default base', () => {
    const f = join(dir, '.env.runner');
    writeFileSync(f, 'FRETBOARD_RUNNER_TOKEN=from-file\n');
    expect(loadConfig({}, f)).toEqual({ base: 'https://fretboard.iiviie.dev', token: 'from-file' });
    expect(loadConfig({ FRETBOARD_RUNNER_TOKEN: 'env', FRETBOARD_API: 'http://x.test//' }, f)).toEqual({ base: 'http://x.test', token: 'env' });
    expect(loadConfig({}, join(dir, 'none')).token).toBeNull();
  });
});

describe('RunnerClient', () => {
  it('sends the bearer token; claim answers the job, or null on 204', async () => {
    const { client, calls } = fake([json({ job: { id: 'j1', kind: 'request', target: 'a-b', artist: 'A', title: 'B', request: {}, view: null, attempts: 1 } }), new Response(null, { status: 204 })]);
    expect((await client.claim())?.id).toBe('j1');
    expect(await client.claim()).toBeNull();
    expect(calls[0]).toMatchObject({ url: 'https://api.test/api/runner/claim?sites=1', method: 'POST' });
    expect(calls[0].headers.authorization).toBe('Bearer secret');
    // A container says which start it is (worker/maker.ts).
    const named = fake([new Response(null, { status: 204 })]);
    await named.client.claim('run-1');
    expect(named.calls[0].url).toBe('https://api.test/api/runner/claim?sites=1&run=run-1');
  });

  it('retries network errors and 5xx with growing waits', async () => {
    const { client, calls, sleeps } = fake([new TypeError('fetch failed'), new Response('oops', { status: 503 }), json({ songs: [{ id: 's', updatedAt: 1 }] })]);
    expect((await client.state()).songs).toEqual([{ id: 's', updatedAt: 1 }]);
    expect(calls.length).toBe(3);
    expect(sleeps).toEqual([100, 200]);
  });

  it('never retries a 4xx, and says the Worker’s words', async () => {
    const { client, calls } = fake([json({ error: 'no such job' }, 404)]);
    const e = await client.progress({ id: 'j1', attempts: 2 }, { state: 'running' }).catch((x) => x);
    expect(e).toBeInstanceOf(RunnerApiError);
    expect(e.status).toBe(404);
    expect(e.message).toMatch(/no such job/);
    expect(calls.length).toBe(1);
    expect(calls[0].url).toBe('https://api.test/api/runner/jobs/j1/progress');
    // The claim it reports for: the Worker refuses another claim's.
    expect(JSON.parse(calls[0].body!)).toEqual({ view: { state: 'running' }, attempts: 2 });
  });

  it('gives up after its attempts', async () => {
    const { client, calls } = fake([new Response('', { status: 500 }), new Response('', { status: 502 }), new Response('', { status: 500 }), new Response('', { status: 500 })]);
    await expect(client.finish({ id: 'j1', attempts: 3 }, 'done', {})).rejects.toThrow(/after 4 tries/);
    expect(calls.length).toBe(4);
    expect(JSON.parse(calls[0].body!)).toEqual({ state: 'done', view: {}, attempts: 3 });
  });

  it('a missing token is said plainly, before any call', async () => {
    const c = new RunnerClient({ base: 'https://api.test', token: null, fetch: (() => Promise.reject(new Error('called'))) as unknown as typeof fetch });
    await expect(c.state()).rejects.toThrow(/FRETBOARD_RUNNER_TOKEN/);
  });

  it('streams media with its length, afresh on a retry', async () => {
    const f = join(dir, 'a.m4a');
    writeFileSync(f, 'x'.repeat(1000));
    const { client, calls } = fake([new Response('', { status: 500 }), new Response(null, { status: 200 })]);
    await client.putMedia('audio/a-b.0123456789abcdef.m4a', f, 'audio/mp4');
    expect(calls.length).toBe(2);
    for (const c of calls) {
      expect(c).toMatchObject({ url: 'https://api.test/api/runner/media/audio/a-b.0123456789abcdef.m4a', method: 'PUT' });
      expect(c.headers['content-length']).toBe('1000');
      expect(c.headers['content-type']).toBe('audio/mp4');
      expect(c.body?.length).toBe(1000);
    }
  });

  it('downloads an upload to a file with its name', async () => {
    const out = join(dir, 'up.part');
    const { client } = fake([new Response('abc', { status: 200, headers: { 'x-upload-name': encodeURIComponent('Song – take 1.mp3') } })]);
    expect(await client.getUpload('f'.repeat(64), out)).toEqual({ name: 'Song – take 1.mp3', bytes: 3 });
    expect(readFileSync(out, 'utf8')).toBe('abc');
  });

  it('reads a song and a track back; one that isn’t there is null, any other refusal is an error', async () => {
    const song = { id: 'a-b', updatedAt: 5, recipe: null, report: null, track: null };
    const { client, calls } = fake([json(song), json({ track: { id: 'a-b', info: {}, audioKey: 'audio/x', multiKey: null } }), json({ error: 'no such song' }, 404), json({ error: 'no such track' }, 404), json({ error: 'bad token' }, 401)]);
    expect(await client.song('a-b')).toEqual(song);
    expect(await client.track('a-b')).toMatchObject({ audioKey: 'audio/x' });
    expect(await client.song('a-b')).toBeNull();
    expect(await client.track('a-b')).toBeNull();
    await expect(client.song('a-b')).rejects.toThrow(/bad token/);
    // An older site doesn't know the question: that isn't "no such song".
    const old = fake([json({ error: 'Not found' }, 404)]);
    const older = await old.client.song('a-b').catch((x) => x);
    expect(older).toMatchObject({ status: 426, message: expect.stringMatching(/older version than this runner/) });
    expect(isOutage(older)).toBe(true);
    expect(calls[0]).toMatchObject({ url: 'https://api.test/api/runner/songs/a-b', method: 'GET' });
  });

  it('once closed tells the cloud nothing more, not even a call it was about to try again; another() still can', async () => {
    const { client, calls } = fake([new Response('', { status: 500 }), new Response(null, { status: 200 })]);
    const other = client.another();
    const late = client.finish({ id: 'j1', attempts: 1 }, 'done', {});
    client.close();
    await expect(late).rejects.toThrow(/has stopped/);
    await expect(client.deleteUpload('f'.repeat(64))).rejects.toThrow(/has stopped/);
    expect(calls.length).toBe(1);
    await other.release({ id: 'j1', attempts: 1 });
    expect(calls[1]).toMatchObject({ url: 'https://api.test/api/runner/jobs/j1/release', method: 'POST' });
    expect(JSON.parse(calls[1].body!)).toEqual({ attempts: 1 });
  });

  it('while a job is held it keeps trying for minutes; what is said again in a moment anyway doesn’t', async () => {
    const down = () => new Response('', { status: 502 });
    const { client, sleeps, calls } = fake([...Array.from({ length: 20 }, down), new Response(null, { status: 200 })]);
    await client.another({ patienceMs: 8 * 60_000 }).finish({ id: 'j1', attempts: 1 }, 'done', {});
    expect(calls.length).toBe(21);
    expect(Math.max(...sleeps)).toBe(30_000);
    // Not for ever: less than the lease, so that nobody else has the job meanwhile.
    const gone = fake(Array.from({ length: 200 }, down));
    const e = await gone.client.another({ patienceMs: 8 * 60_000 }).finish({ id: 'j1', attempts: 1 }, 'done', {}).catch((x) => x);
    expect(isOutage(e)).toBe(true);
    const waited = gone.sleeps.reduce((a, b) => a + b, 0);
    expect(waited).toBeGreaterThanOrEqual(8 * 60_000);
    expect(waited).toBeLessThan(9 * 60_000);
    // By the clock: tries that hang count too.
    const hangs = fake(Array.from({ length: 200 }, down), 20_000);
    await hangs.client.another({ patienceMs: 8 * 60_000 }).finish({ id: 'j1', attempts: 1 }, 'done', {}).catch((x) => x);
    expect(hangs.clock()).toBeLessThan(9 * 60_000);
    const quick = fake(Array.from({ length: 200 }, down));
    await expect(quick.client.another({ patienceMs: 8 * 60_000 }).progress({ id: 'j1', attempts: 1 }, {})).rejects.toThrow(/after 4 tries/);
    expect(isOutage(new RunnerApiError(409, 'no'))).toBe(false);
  });

  it('asks the site which API it speaks: an older one, or one whose database is behind, is refused', async () => {
    // The number the Worker of this very repo gives (its own file has Cloudflare's types, so it is read, not imported).
    expect(readFileSync('worker/runner.ts', 'utf8')).toContain(`export const RUNNER_API = ${RUNNER_API};`);
    await fake([json({ api: RUNNER_API })]).client.checkVersion();
    await fake([json({ api: RUNNER_API + 1 })]).client.checkVersion();
    for (const a of [json({ error: 'Not found' }, 404), json({ api: 1 }), json({})]) await expect(fake([a]).client.checkVersion()).rejects.toMatchObject({ status: 426, message: expect.stringMatching(/older version than this runner/) });
    const behind = () => json({ error: 'the database is older than the site · npm run cf:migrate' }, 503);
    await expect(fake([behind(), behind(), behind(), behind()]).client.checkVersion()).rejects.toThrow(/cf:migrate/);
  });

  it('asks only the sites its site says, from then on and in every process a job starts', async () => {
    const env: NodeJS.ProcessEnv = {};
    askOnly({ ug: true, songsterr: false, flat: true, PATH: '/evil', READ_FLAT: 'off' }, env);
    expect(env).toEqual({ READ_ULTIMATE_GUITAR: 'on', READ_SONGSTERR: 'off', READ_FLAT: 'on' });
    expect(toolEnv({}, env)).toMatchObject(env);
    // An older site says nothing of them: as it was.
    askOnly(undefined, env);
    expect([siteOn('ug'), siteOn('songsterr')]).toEqual([true, false]);
    const was = { ...process.env };
    try {
      // Switched off while this runner runs: said with the next claim.
      await fake([json({ api: RUNNER_API, sites: { ug: true, songsterr: true, flat: true } })]).client.checkVersion();
      expect(siteOn('ug')).toBe(true);
      await fake([json({ job: null, sites: { ug: false, songsterr: false, flat: true } })]).client.claim();
      expect([siteOn('ug'), siteOn('songsterr'), siteOn('flat')]).toEqual([false, false, true]);
      expect(process.env.READ_ULTIMATE_GUITAR).toBe('off');
    } finally {
      for (const k of ['READ_ULTIMATE_GUITAR', 'READ_SONGSTERR', 'READ_FLAT']) if (was[k] === undefined) delete process.env[k];
      useSites({});
    }
  });

  it('a download cut off half way is fetched again', async () => {
    const out = join(dir, 'cut.part');
    const cut = new Response(new ReadableStream({ start: (c) => (c.enqueue(new Uint8Array([1, 2])), c.error(new Error('socket hang up'))) }));
    const { client } = fake([cut, new Response('whole')]);
    await client.getMedia('audio/x.m4a', out);
    expect(readFileSync(out, 'utf8')).toBe('whole');
  });

  it('an answer cut off half way is asked for again; for good, the site couldn’t be reached', async () => {
    const cut = () => new Response(new ReadableStream({ start: (c) => (c.enqueue(new TextEncoder().encode('{"id":"a-b","rec')), c.error(new TypeError('terminated'))) }));
    const once = fake([cut(), json({ id: 'a-b', updatedAt: 1 })]);
    expect(await once.client.song('a-b')).toMatchObject({ id: 'a-b' });
    const e = await fake([cut(), cut(), cut(), cut()]).client.song('a-b').catch((x) => x);
    expect(isOutage(e)).toBe(true);
    expect(await fake([cut(), new Response(null, { status: 204 })]).client.claim()).toBeNull();
  });

  it('puts songs and tracks as JSON', async () => {
    const { client, calls } = fake([new Response(null, { status: 200 }), new Response(null, { status: 200 }), new Response(null, { status: 200 })]);
    await client.putSong('a-b', { entry: {}, detail: {}, trackId: 'a-b', track: null, plays: { chords: {} }, recipe: {}, report: {} }, { unlessBuiltAfter: '2026' });
    await client.putTrack('a-b', { info: {}, audioKey: 'audio/x', multiKey: null }, { claim: { id: 'j1', attempts: 2 } });
    await client.deleteSong('a-b');
    expect(calls.map((c) => `${c.method} ${c.url.replace('https://api.test', '')}`)).toEqual(['PUT /api/runner/songs/a-b', 'PUT /api/runner/tracks/a-b', 'DELETE /api/runner/songs/a-b']);
    expect(calls[0].headers['content-type']).toBe('application/json');
    // With what they are for: the site refuses them when that no longer holds.
    expect(JSON.parse(calls[0].body!)).toMatchObject({ entry: {}, unlessBuiltAfter: '2026' });
    expect(JSON.parse(calls[1].body!)).toEqual({ info: {}, audioKey: 'audio/x', multiKey: null, claim: { id: 'j1', attempts: 2 } });
  });
});
