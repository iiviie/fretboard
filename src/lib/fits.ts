/**
 * Does a visitor's chord sheet go with a recording at the times the song's own sheet was lined up at?
 *
 * Those times are known (/api/songs/<id>/play), one for each chord of that sheet; which chords it had
 * isn't, as its site doesn't let itself be read. So the recording is asked, here in the browser: a sheet of
 * as many chords is taken for the same one only when its chords are what sounds, each at its time, all
 * through the song. Anything short of that is read by hand: a page that follows wrongly is worse.
 */
import { mod12, parseChord } from './music';

/** A chord as it is listened for: its notes, and its lowest one. */
interface Notes {
  pcs: number[];
  bass: number;
}

/* ---------------- what sounds ---------------- */

/** Samples a second: enough for the notes of a chord (up to 1800 Hz), and an eighth of what the recording takes whole. */
export const RATE = 11025;
const N = 4096;
const HOP = 2048;
/** A chord is known by its first second or so: later the singing and the next one are in it. */
const FRAMES = 5;
const window_ = Float32Array.from({ length: N }, (_, i) => 0.5 - 0.5 * Math.cos((2 * Math.PI * i) / N));
const cos = Float32Array.from({ length: N / 2 }, (_, i) => Math.cos((2 * Math.PI * i) / N));
const sin = Float32Array.from({ length: N / 2 }, (_, i) => Math.sin((2 * Math.PI * i) / N));

/** How loud each frequency is in one frame: bin k is k · RATE / N Hz. */
function spectrum(x: Float32Array, from: number): Float32Array {
  const re = new Float32Array(N);
  const im = new Float32Array(N);
  for (let i = 0, j = 0; i < N; i++) {
    re[j] = (x[from + i] ?? 0) * window_[i];
    let bit = N >> 1;
    for (; j & bit; bit >>= 1) j ^= bit;
    j ^= bit;
  }
  for (let size = 2; size <= N; size *= 2) {
    const half = size / 2;
    const step = N / size;
    for (let a = 0; a < N; a += size)
      for (let k = 0; k < half; k++) {
        const [c, s] = [cos[k * step], sin[k * step]];
        const [p, q] = [a + k, a + k + half];
        const r = re[q] * c + im[q] * s;
        const t = im[q] * c - re[q] * s;
        re[q] = re[p] - r;
        im[q] = im[p] - t;
        re[p] += r;
        im[p] += t;
      }
  }
  return Float32Array.from({ length: N / 2 }, (_, k) => Math.hypot(re[k], im[k]));
}

/** The tones of one frame: how high (MIDI, with its fraction) and how loud. Noise has none that stand out. */
function tones(mag: Float32Array): [midi: number, loud: number][] {
  const out: [number, number][] = [];
  const [lo, hi] = [Math.ceil((70 * N) / RATE), Math.floor((1800 * N) / RATE)];
  for (let k = lo; k < hi; k++) {
    if (mag[k] <= mag[k - 1] || mag[k] < mag[k + 1] || mag[k] <= 0) continue;
    const [a, b, c] = [mag[k - 1], mag[k], mag[k + 1]];
    const at = k + (0.5 * (a - c)) / (a - 2 * b + c || 1);
    out.push([69 + 12 * Math.log2((at * RATE) / N / 440), Math.sqrt(b)]);
  }
  return out;
}

/**
 * How much of each of the twelve notes sounds from each time to the next, as `RATE` samples a second;
 * null where there is no time, or nothing is heard. A recording a little off pitch is heard at its own.
 * (A few at a time: the page goes on meanwhile.)
 */
export async function notesAt(x: Float32Array, times: (number | null)[]): Promise<(number[] | null)[]> {
  const heard: ([number, number][] | null)[] = [];
  for (let i = 0; i < times.length; i++) {
    if (i % 8 === 7) await new Promise((ok) => setTimeout(ok));
    heard.push(tonesAt(x, times, i));
  }
  let [up, along] = [0, 0];
  for (const h of heard) for (const [midi, m] of h ?? []) (up += m * Math.sin(2 * Math.PI * midi)), (along += m * Math.cos(2 * Math.PI * midi));
  const off = Math.atan2(up, along) / (2 * Math.PI);
  return heard.map((h) => {
    if (!h) return null;
    const notes = new Array<number>(12).fill(0);
    for (const [midi, m] of h)
      // A string sounds its octave, its fifth, its third above it too: some of each tone is put down to those.
      for (const [above, share] of [[0, 1], [12, 0.6], [19, 0.36], [24, 0.2], [28, 0.13]]) {
        const at = midi - off - above;
        const near = Math.round(at);
        const far = Math.abs(at - near);
        if (near >= 28 && far < 0.4) notes[mod12(near)] += m * share * Math.cos((far / 0.4) * (Math.PI / 2)) ** 2;
      }
    return notes;
  });
}

/** The tones from one time to the next, those of each frame together as loud as those of any other. */
function tonesAt(x: Float32Array, times: (number | null)[], i: number): [number, number][] | null {
  const t = times[i];
  if (t === null) return null;
  const next = times.slice(i + 1).find((n) => n !== null) ?? x.length / RATE;
  const from = Math.max(0, Math.round((t + 0.03) * RATE));
  const until = Math.min(x.length, Math.round(next * RATE));
  const out: [number, number][] = [];
  // At least one frame, however soon the next chord comes.
  for (let f = 0; f < FRAMES && (f === 0 || from + f * HOP + N <= until); f++) {
    const all = tones(spectrum(x, from + f * HOP));
    const sum = all.reduce((a, [, m]) => a + m, 0);
    if (sum > 1e-3) for (const [midi, m] of all) out.push([midi, m / sum]);
  }
  return out.length ? out : null;
}

