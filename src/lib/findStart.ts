/**
 * Where a song that is known by its chords and their times begins in a file somebody has of it: other releases start sooner or later. The file is listened
 * to in the browser (./fits.ts, which notes sound when) and the chords are laid on it at every start within reach; the best one counts, when it is plainly
 * better than chance. Pure, but for letting the page go on meanwhile.
 */
import { alike, notesAt, RATE, template } from './fits';
import { mod12, parseChord } from './music';

/** A look every so many seconds, and the middle of what is heard in one. */
const LOOK = 0.2;
const MIDDLE = 0.03 + 4096 / RATE / 2;
/** How far the start may be off, s, and how finely it is told. */
const REACH = 20;
const STEP = 0.05;
/** So much of what could be won over the same chords anywhere must be. */
const ENOUGH = 0.35;
/** …and a start is as good as another that wins hardly less. */
const AHEAD = 0.03;

export interface Start {
  /** Seconds to add to the chords' times. */
  by: number;
  /** 0: no better than its chords at any other time; 1: every one is the best there. */
  won: number;
  /** These chords are plainly in the file. */
  goes: boolean;
  /** …and nowhere else as well: a song that is one round all through begins at any of them, and the nearest is taken. */
  sure: boolean;
}

export async function findStart(x: Float32Array, chords: { t: number; end: number; chord: string }[], reach = REACH): Promise<Start> {
  const looks = Array.from({ length: Math.floor(x.length / RATE / LOOK) }, (_, i) => i * LOOK);
  const heard = await notesAt(x, looks);
  const names = [...new Set(chords.map((c) => c.chord))].filter((c) => parseChord(c));
  if (names.length < 2 || looks.length < 50) return { by: 0, won: 0, goes: false, sure: false };
  // Each chord against each look.
  const like = names.map((n) => {
    const p = parseChord(n)!;
    const t = template({ pcs: p.intervals.map((i) => mod12(p.root + i)), bass: p.bass ?? p.root }, 0);
    return heard.map((h) => (h ? alike(h, t) : 0));
  });
  const part = names.map((n) => chords.reduce((s, c) => s + (c.chord === n ? c.end - c.t : 0), 0));
  const all = part.reduce((a, b) => a + b, 0);
  const any = looks.map((_, i) => like.reduce((s, row, n) => s + (row[i] * part[n]) / all, 0));
  const most = looks.map((_, i) => Math.max(...like.map((row) => row[i])) - any[i]);
  const spans = chords.flatMap((c) => (names.includes(c.chord) ? [{ ...c, n: names.indexOf(c.chord) }] : []));
  const won = (by: number) => {
    let [got, could] = [0, 0];
    for (const s of spans)
      for (let i = Math.max(0, Math.ceil((s.t + by - MIDDLE) / LOOK)); i < looks.length && looks[i] + MIDDLE < s.end + by; i++) {
        got += like[s.n][i] - any[i];
        could += most[i];
      }
    return could > 0 ? got / could : 0;
  };
  const tried = Array.from({ length: Math.round((2 * reach) / STEP) + 1 }, (_, k) => {
    const by = Math.round((k * STEP - reach) * 100) / 100;
    return { by, won: won(by) };
  });
  const best = Math.max(...tried.map((t) => t.won));
  // (Of starts that are as good, the nearest to where it was; then the best right there, or the middle of a level top.)
  const close = tried.filter((t) => t.won > best - AHEAD).reduce((a, b) => (Math.abs(b.by) < Math.abs(a.by) ? b : a));
  const there = tried.filter((t) => Math.abs(t.by - close.by) < 0.8);
  const top = Math.max(...there.map((t) => t.won));
  const level = there.filter((t) => t.won > top - 0.01);
  const by = Math.round((level.reduce((s, t) => s + t.by, 0) / level.length) * 20) / 20;
  const other = Math.max(...tried.filter((t) => Math.abs(t.by - by) > 1).map((t) => t.won));
  return { by: by || 0, won: best, goes: best >= ENOUGH, sure: best >= ENOUGH && top - other >= AHEAD };
}
