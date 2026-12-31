import { describe, expect, it } from 'vitest';
import { keepLyricSync } from './build';
import { judgeLyricAlignment, measurable, placeOf, placeWords, type LyricSync, type RawLyricAlign, type VoiceShift } from './lyricsAlign';
import type { StageReport } from './report';

describe('judgeLyricAlignment', () => {
  it('marks tightly aligned studio vocals as matched', () => {
    const r = judgeLyricAlignment({
      durationSec: 278,
      vocalDuty: 0.42,
      offsetSec: 0,
      scale: 1,
      overlap: 0.86,
      precision: 0.79,
      f1: 0.82,
      lift: 0.44,
      zeroOverlap: 0.86,
    });
    expect(r.status).toBe('matched');
    expect(r.offsetSec).toBe(0);
    expect(r.scale).toBe(1);
  });

  it('reconciles a slower acoustic cover with a longer intro as cover-aligned', () => {
    const r = judgeLyricAlignment({
      durationSec: 302,
      vocalDuty: 0.4,
      offsetSec: 2.4,
      scale: 1.08,
      overlap: 0.78,
      precision: 0.72,
      f1: 0.75,
      lift: 0.38,
      zeroOverlap: 0.35,
    });
    expect(r.status).toBe('cover-aligned');
    expect(r.offsetSec).toBe(2.4);
    expect(r.scale).toBe(1.08);
    expect(r.note).toMatch(/tempo/);
    expect(r.note).toMatch(/\+2\.4 s/);
  });

  it('detects instrumental / karaoke recordings', () => {
    const r = judgeLyricAlignment({
      durationSec: 240,
      vocalDuty: 0.02,
      offsetSec: 0,
      scale: 1,
      overlap: 0.03,
      precision: 0.2,
      f1: 0.05,
      lift: 0.01,
      zeroOverlap: 0.03,
    });
    expect(r.status).toBe('instrumental');
  });

  it('flags mismatched vocals when singing does not follow the lyric rhythm', () => {
    const r = judgeLyricAlignment({
      durationSec: 240,
      vocalDuty: 0.45,
      offsetSec: 1.2,
      scale: 1,
      overlap: 0.38,
      precision: 0.35,
      f1: 0.36,
      lift: -0.07,
      zeroOverlap: 0.34,
    });
    expect(r.status).toBe('mismatched');
    expect(r.offsetSec).toBe(0);
  });
});

