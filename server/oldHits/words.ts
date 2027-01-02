/**
 * Which of LRCLIB's versions of a song goes with its annotation (./annotation.ts). There is no recording to listen to:
 * a version counts when it is as long as the recording the chords were written down from, and its lines come where the annotators marked a voice. Only
 * numbers leave here: the version's id, how many lines it has, when the first one comes (src/lib/ear.ts, EarWords).
 *
 * The times are never moved. Tried on good words put 2 to 6 s off, the marks (one a line of bars) found the way back hardly oftener than they led astray, so words
 * that don't agree as they are get no place at all.
 */
import type { EarWords } from '../../src/lib/ear';
import { parseLrc } from '../sources';
import type { Annotation } from './annotation';

export interface Version {
  id: number;
  duration?: number | null;
  syncedLyrics?: string | null;
}
/** As long as the annotated recording, within so many seconds. */
const LONG = 3;
/** A voice may begin before its line of bars does, and end after: s. */
const PICKUP = 1.5;
/** So many of the lines must come where there is singing… */
const FITS = 0.9;
/** …and so many of the sung stretches must have a line. */
const FILLS = 0.8;
/** Where the voice comes in, after a rest or at first, a line begins: so near on the whole, and the first of all. */
const ENTERS = 1.5;
const FIRST = 2.5;
/** A line of words begins with a sung line of bars when it is so near it, s, all being moved by as much as most of them want: no more than MOST (a voice comes in before its bar, or after). */
const NEAR = 0.6;
const MOST = 1.4;
/** So many of the sung lines of bars must have one… */
const STEADY = 0.4;
/** …and in no part of the song may so many more have one at another distance: there the words are off. */
const OFF = 0.4;
/** A part has so many marks at least, and a song no more than four parts. Fewer marks than that tell nothing. */
const MARKS = 5;
const FEWEST = 4;
/** Two versions are as steady when they are so near each other; and say different things when their lines are so far apart, s: then nobody knows which is right. */
const ALIKE = 0.1;
const APART = 1;
/** Parts that are played and not sung, where no voice is marked at all. */
const PLAYED = /intro|solo|instrumental|interlude|outro|fade|silence|applause|break|coda/i;

const isSung = (p: Annotation['phrases'][number]) => p.voice ?? !PLAYED.test(p.name ?? p.kind ?? '');
/** Where each sung line of bars begins. */
export const marksIn = (a: Annotation): number[] => a.phrases.filter((p) => p.bars.length && isSung(p)).map((p) => p.t);

/** The stretches with singing; null where the annotation can't tell (all of it, or none). */
export function sungIn(a: Annotation): { t: number; end: number }[] | null {
  const told = a.phrases.map((p) => ({ t: p.t, end: p.end, sung: isSung(p) }));
  const time = (sung: boolean) => told.reduce((s, p) => s + (p.sung === sung ? p.end - p.t : 0), 0);
  // (Hardly a rest from singing: any times would do.)
  if (!time(true) || time(false) < 8) return null;
  const out: { t: number; end: number }[] = [];
  for (const p of told) {
    if (!p.sung) continue;
    const last = out[out.length - 1];
    if (last && p.t - last.end < 0.1) last.end = p.end;
    else out.push({ t: p.t, end: p.end });
  }
  return out;
}

/** How many of the lines are in singing and how much of the singing has lines, 0 to 1; how long after the voice comes in its lines do (the middle one), and the first, s. */
export function agree(lines: { start: number; end: number }[], sung: { t: number; end: number }[]): { fits: number; fills: number; enters: number; first: number } {
  const fits = lines.filter((l) => sung.some((s) => l.start > s.t - PICKUP && l.start < s.end)).length / lines.length;
  // By ten seconds: a stretch of a minute with one line in it isn't filled.
  const tens = sung.flatMap((s) => {
    const n = Math.max(1, Math.round((s.end - s.t) / 10));
    return Array.from({ length: n }, (_, i) => [s.t + ((s.end - s.t) * i) / n, s.t + ((s.end - s.t) * (i + 1)) / n]);
  });
  const fills = tens.filter(([from, to]) => lines.some((l) => l.start < to + 1 && Math.min(l.end, l.start + 6) > from - 1)).length / tens.length;
  const off = sung.map((s) => lines.reduce((best, l) => (Math.abs(l.start - s.t) < Math.abs(best) ? l.start - s.t : best), 99)).sort((a, b) => a - b);
  // (Of two there is no middle one: the worse.)
  const enters = off.length === 2 && Math.abs(off[0]) > Math.abs(off[1]) ? off[0] : off[Math.floor(off.length / 2)];
  return { fits, fills, enters, first: lines[0].start - sung[0].t };
}

