/**
 * From what was heard to chords (scripts/ear/decide.py, which says why each number is what it is): the ears joined, places of the song that go the same way
 * made to agree, then one path through it that changes chord only when it pays, on the beat. Plain arithmetic, step by step as there.
 */
import { argmax, clip, diff, even, mat, mean, median, percentile, stretches, type Mat } from './num';
import type { Pulse } from './pulse';
import type { Chord, Fill } from './tidy';

export const FPS = 22050 / 2048;
/** Classes: major, minor, sus, diminished on each of twelve roots, and none. */
export const [MAJ, MIN, SUS, DIM, NONE] = [0, 12, 24, 36, 48];
const CLASSES = 49;
const QUALS = ['min', 'maj', 'dim', 'aug', 'min6', 'maj6', 'min7', 'minmaj7', 'maj7', '7', 'dim7', 'hdim7', 'sus2', 'sus4'];
const FAMILY = [MIN, MAJ, DIM, MAJ, MIN, MAJ, MIN, MIN, MAJ, MAJ, DIM, DIM, SUS, SUS];
const TONES: Record<number, number[]> = { [MAJ]: [0, 4, 7], [MIN]: [0, 3, 7], [SUS]: [0, 5, 7], [DIM]: [0, 3, 6] };
const FAMILIES = [MAJ, MIN, SUS, DIM];

/** What the ears say of a song. `_h`: of its parts without voice and drums; `_w`: of the whole recording. All but `beat` in frames of 2048 samples at 22050. */
export interface Heard {
  seconds: number;
  /** Semitones from A = 440. */
  tune: number;
  /** How loud, every 512 samples. */
  rms: ArrayLike<number>;
  /** (frames at 50 a second, 2) */
  beat?: Mat;
  btc_h_n?: Mat;
  btc_w_n?: Mat;
  two_h_n?: Mat;
  two_w_n?: Mat;
  chroma_h?: Mat;
  chroma_w?: Mat;
  bass?: Mat;
  bassloud?: ArrayLike<number>;
  bass_w?: Mat;
  /** In what share of the song each part is heard, where it was separated. */
  there?: { guitar?: number; drums?: number } | null;
}

const MAJOR_KEY = { [MAJ]: [32, 0.3, 2, 2, 1.5, 20, 0.3, 16, 2, 1.5, 7, 0.5], [MIN]: [1, 0.3, 5, 0.3, 4, 2, 0.3, 1.5, 0.2, 10, 0.2, 0.7] };
const MINOR_KEY = { [MAJ]: [2, 0.5, 0.5, 9, 0.3, 3, 0.3, 6, 13, 0.3, 14, 0.3], [MIN]: [32, 0.3, 0.7, 0.3, 0.3, 11, 0.2, 6, 0.3, 0.3, 0.7, 0.2] };
const SURE = [0.22, 0.85];
const MARKS = { '7': 0.5, maj7: 0.5, m7: 0.5, m7b5: 0.6, slash: 0.3 };
export const P = { none: 2, cost: 1.5, bar: 0.4, trust: 0.5, share: 0.6, key: 1.5, lean: 0.2, fit: 3, span: 8, sharp: 12, keep: 0.62, own: 2, push: 0.8 };

/** Each row's numbers as logs of shares of the whole. */
function norm(m: Mat): Mat {
  for (let i = 0; i < m.n; i++) {
    const at = i * m.k;
    let top = -Infinity;
    for (let c = 0; c < m.k; c++) top = Math.max(top, m.v[at + c]);
    let all = 0;
    for (let c = 0; c < m.k; c++) all += Math.exp(m.v[at + c] - top);
    const less = top + Math.log(all);
    for (let c = 0; c < m.k; c++) m.v[at + c] -= less;
  }
  return m;
}

/** A row's numbers, logs, as shares. */
export function shares(E: Mat): Mat {
  const out = mat(E.n, E.k);
  for (let i = 0; i < E.n; i++) {
    const at = i * E.k;
    let top = -Infinity;
    for (let c = 0; c < E.k; c++) top = Math.max(top, E.v[at + c]);
    let all = 0;
    for (let c = 0; c < E.k; c++) all += out.v[at + c] = Math.exp(E.v[at + c] - top);
    for (let c = 0; c < E.k; c++) out.v[at + c] /= all;
  }
  return out;
}

