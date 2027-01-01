import { afterEach, describe, expect, it, vi } from 'vitest';
import type { Score } from '../src/lib/flat';
import { cleanSearchQueries, extractSongImageVideoId, lrclibLyrics, lrclibVersion, lrclibVersions, parseLrc, parseSongsterrVideoPoints, versionAsked } from './sources';
import { videoPointsToNoteSync } from './pipeline/build';

describe('cleanSearchQueries', () => {
  it('strips soundtrack prefixes, parentheticals, slashes, and featured credits as fallbacks', () => {
    const q1 = cleanSearchQueries('Misc Soundtrack', 'Rehnaa Hai Terre Dil Mein - Zara Zara');
    expect(q1[0]).toBe('Misc Soundtrack Rehnaa Hai Terre Dil Mein - Zara Zara');
    expect(q1).toContain('Zara Zara');

    const q2 = cleanSearchQueries('Mitski', 'First Love / Late Spring (Remastered 2024)');
    expect(q2[0]).toBe('Mitski First Love / Late Spring (Remastered 2024)');
    expect(q2).toContain('Mitski First Love Late Spring');

    const q3 = cleanSearchQueries('Arijit Singh feat. Pritam', 'Ilahi (From "Yeh Jawaani Hai Deewani")');
    expect(q3).toContain('Arijit Singh Ilahi');
  });
});

describe('extractSongImageVideoId', () => {
  it('reads a YouTube video id embedded in UG song_image metadata', () => {
    expect(extractSongImageVideoId({ tab: { song_image: 'https://i.ytimg.com/vi/DVIaDzs1EH4/hqdefault.jpg' } })).toBe('DVIaDzs1EH4');
    expect(extractSongImageVideoId({ tab: { song_image: '' } })).toBeNull();
  });
});

describe('parseSongsterrVideoPoints & videoPointsToNoteSync', () => {
  it('picks the official done entry and rejects non-monotonic points', () => {
    const raw = [
      { videoId: 'aaaaaaaaaaa', feature: 'cover', status: 'done', points: [0, 2, 4, 6] },
      { videoId: 'DVIaDzs1EH4', feature: null, status: 'done', points: [1.18, 3.6, 5.94, 8.34, 10.77] },
      { videoId: 'bbbbbbbbbbb', feature: null, status: 'done', points: [1, 5, 2, 8] },
    ];
    const vp = parseSongsterrVideoPoints(raw);
    expect(vp).not.toBeNull();
    expect(vp!.videoId).toBe('DVIaDzs1EH4');
    expect(vp!.official).toBe(true);
    expect(vp!.durationSec).toBe(10.8);
  });

  it('converts per-bar video-points into a NoteSync with interpolated note times', () => {
    const score = {
      id: 'ss-1',
      title: 'Test',
      artist: 'Band',
      bpm: 100,
      beatsPerBar: 4,
      tuning: [40, 45, 50, 55, 59, 64],
      measures: [
        { number: 1, start: 0, beats: 4, signature: [4, 4] as [number, number], events: [
          { t: 0, dur: 1, rest: false, notes: [{ string: 0, fret: 3 }] },
          { t: 2, dur: 1, rest: false, notes: [{ string: 0, fret: 5 }] },
        ] },
        { number: 2, start: 4, beats: 4, signature: [4, 4] as [number, number], events: [
          { t: 4, dur: 2, rest: false, notes: [{ string: 1, fret: 3 }] },
          { t: 6, dur: 2, rest: true, notes: [] },
        ] },
        { number: 3, start: 8, beats: 4, signature: [4, 4] as [number, number], events: [
          { t: 10, dur: 1, rest: false, notes: [{ string: 2, fret: 2 }] },
        ] },
        { number: 4, start: 12, beats: 4, signature: [4, 4] as [number, number], events: [] },
      ],
    } as unknown as Score;

    const sync = videoPointsToNoteSync([1.0, 3.4, 5.8, 8.2, 10.6], score);
    expect(sync).not.toBeNull();
    expect(sync!.bars).toEqual([1, 3.4, 5.8, 8.2]);
    expect(sync!.secondsPerBeat).toBeCloseTo(0.6, 3);
    expect(sync!.times).toEqual([1, 2.2, 3.4, 7]);
  });
});

describe('parseLrc', () => {
  it('parses synced LRC timestamps and drops blank instrumental spacer lines', () => {
    const raw = `[01:18.78] 胸がはち切れそうで\n[01:23.65] \n[01:27.26] One word from you and I would`;
    const lines = parseLrc(raw, 278);
    expect(lines).toHaveLength(2);
    expect(lines[0]).toEqual({ start: 78.78, end: 83.6, text: '胸がはち切れそうで' });
    expect(lines[1].start).toBeCloseTo(87.26, 2);
    expect(lines[1].text).toBe('One word from you and I would');
  });
});

describe('lrclibLyrics', () => {
  afterEach(() => vi.unstubAllGlobals());
  const version = (duration: number, first: string) => ({ artistName: 'Some Band', trackName: 'Some Song', duration, syncedLyrics: `[${first}] one line\n[01:00.00] another line` });
  const answers = (exact: unknown, found: unknown[]) =>
    vi.stubGlobal('fetch', vi.fn(async (url: string) => new Response(JSON.stringify(url.includes('/api/get') ? exact : found))));

  it('takes the version as long as the recording, not whichever the exact lookup names', async () => {
    answers(version(303, '00:41.12'), [version(303, '00:41.12'), version(287, '00:34.95')]);
    const r = await lrclibLyrics('Some Band', 'Some Song', 290);
    expect(r?.durationSec).toBe(287);
    expect(r?.lines[0].start).toBe(34.95);
  });
  it('has every version of the song by its own artist, one of each that say the same, and any of them by its number', async () => {
    const [a, b] = [{ id: 7, ...version(303, '00:41.12') }, { id: 9, ...version(287, '00:34.95') }];
    answers(b, [b, { ...a, id: 8 }, a, { ...a, id: 3, artistName: 'Someone Else' }, { id: 4, ...version(287, '00:10.00'), trackName: 'Another' }, { id: 5, artistName: 'Some Band', trackName: 'Some Song' }]);
    expect((await lrclibVersions('Some Band', 'Some Song', 290)).map((v) => [v.id, v.durationSec])).toEqual([[7, 303], [9, 287]]);
    expect(await lrclibVersion(9, 290)).toMatchObject({ id: 9, source: 'lrclib', lines: [{ start: 34.95 }, { start: 60 }] });
    expect(vi.mocked(fetch).mock.lastCall![0]).toBe('https://lrclib.net/api/get/9');
    expect(['12', '0', '-1', '1.5', 'x', '', null].map(versionAsked)).toEqual([12, null, null, null, null, null, null]);
  });
  it('keeps the exact lookup’s when the search has none closer', async () => {
    answers(version(303, '00:41.12'), [version(306, '00:44.00')]);
    expect((await lrclibLyrics('Some Band', 'Some Song', 291))?.durationSec).toBe(303);
  });
});
