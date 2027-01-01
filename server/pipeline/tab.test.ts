/** What a tab is made from, where its guitar can't be listened to, and the grid it is heard on. The song is made up. */
import { mkdtempSync, readdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, expect, it, vi } from 'vitest';
import { earFrom } from '../../src/lib/ear';
import { heardSong } from '../../src/lib/earMade';

const ear = earFrom(heardSong(), 'audio/a-b.0123456789abcdef.m4a', 'made up 1');
afterEach(() => (vi.unstubAllEnvs(), vi.resetModules()));

it('a song whose guitar can’t be listened to has its chords on every beat, and nothing is left lying about', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'tab-'));
  vi.stubEnv('FRETBOARD_CACHE', dir);
  vi.stubEnv('FRETBOARD_PYTHON', '/usr/bin/false');
  const { tabLine, tabOf } = await import('./tab');
  const said: string[] = [];
  const tab = await tabOf(ear, { guitar: 'no.flac', band: 'no.flac' }, (l) => said.push(l));
  expect(tab).toMatchObject({ capo: 2, heard: [], rhythm: [] });
  expect(said.join()).toMatch(/couldn’t be heard.*every beat is struck/);
  expect(tabLine({ ...ear, tab: tab! })).toEqual({ state: 'done', line: 'arranged from the chords' });
  expect(readdirSync(join(dir, 'tmp'))).toEqual([]);
  expect(await tabOf({ ...ear, beats: [], bars: [] }, { guitar: 'no.flac', band: 'no.flac' })).toBeNull();
});

it('the rhythm is read on the bars the page draws', async () => {
  const { gridOf } = await import('./tab');
  expect(gridOf(ear)).toMatchObject({ per: 4, known: true, bars: ear.bars, capo: 2, sections: [{ kind: 'A' }] });
  // Where bars can't be told, no part of the song begins at one.
  expect(gridOf({ ...ear, bar: null, bars: [] })).toMatchObject({ per: 4, known: false, sections: [] });
});
