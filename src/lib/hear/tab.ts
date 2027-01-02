/**
 * The rhythm a song's tab is struck in, from where its notes begin (scripts/ear/tab.py and notes.py, which say why each number is what it is). Only what a
 * listener without strings has a use for: nothing is shown as heard, and nothing is picked. src/lib/earScore.ts makes the tab of it.
 */
import type { Ear, EarTab } from '../ear';
import { earBars } from '../earScore';
import type { Maps } from './nets';
import { clip, diff, even, mean, median } from './num';

const OPEN = [40, 45, 50, 55, 59, 64];
const [FRETS, FPS] = [22, 22050 / 256];
const TOGETHER = 0.05; // s: struck at once
const [OFTEN, CLEAR, PLAIN, HALVES, LATE, FAST, DENSE] = [0.65, 0.5, 1, 0.5, 0.05, 7.5, 2.5];

interface Note {
  t: number;
  midi: number;
}

/** What the rhythm is read on: times in seconds, `per` beats a bar; where `known` is false nobody could tell where a bar begins. */
export interface Grid {
  seconds: number;
  bpm: number;
  beats: number[];
  per: number;
  bars: number[];
  known: boolean;
  sections: { kind: string; t: number; end: number }[];
  capo: number;
}

/** The bars and beats of a song by ear; null without any. */
export function gridOf(ear: Ear): Grid | null {
  const told = earBars(ear);
  return told && { seconds: ear.seconds, bpm: ear.bpm, beats: ear.beats, per: told.per, bars: told.bars, known: told.known, sections: told.known ? ear.sections.map(({ kind, t, end }) => ({ kind, t, end })) : [], capo: ear.capo?.fret ?? 0 };
}

/** Where notes begin: a peak of `onset` of at least `bar`. */
export function begun({ onset, bar }: Pick<Maps, 'onset' | 'bar'>): Note[] {
  const out: Note[] = [];
  for (let p = OPEN[0] - 21; p < Math.min(88, OPEN[5] + FRETS - 20); p++) {
    const x = (i: number) => onset.v[i * onset.k + p] ?? -Infinity;
    for (let i = 0; i < onset.n; i++) {
      if (!(x(i) >= bar) || (i && x(i) <= x(i - 1))) continue;
      let top = true;
      for (let j = Math.max(0, i - 3); j <= Math.min(onset.n - 1, i + 3); j++) top &&= x(j) <= x(i);
      if (top) out.push({ t: i / FPS, midi: p + 21 });
    }
  }
  return out.sort((a, b) => a.t - b.t || a.midi - b.midi);
}

function together(notes: Note[]): Note[][] {
  const out: Note[][] = [];
  for (const n of notes) {
    const g = out[out.length - 1];
    if (g && n.t - g[0].t < TOGETHER && g.length < 6 && g.every((m) => m.midi !== n.midi)) g.push(n);
    else out.push([n]);
  }
  return out;
}

/** Of notes struck at once, those there is a string for: all, where a hand can reach them together; else each on the highest string it goes on that is left. */
function reached(group: Note[]): Note[] {
  const g = [...group].sort((a, b) => a.midi - b.midi);
  const can = (i: number, s: number, lo: number, hi: number): boolean => {
    if (i === g.length) return true;
    for (; s < 6; s++) {
      const f = g[i].midi - OPEN[s];
      if (f < 0 || f > FRETS) continue;
      const [a, b] = f ? [Math.min(lo, f), Math.max(hi, f)] : [lo, hi];
      if (b - a <= 4 && can(i + 1, s + 1, a, b)) return true;
    }
    return false;
  };
  if (can(0, 0, Infinity, -Infinity)) return g;
  const used = new Set<number>();
  return g.filter((n) => {
    for (let s = 5; s >= 0; s--) {
      if (used.has(s) || n.midi < OPEN[s] || n.midi > OPEN[s] + FRETS) continue;
      used.add(s);
      return true;
    }
    return false;
  });
}

/** Where x lies among the rising `at`, as a broken index; beyond the ends, the end. */
function among(x: number, at: number[]): number {
  if (x <= at[0]) return 0;
  if (x >= at[at.length - 1]) return at.length - 1;
  let [lo, hi] = [0, at.length - 1];
  while (hi - lo > 1) {
    const m = (lo + hi) >> 1;
    if (at[m] <= x) lo = m;
    else hi = m;
  }
  return (1 / (at[hi] - at[lo])) * (x - at[lo]) + lo;
}

