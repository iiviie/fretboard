/**
 * A made-up result of the video reader: some 300 notes in 42 s with everything a tab can hold (chords,
 * runs of sixteenths, hammer-ons, pull-offs, slides, bends, a tap, vibrato), one strike on every whole
 * second. No recording behind it.
 */
import type { How, VideoNote, VideoTab } from '../videoTab';

const TUNING = [40, 45, 50, 55, 59, 64];
/** String, fret: an Em, a G, a C and a D. */
const CHORDS: [number, number][][] = [
  [[0, 0], [1, 2], [2, 2], [3, 0], [4, 0], [5, 0]],
  [[0, 3], [1, 2], [2, 0], [3, 0], [4, 0], [5, 3]],
  [[1, 3], [2, 2], [3, 0], [4, 1], [5, 0]],
  [[2, 0], [3, 2], [4, 3], [5, 2]],
];
/** Seven sixteenths after a second's own note: up and down a box at the 12th fret. */
const RUN: [number, number, How][] = [[4, 15, 'hammer'], [4, 12, 'pull'], [3, 14, 'pick'], [3, 12, 'pull'], [3, 14, 'hammer'], [2, 14, 'pick'], [2, 12, 'pull']];

export function madeUpVideoTab(seconds = 42): VideoTab {
  const notes: VideoNote[] = [];
  const add = (t: number, off: number, string: number, fret: number, how: How = 'pick', extra: Partial<VideoNote> = {}) =>
    notes.push({ t: Math.round(t * 1000) / 1000, off: Math.round(off * 1000) / 1000, string, fret, midi: TUNING[string] + fret, how, conf: 0.93, g: 0, ...extra });
  for (let s = 0; s < seconds; s++) {
    const kind = s % 4;
    // Two strums a second: the strings a few milliseconds apart.
    if (kind === 0)
      [0, 0.5].forEach((at) => CHORDS[(s / 4) % 4].forEach(([st, f], i) => add(s + at + i * 0.008, s + at + 0.46, st, f)));
    // Sixteenths at 120: eight to a second.
    else if (kind === 1) {
      add(s, s + 0.12, 4, 12);
      RUN.forEach(([st, f, how], i) => add(s + (i + 1) / 8, s + (i + 2) / 8, st, f, how, i === 3 ? { conf: 0.3 } : {}));
    } else if (kind === 2) {
      // Slides over a held bass note.
      add(s, s + 0.95, 1, 3, 'pick', { vibrato: true });
      add(s, s + 0.3, 3, 5);
      add(s + 0.3, s + 0.62, 3, 7, 'slide');
      add(s + 0.62, s + 0.8, 3, 5, 'slide');
      [0.15, 0.45, 0.75].forEach((at) => add(s + at, s + at + 0.14, 4, 5));
    } else {
      add(s, s + 0.45, 3, 7, 'bend', { peak: TUNING[3] + 9, vibrato: true });
      add(s + 0.5, s + 0.75, 4, 8, 'bend', { peak: TUNING[4] + 9 });
      add(s + 0.75, s + 1, 5, 12, 'tap');
    }
  }
  notes.sort((a, b) => a.t - b.t);
  return {
    version: 1,
    seconds,
    tuning: TUNING,
    tuningName: 'standard',
    frets: 'partly',
    fretsWords: 'the neck was read, but some notes were played with no hand in sight: those frets are a guess',
    expect: 0.86,
    bpm: null,
    beats: [],
    guitars: [''],
    notes,
  };
}
