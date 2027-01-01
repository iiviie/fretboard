/** A song by ear alone: which recordings are surely it, what is said when there is none, and its two lines. */
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { heardSong } from '../../src/lib/earMade';
import { earFrom } from '../../src/lib/ear';
import type { RankedHit } from '../sourcePick';
import { canHear, earLines, NEW_LISTENER, noRecordingWords, notSurely } from './ear';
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
    doubt: (h, m) => notSurely(h, m, known),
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
    // … but not at none of them.
    expect((await choose([a], { [a.url]: 300 })).chosen).toBeNull();
  });
  it('is not another take of it, whoever put it up, unless that is what was asked for', () => {
    const take = (title: string, asked = 'Landslide') => notSurely({ provenance: 'artist', title }, { primary: true }, versions, asked);
    for (const t of ['Landslide (Early Version) [US]', 'Landslide - demo', 'Landslide (Take 4)', 'Landslide [Alternate Mix]']) expect(take(t), t).toMatch(/another take/);
    for (const t of ['Landslide', 'Landslide (2018 Remaster)', 'Take On Me']) expect(take(t), t).toBeNull();
    expect(take('Landslide (Early Version)', 'Landslide (Early Version)')).toBeNull();
  });
  it('is nobody’s upload when no length of the song is known, but the artist’s', async () => {
    const [a, b] = [hit(1, 'third-party'), hit(2, 'artist')];
    const c = await choose([a, b], { [a.url]: 240, [b.url]: 240 }, []);
    expect(c.candidates[0].decision).toMatch(/no known length/);
    expect(c.chosen?.hit.rank).toBe(2);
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
  it('is named by who heard it, and told in two lines', () => {
    expect(earLines(ear())).toMatchObject({ chords: { state: 'done', line: expect.stringMatching(/^\d+ chords · key /) }, words: { state: 'skipped' } });
    expect(earLines(ear({ lines: 12, first: 3, shift: 0.2 } as never)).words).toEqual({ state: 'done', line: '12 lines' });
  });
  it('needs its three networks here', () => {
    const dir = mkdtempSync(join(tmpdir(), 'ears-'));
    expect(canHear(dir)).toBe(false);
    for (const n of ['btc', 'two', 'beats_small0']) writeFileSync(join(dir, `${n}.onnx`), '');
    expect(canHear(dir)).toBe(true);
  });
});
