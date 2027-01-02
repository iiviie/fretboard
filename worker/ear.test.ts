/**
 * Chords by ear on their way online, through the site's own code: the command (server/cloud/ear.ts), the runner's
 * route, and what a page then gets. The song is made up, its recording a tone.
 */
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type { RunnerClient } from '../server/cloud/client';
import { earFrom, type Ear } from '../src/lib/ear';
import { heardSong } from '../src/lib/earMade';
import worker from './index';
import { call, ctx, RUNNER, testEnv, type TestEnv } from './testkit';

const id = 'the-hollow-pines-paper-lanterns';
const key = (sha16: string) => `audio/${id}.${sha16}.m4a`;
const [ONE, TWO] = [key('0123456789abcdef'), key('fedcba9876543210')];
const earOf = (audio = ONE) => earFrom(heardSong(), audio, 'made up 1');

let site: TestEnv;
const runner = (method: string, path: string, body?: unknown) => call(site, method, `/api/runner/${path}`, { runner: true, body });
const page = (view = 'chords') => call(site, 'GET', `/api/songs/${id}/play?view=${view}`, { sid: 's' });
/** The song as a runner puts it online, on that recording. */
async function online(audioKey = ONE, plays: object = { chords: { recording: 'ok', sync: { v: 'c' }, follow: 'synced' }, tab: { sync: { v: 't' } } }) {
  await site.MEDIA.put(audioKey, 'x');
  const put = await runner('PUT', `songs/${id}`, { entry: { id, artist: 'The Hollow Pines', title: 'Paper Lanterns' }, detail: { id }, trackId: id, track: { info: { id, duration: 30 }, audioKey, multiKey: null }, plays });
  expect(put.status).toBe(200);
}
const all = () => JSON.stringify(['songs', 'tracks', 'recipes', 'plays'].map((t) => site.DB.raw.prepare(`SELECT * FROM ${t} ORDER BY 1, 2`).all()));
beforeEach(async () => {
  site = testEnv();
  await online();
});

describe('the site', () => {
  it('gives a song’s chords by ear with its chords, says so in the list, and nothing else of the song changes', async () => {
    const [before, list, tab] = [all(), (await call(site, 'GET', '/api/songs', { sid: 's' })).body, (await page('tab')).body];
    const chords = (await page()).body;
    expect((await runner('PUT', `songs/${id}/ear`, earOf())).status).toBe(200);
    expect((await page()).body).toEqual({ ...chords, ear: earOf() });
    expect((await page('tab')).body).toEqual(tab);
    expect((await call(site, 'GET', '/api/songs', { sid: 's' })).body).toEqual({ ...list, songs: [{ ...list.songs[0], ear: true }] });
    expect((await runner('GET', `songs/${id}/ear`)).body).toEqual({ audio: ONE, chords: true, ear: earOf() });
    // Taken back: all of it is as it was, to the letter.
    expect((await runner('DELETE', `songs/${id}/ear`)).body).toEqual({ ok: true, had: true });
    expect(all()).toBe(before);
    expect((await page()).body).toEqual(chords);
    expect((await runner('DELETE', `songs/${id}/ear`)).body).toEqual({ ok: true, had: false });
  });

  it('keeps only what is known of them', async () => {
    await runner('PUT', `songs/${id}/ear`, { ...earOf(), lyrics: 'la la la', chords: earOf().chords.map((c) => ({ ...c, from: 'a sheet' })) });
    expect((await page()).body.ear).toEqual(earOf());
  });

  it('takes them only from the runner, for a song that is there with chords, on the recording they were heard on', async () => {
    const before = all();
    const put = (body: unknown, of = id) => runner('PUT', `songs/${of}/ear`, body);
    expect((await call(site, 'PUT', `/api/runner/songs/${id}/ear`, { sid: 's', body: earOf() })).status).toBe(401);
    expect(await put(earOf(), 'no-such-song')).toEqual({ status: 404, body: { error: 'no such song' } });
    expect(await put(earOf(TWO))).toMatchObject({ status: 412, body: { error: expect.stringMatching(/another recording/) } });
    expect(await put({ chords: [] })).toMatchObject({ status: 400, body: { error: expect.stringMatching(/^these aren’t chords by ear/) } });
    // Not by the way of a whole song either.
    expect((await runner('PUT', `songs/${id}`, { entry: { id }, detail: { id }, trackId: id, plays: { ear: earOf() } })).status).toBe(400);
    expect(all()).toBe(before);
    await online(ONE, { tab: {} });
    expect((await put(earOf())).status).toBe(409);
  });

  it('keeps them when the song is made again on the same recording, and drops them with another', async () => {
    await runner('PUT', `songs/${id}/ear`, earOf());
    await online(ONE, { chords: { sync: { v: 'later' } } });
    expect((await page()).body).toMatchObject({ sync: { v: 'later' }, ear: { listener: 'made up 1' } });
    await online(TWO);
    expect((await page()).body.ear).toBeUndefined();
    expect((await runner('GET', `songs/${id}/ear`)).body).toEqual({ audio: TWO, chords: true, ear: null });
    // Back on the first: they were gone for good.
    await online(ONE);
    expect((await page()).body.ear).toBeUndefined();
  });

  it('doesn’t show them beside another recording that came by itself', async () => {
    await runner('PUT', `songs/${id}/ear`, earOf());
    await site.MEDIA.put(TWO, 'x');
    await runner('PUT', `tracks/${id}`, { info: { id, duration: 30 }, audioKey: TWO, multiKey: null });
    expect((await page()).body.ear).toBeUndefined();
    expect((await call(site, 'GET', '/api/songs', { sid: 's' })).body.songs[0].ear).toBeUndefined();
  });

  it('takes them away with the song', async () => {
    await runner('PUT', `songs/${id}/ear`, earOf());
    await runner('DELETE', `songs/${id}`);
    expect(site.DB.raw.prepare('SELECT count(*) AS n FROM plays').get()).toEqual({ n: 0 });
  });
});

