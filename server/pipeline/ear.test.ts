/** A song by ear alone: which recordings are surely it, what is said when there is none, and its two lines. */
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { heardSong } from '../../src/lib/earMade';
import { earFrom } from '../../src/lib/ear';
import type { RankedHit } from '../sourcePick';
import { A_FILE, IN_A_ROOM } from '../songs/common';
import { howSure, notAsGiven, canHear, earLines, NEW_LISTENER, noRecordingWords, notSurely } from './ear';
import { chooseRecording, type ChooseDeps, type RecProbe } from './recording';
import type { KnownVersion } from './reference';

const versions: KnownVersion[] = [
  { source: 'musicbrainz', kind: 'recording', durationSec: 240, count: 6, labels: [] },
  { source: 'youtube', kind: 'official audio', durationSec: 241, count: 1, labels: [] },
  { source: 'musicbrainz', kind: 'recording', durationSec: 200, count: 2, labels: [] },
];
const hit = (rank: number, provenance: 'artist' | 'third-party', url = `https://soundcloud.com/x/${rank}`) =>
  ({ rank, title: 'Paper Lanterns', uploader: provenance === 'artist' ? 'The Hollow Pines' : 'somebody', url, durationSec: 240, score: 3, provenance, uploaderSlug: 'x', source: 'soundcloud' }) as unknown as RankedHit;
const sound = (durationSec: number): RecProbe => ({ durationSec, tuningOffsetSemitones: 0, rmsDb: -14, peak: 0.9, clipFraction: 0, silentFraction: 0, longestInnerSilenceSec: 0 });

async function choose(hits: RankedHit[], lengths: Record<string, number>, known = versions) {
  const deps: ChooseDeps = {
    fetch: async (h) => ({ file: h.url, sha256: 'a'.repeat(64) }),
    probe: async (f) => sound(lengths[f]),
    doubt: (h, m, seconds, all) => notSurely(h, m, known, '', { seconds, all }),
  };
  return chooseRecording(hits, known, deps);
}