function classesOf170(p: Mat): Mat {
  const out = mat(p.n, CLASSES);
  const lse = (at: number, which: number[]) => {
    const top = Math.max(...which.map((j) => p.v[at + j]));
    let all = 0;
    for (const j of which) all += Math.exp(p.v[at + j] - top);
    return top + Math.log(all);
  };
  const of = FAMILIES.map((f) => QUALS.flatMap((_, i) => (FAMILY[i] === f ? [i] : [])));
  for (let i = 0; i < p.n; i++) {
    for (let r = 0; r < 12; r++) FAMILIES.forEach((f, j) => (out.v[i * CLASSES + f + r] = lse(i * 170 + r * 14, of[j])));
    out.v[i * CLASSES + NONE] = lse(i * 170, [168, 169]);
  }
  return norm(out);
}

const TEMPLATES = (() => {
  const T = mat(CLASSES, 12);
  const long = Math.sqrt(1.5 ** 2 + 2) + 1e-9;
  for (const f of FAMILIES) for (let r = 0; r < 12; r++) TONES[f].forEach((t, j) => (T.v[(f + r) * 12 + ((r + t) % 12)] = (j ? 1 : 1.5) / long));
  return T;
})();

function classesOfChroma(c: Mat): Mat {
  const weight = 12;
  const out = mat(c.n, CLASSES);
  for (let i = 0; i < c.n; i++) {
    let long = 0;
    for (let k = 0; k < 12; k++) long += c.v[i * 12 + k] ** 2;
    long = Math.sqrt(long) + 1e-9;
    for (let j = 0; j < NONE; j++) {
      let s = 0;
      for (let k = 0; k < 12; k++) s += (c.v[i * 12 + k] / long) * TEMPLATES.v[j * 12 + k];
      out.v[i * CLASSES + j] = weight * s - (j >= SUS ? 1 : 0);
    }
    out.v[i * CLASSES + NONE] = 0.3 * weight;
  }
  return norm(out);
}

/** How much a bass that rests has to say, moment by moment. */
const says = (loud: ArrayLike<number>) => {
  const top = 0.25 * percentile(loud, 90) + 1e-9;
  return Float64Array.from(loud, (x) => clip(x / top, 0, 1));
};

/** How well the bass's notes suit each chord: its root most, then the fifth and third. */
function classesOfBass(b: Mat, loud?: ArrayLike<number>): Mat {
  const out = mat(b.n, CLASSES);
  const w = loud && says(loud);
  for (let i = 0; i < b.n; i++) {
    let all = 1e-6;
    for (let k = 0; k < 12; k++) all += b.v[i * 12 + k];
    const p = (k: number) => b.v[i * 12 + (k % 12)] / all;
    const at = i * CLASSES;
    let total = 0;
    for (const f of FAMILIES) for (let r = 0; r < 12; r++) total += out.v[at + f + r] = Math.log(0.7 * p(r) + 0.18 * p(r + TONES[f][2]) + 0.12 * p(r + TONES[f][1]) + 0.02);
    out.v[at + NONE] = total / 48;
    if (!w) continue;
    const middle = (total + total / 48) / CLASSES;
    for (let c = 0; c < CLASSES; c++) out.v[at + c] = w[i] * out.v[at + c] + (1 - w[i]) * middle;
  }
  return norm(out);
}

/** The ears' answers, frame by frame, added. Where a song has no separated parts, the whole recording speaks for them too. */
function join(d: Heard): Mat {
  const all: Mat[] = [];
  const memo = new Map<Mat, Mat>();
  const once = (m: Mat | undefined, f: (m: Mat) => Mat) => {
    if (!m) return;
    if (!memo.has(m)) memo.set(m, f(m));
    all.push(memo.get(m)!);
  };
  const voices = [d.btc_h_n ?? d.btc_w_n, d.btc_w_n, d.two_h_n ?? d.two_w_n, d.two_w_n];
  for (const v of voices) once(v, classesOf170);
  once(d.chroma_h ?? d.chroma_w, classesOfChroma);
  if (d.bass) once(d.bass, (b) => classesOfBass(b, d.bassloud));
  else {
    once(d.bass_w, (b) => {
      const e = classesOfBass(b);
      e.v.forEach((x, i) => (e.v[i] = 0.5 * x));
      return e;
    });
  }
  const n = Math.min(...all.map((m) => m.n));
  const out = mat(n, CLASSES);
  for (const m of all) for (let i = 0; i < out.v.length; i++) out.v[i] += m.v[i];
  const heard = Math.max(voices.filter(Boolean).length, 1e-9);
  for (let i = 0; i < out.v.length; i++) out.v[i] /= heard;
  return out;
}

