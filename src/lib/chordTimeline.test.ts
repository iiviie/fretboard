import { describe, expect, it } from 'vitest';
import { chordAt, chordTimeline, marksInRange, sheetLyrics, soundingNames, spread } from './chordTimeline';
import { parseKey } from './music';
import { beatClock } from './track';
import type { Section } from './sheet';

describe('chord timeline for a tab', () => {
  it('drops skipped chords and merges a chord played again straight after itself', () => {
    const marks = chordTimeline(['C', 'C', 'Em', 'F', 'G', 'G', 'C'], [1, 3, 5, null, 9, 11, 13]);
    expect(marks).toEqual([
      { t: 1, name: 'C' },
      { t: 5, name: 'Em' },
      { t: 9, name: 'G' },
      { t: 13, name: 'C' },
    ]);
  });

  it('ignores a time that runs backwards', () => {
    expect(chordTimeline(['A', 'B', 'C'], [4, 3, 6]).map((m) => m.name)).toEqual(['A', 'C']);
  });

  it('finds the chord sounding at a moment, like the chords page does', () => {
    const marks = chordTimeline(['Bm', 'A', 'E'], [2, 4.5, 7]);
    expect(chordAt(marks, 1)).toBe(-1);
    expect(chordAt(marks, 2)).toBe(0);
    expect(chordAt(marks, 4.49)).toBe(0);
    expect(chordAt(marks, 4.5)).toBe(1);
    expect(chordAt(marks, 100)).toBe(2);
  });

  it('carries the chord already sounding into the start of a range', () => {
    const marks = chordTimeline(['C', 'Em', 'F', 'G'], [10, 20, 30, 40]);
    expect(marksInRange(marks, 25, 38)).toEqual([
      { i: 1, at: 25, carried: true },
      { i: 2, at: 30, carried: false },
    ]);
    // A chord starting exactly at the range start is not carried twice.
    expect(marksInRange(marks, 20, 21)).toEqual([{ i: 1, at: 20, carried: false }]);
  });

  it('maps chord times onto tab beats through the tab’s own clock', () => {
    // The tab: beat 0 at 10 s, 4 beats per 2 s, then the band slows (beat 8 at 15 s).
    const clock = beatClock([
      { beat: 0, time: 10 },
      { beat: 4, time: 12 },
      { beat: 8, time: 15 },
    ]);
    const marks = chordTimeline(['G', 'D', 'Em', 'C'], [9, 11, 13.5, 16]);
    const placed = marksInRange(marks, 0, 8, (m) => clock.toBeat(m.t));
    expect(placed.map((p) => [marks[p.i].name, +p.at.toFixed(3), p.carried])).toEqual([
      ['G', 0, true],
      ['D', 2, false],
      ['Em', 6, false],
    ]);
  });

  it('nudges chord names apart so they never overlap', () => {
    expect(spread([{ x: 0, w: 20 }, { x: 10, w: 20 }, { x: 100, w: 10 }], 6)).toEqual([0, 26, 100]);
  });

  it('times the sheet’s words from its chords', () => {
    const sections: Section[] = [
      {
        label: 'Verse',
        lines: [
          { kind: 'pair', lyric: 'one two three', chords: [{ chord: 'C', col: 0, id: 1 }, { chord: 'G', col: 8, id: 2 }] },
        ],
      },
    ];
    const lines = sheetLyrics(sections, [5, 9]);
    expect(lines).toHaveLength(1);
    expect(lines[0].words.map((w) => w.text)).toEqual(['one', 'two', 'three']);
    expect(lines[0].words[0].t).toBeCloseTo(5);
    expect(lines[0].words[2].t).toBeGreaterThanOrEqual(9 - 1e-9);
  });
});

describe('sheet chords on a tab', () => {
  it('undo the sheet\'s capo, spelled for the sounding key', () => {
    // "capo 3: G C D" in G sounds in B♭: B♭ E♭ F, not A# D# F.
    expect(soundingNames(['G', 'C', 'D7', 'Em/B'], 3, parseKey('G'))).toEqual(['Bb', 'Eb', 'F7', 'Gm/D']);
    // Capo 2 in G sounds in A: sharps.
    expect(soundingNames(['G', 'C', 'Em'], 2, parseKey('G'))).toEqual(['A', 'D', 'F#m']);
    expect(soundingNames(['Am', 'F'], 0, parseKey('Am'))).toEqual(['Am', 'F']);
  });
});
