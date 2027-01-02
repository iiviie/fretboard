/**
 * Words for the songs the plain rules of ./words.ts leave without (docs/song-pipeline.md, "More words"). There a version passes or fails by limits; here every line is asked
 * how far it would have to be moved, and how likely each distance is, by what is usual in songs whose words are proved: where lines begin in a line of bars
 * (`byParts`), or how near to the sung notes, and how many notes its syllables have (`byNotes`). The distance may change inside a song, seldom.
 * What comes out is a distance for each line and how sure it is. Nothing here keeps words: only numbers leave.
 */
import type { EarWords } from '../../src/lib/ear';
import { sung } from '../../src/lib/earSheet';
import type { Annotation } from './annotation';

export interface Sung {
  start: number;
  end: number;
  text: string;
}
/** How often something is seen where words are right, and where they are put wrong on purpose. */
type Seen = Map<string, [right: number, wrong: number]>;
const mean = (a: number[]) => a.reduce((x, y) => x + y, 0) / Math.max(1, a.length);
const middle = (a: number[]) => [...a].sort((x, y) => x - y)[Math.floor(a.length / 2)];

/* ---------------- the same words in two versions ---------------- */

export const plainLine = (s: string) =>
  s.toLowerCase().normalize('NFKD').replace(/[\u0300-\u036f'’]/g, '').replace(/\([^)]*\)/g, ' ').replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
const alike = (x: string, y: string) => {
  if (x === y) return 1;
  const begins = (a: string, b: string) => a.startsWith(b.slice(0, Math.floor(b.length * 0.7)));
  return x.length > 8 && y.length > 8 && (begins(x, y) || begins(y, x)) ? 0.8 : 0;
};
/** Lines with the same words, in order: as many as there are; of two ways, the one whose times are nearer. */
export function pairs(a: Pick<Sung, 'start' | 'text'>[], b: Pick<Sung, 'start' | 'text'>[]): [number, number][] {
  const [A, B] = [a, b].map((x) => x.map((l) => plainLine(l.text)));
  const best = Array.from({ length: A.length + 1 }, () => new Float64Array(B.length + 1));
  for (let i = A.length - 1; i >= 0; i--)
    for (let j = B.length - 1; j >= 0; j--) {
      const s = A[i] ? alike(A[i], B[j]) : 0;
      best[i][j] = Math.max(best[i + 1][j], best[i][j + 1], s ? best[i + 1][j + 1] + s - 1e-4 * Math.min(20, Math.abs(a[i].start - b[j].start)) : 0);
    }
  const out: [number, number][] = [];
  for (let i = 0, j = 0; i < A.length && j < B.length; )
    if (best[i][j] === best[i + 1][j]) i++;
    else if (best[i][j] === best[i][j + 1]) j++;
    else out.push([i++, j++]);
  return out;
}

/* ---------------- how far each line is to be moved ---------------- */

/** `far`: the furthest looked at, `step` between two, s. `changes`: how likely the distance is another from one line to the next; `stray`, that it isn't near nought to begin with. */
interface Ways {
  far: number;
  step: number;
  temper: number;
  drift: number;
  stray: number;
  near: number;
}
const CHANGES = 0.01;
/** A line has its place when it is so near it, s. */
const WITHIN = 0.75;

const sumLog = (a: number[]) => {
  const top = a.reduce((m, x) => Math.max(m, x), -Infinity);
  return top + Math.log(a.reduce((s, x) => s + Math.exp(x - top), 0));
};

/** Each line's distance and how sure it is (`p`); `as`, how sure it is that it stays where it is. All lines at once: one that says little goes with its neighbours. */
export function ways(lines: Sung[], says: (line: number, by: number) => number, w: Ways): { by: number; p: number; as: number }[] {
  const n = Math.round(w.far / w.step);
  const D = Array.from({ length: 2 * n + 1 }, (_, k) => (k - n) * w.step);
  const told = lines.map((_, i) => D.map((by) => w.temper * says(i, by)));
  const next = (from: number[], i: number) => {
    // (After a long rest it changes more easily: that is where one cut differs from another.)
    const change = Math.min(0.3, CHANGES * (lines[i + 1].start - lines[i].start > 12 ? 8 : 1));
    const any = sumLog(from) + Math.log(change / D.length);
    const [stay, slip] = [Math.log(1 - change - 2 * w.drift), Math.log(w.drift)];
    return D.map((_, k) => sumLog([from[k] + stay, any, (from[k - 1] ?? -Infinity) + slip, (from[k + 1] ?? -Infinity) + slip]));
  };
  const on = [D.map((by, k) => Math.log(((1 - w.stray) * Math.exp(-Math.abs(by) / w.near) * w.step) / (2 * w.near) + w.stray / D.length) + told[0][k])];
  for (let i = 1; i < lines.length; i++) on.push(next(on[i - 1], i - 1).map((x, k) => x + told[i][k]));
  const back: number[][] = [D.map(() => 0)];
  for (let i = lines.length - 2; i >= 0; i--) back.unshift(next(back[0].map((x, k) => x + told[i + 1][k]), i));
  const all = sumLog(on[lines.length - 1]);
  const wide = Math.round(0.75 / w.step);
  const around = (g: number[], k: number) => Array.from({ length: 2 * wide + 1 }, (_, i) => k - wide + i).filter((q) => q >= 0 && q < g.length);
  return on.map((f, i) => {
    const g = f.map((x, k) => Math.exp(x + back[i][k] - all));
    const near = (k: number) => around(g, k).reduce((s, q) => s + g[q] * (1 - (0.4 * w.step * Math.abs(q - k))), 0);
    const k = D.reduce((best, _, q) => (near(q) > near(best) ? q : best), 0);
    const p = around(g, k).reduce((s, q) => s + g[q], 0);
    return { by: around(g, k).reduce((s, q) => s + g[q] * D[q], 0) / p, p, as: around(g, n).reduce((s, q) => s + g[q], 0) };
  });
}

/** Where words are put wrong on purpose, s, to see what is usual there. */
const WRONG = [-7.3, -5.1, -3.7, -2.6, 2.4, 3.9, 5.3, 7.7];

/* ---------------- by the parts and lines of bars (McGill) ---------------- */

const PART_WAYS: Ways = { far: 10, step: 0.25, temper: 0.7, drift: 0.02, stray: 0.25, near: 0.4 };
interface Stretch {
  t: number;
  end: number;
  letter: string;
  /** What is likely in it: singing, playing, an end, nothing. */
  sort: 'sung' | 'played' | 'end' | 'none' | 'other';
  bars: boolean;
}
/** The lines of bars with the part each is in. Which of them have a voice isn't asked: the songs that come here are those whose marks for it are wanting. */
export function stretches(a: Annotation): Stretch[] {
  let [part, letter] = ['', ''];
  return a.phrases.map((p) => {
    if (p.kind || p.name) part = p.name ?? p.kind ?? '';
    if (p.kind) letter = p.kind;
    const sort = !p.bars.length ? 'none' : /intro|solo|instrumental|interlude|theme|break/i.test(part) ? 'played' : /outro|fade|coda/i.test(part) ? 'end' : /verse|chorus|bridge|refrain/i.test(part) ? 'sung' : 'other';
    return { t: p.t, end: p.end, letter, sort, bars: p.bars.length > 0 };
  });
}
/** Where in its line of bars a moment is, in quarters of a second from its beginning or its middle, and in what sort of part. */
function spot(all: Stretch[], t: number): [place: string, sort: string] {
  if (t < all[0].t) return ['before', 'none'];
  if (t > all[all.length - 1].end) return ['after', 'none'];
  let k = 0;
  while (k + 1 < all.length && all[k + 1].t <= t) k++;
  const [is, next] = [all[k], all[k + 1]];
  const begins = next && next.t - t < t - is.t ? t - next.t : t - is.t;
  const half = t - (is.t + is.end) / 2;
  const q = (x: number) => Math.round(Math.max(-2.5, Math.min(2.5, x)) / 0.25);
  return [is.end - is.t <= 5 || Math.abs(begins) <= Math.abs(half) ? `b${q(begins)}` : `h${q(half)}`, next && next.t - t < 1.2 ? next.sort : is.sort];
}
const passed = (all: Stretch[], from: number, to: number) => all.filter((s) => s.t > from + 1.5 && s.end < to - 0.5 && s.end - s.t > 2).map((s) => s.sort);

const see = (m: Seen, k: string, right: boolean, n: number) => {
  const had = m.get(k) ?? [0, 0];
  had[right ? 0 : 1] += n;
  m.set(k, had);
};
const speaks = (m: Seen, k: string, all: [number, number], few: number, kinds: number) => {
  const [right, wrong] = m.get(k) ?? [0, 0];
  return Math.log((right + few) / (all[0] + kinds) / ((wrong + few) / (all[1] + kinds)));
};

/** What is usual in McGill's songs whose words are proved. */
export class ByParts {
  private places: Seen = new Map();
  private sorts: Seen = new Map();
  private empty: Seen = new Map();
  private all: [number, number] = [0, 0];
  learn(parts: Stretch[], lines: Sung[]) {
    for (const [by, n] of [[0, 1], ...WRONG.map((x) => [x, 1 / WRONG.length])])
      lines.forEach((l, i) => {
        const [place, sort] = spot(parts, l.start + by);
        see(this.places, place, !by, n);
        see(this.sorts, sort, !by, n);
        this.all[by ? 1 : 0] += n;
        if (lines[i + 1]) for (const s of passed(parts, l.start + by, lines[i + 1].start + by)) see(this.empty, s, !by, n);
      });
  }
  ways(parts: Stretch[], lines: Sung[]) {
    return ways(
      lines,
      (i, by) => {
        const [place, sort] = spot(parts, lines[i].start + by);
        const none = lines[i + 1] ? passed(parts, lines[i].start + by, lines[i + 1].start + by) : [];
        const rests = none.reduce((s, k) => s + Math.max(-1.5, Math.min(0.5, speaks(this.empty, k, [0, 0], 5, 1))), 0);
        return speaks(this.places, place, this.all, 4, 100) + speaks(this.sorts, sort, this.all, 4, 100) + rests;
      },
      PART_WAYS,
    );
  }
}

/* ---------------- by the sung notes (Rock Corpus) ---------------- */

const NOTE_WAYS: Ways = { far: 8, step: 0.1, temper: 0.35, drift: 0.05, stray: 0.4, near: 0.6 };
const REST = 0.3;
/** About how many syllables English words have. */
export const syllables = (s: string) =>
  s.toLowerCase().replace(/\([^)]*\)/g, ' ').split(/[^a-z']+/).filter(Boolean).reduce((n, w) => n + Math.max(1, (w.replace(/e$/, '').match(/[aeiouy]+/g) ?? []).length), 0);

/** What is usual in the corpus's songs whose words are proved. */
export class ByNotes {
  private near: Seen = new Map();
  private count: Seen = new Map();
  private all: [number, number] = [0, 0];
  private told(notes: number[], enters: number[], from: number, to: number, said: number): [string, string] {
    const off = enters.reduce((best, t) => (Math.abs(from - t) < Math.abs(best) ? from - t : best), 99);
    const sung = notes.filter((t) => t >= from - 0.25 && t < to - 0.25).length;
    return [`${Math.round(Math.max(-1, Math.min(1, off)) / 0.1)}`, `${Math.round(Math.max(-2, Math.min(1.4, Math.log((sung + 1) / (said + 1)))) * 4)}`];
  }
  private static enters = (notes: number[]) => notes.filter((t, i) => !i || t - notes[i - 1] >= REST);
  private static until = (lines: Sung[], i: number) => Math.min(lines[i + 1]?.start ?? lines[i].end, lines[i].start + 9);
  learn(notes: number[], lines: Sung[], shift: number) {
    const enters = ByNotes.enters(notes);
    for (const [by, n] of [[0, 1], ...WRONG.map((x) => [x, 1 / (WRONG.length + 2)]), [-1.6, 0.1], [1.5, 0.1]])
      lines.forEach((l, i) => {
        const [near, count] = this.told(notes, enters, l.start + shift + by, ByNotes.until(lines, i) + shift + by, syllables(l.text));
        see(this.near, near, !by, n);
        see(this.count, count, !by, n);
        this.all[by ? 1 : 0] += n;
      });
  }
  ways(notes: number[], lines: Sung[]) {
    const enters = ByNotes.enters(notes);
    const said = lines.map((l) => syllables(l.text));
    return ways(
      lines,
      (i, by) => {
        const [near, count] = this.told(notes, enters, lines[i].start + by, ByNotes.until(lines, i) + by, said[i]);
        return speaks(this.near, near, this.all, 3, 80) + speaks(this.count, count, this.all, 3, 80);
      },
      NOTE_WAYS,
    );
  }
}

/* ---------------- what a way says of itself ---------------- */

/** Distances that hardly differ are one: the middle of them, until a line is further off than WITHIN. */
export function steps(by: number[]): number[] {
  const out: number[] = [];
  let run: number[] = [];
  const put = () => run.length && out.push(...run.map(() => Math.round(middle(run) * 100) / 100));
  for (const d of by) {
    if (run.length && Math.abs(d - middle(run)) > WITHIN / 1.5) put(), (run = []);
    run.push(d);
  }
  put();
  return out;
}

/** Lines that come again: how many of them stand at the same place of a part with the same letter as the time before, and how many there are. */
export function again(parts: Stretch[], starts: number[], text: string[]): { same: number; of: number } {
  const at = (t: number) => parts.reduce((on, s) => (s.t <= t + 1.2 ? s : on));
  const known = new Map<string, number>();
  let [same, of] = [0, 0];
  text.forEach((x, i) => {
    const line = plainLine(x);
    if (line.split(' ').length < 3) return;
    const had = known.get(line);
    known.set(line, i);
    if (had === undefined || starts[i] - starts[had] < 12) return;
    of++;
    const [a, b] = [at(starts[had]), at(starts[i])];
    if (Math.abs(starts[had] - a.t - starts[i] + b.t) < 0.7) same += a.letter === b.letter ? 1 : 0.6;
  });
  return { same, of };
}

/** How likely something is, by several numbers that speak for it: weighed by what was so before (`learnWeights`). */
export interface Weights {
  mid: number[];
  wide: number[];
  each: number[];
  all: number;
}
export const likely = (w: Weights, x: number[]) => 1 / (1 + Math.exp(-x.reduce((s, v, j) => s + ((v - w.mid[j]) / w.wide[j]) * w.each[j], w.all)));
export function learnWeights(said: number[][], was: boolean[]): Weights {
  const mid = said[0].map((_, j) => mean(said.map((r) => r[j])));
  const wide = said[0].map((_, j) => Math.sqrt(mean(said.map((r) => (r[j] - mid[j]) ** 2))) || 1);
  const Z = said.map((r) => r.map((v, j) => (v - mid[j]) / wide[j]));
  const w: Weights = { mid, wide, each: mid.map(() => 0), all: 0 };
  for (let n = 0; n < 1500; n++) {
    const g = mid.map(() => 0);
    let all = 0;
    Z.forEach((r, i) => {
      const off = 1 / (1 + Math.exp(-r.reduce((s, v, j) => s + v * w.each[j], w.all))) - Number(was[i]);
      all += off;
      r.forEach((v, j) => (g[j] += off * v));
    });
    w.each = w.each.map((v, j) => v - 0.5 * (g[j] / Z.length + 0.02 * v));
    w.all -= (0.5 * all) / Z.length;
  }
  return w;
}

/** `leave`: lines that are no part of it. The words at these times, as a page takes them (src/lib/ear.ts): all moved by one distance where that says it, else line by line. `seconds`: how long the song's page lasts. */
export function wordsAt(id: number, lines: Sung[], by: number[], seconds: number, leave: number[] = []): EarWords | null {
  const is: EarWords = { lines: lines.length, first: lines[0].start, shift: 0, id };
  if (!leave.length && by.every((d) => d === by[0])) return Math.abs(by[0]) < 0.3 ? is : { ...is, shift: by[0] };
  const ms = (t: number) => Math.round(t * 1000) / 1000;
  const at: NonNullable<EarWords['at']> = [];
  // (None is stretched through a pause after it: as the page does where all are moved alike.)
  const until = new Map(sung(lines).map((l) => [l.start, l.end]));
  lines.forEach((l, i) => {
    const t = ms(Math.max(0, l.start + by[i]));
    if (leave.includes(i) || t >= seconds - 0.5) return;
    // (Where two distances meet, lines could be over each other, or change places: then the words aren't told at all.)
    at.push([i, t, ms(Math.min(seconds, (until.get(l.start) ?? l.end) + by[i]))]);
  });
  for (let i = 0; i + 1 < at.length; i++) {
    if (at[i + 1][1] - at[i][1] < 0.5) return null;
    at[i][2] = Math.min(at[i][2], at[i + 1][1]);
  }
  return at.length < 2 ? null : { ...is, shift: middle(by), at };
}