/** The beats, on to both ends of the recording, as edges; and for each beat its place in the bar: 1 the first, 0.5 the middle of four, 0 another. */
function grid(beats: number[], seconds: number, first: number[], size: number | null): { edges: number[]; place: number[] } {
  const range = (from: number, to: number, by: number) => Array.from({ length: Math.max(0, Math.ceil((to - from) / by)) }, (_, i) => from + i * (from + by - from));
  let b = beats;
  if (b.length < 4) [b, first] = [range(0.25, seconds, 0.5), []];
  const step = median(diff(b));
  const front = range(b[0] - step, 0, -step).reverse();
  const e = [...front, ...b, ...range(b[b.length - 1] + step, seconds, step)];
  const place = e.map((): number => (first.length ? 0 : 0.5));
  for (const f of first) {
    const at = front.length + f;
    place[at] = 1;
    if (size === 4 && at + 2 < e.length) place[at + 2] = Math.max(0.5, place[at + 2]);
  }
  const keep = e.map((x) => x > 0.4 * step && x < seconds - 0.4 * step);
  return { edges: [0, ...e.filter((_, i) => keep[i]), seconds], place: [1, ...place.filter((_, i) => keep[i])] };
}

/** Sums from the start on, one row more than `x` has. */
function upTo(x: Mat): Mat {
  const c = mat(x.n + 1, x.k);
  for (let i = 0; i < x.v.length; i++) c.v[i + x.k] = c.v[i] + x.v[i];
  return c;
}

/** Mean of the frames of each beat; a frame counts by how much of it lies there. */
export function perBeat(x: Mat, edges: number[]): Mat {
  const { n, k } = x;
  const c = upTo(x);
  const at = edges.map((e) => clip(e * FPS + 0.5, 0, n));
  const out = mat(edges.length - 1, k);
  const whole = (j: number, q: number) => {
    const i = Math.min(Math.trunc(at[j]), n - 1);
    return c.v[i * k + q] + (at[j] - i) * x.v[i * k + q];
  };
  for (let b = 0; b + 1 < edges.length; b++) {
    const long = Math.max(at[b + 1] - at[b], 1e-6);
    for (let q = 0; q < k; q++) out.v[b * k + q] = (whole(b + 1, q) - whole(b, q)) / long;
  }
  return out;
}

/** a × b */
function times(a: Mat, b: Mat): Mat {
  const out = mat(a.n, b.k);
  for (let i = 0; i < a.n; i++)
    for (let j = 0; j < a.k; j++) {
      const w = a.v[i * a.k + j];
      if (w) for (let c = 0, o = i * b.k, r = j * b.k; c < b.k; c++) out.v[o + c] += w * b.v[r + c];
    }
  return out;
}

/** How much each beat should listen to every other: two go together when the stretch around one goes like the stretch around the other. */
function alike(E: Mat, chroma: Mat): Mat {
  const B = E.n;
  const p = shares(E).v.map(Math.sqrt);
  const c = mat(B, 12);
  for (let i = 0; i < B; i++) {
    const row = chroma.v.subarray(i * 12, i * 12 + 12);
    const m = mean(row);
    let long = 0;
    for (const x of row) long += (x - m) ** 2;
    long = Math.sqrt(long) + 1e-9;
    row.forEach((x, k) => (c.v[i * 12 + k] = (x - m) / long));
  }
  const S = mat(B, B);
  for (let i = 0; i < B; i++)
    for (let j = i; j < B; j++) {
      let [a, b] = [0, 0];
      for (let k = 0; k < CLASSES; k++) a += p[i * CLASSES + k] * p[j * CLASSES + k];
      for (let k = 0; k < 12; k++) b += c.v[i * 12 + k] * c.v[j * 12 + k];
      S.v[i * B + j] = S.v[j * B + i] = 0.6 * a + 0.4 * Math.max(b, 0);
    }
  const w = mat(B, B);
  for (let i = 0; i < B; i++) {
    let others = 0;
    for (let j = 0; j < B; j++) {
      if (i === j) continue;
      let [s, n] = [0, 0];
      for (let k = Math.max(-P.span, -i, -j), to = Math.min(P.span, B - 1 - i, B - 1 - j); k <= to; k++) {
        const h = (P.span + 1 - Math.abs(k)) / (P.span + 1);
        s += h * S.v[(i + k) * B + j + k];
        n += h;
      }
      s /= n;
      if (s > P.keep) others += w.v[i * B + j] = Math.exp(P.sharp * (s - 1));
    }
    // However often a stretch comes back, the others together weigh at most as much as `own` says.
    const by = (Math.min(others, 1) * P.own) / Math.max(others, 1e-9);
    let all = 1;
    for (let j = 0; j < B; j++) if (i !== j) all += w.v[i * B + j] *= by;
    w.v[i * B + i] = 1;
    for (let j = 0; j < B; j++) w.v[i * B + j] /= all;
  }
  return w;
}