describe('the recording of a song nothing else vouches for', () => {
  it('is somebody else’s upload only at the length the song’s sources agree on', async () => {
    const [a, b] = [hit(1, 'third-party'), hit(2, 'third-party')];
    const c = await choose([a, b], { [a.url]: 200, [b.url]: 240 });
    expect(c.candidates[0].decision).toMatch(/^not taken: .*another edit/);
    expect(c.chosen?.hit.rank).toBe(2);
  });
  it('is the artist’s own at any of its lengths', async () => {
    const a = hit(1, 'artist');
    expect((await choose([a], { [a.url]: 200 })).chosen?.hit.rank).toBe(1);
    // … unless they have it up on the same site at one that more of its sources give (a live album's take has its bare name too).
    const b = hit(2, 'artist');
    expect((await choose([a, b], { [a.url]: 200, [b.url]: 240 })).chosen?.hit.rank).toBe(2);
    expect((await choose([a, { ...b, source: 'youtube' } as RankedHit], { [a.url]: 200, [b.url]: 240 })).chosen?.hit.rank).toBe(1);
    // … but not at none of them.
    expect((await choose([a], { [a.url]: 300 })).chosen).toBeNull();
  });
  it('is not another take of it, whoever put it up, unless that is what was asked for', () => {
    const take = (title: string, asked = 'Landslide') => notSurely({ provenance: 'artist', title }, { primary: true }, versions, asked);
    for (const t of ['Landslide (Early Version) [US]', 'Landslide - demo', 'Landslide (Take 4)', 'Landslide [Alternate Mix]', 'Landslide (Blue Sound Mix)']) expect(take(t), t).toMatch(/another take/);
    for (const t of ['Landslide', 'Landslide (2018 Remaster)', 'Take On Me']) expect(take(t), t).toBeNull();
    expect(take('Landslide (Early Version)', 'Landslide (Early Version)')).toBeNull();
  });
  it('is no long upload of two strangers when the artist’s own, which wasn’t tried, is another length', () => {
    const uploads: KnownVersion[] = [{ source: 'youtube', kind: 'upload', durationSec: 417, count: 2, labels: [] }];
    const own = { ...hit(1, 'artist'), rank: null, durationSec: 248 } as unknown as RankedHit;
    const say = (all: RankedHit[], known = uploads) => notSurely(hit(2, 'third-party'), { primary: true }, known, 'The Hollow Pines Paper Lanterns', { seconds: 417, all });
    expect(say([own])).toMatch(/artist’s own is of another length/);
    expect(say([{ ...own, title: 'The Hollow Pines speak' } as RankedHit])).toBeNull();
    expect(say([own], versions)).toBeNull();
  });
  it('is nobody’s upload when nothing says how long the song is, but the artist’s', async () => {
    const [a, b] = [hit(1, 'third-party'), { ...hit(2, 'artist'), durationSec: null } as RankedHit];
    const c = await choose([a, b], { [a.url]: 240, [b.url]: 240 }, []);
    expect(c.candidates[0].decision).toMatch(/no known length/);
    expect(c.chosen?.hit.rank).toBe(2);
  });
  it('is no disc jockey’s, nor from an account of remixes (the song asked for says so itself: then it may be)', () => {
    const by = (title: string, uploader: string, names = 'The Hollow Pines Paper Lanterns') => notSurely({ provenance: 'third-party', title, uploader }, { primary: true }, versions, names);
    expect(by('Paper Lanterns (Dreamy Nights) - DJ Somebody', 'somebody')).toMatch(/“dj”/);
    expect(by('Paper Lanterns', 'The Hollow Pines (Remixes)')).toMatch(/“remixes”/);
    expect(by('Paper Lanterns', 'Djamila')).toBeNull();
    expect(by('Paper Lanterns (GarageBand)', 'somebody')).toMatch(/“garageband”/);
    // A band named after them, when the title says it is theirs; not an account about the artist, nor one the song itself names.
    expect(by('Paper Lanterns - Echoes The Hollow Pines', 'Echoes The Hollow Pines')).toMatch(/“Echoes The Hollow Pines” plays it/);
    expect(by('Paper Lanterns', 'Echoes The Hollow Pines')).toBeNull();
    for (const who of ['The Hollow Pines Official', 'The Hollow Pines Lanterns']) expect(by(`Paper Lanterns - ${who}`, who), who).toBeNull();
    expect(by('DJ Pines - Paper Lanterns', 'somebody', 'DJ Pines Paper Lanterns')).toBeNull();
  });
  it('is somebody else’s only at a length that more than one source gives, or that the artist’s own upload has', async () => {
    // (Two releases of two lengths: neither is agreed on. The artist's own can't be fetched, but it says how long the song is.)
    const split: KnownVersion[] = [237, 262].map((durationSec) => ({ source: 'musicbrainz', kind: 'recording', durationSec, count: 1, labels: [] }));
    const [own, a, b] = [{ ...hit(1, 'artist'), durationSec: 263 } as RankedHit, hit(2, 'third-party'), hit(3, 'third-party')];
    expect((await choose([a], { [a.url]: 237 }, split)).candidates[0].decision).toMatch(/don’t agree/);
    const c = await choose([own, a, b], { [own.url]: NaN, [a.url]: 237, [b.url]: 262.7 }, split);
    expect(c.chosen?.hit.rank).toBe(3);
  });
});

describe('a recording the visitor gives', () => {
  const given = (title: string, seconds: number, asked = { artist: 'The Hollow Pines', title: 'Paper Lanterns' }, known = versions) => notAsGiven({ title, seconds }, known, asked);
  it('is taken at about a length the song is known at, or when none is known, whatever the file is called', () => {
    for (const name of ['Paper Lanterns', A_FILE, 'The Hollow Pines x Somebody - Paper Lanterns', 'Paper Lanterns (Official Video)', 'Paper Lanterns vinyl rip']) expect(given(name, 240), name).toBeNull();
    for (const s of [200, 203, 250]) expect(given(A_FILE, s)).toBeNull();
    expect(given(A_FILE, 999, undefined, [])).toBeNull();
    expect(given(IN_A_ROOM, 120)).toBeNull();
  });
  it('is refused, in words, when it is far from all of them, or says itself that it is something else', () => {
    expect(given(A_FILE, 400)).toBe('that recording lasts 6:40, and the song 4:01 · give the song as released');
    for (const name of ['Paper Lanterns (Live at the Barn)', 'Paper Lanterns cover by me', 'Paper Lanterns karaoke', 'Paper Lanterns (Early Version)', 'Paper Lanterns slowed']) expect(given(name, 240), name).toMatch(/^that recording says “/);
    expect(given('Paper Lanterns (Live at the Barn)', 240, { artist: 'The Hollow Pines', title: 'Paper Lanterns (Live)' })).toBeNull();
    expect(noRecordingWords({ message: given(A_FILE, 400)!, candidatesConsidered: [] }, true)).toBe(given(A_FILE, 400));
  });
});