let hasFfmpeg = true;
try {
  execFileSync('ffprobe', ['-version'], { stdio: 'ignore', env: { ...process.env, PATH: `/opt/homebrew/bin:/usr/local/bin:${process.env.PATH}` } });
} catch {
  hasFfmpeg = false;
}

describe.skipIf(!hasFfmpeg)('the command', () => {
  const dir = mkdtempSync(join(tmpdir(), 'ear-'));
  const files = join(dir, 'chosen');
  let E: typeof import('../server/cloud/ear');
  let C: typeof import('../server/cloud/client');
  let client: RunnerClient;
  let sent: string[];
  let said: string[];
  let sha: string;
  const how = { may: (x: string) => x.startsWith('the-hollow-pines'), words: async () => null };
  const ear = (...args: string[]) => E.earCmd(args, (l) => void said.push(l), () => client, how);
  const stored = (): Ear | undefined => {
    const r = site.DB.raw.prepare(`SELECT body FROM plays WHERE key = 'ear'`).get() as { body: string } | undefined;
    return r && JSON.parse(r.body);
  };
  beforeAll(async () => {
    process.env.FRETBOARD_CACHE = join(dir, 'cache');
    mkdirSync(join(dir, 'cache/audio'), { recursive: true });
    mkdirSync(files);
    const audio = join(dir, 'cache/audio', `${id}.m4a`);
    execFileSync('ffmpeg', ['-v', 'error', '-f', 'lavfi', '-i', `sine=220:duration=${heardSong().seconds}`, audio], { env: { ...process.env, PATH: `/opt/homebrew/bin:/usr/local/bin:${process.env.PATH}` } });
    sha = createHash('sha256').update(readFileSync(audio)).digest('hex').slice(0, 16);
    [E, C] = await Promise.all([import('../server/cloud/ear'), import('../server/cloud/client')]);
  });
  afterAll(() => {
    delete process.env.FRETBOARD_CACHE;
    rmSync(dir, { recursive: true, force: true });
  });
  beforeEach(async () => {
    rmSync(join(files, 'SHA256.txt'), { force: true });
    writeFileSync(join(files, `${id}.json`), JSON.stringify(heardSong()));
    await online(key(sha));
    [sent, said] = [[], []];
    client = new C.RunnerClient({
      base: 'https://app.example',
      token: RUNNER,
      sleep: async () => {},
      fetch: (async (url: string, init: RequestInit) => {
        sent.push(`${init.method} ${url.replace('https://app.example/api/runner/', '')}`);
        const headers = new Headers(init.headers);
        if (typeof init.body === 'string') headers.set('content-length', String(new TextEncoder().encode(init.body).length));
        return worker.fetch(new Request(url, { ...init, headers }), site, ctx);
      }) as unknown as typeof fetch,
    });
  });

  it('a dry run says what would change, writes it down, and sends nothing', async () => {
    const [before, out] = [all(), join(dir, 'out')];
    expect(await ear(files, '--dry', '--out', out)).toBe(true);
    expect(sent).toEqual([`GET songs/${id}/ear`]);
    expect(all()).toBe(before);
    expect(said[0]).toBe(`${id}: 11 chords · 2 gaps · key A · capo 2 · 120 bpm · 14 bars · 1 sections`);
    expect(said.at(-2)).toBe(`${id}: would be added; nothing else of the song changes`);
    expect(JSON.parse(readFileSync(join(out, `${id}.json`), 'utf8'))).toEqual(earFrom(heardSong(), key(sha), E.LISTENER));
  });

  it('goes with the words as they were placed before, by numbers alone', async () => {
    const [folder, words] = [join(dir, 'placed'), { lines: 9, first: 4.2, shift: 1.2, id: 77, at: [[0, 5.4, 8], [2, 9, 12]] }];
    mkdirSync(folder, { recursive: true });
    writeFileSync(join(folder, `${id}.json`), JSON.stringify({ ...words, heard: 'la la la' }));
    expect(await ear(files, '--words', folder)).toBe(true);
    expect(stored()!.words).toEqual(words);
    writeFileSync(join(folder, `${id}.json`), JSON.stringify({ ...words, at: [[0, 5.4, 8], ['la la', 9, 12]] }));
    expect(await ear(files, '--words', folder)).toBe(false);
    expect(said.at(-1)).toMatch(/left alone.*a line’s number/);
    await expect(ear(files, '--words')).rejects.toThrow('which folder');
  });

  it('puts them there, once; a later listener’s in their place; and takes them back', async () => {
    const before = all();
    expect(await ear(files)).toBe(true);
    expect(stored()).toEqual(earFrom(heardSong(), key(sha), E.LISTENER));
    sent = [];
    expect(await ear(files)).toBe(true);
    expect([sent, said.at(-1)]).toEqual([[`GET songs/${id}/ear`], `${id}: online already, the very same`]);
    writeFileSync(join(files, `${id}.json`), JSON.stringify({ ...heardSong(), bpm: 121 }));
    await ear(files);
    expect(said.at(-1)).toMatch(/put in place of \d+ by ear-chords-b/);
    expect(stored()!.bpm).toBe(121);
    expect(await ear('--off', id, '--dry')).toBe(true);
    expect(stored()).toBeDefined();
    expect(await ear('--off', id)).toBe(true);
    expect(all()).toBe(before);
    await ear('--off', '--all');
    expect(said.at(-1)).toBe(`${id}: has no chords by ear`);
  });

  it('leaves alone, and says so: a song that isn’t checked, another recording, another length, another file than the list’s', async () => {
    const before = all();
    const why = async (cmd: () => Promise<boolean>) => {
      said = [];
      expect(await cmd()).toBe(false);
      expect(all()).toBe(before);
      return said.at(-1);
    };
    expect(await why(() => E.earCmd([files], (l) => void said.push(l), () => client, { words: how.words }))).toMatch(/left alone: it isn’t among the songs that may have chords by ear, and new songs get none yet/);
    writeFileSync(join(files, 'SHA256.txt'), `${'0'.repeat(64)}  ${id}.json\n`);
    expect(await why(() => ear(files))).toMatch(/isn’t the file that SHA256.txt lists/);
    rmSync(join(files, 'SHA256.txt'));
    writeFileSync(join(files, `${id}.json`), JSON.stringify({ ...heardSong(), seconds: heardSong().seconds + 3 }));
    expect(await why(() => ear(files))).toMatch(/it was heard on 33 s of sound, and the recording here has 30/);
    writeFileSync(join(files, `${id}.json`), JSON.stringify(heardSong()));
    await online(TWO);
    said = [];
    expect(await ear(files)).toBe(false);
    expect(said.at(-1)).toMatch(/the song online plays another recording/);
    expect(stored()).toBeUndefined();
  });

  it('--here: for this machine’s own server only, beside the recording they were heard on', async () => {
    const { earHere } = await import('../server/songs/ear');
    const recipe = (sha256: string) => ({ canonical: { id }, recording: { sha256 } }) as unknown as Parameters<typeof earHere>[0];
    expect(earHere(recipe(sha))).toBeNull();
    expect(await ear(files, '--here')).toBe(true);
    expect(earHere(recipe(sha))).toEqual(earFrom(heardSong(), key(sha), E.LISTENER));
    expect(earHere(recipe('f'.repeat(64)))).toBeNull();
    expect(await ear('--off', id, '--here')).toBe(true);
    expect(earHere(recipe(sha))).toBeNull();
    expect(sent).toEqual([]);
  });

  it('--here --dry only says what it would do, too', async () => {
    const [here, out] = [join(dir, 'cache/ear'), join(dir, 'out-here')];
    rmSync(here, { recursive: true, force: true });
    // Nobody has put any there: said, not an error.
    expect(await ear('--off', '--all', '--here')).toBe(true);
    expect(said).toEqual(['there is nothing to do']);
    expect(await ear(files, '--here', '--dry', '--out', out)).toBe(true);
    expect(said.slice(-2)).toEqual([`${id}: would be here, for this machine’s own server`, `dry run: nothing was changed · what would be stored is in ${out}`]);
    expect(existsSync(here)).toBe(false);
    expect(JSON.parse(readFileSync(join(out, `${id}.json`), 'utf8'))).toEqual(earFrom(heardSong(), key(sha), E.LISTENER));

    await ear(files, '--here');
    expect(await ear('--off', '--all', '--here', '--dry')).toBe(true);
    expect(said.at(-1)).toBe(`${id}: would be taken back here`);
    expect(existsSync(join(here, `${id}.json`))).toBe(true);
    await ear('--off', '--all', '--here');
    expect([said.at(-1), existsSync(join(here, `${id}.json`))]).toEqual([`${id}: taken back here`, false]);
    await ear('--off', id, '--here');
    expect(said.at(-1)).toBe(`${id}: has no chords by ear here`);
    expect(sent).toEqual([]);
  });

  it('--out wants its folder', async () => {
    await expect(ear(files, '--out')).rejects.toThrow('ear <folder | song.json>');
    await expect(ear(files, '--out', '--dry')).rejects.toThrow('--out <folder>');
    expect(sent).toEqual([]);
  });

  it('new songs get none: the switch is off', () => {
    expect(E.NEW_SONGS_BY_EAR).toBe(false);
    // The eleven of the catalog, four of them by the owner's decision alone.
    expect(E.CHECKED).toHaveLength(11);
  });

  it('words go with a recording only where the voice says so clearly, the same all through', async () => {
    const { wordsGo } = await import('../server/pipeline/lyricsAlign');
    const m = { shift: -0.4, lift: 14, next: 6, halves: [-0.4, -0.3] };
    expect(wordsGo(m)).toBe(-0.4);
    expect(wordsGo({ ...m, lift: 5, next: 1 })).toBeNull();
    expect(wordsGo({ ...m, next: 12 })).toBeNull();
    expect(wordsGo({ ...m, halves: [-0.4, 6.1] })).toBeNull();
    expect(wordsGo({ ...m, halves: [-0.4, null] })).toBeNull();
    expect(wordsGo({ shift: null, lift: null, next: null, halves: [] })).toBeNull();
  });
});

