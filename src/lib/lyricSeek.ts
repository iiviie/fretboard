/**
 * Clicking the words of a chord sheet goes there in the song. A word is governed by the last
 * chord at or before it (the chord you'd be playing as it's sung); words before a line's first
 * chord by the chord before the line. A line with no chords at all is placed between the chords
 * around it, by where it sits in its run of such lines.
 */
import type { Line, Section } from './sheet';

export interface Spot {
  /** The last chord (id) before the line, or null at the very start of the sheet. */
  prev: number | null;
  /** The line's own first chord, or for a line without chords the first chord after it. */
  next: number | null;
  /** A line without chords: it is the k-th (1-based) of a run of n such lines. 0 otherwise. */
  k: number;
  n: number;
}

const chordsOf = (l: Line) => (l.kind === 'pair' || l.kind === 'chords' ? l.chords : []);

/** Where every line with words sits among the chords (keyed by the line itself). */
export function sheetSpots(sections: Section[]): Map<Line, Spot> {
  const out = new Map<Line, Spot>();
  let last: number | null = null;
  let run: Line[] = [];
  const close = (next: number | null) => {
    run.forEach((l, i) => out.set(l, { prev: out.get(l)!.prev, next, k: i + 1, n: run.length }));
    run = [];
  };
  for (const s of sections)
    for (const l of s.lines) {
      const cs = chordsOf(l);
      if (cs.length) {
        close(cs[0].id);
        if (l.kind === 'pair') out.set(l, { prev: last, next: cs[0].id, k: 0, n: 0 });
        last = cs[cs.length - 1].id;
      } else if (l.kind === 'lyric' && l.text.trim()) {
        out.set(l, { prev: last, next: null, k: 0, n: 0 });
        run.push(l);
      }
    }
  close(null);
  return out;
}

/**
 * The chord governing each piece of a paired line, in order: words before the first chord
 * take the chord before the line (or the line's first chord, at the very start).
 */
export function governing(pieces: { chord: { id: number } | null }[], spot: Pick<Spot, 'prev' | 'next'> | undefined): (number | null)[] {
  let gov = spot?.prev ?? spot?.next ?? null;
  return pieces.map((p) => (gov = p.chord ? p.chord.id : gov));
}

/**
 * The time to jump to for a line without chords, from the times of the chords around it
 * (`timeOf` returns null for a chord the recording skips): the k-th of n lines between chords
 * at a and b sits at a + k/(n+1)·(b−a), at most 8 s a line past a. Null when nothing is known.
 */
export function spotTime(spot: Spot, timeOf: (id: number) => number | null): number | null {
  const a = spot.prev !== null ? timeOf(spot.prev) : null;
  const b = spot.next !== null ? timeOf(spot.next) : null;
  if (a === null) return b === null ? null : Math.max(0, b - (spot.n - spot.k + 1) * 3);
  if (!spot.n || b === null || b <= a) return a;
  return a + Math.min((spot.k / (spot.n + 1)) * (b - a), spot.k * 8);
}

/** The first chord (id) of a section, or of the first section after it that has one. */
export function sectionStart(sections: Section[], index: number): number | null {
  for (let i = Math.max(0, index); i < sections.length; i++)
    for (const l of sections[i].lines) {
      const cs = chordsOf(l);
      if (cs.length) return cs[0].id;
    }
  return null;
}

/**
 * Where a chord of the sheet stands in playing order. In a line that is played several times ("×3") it stands once for
 * each round: then the round the song is in (`at`), while that is in the same line; else the first.
 */
export function roundOf(sequence: { id: number; repeat: number }[], id: number, at: number): number {
  const first = sequence.findIndex((c) => c.id === id);
  const second = sequence.findIndex((c, i) => i > first && c.id === id);
  if (second < 0) return first;
  const round = second - first;
  const here = first + (sequence[at]?.repeat ?? 0) * round;
  return sequence[here]?.id === id && Math.abs(here - at) < round ? here : first;
}

/** Where a chord stands for the last time: the words after a line played several times come after its last round. */
export function lastOf(sequence: { id: number }[], id: number): number {
  for (let i = sequence.length - 1; i >= 0; i--) if (sequence[i].id === id) return i;
  return -1;
}