describe('where the words belong, by the voice', () => {
  /** Lines every 5 s from the 10th second on, in letters that are no words. */
  const lines = (n: number) => Array.from({ length: n }, (_, i) => ({ start: 10 + 5 * i, text: 'la la' }));
  const sure: VoiceShift = { shift: 1.35, lift: 18, next: 11, halves: [1.35, 1.4], parts: [[17, 2], [18, 1], [19, 3], [16, 2]] };
  const unsure: VoiceShift = { ...sure, next: 16.5 };
  const overlap = (o: Partial<RawLyricAlign> = {}): RawLyricAlign => ({ durationSec: 200, vocalDuty: 0.5, offsetSec: 0, scale: 1, overlap: 0.8, precision: 0.8, f1: 0.8, lift: 0.3, zeroOverlap: 0.8, ...o });
  const place = (voice: (starts: number[]) => VoiceShift | null, raw: RawLyricAlign | null = overlap(), n = 30, dur = 200) => placeWords(lines(n), dur, { overlap: async () => raw, voice: async (s) => voice(s) });

  it('moves them by what the voice says, whatever the overlap says', async () => {
    expect(await place(() => sure, overlap({ offsetSec: -7.7 }))).toMatchObject({ status: 'matched', offsetSec: 1.35, scale: 1, words: { lines: 30, first: 10 } });
    // Such words are no longer called another song's because the overlap is thin.
    expect(await place(() => sure, overlap({ overlap: 0.56, lift: 0.04 }))).toMatchObject({ status: 'matched', offsetSec: 1.35 });
  });
  it('says nothing where the voice isn’t sure: no shift from the overlap, and no zero either', async () => {
    expect(await place(() => unsure, overlap({ offsetSec: -7.7 }))).toBeNull();
    expect(await place(() => unsure)).toBeNull();
    expect(await place(() => null)).toBeNull();
    expect(await place(() => sure, null)).toBeNull();
  });
  it('believes a cover’s tempo only when the voice confirms it', async () => {
    const cover = overlap({ scale: 1.08, offsetSec: 2.4 });
    expect(await place((s) => (s[0] === 10 ? unsure : { ...sure, shift: 2.3, halves: [2.3, 2.3] }), cover)).toMatchObject({ status: 'cover-aligned', offsetSec: 2.3, scale: 1.08 });
    expect(await place(() => unsure, cover)).toBeNull();
    // Words that fit at their own tempo keep it.
    expect(await place(() => sure, cover)).toMatchObject({ status: 'matched', scale: 1 });
  });
  it('still tells a recording nobody sings on, without asking the voice', async () => {
    const asked: number[][] = [];
    expect(await place((s) => (asked.push(s), sure), overlap({ vocalDuty: 0.02 }))).toMatchObject({ status: 'instrumental', offsetSec: 0 });
    expect(asked).toEqual([]);
  });
  it('leaves out lines past the recording’s end and lines without words, and wants a dozen', async () => {
    expect(measurable([{ start: 1, text: 'la' }, { start: 2, text: '♪' }, { start: 98.9, text: 'la' }, { start: 99.1, text: 'la' }, { start: 300, text: 'la' }], 100)).toEqual([1, 98.9]);
    expect(measurable([{ start: 95, text: 'la' }], 100, 1.08)).toEqual([]);
    expect(measurable([{ start: 95, text: 'la' }], null)).toEqual([95]);
    let asked = 0;
    expect(await place((s) => ((asked = s.length), sure), overlap(), 60, 200)).toMatchObject({ offsetSec: 1.35, words: { lines: 60 } });
    expect(asked).toBe(38);
    expect(await place(() => sure, overlap(), 11)).toBeNull();
  });
  it('moves nothing when a quarter of the song is better off where it was', () => {
    expect(placeOf(sure, 30)).toBe(1.35);
    expect(placeOf({ ...sure, parts: [[17, 2], [18, 1], [19, 3], [4, 12]] }, 30)).toBeNull();
    expect(placeOf({ ...sure, parts: [[17, 2], [18, 1], [19, 3], [1, -5]] }, 30)).toBeNull();
    expect(placeOf({ ...sure, parts: [[17, 2], [null, 1], [19, 3], [16, 2]] }, 30)).toBeNull();
    expect(placeOf({ ...sure, parts: undefined }, 30)).toBeNull();
    // A quarter that couldn't be measured where it was says nothing against it.
    expect(placeOf({ ...sure, parts: [[17, null], [18, 1], [19, 3], [16, 2]] }, 30)).toBe(1.35);
  });
  it('is kept in the recording’s report once, beside everything else of it', () => {
    const rec: StageReport = { status: 'pass', measurements: { durationSec: 200 }, gates: [{ name: 'peak', value: 1, threshold: '', ok: true, severity: 'hard', why: '' }] } as unknown as StageReport;
    const l = (offsetSec: number): LyricSync => ({ status: 'matched', offsetSec, scale: 1, overlap: 0.8, lift: 0.3, vocalDuty: 0.5, note: 'n', words: { lines: 30, first: 10 } });
    keepLyricSync(rec, l(1));
    keepLyricSync(rec, l(-1.4));
    expect(rec.measurements).toEqual({ durationSec: 200, lyricSync: l(-1.4) });
    expect(rec.gates.map((g) => [g.name, g.ok])).toEqual([['peak', true], ['vocals match lyrics', true]]);
    expect(rec.status).toBe('pass');
  });
});