const KEYS = Array.from({ length: 24 }, (_, key) => {
  const [minor, t] = [key >= 12, key % 12];
  const row = new Array<number>(CLASSES).fill(0.15);
  for (const [f, v] of Object.entries(minor ? MINOR_KEY : MAJOR_KEY)) v.forEach((x, s) => (row[Number(f) + ((t + s) % 12)] = x));
  for (let r = 0; r < 12; r++) row[SUS + r] = 0.15 * row[MAJ + r] + 0.05;
  row[DIM + ((t + (minor ? 2 : 11)) % 12)] = 1;
  row[NONE] = 3;
  const all = row.reduce((a, b) => a + b, 0);
  return row.map((x) => Math.log(x / all));
});

/** Best way through (beats × classes); a change costs `cost` less what `enter` says for the class gone to. `weight`: a beat's say. */
function path(E: Mat, enter: number[], cost: number[], weight: number[]): { way: number[]; total: number } {
  const { n, k } = E;
  const best = enter.map((x, c) => weight[0] * E.v[c] + x);
  const back = new Uint8Array(n * k);
  for (let i = 1; i < n; i++) {
    const top = argmax(best);
    const from = best[top] - cost[i];
    for (let c = 0; c < k; c++) {
      const go = from + enter[c];
      const stay = best[c] >= go;
      back[i * k + c] = stay ? c : top;
      best[c] = (stay ? best[c] : go) + weight[i] * E.v[i * k + c];
    }
  }
  const way = [argmax(best)];
  for (let i = n - 1; i > 0; i--) way.push(back[i * k + way[way.length - 1]]);
  return { way: way.reverse(), total: Math.max(...best) };
}

/** How well each of the 24 keys goes with what was heard; beginnings and ends count more. */
function findKey(E: Mat, edges: number[], loud: number[]): number[] {
  const p = shares(E);
  let long = diff(edges).map((x, i) => x * loud[i]);
  const all = long.reduce((a, b) => a + b, 0) + 1e-9;
  long = long.map((x) => x / all);
  const mix = new Array<number>(CLASSES).fill(0);
  for (let i = 0; i < E.n; i++) for (let c = 0; c < CLASSES; c++) mix[c] += long[i] * p.v[i * CLASSES + c];
  const said = Math.max(1 - mix[NONE], 1e-6);
  const fit = KEYS.map((key) => {
    let s = 0;
    for (let c = 0; c < NONE; c++) s += (mix[c] / said) * key[c];
    return s;
  });
  // The chord it starts and ends on is often the key's.
  const heard = [...Array(E.n).keys()].filter((i) => p.v[i * CLASSES + NONE] < 0.5);
  if (heard.length)
    for (const [part, w] of [[heard.slice(0, 4), 0.5], [heard.slice(-4), 1]] as [number[], number][])
      for (let t = 0; t < 24; t++) fit[t] += 0.35 * w * mean(part.map((i) => p.v[i * CLASSES + t]));
  return fit;
}

/** For each change of chord: the beat it falls on, and how much better it goes half a beat before and half a beat after. */
function gains(joined: Mat, edges: number[], p: number[]): [number, number, number][] {
  const c = upTo(joined);
  const at = (t: number) => clip(even(t * FPS + 0.5), 0, joined.n);
  const beat = median(diff(edges)) * FPS;
  const out: [number, number, number][] = [];
  for (let i = 1; i < p.length; i++) {
    const [a, b] = [p[i - 1], p[i]];
    if (a === b || a === NONE || b === NONE) continue;
    const of = (from: number, to: number, k: number) => c.v[to * CLASSES + k] - c.v[from * CLASSES + k];
    const [t0, t1, t2] = [at((edges[i - 1] + edges[i]) / 2), at(edges[i]), at((edges[i] + edges[i + 1]) / 2)];
    out.push([i, (of(t0, t1, b) - of(t0, t1, a)) / beat, (of(t1, t2, a) - of(t1, t2, b)) / beat]);
  }
  return out;
}

