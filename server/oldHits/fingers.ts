/**
 * Where a tune of one note at a time is played on the neck: a string and a fret for each note, by the way that asks least of the hand. The hand lies over four
 * frets, a finger for each; an open string needs none. Fixed: the same notes, the same places.
 */

/** The open strings (MIDI), the lowest first. */
export const OPEN = [40, 45, 50, 55, 59, 64];
/** No fret beyond this one is used. */
export const TOP = 12;
/** Frets under the hand where it lies. */
export const HAND = 4;
/** As high as the first four frets go. */
const LOW_TOP = OPEN[5] + HAND;

export interface Place {
  string: number;
  fret: number;
}
export interface Tone {
  /** MIDI. */
  midi: number;
  /** When it is struck, in quarter notes: how long the hand has to get there. */
  t: number;
  /** It is the note before it, held on. */
  tied?: boolean;
}

/**
 * How many semitones the written tune is moved, whole octaves only: into the first four frets, in the higher octave if two fit; else where it goes least far up the neck.
 * (Music for a guitar is written an octave above its sound, so most sheets are read just as they stand.)
 */
export function octaveFor(midi: number[]): number {
  const [low, high] = [Math.min(...midi), Math.max(...midi)];
  const can = [12, 0, -12, -24, -36].filter((by) => low + by >= OPEN[0] && high + by <= OPEN[5] + TOP);
  if (!can.length) throw new Error(`no octave of a guitar holds a tune from ${low} to ${high}`);
  return can.find((by) => high + by <= LOW_TOP) ?? can[can.length - 1];
}

interface Way extends Place {
  /** The fret the first finger is over. */
  hand: number;
}
/** What a note costs by itself: high up the neck, and a finger that has to press. */
const alone = (w: Way) => w.hand * 0.08 + (w.fret ? 0.1 : 0);
/** …and after the one before it, with so many quarter notes to get there. */
function after(a: Way, b: Way, time: number): number {
  const shift = Math.abs(a.hand - b.hand);
  const across = Math.abs(a.string - b.string);
  // (An open string rings while the hand moves.)
  const ease = (time >= 2 ? 0.5 : time >= 1 ? 0.75 : 1.25) * (a.fret ? 1 : 0.7);
  // (The same finger on two strings, one after the other, has to jump or lie flat.)
  const jump = a.fret && b.fret && across && a.fret - a.hand === b.fret - b.hand && !shift ? 0.3 : 0;
  return (shift ? (1.5 + shift) * ease : 0) + Math.max(0, across - 1) * 0.15 + jump;
}

/** A place for each tone. */
export function fingers(tones: Tone[]): Place[] {
  const ways = tones.map(({ midi }) => {
    const out: Way[] = [];
    OPEN.forEach((open, string) => {
      const fret = midi - open;
      if (fret < 0 || fret > TOP) return;
      const [from, to] = fret ? [Math.max(1, fret - HAND + 1), fret] : [1, TOP - HAND + 1];
      for (let hand = from; hand <= Math.min(to, TOP - HAND + 1); hand++) out.push({ string, fret, hand });
    });
    if (!out.length) throw new Error(`no place for the note ${midi}`);
    return out;
  });
  let cost: number[] = [];
  const back: number[][] = [];
  ways.forEach((now, i) => {
    const was = cost;
    back.push([]);
    cost = now.map((b, k) => {
      if (!i) return alone(b);
      let best = Infinity;
      ways[i - 1].forEach((a, j) => {
        // (One that is held stays where it is.)
        if (tones[i].tied && (a.string !== b.string || a.fret !== b.fret || a.hand !== b.hand)) return;
        const c = was[j] + after(a, b, tones[i].t - tones[i - 1].t);
        if (c < best - 1e-9) (best = c), (back[i][k] = j);
      });
      return best + alone(b);
    });
  });
  let k = cost.reduce((best, c, i) => (c < cost[best] - 1e-9 ? i : best), 0);
  const out: Place[] = [];
  for (let i = ways.length - 1; i >= 0; i--) {
    out.unshift({ string: ways[i][k].string, fret: ways[i][k].fret });
    k = back[i][k];
  }
  return out;
}
