import { describe, expect, it } from 'vitest';
import { placeOnGrid, timeAtBeat } from './gridPlace';
import type { Score } from '../../src/lib/flat';

// A made-up two-bar part.
const score = (bars: number): Score =>
  ({
    measures: Array.from({ length: bars }, (_, i) => ({ index: i, number: String(i + 1), start: i * 4, beats: 4, events: [{ t: i * 4, dur: 1, notes: [{ string: 0, fret: 3 }], rest: false }, { t: i * 4 + 1, dur: 1, notes: [], rest: true }, { t: i * 4 + 2.5, dur: 1, notes: [{ string: 1, fret: 0 }], rest: false }] })),
  }) as unknown as Score;

describe('one grid for every part', () => {
  it('puts each note at its beat on the pinned bars, linear within a bar', () => {
    const g = placeOnGrid(score(2), [10, 12.4], 0.5);
    expect(g.times).toEqual([10, 11.5, 12.4, 13.65]);
    expect(g.bars).toEqual([10, 12.4]);
    expect(g.placement).toBe('grid');
    expect(timeAtBeat(score(2).measures, [10, 12.4], 0.5)(-1)).toBeCloseTo(9.4);
  });
  it("refuses a part that doesn't share the grid's bars", () => {
    expect(() => placeOnGrid(score(3), [10, 12], 0.5)).toThrow(/not the same transcription/);
    // Same bar count, other bar lengths: refused, not stretched.
    expect(() => placeOnGrid(score(2), [10, 12], 0.5, [{ beats: 4 }, { beats: 3 }])).toThrow(/Bar 2 has 4 beats in this part and 3/);
    expect(placeOnGrid(score(2), [10, 12], 0.5, [{ beats: 4 }, { beats: 4 }]).times).toHaveLength(4);
  });
});
