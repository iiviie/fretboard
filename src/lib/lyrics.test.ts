import { describe, expect, it } from 'vitest';
import { estimateLyricOffset, lrcToLyricLines, measuredWith, reconcileLyrics, type LyricLine, type RawSyncedLine } from './lyrics';

const sampleLrc: RawSyncedLine[] = [
  { start: 10.0, end: 14.0, text: 'The green lamp of the kitchen' },
  { start: 14.5, end: 18.5, text: 'Where we count the spare guitar picks' },
  { start: 19.0, end: 23.0, text: 'Seven strings make a loud mistake' },
  { start: 78.8, end: 83.6, text: 'これはためしのことば' },
];

const spread = (line: string, from: number) => line.split(' ').map((text, i) => ({ text, t: from + i * 0.6 }));

const shiftedSheet: LyricLine[] = [
  { section: 'Verse 1', start: 12.0, end: 16.0, words: spread('The green lamp of the kitchen', 12.0) },
  { section: 'Verse 1', start: 16.5, end: 20.5, words: spread('Where we count the spare guitar picks', 16.5) },
  { section: 'Verse 1', start: 21.0, end: 25.0, words: spread('Seven strings make a loud mistake', 21.0) },
  { section: 'Chorus', start: 80.5, end: 85.0, words: [{ text: 'One', t: 80.5 }, { text: 'word', t: 81.2 }] },
];

describe('LRCLIB lyric reconciliation', () => {
  it('converts LRC lines into word-timed LyricLines including CJK phrases', () => {
    const lines = lrcToLyricLines(sampleLrc);
    expect(lines).toHaveLength(4);
    expect(lines[0].words.map((w) => w.text)).toEqual(['The', 'green', 'lamp', 'of', 'the', 'kitchen']);
    expect(lines[3].words.map((w) => w.text)).toEqual(['これはためしのことば']);
  });

  it('estimates global intro offset between LRCLIB and chord-synced sheet lyrics', () => {
    const { offsetSec, matched } = estimateLyricOffset(sampleLrc, shiftedSheet);
    expect(matched).toBe(3);
    expect(offsetSec).toBeCloseTo(2.0, 1);
  });

  it('reconciles LRCLIB timestamps with sheet section labels and intro offset', () => {
    const res = reconcileLyrics(sampleLrc, shiftedSheet);
    expect(res.source).toBe('reconciled');
    expect(res.offsetSec).toBeCloseTo(2.0, 1);
    expect(res.lines[0].start).toBeCloseTo(12.0, 1);
    expect(res.lines[0].section).toBe('Verse 1');
    expect(res.lines[3].section).toBe('Chorus');
    expect(res.lines[3].words[0].text).toBe('これはためしのことば');
  });

  it('uses LRCLIB standalone when no chord sheet exists, and falls back to sheet when LRCLIB misses', () => {
    const lrcOnly = reconcileLyrics(sampleLrc, null);
    expect(lrcOnly.source).toBe('lrclib');
    expect(lrcOnly.lines).toHaveLength(4);

    const sheetOnly = reconcileLyrics(null, shiftedSheet);
    expect(sheetOnly.source).toBe('sheet');
    expect(sheetOnly.lines).toBe(shiftedSheet);
  });

  it('knows whether a shift was measured with these words: LRCLIB can answer with others later', () => {
    const words = { lines: 4, first: 10 };
    expect(measuredWith({ words }, sampleLrc)).toBe(true);
    expect(measuredWith({ words: { lines: 5, first: 10 } }, sampleLrc)).toBe(false);
    expect(measuredWith({ words: { lines: 4, first: 11.4 } }, sampleLrc)).toBe(false);
    // Measured before that was kept, or no words to compare with yet.
    expect(measuredWith({}, sampleLrc)).toBe(true);
    expect(measuredWith({ words }, null)).toBe(true);
  });
});
