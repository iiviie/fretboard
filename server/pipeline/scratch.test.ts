import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, relative } from 'node:path';
import { describe, expect, it } from 'vitest';
import { discardSong, promoteSong, type Scratch } from './scratch';

// A made-up cache: the live song "the-testers-made-up" and another one, and a scratch result.
const put = (f: string, s: string) => (mkdirSync(join(f, '..'), { recursive: true }), writeFileSync(f, s));
const tree = (root: string): Record<string, string> => {
  const out: Record<string, string> = {};
  const walk = (d: string) => {
    for (const e of readdirSync(d)) {
      const p = join(d, e);
      if (statSync(p).isDirectory()) walk(p);
      else out[relative(root, p)] = createHash('sha256').update(readFileSync(p)).digest('hex');
    }
  };
  if (existsSync(root)) walk(root);
  return out;
};
function setup() {
  const root = mkdtempSync(join(tmpdir(), 'scratch-'));
  const live = join(root, 'cache');
  const songs = join(root, 'songs');
  const id = 'the-testers-made-up';
  put(join(live, 'audio', `${id}.m4a`), 'old audio');
  put(join(live, 'audio', `${id}.json`), '{"old":1}');
  put(join(live, 'stems', 'htdemucs', id, 'other.mp3'), 'old other');
  put(join(live, 'stems', 'htdemucs_6s', id, 'guitar.flac'), 'old guitar');
  put(join(live, 'stems', 'kimmega', id, 'guitar.flac'), 'old kimmega guitar');
  put(join(live, 'mix', id, 'v2-abc.m4a'), 'old mix');
  put(join(live, 'sync', `${id}-chords-1111.json`), 'old chords');
  put(join(live, 'sync', `another-song-chords-2222.json`), 'other song');
  put(join(live, 'ear', `${id}.json`), 'old ear');
  put(join(live, 'pipeline', id, 'recording-1.json'), 'old probe');
  put(join(songs, `${id}.recipe.json`), '{"old":"recipe"}');
  const s: Scratch = { dir: join(live, 'scratch', `${id}-x`), id };
  const sc = join(s.dir, 'cache');
  put(join(sc, 'audio', `${id}.m4a`), 'new audio');
  put(join(sc, 'audio', `${id}.json`), '{"new":1}');
  put(join(sc, 'stems', 'htdemucs', id, 'other.mp3'), 'new other');
  put(join(sc, 'stems', 'htdemucs_6s', id, 'guitar.flac'), 'new guitar');
  put(join(sc, 'stems', 'kimmega', id, 'guitar.flac'), 'new kimmega guitar');
  put(join(sc, 'sync', `${id}-chords-3333.json`), 'new chords');
  put(join(sc, 'pipeline', id, 'recording-2.json'), 'new probe');
  put(join(sc, 'pipeline', id, 'candidates', 'a.m4a'), 'candidate');
  put(join(s.dir, 'songs', `${id}.recipe.json`), JSON.stringify({ canonical: { id }, new: 'recipe' }));
  put(join(s.dir, 'songs', `${id}.report.json`), JSON.stringify({ id, new: 'report' }));
  return { root, live, songs, id, s };
}

describe('scratch requests', () => {
  it('leave the live song byte-identical when discarded', () => {
    const { live, songs, s } = setup();
    const before = { ...tree(join(live)), ...tree(songs) };
    delete (before as Record<string, string>)[Object.keys(before).find((k) => k.startsWith('scratch'))!];
    discardSong(s);
    const after = { ...tree(live), ...tree(songs) };
    for (const k of Object.keys(after)) expect(k.startsWith('scratch/')).toBe(false);
    const liveBefore = Object.fromEntries(Object.entries(before).filter(([k]) => !k.startsWith('scratch/')));
    expect(after).toEqual(liveBefore);
  });
  it('replace the live song when promoted, and nothing of any other song', () => {
    const { live, songs, id, s } = setup();
    promoteSong(s, { cache: live, songs });
    expect(readFileSync(join(live, 'audio', `${id}.m4a`), 'utf8')).toBe('new audio');
    expect(readFileSync(join(live, 'stems', 'htdemucs', id, 'other.mp3'), 'utf8')).toBe('new other');
    expect(readFileSync(join(live, 'stems', 'htdemucs_6s', id, 'guitar.flac'), 'utf8')).toBe('new guitar');
    // The app's own separator writes here: lost once, and every new song was split twice.
    expect(readFileSync(join(live, 'stems', 'kimmega', id, 'guitar.flac'), 'utf8')).toBe('new kimmega guitar');
    expect(existsSync(join(live, 'mix', id))).toBe(false);
    expect(readdirSync(join(live, 'sync')).sort()).toEqual(['another-song-chords-2222.json', `${id}-chords-3333.json`]);
    expect(readdirSync(join(live, 'pipeline', id))).toEqual(['recording-2.json']);
    // It wasn't heard: what was heard of it before stays, and says itself which recording it goes with.
    expect(readFileSync(join(live, 'ear', `${id}.json`), 'utf8')).toBe('old ear');
    expect(JSON.parse(readFileSync(join(songs, `${id}.recipe.json`), 'utf8'))).toMatchObject({ new: 'recipe' });
    expect(JSON.parse(readFileSync(join(songs, `${id}.report.json`), 'utf8'))).toMatchObject({ new: 'report' });
    expect(existsSync(s.dir)).toBe(false);
  });
  it('take its chords by ear along', () => {
    const { live, songs, id, s } = setup();
    put(join(s.dir, 'cache', 'ear', `${id}.json`), 'new ear');
    promoteSong(s, { cache: live, songs });
    expect(readFileSync(join(live, 'ear', `${id}.json`), 'utf8')).toBe('new ear');
  });
  it('seeds a scratch cache with copies of the live song when the recording is kept', async () => {
    const { seedScratch } = await import('./scratch');
    const { live, songs, id, s } = setup();
    const { createHash: h } = await import('node:crypto');
    // The live recipe pins the live audio.
    writeFileSync(join(songs, `${id}.recipe.json`), JSON.stringify({ recording: { sha256: h('sha256').update('old audio').digest('hex') } }));
    const before = tree(live);
    rmSync(join(s.dir, 'cache'), { recursive: true });
    expect(await seedScratch(s, live, songs)).toBe(true);
    expect(readFileSync(join(s.dir, 'cache', 'stems', 'htdemucs', id, 'other.mp3'), 'utf8')).toBe('old other');
    expect(readFileSync(join(s.dir, 'cache', 'stems', 'kimmega', id, 'guitar.flac'), 'utf8')).toBe('old kimmega guitar');
    expect(readdirSync(join(s.dir, 'cache', 'sync'))).toEqual([`${id}-chords-1111.json`]);
    const after = Object.fromEntries(Object.entries(tree(live)).filter(([k]) => !k.startsWith('scratch/')));
    expect(after).toEqual(Object.fromEntries(Object.entries(before).filter(([k]) => !k.startsWith('scratch/'))));
    // Another recording pinned: nothing is seeded.
    writeFileSync(join(songs, `${id}.recipe.json`), JSON.stringify({ recording: { sha256: 'f'.repeat(64) } }));
    expect(await seedScratch({ ...s, dir: join(live, 'scratch', 'other') }, live, songs)).toBe(false);
  });
});
