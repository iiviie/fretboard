/** The page of a song's chords by ear while answers are late, or don't come. The song and its words are made up. */
import { bareRoot } from './bareRoot';
import { useEffect } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { earFrom } from '../lib/ear';
import { heardSong } from '../lib/earMade';
import type { CatalogEntry, Play } from '../lib/songs';
import type { Song } from '../lib/song';
import EarPage from './EarPage';
import type { EarView } from './recording';

/** What stands on the page, and how often its chords were made anew. */
let on: string;
let made: number;
let given: { song: Song; ear: EarView };
let missing: { why: string; retry: () => void };
vi.mock('./SongPage', () => ({
  ScreenSkeleton: () => ((on = 'waiting'), null),
  SongView: (p: typeof given) => {
    useEffect(() => void made++, []);
    given = p;
    on = p.song.sections.some((s) => s.lines.some((l) => l.kind === 'pair')) ? 'words' : 'bars';
    return null;
  },
}));
vi.mock('./Missing', () => ({
  default: (p: typeof missing) => ((missing = p), (on = 'missing'), null),
  refusal: (site: string, error: string) => `${site}: ${error}`,
}));

let n = 0;
let entry: CatalogEntry;
const lines = [{ start: 5.1, end: 9, text: 'Paper lanterns over the river' }, { start: 9, end: 12.6, text: 'carry me home again' }];
const withChords = () => ({ track: { id: entry.id, duration: 30 }, recording: 'ok', ear: earFrom(heardSong(), 'audio/a-b.0123456789abcdef.m4a', 'made up 1', { lines: 2, first: 5.1, shift: 0 }) }) as unknown as Play;
/** Answers of the song's play, in turn; the last one stays. A number: an error with that status; null: no connection. */
let plays: (Play | number | null)[];
let lyricsAfter: number;
let page: Awaited<ReturnType<typeof bareRoot>>;

beforeEach(async () => {
  vi.useFakeTimers();
  [on, made, lyricsAfter] = ['', 0, 0];
  // (Words are asked once a visit: each test has a song of its own.)
  entry = { id: `the-hollow-pines-${++n}`, artist: 'The Hollow Pines', title: `Paper Lanterns ${n}`, views: [], ear: true } as unknown as CatalogEntry;
  vi.stubGlobal('fetch', async (url: string) => {
    if (url.startsWith('/api/lyrics')) {
      if (lyricsAfter) await new Promise((r) => setTimeout(r, lyricsAfter));
      return Response.json({ source: 'lrclib', lines });
    }
    const p = plays.length > 1 ? plays.shift()! : plays[0];
    if (p === null) throw new TypeError('Failed to fetch');
    return typeof p === 'number' ? Response.json({ error: `error ${p}` }, { status: p }) : Response.json(p);
  });
  page = await bareRoot();
});
afterEach(async () => {
  await page.close();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});
const open = () => page.show(<EarPage entry={entry} href="#/tab?url=x" instead={() => <Instead />} />);
const Instead = () => ((on = 'instead'), null);

describe('an answer that doesn’t come', () => {
  it('is asked for again before anything is said', async () => {
    plays = [503, withChords()];
    await open();
    expect(on).toBe('waiting');
    await page.wait(1000);
    expect(on).toBe('words');
  });

  it('is not “this song has none”: the page says why, and a try brings them', async () => {
    plays = [null];
    await open();
    await page.wait(10_000);
    expect([on, missing.why]).toEqual(['missing', 'Fretboard: Failed to fetch']);
    plays = [withChords()];
    await page.press(() => missing.retry());
    expect(on).toBe('words');
  });

  it('takes nothing away from a page that has its chords, and is asked for until it comes', async () => {
    plays = [withChords()];
    await open();
    await page.wait(0);
    const [song, later] = [given.song, { ...withChords(), recording: 'unverified' } as Play];
    plays = [503, 503, null, 503, later];
    await page.press(() => given.ear.again());
    await page.wait(5000);
    expect([on, made, given.ear.play.recording]).toEqual(['words', 1, 'ok']);
    await page.wait(60_000);
    expect([on, made, given.ear.play.recording]).toEqual(['words', 1, 'unverified']);
    // The same chords: the page made of them is the same one.
    expect(given.song).toBe(song);
  });
});

it('a song that has none (any more: it plays another recording) has the page there is instead', async () => {
  plays = [withChords()];
  await open();
  await page.wait(0);
  plays = [{ ...withChords(), ear: undefined }];
  await page.press(() => given.ear.again());
  expect(on).toBe('instead');
});

it('a song that isn’t there has the page there is instead', async () => {
  plays = [404];
  await open();
  await page.wait(0);
  expect(on).toBe('instead');
});

it('words that come late take their place on the page there is: nothing on it starts anew', async () => {
  plays = [withChords()];
  lyricsAfter = 7000;
  await open();
  await page.wait(2500);
  expect([on, made]).toEqual(['bars', 1]);
  await page.wait(5000);
  expect([on, made]).toEqual(['words', 1]);
  // The times it follows by are those of the chords as they stand now.
  expect((given.ear.play.sync as { changes: number[] }).changes).toHaveLength(given.song.sections.flatMap((s) => s.lines).reduce((sum, l) => sum + (l.kind === 'pair' ? l.chords.length : l.kind === 'chords' ? l.chords.length * l.repeat : 0), 0));
});