describe('a link the visitor gives', () => {
  const named = (title: string, song = 'Paper Lanterns', known = versions) => notAsGiven({ title, seconds: 240 }, known, { artist: 'The Hollow Pines', title: song });
  it('has to name the song, as far as its name can be read', () => {
    for (const name of ['Somebody - A Quite Different Song', 'The Hollow Pines - Full Album', 'track 04']) for (const known of [versions, []]) expect(named(name, undefined, known), name).toMatch(/^that recording doesn’t name the song/);
    for (const name of ['The Hollow Pines - Paper Lanterns', 'PAPER LANTERNS (Lyric Video)']) expect(named(name), name).toBeNull();
    expect(named('काग़ज़ की लालटेन')).toBeNull();
  });
});

describe('how sure the listener is', () => {
  it('is weighed by how long each chord sounds, and silence says nothing', () => {
    const c = (t: number, end: number, chord: string, sure: number) => ({ t, end, chord, sure });
    expect(howSure({ chords: [c(0, 30, 'C', 0.9), c(30, 40, 'G', 0.5), c(40, 90, 'N', 0.1)] })).toBeCloseTo(0.8);
    expect(howSure({ chords: [c(0, 9, 'N', 1)] })).toBe(0);
  });
});

describe('without one', () => {
  const none = (over: object = {}) => ({ message: 'No recording of this song…', candidatesConsidered: [{ title: 'x' }], ...over }) as never;
  it('says why in plain words, and what to do', () => {
    const said = [
      noRecordingWords(none({ sources: { youtube: 'refused', soundcloud: 'ok' } }), false),
      noRecordingWords(none(), false),
      noRecordingWords(none({ candidatesConsidered: [] }), false),
      noRecordingWords(none({ message: 'The search for a recording failed (timeout)', candidatesConsidered: [] }), false),
      noRecordingWords(none({ candidatesConsidered: [{ decision: 'not used: YouTube is refusing downloads' }] }), true),
      noRecordingWords(undefined, true),
    ];
    expect(new Set(said).size).toBe(said.length);
    for (const s of said) {
      expect(s).toMatch(/an audio file$/);
      expect(s).not.toMatch(/npm|--|synth|sheet|tab\b/);
      // (A page cuts longer ones: plainError.)
      expect(s.length).toBeLessThan(200);
    }
    expect(said[0]).toMatch(/^YouTube doesn’t let this server/);
  });
});

describe('what was heard', () => {
  const ear = (words: never | null = null) => earFrom(heardSong(), 'audio/x.0123456789abcdef.m4a', NEW_LISTENER, words);
  it('is named by who heard it, and told in three lines', () => {
    expect(earLines(ear())).toMatchObject({ chords: { state: 'done', line: expect.stringMatching(/^\d+ chords · key /) }, tab: { state: 'skipped' }, words: { state: 'skipped' } });
    const tab = { v: 1, by: 'made up 1', capo: 2, from: 'guitar', heard: [], rhythm: [] } as const;
    expect(earLines({ ...ear(), tab: { ...tab, heard: [], rhythm: [] } }).tab).toEqual({ state: 'done', line: 'arranged from the chords' });
    expect(earLines({ ...ear(), tab: { ...tab, heard: [{ t: 1, end: 5, sure: 0.9, notes: [[1, 2, 0, 3, 0.9]] }], rhythm: [] } }).tab.line).toMatch(/^2 of \d+ bars as heard · the rest arranged$/);
    expect(earLines(ear({ lines: 12, first: 3, shift: 0.2 } as never)).words).toEqual({ state: 'done', line: '12 lines' });
  });
  it('needs its three networks here', () => {
    const dir = mkdtempSync(join(tmpdir(), 'ears-'));
    expect(canHear(dir)).toBe(false);
    for (const n of ['btc', 'two', 'beats_small0']) writeFileSync(join(dir, `${n}.onnx`), '');
    expect(canHear(dir)).toBe(true);
  });
});