describe('a tab made from them', () => {
  const made: Ear = { ...earOf(), tab: { v: 1, by: 'made up 1', capo: 2, from: 'guitar', heard: [], rhythm: [{ kind: null, grid: 2, hits: [0, 2, 4, 6], way: 'strum' }] } };
  const dir = mkdtempSync(join(tmpdir(), 'ear-tabs-'));
  const file = join(dir, `${id}.json`);
  let T: typeof import('../server/cloud/earTabs');
  let client: RunnerClient;
  let said: string[];
  /** Answers in the site's place, when it is another version than this one. */
  let older: (r: Request) => Request | Promise<Request>;
  const tabs = (...args: string[]) => T.earTabsCmd(args, (l) => void said.push(l), () => client);
  const stored = () => JSON.parse((site.DB.raw.prepare(`SELECT body FROM plays WHERE key = 'ear'`).get() as { body: string }).body) as Ear;
  beforeAll(async () => void (T = await import('../server/cloud/earTabs')));
  afterAll(() => rmSync(dir, { recursive: true, force: true }));
  beforeEach(async () => {
    const { RunnerClient } = await import('../server/cloud/client');
    writeFileSync(file, JSON.stringify(made));
    await runner('PUT', `songs/${id}/ear`, earOf());
    [said, older] = [[], (r) => r];
    client = new RunnerClient({
      base: 'https://app.example',
      token: RUNNER,
      sleep: async () => {},
      fetch: (async (url: string, init: RequestInit) => {
        const headers = new Headers(init.headers);
        if (typeof init.body === 'string') headers.set('content-length', String(new TextEncoder().encode(init.body).length));
        return worker.fetch(await older(new Request(url, { ...init, headers })), site, ctx);
      }) as unknown as typeof fetch,
    });
  });

  it('is put beside the very same chords, once, and taken back alone', async () => {
    const before = all();
    expect(await tabs(dir, '--dry')).toBe(true);
    expect([all(), said[0]]).toEqual([before, `${id}: tab would be added (made up 1); the chords stay as they are`]);
    expect(await tabs(dir)).toBe(true);
    expect(stored()).toEqual(made);
    expect((await call(site, 'GET', '/api/songs', { sid: 's' })).body.songs[0]).toMatchObject({ ear: true, earTab: true });
    await tabs(file);
    expect(said.at(-1)).toBe(`${id}: online already, the very same`);
    expect(await tabs('--off', '--all', '--dry')).toBe(true);
    expect(stored().tab).toBeDefined();
    expect(await tabs('--off', '--all')).toBe(true);
    // To the letter: the row, and everything beside it.
    expect(all()).toBe(before);
    await tabs('--off', id);
    expect(said.at(-1)).toBe(`${id}: has no tab made from its chords`);
  });
  it('is left alone where the chords online are others, by the field', async () => {
    await runner('PUT', `songs/${id}/ear`, { ...earOf(), bpm: 121, cents: 20 });
    const before = all();
    expect(await tabs(dir)).toBe(false);
    expect(said.at(-1)).toMatch(/left alone: the chords online aren’t those the tab was made from \(bpm, cents\)/);
    await runner('DELETE', `songs/${id}/ear`);
    expect(await tabs(dir)).toBe(false);
    expect(said.at(-1)).toMatch(/has no chords by ear/);
    await runner('PUT', `songs/${id}/ear`, { ...earOf(), bpm: 121, cents: 20 });
    expect(all()).toBe(before);
    writeFileSync(file, JSON.stringify(earOf()));
    expect(await tabs(dir)).toBe(false);
    expect(said.at(-1)).toMatch(/no tab in this file/);
  });
  it('says so when the site is older and dropped it', async () => {
    older = async (r) => {
      if (r.method !== 'PUT') return r;
      const { tab: _, ...rest } = (await r.json()) as Ear;
      const body = JSON.stringify(rest);
      const headers = new Headers(r.headers);
      headers.set('content-length', String(new TextEncoder().encode(body).length));
      return new Request(r.url, { method: 'PUT', headers, body });
    };
    expect(await tabs(dir)).toBe(false);
    expect(said.at(-1)).toMatch(/left alone: the site is older than these tabs and dropped this one; its chords are as they were/);
    expect(stored()).toEqual(earOf());
  });
  it('asks first whether the site keeps tabs, and sends an older one nothing, also when it is only tried', async () => {
    const before = all();
    const { RunnerClient } = await import('../server/cloud/client');
    client = Object.assign(Object.create(client) as InstanceType<typeof RunnerClient>, {
      takesTabs: () => new RunnerClient({ base: 'https://old.example', token: RUNNER, sleep: async () => {}, fetch: (async () => new Response(JSON.stringify({ api: 4, sites: {} }), { headers: { 'content-type': 'application/json' } })) as unknown as typeof fetch }).takesTabs(),
    });
    for (const args of [[dir, '--dry'], [dir]]) {
      expect(await tabs(...args)).toBe(false);
      expect(said.at(-1)).toMatch(/older than these tabs and would drop them · deploy it first; nothing was changed/);
    }
    expect(all()).toBe(before);
    // Taking them back works on any site.
    expect(await tabs('--off', id)).toBe(true);
  });
  it('wants to be told what to do', async () => {
    for (const args of [[], ['--all'], ['--off'], ['--off', '--all', id], [dir, '--out']]) await expect(tabs(...args)).rejects.toThrow('ear-tabs <folder');
  });
});