/** −1, 0 or 1: whether the chords change on the half beat before or after the beats. Then those were counted off the beat. */
function offBeat(joined: Mat, edges: number[], p: number[]): number {
  const g = gains(joined, edges, p);
  if (g.length < 8) return 0;
  const [early, late] = [1, 2].map((k) => g.filter((x) => x[k] > 0.15).length / g.length);
  return early >= P.share && early > late ? -1 : late >= P.share ? 1 : 0;
}

/** A change that comes half a beat before or after the beat is put there, when what is heard says so by more than `push`. */
export function refine(joined: Mat, old: number[], p: number[]): number[] {
  const edges = [...old];
  const beat = median(diff(old));
  let last = -1;
  for (const [i, early, late] of gains(joined, edges, p)) {
    const ways = [[0, old[i]], [early - P.push, (old[i - 1] + old[i]) / 2], [late - P.push, (old[i] + old[i + 1]) / 2]];
    const can = ways.filter((w) => w[1] > last + 0.8 * beat); // and no chord is left shorter than about a beat
    edges[i] = last = (can.length ? can : ways.slice(0, 1)).reduce((a, b) => (b[0] > a[0] ? b : a))[1];
  }
  return edges;
}

/** A song heard through on its beats. */
export interface Through {
  /** Seconds: where each beat begins, and the end. */
  grid: number[];
  place: number[];
  /** (beats, classes), a log: how well each was heard. */
  E: Mat;
  /** (beats, beats) how much each listens to every other. */
  S: Mat;
  key: number;
  fit: number[];
  path: number[];
  /** Each beat's length, the usual one being 1. */
  long: number[];
  joined: Mat;
}

function once(d: Heard, joined: Mat, beats: number[], first: number[], size: number | null): Through {
  const { edges, place } = grid(beats, d.seconds, first, size);
  const usual = median(diff(edges));
  const long = diff(edges).map((x) => x / usual);
  let E = perBeat(joined, edges);
  const C = perBeat((d.chroma_h ?? d.chroma_w)!, edges);
  const at = edges.map((e) => clip(Math.trunc(e / (512 / 22050)), 0, d.rms.length - 1));
  const loud = long.map((_, i) => {
    let s = 0;
    const to = Math.max(at[i] + 1, at[i + 1]);
    for (let j = at[i]; j < to; j++) s += d.rms[j];
    return s / (to - at[i]);
  });
  const quiet = 0.03 * percentile(loud, 90);
  const S = alike(E, C);
  E = times(S, E);
  loud.forEach((l, i) => {
    if (l < quiet) for (let c = 0; c < NONE; c++) E.v[i * CLASSES + c] -= 6;
    else E.v[i * CLASSES + NONE] -= P.none; // music sounds: a chord is there, if a poor one
  });
  const fit = findKey(E, edges, loud);
  const cost = place.map((x) => P.cost * (1 + P.bar * (1 - 2 * x)));
  const enter = (k: number, by: number) => {
    const top = Math.max(...KEYS[k]);
    return KEYS[k].map((x) => by * (x - top));
  };
  let best: { total: number; key: number } | null = null;
  for (const k of fit.map((_, i) => i).sort((a, b) => fit[b] - fit[a]).slice(0, 4)) {
    const total = path(E, enter(k, P.key), cost, long).total + P.fit * E.n ** 0.5 * fit[k];
    if (!best || total > best.total) best = { total, key: k };
  }
  // The key once known only leans on the chords: a borrowed chord that is plainly heard stays.
  const key = best!.key;
  return { grid: edges, place, E, S, key, fit, path: path(E, enter(key, P.lean), cost, long).way, long, joined };
}

export function listen(d: Heard, pulse: Pulse | null): Through {
  const joined = join(d);
  let beats = pulse?.beats ?? [];
  const first = pulse && pulse.sure >= P.trust ? pulse.first : [];
  const size = pulse?.size ?? null;
  const r = once(d, joined, beats, first, size);
  const side = beats.length > 8 ? offBeat(joined, r.grid, r.path) : 0;
  if (!side) return r;
  const step = diff(beats);
  beats = beats.map((b, i) => b + (side * (step[i] ?? step[step.length - 1])) / 2);
  return once(d, joined, beats, first, size);
}

/** Where each bar begins and ends, in beats, from the beats' places in the bar; null where that isn't known. */
export function barsOf(place: number[]): number[] | null {
  const first = place.flatMap((x, i) => (x === 1 && i ? [i] : []));
  return first.length < 3 ? null : [...(first[0] > 1 ? [0] : []), ...first, place.length];
}