const nearest = (starts: number[], t: number) => starts.reduce((best, s) => Math.min(best, Math.abs(s - t)), Infinity);
/** Every distance looked at: 5 s either way, by 0.2. */
const BY = Array.from({ length: 51 }, (_, i) => (i - 25) / 5);
/**
 * How the lines go with the sung lines of bars: the distance most of them keep (`by`, s), how many do (`steady`, 0 to 1), and by how much another distance would suit
 * some part of the song better (`off`, 0 to 1).
 */
export function against(starts: number[], marks: number[]): { by: number; steady: number; off: number } {
  const n = Math.max(1, Math.min(4, Math.floor(marks.length / MARKS)));
  const parts = Array.from({ length: n }, (_, i) => marks.slice(Math.round((i * marks.length) / n), Math.round(((i + 1) * marks.length) / n)));
  const hits = parts.map((p) => BY.map((by) => p.filter((t) => nearest(starts, t + by) <= NEAR).length));
  const all = BY.map((_, j) => hits.reduce((sum, h) => sum + h[j], 0));
  const j = BY.map((_, i) => i).sort((x, y) => Number(Math.abs(BY[x]) > MOST) - Number(Math.abs(BY[y]) > MOST) || all[y] - all[x] || Math.abs(BY[x]) - Math.abs(BY[y]))[0];
  return { by: BY[j], steady: all[j] / marks.length, off: Math.max(...hits.map((h, i) => (Math.max(...h) - h[j]) / parts[i].length)) };
}

/** How far the lines of one version are from those of another: the middle one, s. */
function between(a: number[], b: number[]): number {
  const far = a.map((t) => nearest(b, t)).sort((x, y) => x - y);
  return far[Math.floor(far.length / 2)];
}

export type Why = 'placed' | 'no version as long' | 'the marks can’t tell' | 'they don’t agree' | 'they aren’t steady' | 'two that differ';

export function placeWords(a: Annotation, seconds: number, versions: Version[]): { words: EarWords | null; why: Why; best?: ReturnType<typeof agree> } {
  const read = versions
    .filter((v) => v.syncedLyrics && v.duration && Math.abs(v.duration - seconds) <= LONG)
    .map((v) => ({ v, lines: parseLrc(v.syncedLyrics!, v.duration) }))
    .filter((x) => x.lines.length > 3);
  if (!read.length) return { words: null, why: 'no version as long' };
  const sung = sungIn(a);
  const marks = marksIn(a);
  if (!sung || marks.length < FEWEST) return { words: null, why: 'the marks can’t tell' };
  const tries = read.map((r) => ({ ...r, is: agree(r.lines, sung) })).sort((x, y) => y.is.fits + y.is.fills - x.is.fits - x.is.fills);
  const good = tries.filter(({ is }) => is.fits >= FITS && is.fills >= FILLS && Math.abs(is.enters) <= ENTERS && Math.abs(is.first) <= FIRST);
  if (!good.length) return { words: null, why: 'they don’t agree', best: tries[0].is };
  const steady = good.map((g) => ({ ...g, starts: g.lines.map((l) => l.start) })).map((g) => ({ ...g, to: against(g.starts, marks) })).filter(({ to }) => to.steady >= STEADY && to.off <= OFF);
  if (!steady.length) return { words: null, why: 'they aren’t steady', best: good[0].is };
  // The steadiest; of those that are the same, the one whose length is nearest, then the oldest (its number stays).
  const near = (g: (typeof steady)[number]) => Math.abs(g.v.duration! - seconds);
  const [top, ...others] = steady.sort((x, y) => y.to.steady - x.to.steady || near(x) - near(y) || x.v.id - y.v.id);
  if (others.some((o) => o.to.steady > top.to.steady - ALIKE && between(top.starts, o.starts) > APART)) return { words: null, why: 'two that differ', best: top.is };
  return { words: { lines: top.lines.length, first: top.lines[0].start, shift: 0, id: top.v.id }, why: 'placed', best: top.is };
}

