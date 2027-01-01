import { describe, expect, it } from 'vitest';
import type { Ear } from '../../src/lib/ear';
import { soundingMidi } from '../../src/lib/flat';
import { earScore, type EarTab } from './arrange';

/** Two beats a second, four bars of G D Em C, a capo on 2 (they sound a whole step higher). */
const ear = {
  seconds: 8, bpm: 120, key: 'A', beats: Array.from({ length: 17 }, (_, i) => i / 2), bar: { beats: 4, sure: 0.9 }, bars: [0, 2, 4, 6],
  capo: { fret: 2, shapes: { A: 'G', E: 'D', 'F#m': 'Em', D: 'C' } }, sections: [], words: null,
  chords: ['A', 'E', 'F#m', 'D'].map((chord, i) => ({ t: i * 2, end: i * 2 + 2, chord, sure: 0.9 })),
} as unknown as Ear;
const tab: EarTab = { v: 1, capo: 2, heard: [], rhythm: [{ kind: null, grid: 2, hits: [0, 3, 4], way: 'strum' }] };
const of = { id: 'x', title: '', artist: '' };

describe('the tab of a song made by ear alone', () => {
  it('strikes each chord’s shape in the rhythm of its part, and says that it is arranged', () => {
    const s = earScore(ear, tab, of)!;
    expect(s.made).toEqual(Array(4).fill('arranged'));
    expect(s.score.measures[0].events.map((e) => [e.t, e.dur])).toEqual([[0, 1.5], [1.5, 0.5], [2, 2]]);
    expect(s.times.slice(0, 4)).toEqual([0, 0.75, 1, 2]);
    expect(new Set(s.score.measures[0].events[0].notes.map((n) => soundingMidi(s.score, n) % 12))).toEqual(new Set([9, 1, 4]));
  });
  it('shows what was heard where it was, and only there', () => {
    const s = earScore(ear, { ...tab, heard: [{ t: 2, end: 4, sure: 0.9, notes: [[2.01, 2.4, 2, 2, 0.9], [2.52, 3, 3, 0, 0.9]] }] }, of)!;
    expect(s.made).toEqual(['arranged', 'heard', 'arranged', 'arranged']);
    expect(s.score.measures[1].events.map((e) => [e.t, ...e.notes.map((n) => `${n.string}:${n.fret}`)])).toEqual([[4, '2:2'], [5, '3:0']]);
  });
  it('every bar is full, and one without a chord rests', () => {
    const s = earScore({ ...ear, chords: ear.chords.slice(1) }, tab, of)!;
    expect(s.made[0]).toBe('empty');
    for (const m of s.score.measures) expect(m.events.reduce((n, e) => n + e.dur, 0)).toBe(4);
  });
  it('makes none where the bars can’t be told', () => expect(earScore({ ...ear, bar: null }, tab, of)).toBeNull());
});
