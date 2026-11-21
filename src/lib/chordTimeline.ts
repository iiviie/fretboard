/**
 * A chord sheet's chords on the recording's clock, for pages that have no chords
 * of their own (tabs): when each chord starts, which one is sounding, and where
 * to put the names along a tab without them running into each other.
 */
import { lyricTimeline, type LyricLine } from './lyrics';
import { prefersFlats, transposeChord, transposeKey, type Key } from './music';
import { chordSequence, type Section } from './sheet';
import { indexAt } from './track';

export interface ChordMark {
  /** Second of the recording the chord starts at. */
  t: number;
  name: string;
}

/**
 * The chords in playing order at the times they were found (`changes`, from the
 * chord aligner). Chords the recording skips are dropped, and a chord played again
 * straight after itself is one mark: nothing changes there.
 */
export function chordTimeline(names: string[], changes: (number | null)[]): ChordMark[] {
  const out: ChordMark[] = [];
  names.forEach((name, i) => {
    const t = changes[i];
    if (t === null || t === undefined) return;
    const last = out[out.length - 1];
    if (last && (t <= last.t || last.name === name)) return;
    out.push({ t, name });
  });
  return out;
}

/**
 * A sheet's chord names as they sound. A tab is at real pitch, but a sheet written for a capo
 * names the shapes: "capo 3: G C D" sounds B♭ E♭ F. Spelled for the sounding key, as the
 * chords page spells for the key it shows.
 */
export function soundingNames(names: string[], capo: number, key: Key | null): string[] {
  if (!capo) return names;
  const flats = prefersFlats(key ? transposeKey(key, capo) : null);
  return names.map((n) => transposeChord(n, capo, flats));
}

/** Index of the chord sounding at second `t`, or -1 before the first. */
export function chordAt(marks: ChordMark[], t: number): number {
  return indexAt(
    marks.map((m) => m.t),
    t,
  );
}

/**
 * The marks to draw between `from` and `to` (any clock: seconds or beats, via `at`).
 * The chord already sounding when the range starts is carried in at `from`, so the
 * first bar of a tab still says what's being played.
 */
export function marksInRange(marks: ChordMark[], from: number, to: number, at: (m: ChordMark) => number = (m) => m.t) {
  const out: { i: number; at: number; carried: boolean }[] = [];
  marks.forEach((m, i) => {
    const x = at(m);
    if (x < from) {
      if (i === marks.length - 1 || at(marks[i + 1]) > from) out.push({ i, at: from, carried: true });
    } else if (x < to) out.push({ i, at: x, carried: false });
  });
  return out;
}

/** Nudges labels (left edge, width) to the right just enough that none overlap. */
export function spread(items: { x: number; w: number }[], gap = 6): number[] {
  let right = -Infinity;
  return items.map(({ x, w }) => {
    const nx = Math.max(x, right + gap);
    right = nx + w;
    return nx;
  });
}

/** The sheet's words with times, placed by the times its chords were found at. */
export function sheetLyrics(sections: Section[], changes: (number | null)[]): LyricLine[] {
  const byId = new Map<number, number>();
  // A chord id's time: its first appearance in playing order.
  chordSequence(sections).forEach((c, i) => {
    const t = changes[i];
    if (t !== null && t !== undefined && !byId.has(c.id)) byId.set(c.id, t);
  });
  return lyricTimeline(sections, (id) => byId.get(id) ?? null);
}
