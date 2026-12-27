/** What an earlier job left, brought to a machine with an empty disk (or an older copy of the song). */
import { createHash } from 'node:crypto';
import { existsSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync, mkdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type { CloudSong, RunnerClient } from './client';

const dir = mkdtempSync(join(tmpdir(), 'restore-'));
const id = 'oasis-wonderwall';
const committed = (k: string) => JSON.parse(readFileSync(resolve(`data/songs/${id}.${k}.json`), 'utf8'));
const recording = Buffer.from('not really audio, but the bytes are what is checked');
const sha = createHash('sha256').update(recording).digest('hex');
const key = `audio/${id}.${sha.slice(0, 16)}.m4a`;

let R: typeof import('./restore');
beforeAll(async () => {
  process.env.FRETBOARD_SONGS = join(dir, 'songs');
  process.env.FRETBOARD_CACHE = join(dir, 'cache');
  R = await import('./restore');
});
beforeEach(() => {
  rmSync(join(dir, 'songs'), { recursive: true, force: true });
  for (const d of ['audio', 'sync']) (rmSync(join(dir, 'cache', d), { recursive: true, force: true }), mkdirSync(join(dir, 'cache', d), { recursive: true }));
});
afterAll(() => {
  delete process.env.FRETBOARD_SONGS;
  delete process.env.FRETBOARD_CACHE;
  rmSync(dir, { recursive: true, force: true });
});

const recipe = () => {
  const r = committed('recipe');
  return { ...r, recording: { ...r.recording, sha256: sha } };
};
const online = (over: Partial<CloudSong> = {}): CloudSong => ({
  id,
  updatedAt: 1,
  builtAt: committed('report').builtAt,
  recipe: recipe(),
  report: committed('report'),
  track: { id, info: { duration: 258, artist: 'Oasis', title: 'Wonderwall', source: { title: 't', uploader: 'u', url: 'file:mine.mp3' } }, audioKey: key, multiKey: null },
  ...over,
});
const client = (bytes: Buffer = recording) => {
  const asked: string[] = [];
  return { asked, client: { getMedia: async (k: string, file: string) => (asked.push(k), writeFileSync(file, bytes)) } as unknown as RunnerClient };
};
const quiet = () => {};
const here = (f: string) => existsSync(join(dir, f));

describe('which of two copies of a song a job starts from', () => {
  const at = (builtAt: string) => ({ builtAt, recipe: {}, report: { builtAt } }) as never;
  it('the newer one; this machine’s when they are the same, or the song isn’t online', () => {
    expect(R.newer(null, null)).toBe('none');
    expect(R.newer(at('2026-01-01'), null)).toBe('here');
    expect(R.newer(null, at('2026-01-01'))).toBe('online');
    expect(R.newer(at('2026-01-01'), at('2026-01-01'))).toBe('here');
    expect(R.newer(at('2026-01-02'), at('2026-01-01'))).toBe('here');
    expect(R.newer(at('2026-01-01'), at('2026-01-02'))).toBe('online');
  });
  it('online without its recipe: this machine’s if it has that very result or a later one, else it can’t be changed', () => {
    const bare = { builtAt: '2026-01-02', recipe: null, report: null };
    expect(R.newer(at('2026-01-02'), bare)).toBe('here');
    expect(R.newer(at('2026-01-01'), bare)).toBe('lost');
    expect(R.newer(null, bare)).toBe('lost');
    expect(R.newer(at('2026-01-01'), { ...bare, builtAt: null })).toBe('here');
  });
});

describe('bringing a song to an empty disk', () => {
  it('its recipe, its report and the very recording it was lined up with', async () => {
    const c = client();
    expect(await R.bringSong(c.client, id, online(), true, quiet)).toBe(true);
    expect(JSON.parse(readFileSync(join(dir, `songs/${id}.recipe.json`), 'utf8'))).toEqual(recipe());
    expect(JSON.parse(readFileSync(join(dir, `songs/${id}.report.json`), 'utf8'))).toEqual(committed('report'));
    expect(readFileSync(join(dir, `cache/audio/${id}.m4a`))).toEqual(recording);
    expect(JSON.parse(readFileSync(join(dir, `cache/audio/${id}.json`), 'utf8'))).toMatchObject({ duration: 258, artist: 'Oasis', source: { url: 'file:mine.mp3' } });
    expect(c.asked).toEqual([key]);
    // Again: it is all here, nothing is fetched.
    await R.bringSong(c.client, id, online(), true, quiet);
    expect(c.asked).toEqual([key]);
    expect(readdirSync(join(dir, 'cache/tmp'))).toEqual([]);
  });
  it('no recording for a request that brings another one', async () => {
    const c = client();
    expect(await R.bringSong(c.client, id, online(), false, quiet)).toBe(true);
    expect(c.asked).toEqual([]);
    expect(here(`cache/audio/${id}.m4a`)).toBe(false);
  });
  it('a damaged recording is never put in place', async () => {
    const c = client(Buffer.from('half of it'));
    await expect(R.bringSong(c.client, id, online(), true, quiet)).rejects.toThrow(/damaged/);
    expect(here(`cache/audio/${id}.m4a`)).toBe(false);
  });
  it('knows when this machine has the song with a recording of its own', async () => {
    const mine = Buffer.from('another recording, the one this machine’s recipe pins');
    const other = createHash('sha256').update(mine).digest('hex');
    const t = online().track!;
    // Nothing here, or the very same recording: nothing to lose.
    expect(await R.keepsAnother(t)).toBe(false);
    await R.bringSong(client().client, id, online(), true, quiet);
    expect(await R.keepsAnother(t)).toBe(false);
    const r = recipe();
    writeFileSync(join(dir, `songs/${id}.recipe.json`), JSON.stringify({ ...r, recording: { ...r.recording, sha256: other } }));
    // The recipe pins another, but what is in the cache isn't it: only a stale copy.
    expect(await R.keepsAnother(t)).toBe(false);
    writeFileSync(join(dir, `cache/audio/${id}.m4a`), mine);
    expect(await R.keepsAnother(t)).toBe(true);
  });
  it('a song online without its recipe isn’t touched; a new song needs nothing', async () => {
    const c = client();
    expect(await R.bringSong(c.client, id, online({ recipe: null, report: null }), true, quiet)).toBe(false);
    expect(await R.bringSong(c.client, 'some-new-song', null, true, quiet)).toBe(true);
    expect(c.asked).toEqual([]);
    expect(here('songs')).toBe(false);
  });
});