/** For each bar what share of it each chord fills. */
export function filled(p: number[], long: number[], edge: number[]): Fill[] {
  return edge.slice(1).map((b, i) => {
    const f: Fill = new Map();
    const w = long.slice(edge[i], b);
    const all = w.reduce((x, y) => x + y, 0);
    w.forEach((x, j) => {
      const c = p[edge[i] + j];
      const k = c >= NONE ? 'none' : `${c % 12}|${Math.floor(c / 12)}`;
      f.set(k, (f.get(k) ?? 0) + x / all);
    });
    return f;
  });
}

/** How likely a stretch is to be right, 0 to 1, from how clearly it was heard. */
export const sure = (raw: number) => 1 / (1 + Math.exp(-(SURE[0] + SURE[1] * Math.log((raw + 1e-3) / (1 - raw + 1e-3)))));

/** A stretch of one chord. */
export interface Word {
  t: number;
  end: number;
  /** Beats: its first, and the one after its last. */
  from: number;
  to: number;
  class: number;
  chord: Chord | null;
  /** How clearly it was heard. */
  raw: number;
}

/** What is added to a triad, and the bass. `q`: its 168 likelihoods, logs; `low`: its bass notes, adding up to 1. */
function nameOne(root: number, family: number, q: number[], low: number[] | null): Chord {
  const top = Math.max(...q);
  const of = (name: string) => Math.exp(q[root * 14 + QUALS.indexOf(name)] - top);
  let quality: string;
  if (family === MAJ) {
    const whole = of('maj') + of('7') + of('maj7') + of('maj6') + 1e-12;
    const [minor7, major7] = [of('7') / whole, of('maj7') / whole];
    quality = minor7 > MARKS['7'] && minor7 > major7 ? '7' : major7 > MARKS.maj7 ? 'maj7' : '';
  } else if (family === MIN) quality = of('min7') / (of('min') + of('min7') + of('minmaj7') + of('min6') + 1e-12) > MARKS.m7 ? 'm7' : 'm';
  else if (family === SUS) quality = of('sus2') / (of('sus2') + of('sus4') + 1e-12) > 0.5 ? 'sus2' : 'sus4';
  else {
    const whole = of('dim') + of('dim7') + of('hdim7') + 1e-12;
    quality = of('hdim7') / whole > MARKS.m7b5 ? 'm7b5' : of('dim7') / whole > MARKS.m7b5 ? 'dim7' : 'dim';
  }
  let bass = root;
  if (low && family <= MIN) for (const i of TONES[family].slice(1)) if (low[(root + i) % 12] > MARKS.slash && low[(root + i) % 12] > 1.5 * low[root]) bass = (root + i) % 12;
  return [root, quality, bass];
}

/** Each stretch with its full name, judged on everything the song plays in the same place. `edges`: where the changes fall, in seconds. */
export function words(d: Heard, r: Through, edges: number[]): Word[] {
  const voices = [d.btc_h_n, d.btc_w_n, d.two_h_n, d.two_w_n].filter((m): m is Mat => !!m);
  const all = mat(voices[0].n, 170);
  for (const m of voices) for (let i = 0; i < all.v.length; i++) all.v[i] += m.v[i];
  for (let i = 0; i < all.v.length; i++) all.v[i] /= voices.length;
  const q = times(r.S, perBeat(all, r.grid));
  let b: Mat | null = null;
  if (d.bass && d.bassloud) {
    const w = says(d.bassloud);
    b = times(r.S, perBeat({ ...d.bass, v: Float64Array.from(d.bass.v, (x, i) => x * w[Math.floor(i / 12)]) }, r.grid));
  }
  const prob = shares(r.E);
  const range = (i: number, j: number) => Array.from({ length: j - i }, (_, k) => i + k);
  return stretches(r.path).map(([i, j, c]) => {
    const on = range(i, j);
    let chord: Chord | null = null;
    if (c < NONE) {
      let low: number[] | null = null;
      if (b) {
        low = range(0, 12).map((k) => on.reduce((s, x) => s + b!.v[x * 12 + k], 0));
        const total = low.reduce((x, y) => x + y, 0);
        low = total > 0 ? low.map((x) => x / (total + 1e-9)) : null;
      }
      chord = nameOne(c % 12, Math.floor(c / 12) * 12, range(0, 168).map((k) => mean(on.map((x) => q.v[x * 170 + k]))), low);
    }
    return { t: edges[i], end: edges[j], from: i, to: j, class: c, chord, raw: mean(on.map((x) => prob.v[x * CLASSES + c])) };
  });
}
