/** From how likely a beat is at each moment to beats, bars and a tempo (scripts/ear/pulse.py, which says why each number is what it is). */
import { argmax, clip, diff, even, median, round, type Mat } from './num';

export interface Pulse {
  beats: number[];
  bpm: number;
  /** Which beats begin a bar. */
  first: number[];
  /** Beats a bar. */
  size: number;
  sure: number;
}

const column = (m: Mat, k: number) => Float64Array.from({ length: m.n }, (_, i) => m.v[i * m.k + k]);

/** Moments (s) where a logit is above 0 and the highest within 70 ms. */
export function peaks(logit: Float64Array, near = 3): number[] {
  const out: number[] = [];
  for (let i = 0; i < logit.length; i++) {
    if (!(logit[i] > 0)) continue;
    let top = true;
    for (let j = Math.max(0, i - near); top && j <= Math.min(logit.length - 1, i + near); j++) top = logit[j] <= logit[i];
    if (top && (!out.length || i - out[out.length - 1] > 1)) out.push(i);
  }
  return out.map((i) => i / 50);
}

/** Beats with the missed ones put back: where a gap is two or more of its neighbours' steps, it is divided. */
function steady(b: number[]): number[] {
  if (b.length < 8) return b;
  const out = [b[0]];
  const step = diff(b);
  step.forEach((s, i) => {
    const near = median(step.slice(Math.max(0, i - 6), i + 7).filter((_, j) => j !== Math.min(i, 6)));
    const n = even(s / near);
    if (n >= 2 && n <= 8 && Math.abs(s / n / near - 1) < 0.15) for (let k = 1; k < n; k++) out.push(b[i] + (s * k) / n);
    out.push(b[i + 1]);
  });
  return out;
}

const longest = (on: boolean[]) => on.reduce(([now, most], x) => [x ? now + 1 : 0, Math.max(most, x ? now + 1 : 0)], [0, 0])[1];

/** One size of step for the whole song where the network counted in two; null where the steps are even as they are. */
function oneStep(logit: Float64Array, found: number[]): number[] | null {
  const [off, few, half, rowOf] = [0.12, 0.08, 0.67, 8];
  const step = diff(found);
  const near = (s: number) => step.map((x) => Math.abs(x / s - 1) < off);
  let [s, most] = [step[0], -1];
  for (const x of step) {
    const n = near(x).filter(Boolean).length;
    if (n > most || (n === most && x > s)) [s, most] = [x, n];
  }
  const good = near(s);
  let [odd, all] = [0, 0];
  step.forEach((x, i) => {
    all += x;
    if (!good[i]) odd += x;
  });
  if ((odd < few * all && longest(near(s / 2)) < rowOf) || !(s > 0.2 && s < 2)) return null;
  s = median(step.filter((_, i) => good[i]));
  const p = logit.map((x) => 1 / (1 + Math.exp(-x)));
  const [from, to] = [found[0], found[found.length - 1]];
  const n = p.length;

  /** Beats where the network hears them, steps close to s. */
  const row = (s: number) => {
    const low = Math.max(1, Math.trunc(0.8 * 50 * s));
    const cost = Array.from({ length: Math.max(0, Math.trunc(1.25 * 50 * s) + 2 - low) }, (_, i) => (8 * Math.log((low + i) / (50 * s)) ** 2) / 0.05);
    const best = p.slice();
    const back = new Int32Array(n).fill(-1);
    for (let t = low; t < n; t++) {
      let [v, at] = [-Infinity, 0];
      for (let i = 0; i < cost.length && low + i <= t; i++) {
        const x = best[t - low - i] - cost[i];
        if (x > v) [v, at] = [x, i];
      }
      if (v > 0) {
        best[t] += v;
        back[t] = t - low - at;
      }
    }
    const end = Math.max(0, n - Math.trunc(1.5 * 50 * s));
    let t = end + argmax(best.subarray(end));
    const out: number[] = [];
    for (; t >= 0; t = back[t]) out.push(t);
    return out.reverse().filter((b) => b / 50 > from - s / 2 && b / 50 < to + s / 2);
  };
  const heard = (b: number[]) => (b.length ? b.filter((i) => p.subarray(Math.max(0, i - 2), i + 3).some((x) => x > 0.5)).length / b.length : 0);
  const ways = [s / 2, s, 2 * s].filter((x) => x >= 0.27 && x <= 1.1);
  // The shortest step whose beats are heard nearly all the time; a longer one's always are.
  for (const x of ways) {
    const b = row(x);
    if (heard(b) >= (x !== ways[ways.length - 1] ? half : 0)) return b.map((i) => i / 50);
  }
  return null;
}

/** Which beats begin a bar, from how likely each does: for each size of bar the best way to count through the song, then the size that goes best. */
function bars(likely: number[]): Pick<Pulse, 'size' | 'first' | 'sure'> {
  const slip = 5;
  const q = likely.map((x) => clip(x, -4, 4));
  const yes = q.map((x) => -Math.log1p(Math.exp(-x)));
  const no = q.map((x) => -Math.log1p(Math.exp(x)));
  let best: { score: number; size: number; first: number[]; sure: number } | null = null;
  for (const size of [4, 3, 6]) {
    let score = new Array<number>(size).fill(0);
    const back: number[][] = [];
    for (let i = 0; i < q.length; i++) {
      if (i) {
        const top = argmax(score);
        const lost = score[top] - slip;
        const came = score.map((_, k) => (score[(k + size - 1) % size] < lost ? top : (k + size - 1) % size));
        back.push(came);
        score = score.map((_, k) => Math.max(score[(k + size - 1) % size], lost));
      }
      score = score.map((x, k) => x + (k ? no[i] : yes[i]));
    }
    const way = [argmax(score)];
    for (let i = back.length - 1; i >= 0; i--) way.push(back[i][way[way.length - 1]]);
    const first = way.reverse().flatMap((x, i) => (x ? [] : [i]));
    const top = Math.max(...score);
    if (best && top <= best.score + 1e-9) continue;
    const heard = q.filter((x) => x > 0).length;
    best = { score: top, size, first, sure: (2 * first.filter((i) => q[i] > 0).length) / Math.max(1, first.length + heard) };
  }
  return best!;
}

/** Null where the sound has no pulse to go by. `logits`: (frames at 50 a second, 2). */
export function pulse(logits: Mat): Pulse | null {
  const beat = column(logits, 0);
  const begin = column(logits, 1);
  const found = peaks(beat);
  if (found.length < 8) return null;
  const one = oneStep(beat, found);
  const beats = one && one.length >= 8 ? one : steady(found);
  const span = Math.min(8, beats.length - 1);
  const step = median(beats.slice(span).map((b, i) => (b - beats[i]) / span));
  const last = begin.length - 1;
  const likely = beats.map((b) => {
    const at = clip(even(b * 50), 0, last);
    let top = -Infinity;
    for (let k = at - 3; k <= at + 3; k++) top = Math.max(top, begin[clip(k, 0, last)]);
    return top;
  });
  const { size, first, sure } = bars(likely);
  return { beats, bpm: 60 / step, first, size, sure: round(sure, 2) };
}
