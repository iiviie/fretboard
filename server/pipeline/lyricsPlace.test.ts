/** Which version of a song's words goes with a recording, and what is kept of it. Songs and words are made up. */
import { describe, expect, it } from 'vitest';
import { bestPlaced, languageOf, placedWords, type Placed } from './lyricsPlace';

const version = (id: number, durationSec: number, n = 10) => ({ id, durationSec, lines: Array.from({ length: n }, (_, i) => ({ start: 10 + 5 * i, end: 14 + 5 * i, text: `made up line ${i}` })) });
const placed = (more: Partial<Placed> = {}): Placed => ({ at: Array.from({ length: 10 }, (_, i) => [i, 12 + 5 * i, 15 + 5 * i]), sung: Array.from({ length: 10 }, (_, i) => i), runs: [[0, 9, 2, 10, 9]], voiced: 0.95, uneven: 0.1, ...more });

describe('the version that goes best', () => {
  it('is the one with the singing under its lines; of those alike, the one as long as the recording', () => {
    const v = [version(1, 260), version(2, 201), version(3, 200)];
    expect(bestPlaced(v, [placed(), placed(), placed({ voiced: 0.7 })], 200)?.version.id).toBe(2);
    expect(bestPlaced(v, [placed({ voiced: 0.99 }), placed({ voiced: 0.8 }), placed({ voiced: 0.8 })], 200)?.version.id).toBe(1);
  });
  it('is none when hardly a line has a place, or most of the singing has no line', () => {
    expect(bestPlaced([version(1, 200)], [placed({ sung: [1, 2, 3] })], 200)).toBeNull();
    expect(bestPlaced([version(1, 200)], [placed({ voiced: 0.4 })], 200)).toBeNull();
    expect(bestPlaced([], [], 200)).toBeNull();
  });
  it('is kept as numbers only', () => {
    const kept = placedWords(version(7, 200), placed({ at: [[0, 12, 15], [1, 17, 20], [3, 40, 44]] }));
    expect(kept).toEqual({ lines: 10, first: 10, shift: 2, id: 7, at: [[0, 12, 15], [1, 17, 20], [3, 40, 44]] });
    expect(JSON.stringify(kept)).not.toContain('made up');
  });
  it('is listened to in Hindi when any version is written so', () => {
    expect(languageOf([version(1, 200)])).toBe('en');
    expect(languageOf([version(1, 200), { lines: [{ start: 1, end: 2, text: 'मेज़ पर किताब' }] }])).toBe('hi');
  });
});