/** Where in `beats` each bar begins that has all its beats and no more. */
function wholeBars(bars: number[], beats: number[], per: number): number[] {
  const at = bars.map((b) => beats.reduce((m, x, i) => (Math.abs(x - b) < Math.abs(beats[m] - b) ? i : m), 0));
  const near = median(diff(beats)) / 2;
  return at.filter((i, k) => Math.abs(beats[i] - bars[k]) <= near && (k + 1 < at.length ? at[k + 1] - i === per : i + per < beats.length));
}

/** The bar a place is in, -1 for none. */
function inBar(k: number, starts: number[], per: number, grid: number): number {
  let bar = -1;
  while (bar + 1 < starts.length && starts[bar + 1] * grid <= k) bar++;
  return bar >= 0 && k < (starts[bar] + per) * grid ? bar : -1;
}

/** The share of bars struck, place by place, and how far off the strikes are, in beats: once the beats are moved to where most strikes have them. */
function struck(strikes: number[], beats: number[], starts: number[], per: number, grid: number): { share: number[]; far: number } {
  let at = strikes.map((t) => among(t, beats)).filter((x) => inBar(even(x * grid), starts, per, grid) >= 0);
  const most = LATE / median(diff(beats));
  const late = clip(median(at.map((x) => x * grid - even(x * grid))) / grid, -most, most);
  at = at.map((x) => x - late);
  const hit = new Set<string>();
  const n = new Array<number>(per * grid).fill(0);
  for (const x of at) {
    const k = even(x * grid);
    const bar = inBar(k, starts, per, grid);
    if (bar < 0) continue;
    const place = k - starts[bar] * grid;
    if (!hit.has(`${bar} ${place}`)) n[place]++;
    hit.add(`${bar} ${place}`);
  }
  return { share: n.map((x) => x / starts.length), far: mean(at.map((x) => Math.abs(x * grid - even(x * grid)))) / grid };
}

/** The places of a bar that are struck; where no rhythm is plain, eighths, or each beat where little is struck between them. Null where there is hardly a strike. */
function pattern(strikes: number[], beats: number[], bars: number[], per: number): { grid: 2 | 3 | 4; hits: number[] } | null {
  const starts = beats.length > per ? wholeBars(bars, beats, per) : [];
  if (!starts.length || !strikes.length) return null;
  if (strikes.filter((t) => inBar(even(among(t, beats) * 2), starts, per, 2) >= 0).length < PLAIN * starts.length) return null;
  // (A finer grid is nearer to anything: it has to be so by more than that.)
  const ways = ([[2, 0], [4, 0.012], [3, 0.03]] as [2 | 3 | 4, number][]).map(([grid, more]) => ({ grid, more, ...struck(strikes, beats, starts, per, grid) }));
  const { grid, share } = ways.reduce((a, b) => (b.far + b.more < a.far + a.more ? b : a));
  const hits = share.flatMap((x, i) => (x >= OFTEN ? [i] : []));
  const rest = share.filter((x) => x < OFTEN);
  const second = 1 / median(diff(beats));
  const aBeat = hits.length / per;
  if (hits.length > 1 && rest.length && mean(hits.map((i) => share[i])) - mean(rest) >= CLEAR && aBeat <= DENSE && aBeat * second <= FAST) return { grid, hits };
  const eighths = 2 * second <= FAST && mean(ways[0].share.filter((_, i) => i % 2)) >= HALVES;
  return { grid: 2, hits: Array.from({ length: eighths ? per * 2 : per }, (_, i) => (eighths ? i : 2 * i)) };
}

/** What a tab is made from, beside its chords. */
export function rhythmOf(song: Grid, maps: Pick<Maps, 'onset' | 'bar' | 'by'>): EarTab {
  const out: EarTab = { v: 1, by: `scripts-ear-tab 3 (${maps.by})`, capo: song.capo, from: 'band', heard: [], rhythm: [] };
  const notes = together(begun(maps)).flatMap(reached).sort((a, b) => a.t - b.t);
  const per = song.known ? song.per : 1; // a place in a bar that may begin anywhere is no place: then one beat's rhythm, on every beat
  const [a, b] = [song.bars[0], Math.min(song.seconds, song.bars[song.bars.length - 1] + (song.per * 60) / song.bpm)];
  const strikes = together(notes).map((g) => g[0].t).filter((t) => a - 0.05 <= t && t < b - 0.05);
  const beats = song.beats.filter((t) => a - 0.05 <= t && t <= b + 0.05);
  const p = pattern(strikes, beats, per === song.per ? song.bars : beats.slice(0, -1), per);
  if (!p) return out;
  const hits = per < song.per ? Array.from({ length: song.per }, (_, i) => p.hits.map((h) => i * p.grid + h)).flat() : p.hits;
  out.rhythm = [{ kind: null, grid: p.grid, hits, way: 'strum' }];
  return out;
}
