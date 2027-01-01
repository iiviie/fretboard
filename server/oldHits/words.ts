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
/** Parts that are played and not sung, where no voice is marked at all. */
const PLAYED = /intro|solo|instrumental|interlude|outro|fade|silence|applause|break|coda/i;

/** The stretches with singing; null where the annotation can't tell (all of it, or none). */
export function sungIn(a: Annotation): { t: number; end: number }[] | null {
  const told = a.phrases.map((p) => ({ t: p.t, end: p.end, sung: p.voice ?? !PLAYED.test(p.name ?? p.kind ?? '') }));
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
  return { fits, fills, enters: off[Math.floor(off.length / 2)], first: lines[0].start - sung[0].t };
}

export type Why = 'placed' | 'no version as long' | 'the marks can’t tell' | 'they don’t agree';

export function placeWords(a: Annotation, seconds: number, versions: Version[]): { words: EarWords | null; why: Why; best?: ReturnType<typeof agree> } {
  const read = versions
    .filter((v) => v.syncedLyrics && v.duration && Math.abs(v.duration - seconds) <= LONG)
    .map((v) => ({ v, lines: parseLrc(v.syncedLyrics!, v.duration) }))
    .filter((x) => x.lines.length > 3);
  if (!read.length) return { words: null, why: 'no version as long' };
  const sung = sungIn(a);
  if (!sung) return { words: null, why: 'the marks can’t tell' };
  const tries = read.map((r) => ({ ...r, is: agree(r.lines, sung) })).sort((x, y) => y.is.fits + y.is.fills - x.is.fits - x.is.fills);
  const good = tries.filter(({ is }) => is.fits >= FITS && is.fills >= FILLS && Math.abs(is.enters) <= ENTERS && Math.abs(is.first) <= FIRST);
  if (!good.length) return { words: null, why: 'they don’t agree', best: tries[0].is };
  // Of those as good as the best, the one whose length is nearest, then the oldest (its number stays).
  const top = good[0].is.fits + good[0].is.fills;
  const { v, lines, is } = good.filter((g) => g.is.fits + g.is.fills > top - 0.04).sort((x, y) => Math.abs(x.v.duration! - seconds) - Math.abs(y.v.duration! - seconds) || x.v.id - y.v.id)[0];
  return { words: { lines: lines.length, first: lines[0].start, shift: 0, id: v.id }, why: 'placed', best: is };
}