/**
 * Where the sung notes themselves have times (./rock.ts), a version is held against them: a line of words begins where a phrase is sung. So near, s, to a note that
 * comes after a rest…
 */
const SUNG = 0.4;
const REST = 0.3;
/** …so many of the lines, over the whole song and in each of its thirds. */
const MOSTLY = 0.85;
const THIRD = 0.7;
/** In no third may another distance suit so many more of its lines. */
const WANDERS = 0.1;
/** At so many more of them than other distances give on the average (4 s either way): in a song sung without a rest any times would do. */
const TELLS = 0.25;
/** All may be moved by one distance, no more than this, s, where that is surely right: then nearly all lines must fit, and no distance further off nearly as well. */
const SHIFT = 2.5;
const SURELY = 0.93;
const ALONE = 0.15;
/** The recording goes on after the last bar that was written down for no longer than this, s. */
const TAIL = 25;

export function placeByNotes(notes: number[], seconds: number, versions: Version[]): { words: EarWords | null; why: Why } {
  const read = versions
    .filter((v) => v.syncedLyrics && v.duration && v.duration > seconds - LONG && v.duration < seconds + TAIL)
    .map((v) => ({ v, starts: parseLrc(v.syncedLyrics!, v.duration).map((l) => l.start) }))
    .filter((x) => x.starts.length > 5);
  if (!read.length) return { words: null, why: 'no version as long' };
  const entries = notes.filter((t, i) => !i || t - notes[i - 1] >= REST);
  if (entries.length < 5) return { words: null, why: 'the marks can’t tell' };
  const fit = (starts: number[], by: number) => starts.filter((t) => nearest(entries, t + by) <= SUNG).length / starts.length;
  const ways = Array.from({ length: 81 }, (_, i) => (i - 40) / 10);
  const good = read.flatMap((r) => {
    const fits = ways.map((by) => fit(r.starts, by));
    const mean = fits.reduce((a, b) => a + b, 0) / fits.length;
    const top = Math.max(...fits);
    // The middle of the distances that fit best.
    const best = ways.filter((_, i) => fits[i] >= top - 1e-9 && Math.abs(ways[i]) <= SHIFT);
    const as = fits[40];
    const far = (by: number) => Math.max(...ways.map((w, i) => (Math.abs(w - by) > 0.8 ? fits[i] : 0)));
    let by = 0;
    let is = as;
    if (as < MOSTLY || top - as > 0.1) {
      if (!best.length || top < SURELY) return [];
      by = best[Math.floor(best.length / 2)];
      if (top - far(by) < ALONE) return [];
      is = top;
    }
    if (is - mean < TELLS) return [];
    const third = Math.ceil(r.starts.length / 3);
    const parts = [0, 1, 2].map((k) => r.starts.slice(k * third, (k + 1) * third)).filter((p) => p.length);
    // (A part that another distance suits better: there the words have gone off.)
    if (parts.some((p) => fit(p, by) < THIRD || Math.max(...ways.map((w) => fit(p, w))) - fit(p, by) > WANDERS)) return [];
    // And where there is singing there are lines: each ten seconds with notes in them.
    const tens = new Set(notes.map((t) => Math.floor(t / 10)));
    const filled = [...tens].filter((n) => r.starts.some((s) => s + by > n * 10 - 8 && s + by < n * 10 + 11)).length / tens.size;
    return filled < FILLS ? [] : [{ ...r, by, is }];
  });
  if (!good.length) return { words: null, why: 'they don’t agree' };
  const top = good.sort((x, y) => y.is - x.is || Math.abs(x.by) - Math.abs(y.by) || Math.abs(x.v.duration! - seconds) - Math.abs(y.v.duration! - seconds) || x.v.id - y.v.id)[0];
  return { words: { lines: top.starts.length, first: top.starts[0], shift: top.by, id: top.v.id }, why: 'placed' };
}