/* ---------------- does the sheet go with it ---------------- */

/** How alike two sets of twelve are, −1…1, whatever sounds everywhere (drums, a crowd) left out. */
export function alike(a: number[], b: number[]): number {
  const mean = (v: number[]) => v.reduce((s, x) => s + x, 0) / 12;
  const [ma, mb] = [mean(a), mean(b)];
  let [ab, aa, bb] = [0, 0, 0];
  for (let i = 0; i < 12; i++) {
    const [x, y] = [a[i] - ma, b[i] - mb];
    ab += x * y;
    aa += x * x;
    bb += y * y;
  }
  return aa > 0 && bb > 0 ? ab / Math.sqrt(aa * bb) : 0;
}

/** A chord's notes as they are listened for (weighted as the aligner does: scripts/sync.py). */
export function template({ pcs, bass }: Notes, shift: number): number[] {
  const t = new Array<number>(12).fill(0);
  pcs.forEach((pc, i) => (t[mod12(pc + shift)] += i < 3 ? 1 : 0.6));
  t[mod12(bass + shift)] += 0.5;
  return t;
}

/** The same shuffles for the same sheet, each time. */
function dice(seed: number) {
  let s = seed >>> 0;
  return () => {
    s = (s + 0x6d2b79f5) >>> 0;
    let t = Math.imul(s ^ (s >>> 15), 1 | s);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** So much of what could be won over any order of these chords must be: over the song, and in every stretch of it. */
const WHOLE = 0.6;
const PART = 0.45;
/** Chords in a stretch. */
const STRETCH = 12;
/** A sheet can be out of step with the song for as few as these: a chord more here, one less there. */
const FEW = 4;
const BESIDE = [-2, -1, 1, 2];
const SLIP = 0.4;
/** Fewer than this say nothing of a whole song. */
const FEWEST = 6;

export interface Fit {
  ok: boolean;
  /** Semitones the recording sounds above the sheet's written chords (its capo, its tuning), 0–11; null where another would do nearly as well. */
  shift: number | null;
  /** 0: no better than its chords in any order. 1: every one is the best of the sheet's chords where it stands. */
  whole: number;
  worst: number;
}
const NO: Fit = { ok: false, shift: null, whole: 0, worst: 0 };

/** Whether these chords, in this order, are what was heard (`notesAt`), and how much higher it sounds. */
export function fits(chords: string[], heard: (number[] | null)[]): Fit {
  if (chords.length !== heard.length) return NO;
  const names = [...new Set(chords)];
  const known = names.map((n) => {
    const p = parseChord(n);
    return p && { pcs: p.intervals.map((i) => mod12(p.root + i)), bass: p.bass ?? p.root };
  });
  // The chords that can be told apart, each with what sounds at its time.
  const at = chords.flatMap((c, i) => (heard[i] && known[names.indexOf(c)] ? [{ c: names.indexOf(c), notes: heard[i]! }] : []));
  if (at.length < FEWEST || at.length < chords.length * 0.75 || new Set(at.map((a) => a.c)).size < 2) return NO;

  /** Every chord of the sheet against every time, the whole sheet moved to where it is most alike. */
  const table = (shift: number) => {
    const t = known.map((k) => (k ? template(k, shift) : null));
    return at.map((a) => t.map((x) => (x ? alike(a.notes, x) : -1)));
  };
  const sum = (v: number[]) => v.reduce((a, b) => a + b, 0);
  const tables = Array.from({ length: 12 }, (_, s) => table(s));
  const totals = tables.map((m) => sum(m.map((row, i) => row[at[i].c])));
  const best = totals.indexOf(Math.max(...totals));
  const m = tables[best];
  const shift = totals.every((t, s) => s === best || totals[best] - t > 0.05 * at.length) ? best : null;

  const share = names.map((_, n) => at.filter((a) => a.c === n).length / at.length);
  const any = m.map((row) => sum(row.map((v, n) => v * share[n])));
  const won = m.map((row, i) => row[at[i].c] - any[i]);
  const most = m.map((row, i) => Math.max(...row.filter((_, n) => share[n] > 0)) - any[i]);
  const lift = (from: number, to: number) => sum(won.slice(from, to)) / (sum(most.slice(from, to)) || 1);

  const whole = lift(0, at.length);
  let worst = whole;
  for (let from = 0; from === 0 || from + STRETCH <= at.length; from += STRETCH / 3) worst = Math.min(worst, lift(from, Math.min(at.length, from + STRETCH)));

  // One chord too many before here and one too few after: these few go better with what sounds when each is the chord beside it.
  const slipped = (from: number, by: number) => {
    const few = at.slice(from, from + FEW).map((a, i) => (at[from + i + by] ? m[from + i][at[from + i + by].c] - m[from + i][a.c] : NaN));
    return sum(few) > SLIP * (sum(most.slice(from, from + FEW)) || 1);
  };
  const inStep = at.every((_, from) => from + FEW > at.length || !BESIDE.some((by) => slipped(from, by)));

  // By chance: hardly any other order of the same chords does as well.
  const roll = dice(at.length);
  const total = totals[best];
  let asGood = 0;
  for (let n = 0; n < 400; n++) {
    const order = at.map((a) => a.c);
    for (let i = order.length - 1; i > 0; i--) {
      const j = Math.floor(roll() * (i + 1));
      [order[i], order[j]] = [order[j], order[i]];
    }
    if (sum(order.map((c, i) => m[i][c])) >= total) asGood++;
  }
  return { ok: whole >= WHOLE && worst >= PART && inStep && asGood <= 4, shift, whole, worst };
}
