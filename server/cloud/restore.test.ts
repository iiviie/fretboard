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
  const at = (builtAt: string) => ({ recipe: {}, report: { builtAt } }) as never;
  it('the newer one; this machine’s when they are the same, or the song isn’t online', () => {
    expect(R.newer(null, null)).toBe('none');
    expect(R.newer(at('2026-01-01'), null)).toBe('here');
    expect(R.newer(null, at('2026-01-01'))).toBe('online');
    expect(R.newer(at('2026-01-01'), at('2026-01-01'))).toBe('here');
    expect(R.newer(at('2026-01-02'), at('2026-01-01'))).toBe('here');
    expect(R.newer(at('2026-01-01'), at('2026-01-02'))).toBe('online');
  });
  it('online without its recipe: this machine’s if it has one, else it can’t be changed', () => {
    expect(R.newer(at('2026-01-01'), { recipe: null, report: null })).toBe('here');
    expect(R.newer(null, { recipe: null, report: null })).toBe('lost');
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
  it('a song online without its recipe isn’t touched; a new song needs nothing', async () => {
    const c = client();
    expect(await R.bringSong(c.client, id, online({ recipe: null, report: null }), true, quiet)).toBe(false);
    expect(await R.bringSong(c.client, 'some-new-song', null, true, quiet)).toBe(true);
    expect(c.asked).toEqual([]);
    expect(here('songs')).toBe(false);
  });
});
