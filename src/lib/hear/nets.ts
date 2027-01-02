/** What the networks are asked and how their answers are put together (scripts/ear/ears.py, tab.py). Who runs them is the caller's: src/lib/hear/worker.ts, with onnxruntime-web. */
import { LOW_KEYS } from './front';
import { mat, type Mat } from './num';

export type NetName = 'btc' | 'two' | 'beats_small0' | 'notes';
/** One network's answer: its outputs by name. */
export type Run = (net: NetName, x: Float32Array, dims: number[]) => Promise<Record<string, Float32Array>>;
/** Called after each piece of work; it may throw, to stop. */
export type Step = () => void;

const WINDOW = 108;
const STRIDE = 54;
/** In how many keys a song is heard: moved by so many semitones, its answer moved back. */
export const KEYS = [-2, -1, 1, 2];
export const BATCH = 16;
const SILENT = Math.log(1e-6);

const windows = (T: number) => Math.ceil(Math.max(1, T - WINDOW + STRIDE) / STRIDE);
/** How many times `hearChords` asks a network for a song of `T` frames. */
export const chordSteps = (T: number, batch = BATCH) => KEYS.length * Math.ceil(windows(T) / batch);

/** (frames, 170) how likely each of ChordMini's chords is, in the mean over the keys; windows of 108 frames, half over each other, each best in its middle. */
export async function hearChords(run: Run, net: 'btc' | 'two', spec: Mat, step: Step = () => {}, batch = BATCH): Promise<Mat> {
  const T = spec.n;
  const starts = Array.from({ length: windows(T) }, (_, i) => i * STRIDE);
  const out = mat(T, 170);
  const times = new Float64Array(T);
  const hat = (i: number) => Math.min(i + 1, WINDOW - i);
  for (const a of starts) for (let i = 0; i < WINDOW && a + i < T; i++) times[a + i] += hat(i) * KEYS.length;
  for (const s of KEYS) {
    const from = 2 * (LOW_KEYS - s);
    for (let b = 0; b < starts.length; b += batch) {
      const some = starts.slice(b, b + batch);
      const x = new Float32Array(some.length * WINDOW * 144).fill(SILENT);
      some.forEach((a, w) => {
        for (let i = 0; i < WINDOW && a + i < T; i++) x.set(spec.v.subarray((a + i) * spec.k + from, (a + i) * spec.k + from + 144), (w * WINDOW + i) * 144);
      });
      const { y } = await run(net, x, [some.length, WINDOW, 144]);
      some.forEach((a, w) => {
        for (let i = 0; i < WINDOW && a + i < T; i++) {
          const at = (w * WINDOW + i) * 170;
          let top = -Infinity;
          for (let c = 0; c < 170; c++) top = Math.max(top, y[at + c]);
          let all = 0;
          for (let c = 0; c < 170; c++) all += Math.exp(y[at + c] - top);
          const less = top + Math.log(all);
          const h = hat(i) / times[a + i];
          for (let c = 0; c < 170; c++) out.v[(a + i) * 170 + (c < 168 ? (c - 14 * s + 168) % 168 : c)] += h * (y[at + c] - less);
        }
      });
      step();
    }
  }
  return out;
}

const CHUNK = 1500;
const BORDER = 6;
const chunks = (T: number) => {
  const step = CHUNK - 2 * BORDER;
  const out: number[] = [];
  for (let a = -BORDER; a < T - BORDER; a += step) out.push(a);
  if (T > step) out[out.length - 1] = T - (CHUNK - BORDER);
  return out;
};
export const beatSteps = (T: number) => chunks(T).length;

/** (frames at 50 a second, 2): how likely a beat, and a bar's first beat, is at each moment. */
export async function hearBeats(run: Run, mel: Mat, step: Step = () => {}): Promise<Mat> {
  const T = mel.n;
  const out = mat(T, 2, -1000);
  for (const a of chunks(T).reverse()) {
    // (Where two overlap the earlier one counts.)
    const x = new Float32Array(CHUNK * 128);
    const [lo, hi] = [Math.max(a, 0), Math.min(a + CHUNK, T)];
    x.set(mel.v.subarray(lo * 128, hi * 128), (lo - a) * 128);
    const { y } = await run('beats_small0', x, [1, CHUNK, 128]);
    const [from, to] = [Math.max(a + BORDER, 0), Math.min(a + CHUNK - BORDER, T)];
    out.v.set(y.subarray((from - a) * 2, (to - a) * 2), from * 2);
    step();
  }
  return out;
}

export interface Maps {
  /** [frames at 22050 / 256, 88 from MIDI 21] */
  onset: Mat;
  /** From when on a start counts. */
  bar: number;
  by: string;
}
const [WIN, HOP, LAP] = [43844, 256, 30 * 256];
export const noteSteps = (length: number) => Math.ceil((length + LAP / 2) / (WIN - LAP));

/** What basic-pitch hears of where notes begin; what it hears of how long they sound has no use here. */
export async function hearNotes(run: Run, y: Float32Array, step: Step = () => {}): Promise<Maps> {
  let top = 0;
  for (const v of y) top = Math.max(top, Math.abs(v));
  const move = WIN - LAP;
  const n = noteSteps(y.length);
  const T = Math.floor(y.length / HOP) + 1;
  const onset: Mat = { n: T, k: 88, v: new Float32Array(T * 88) };
  let t = 0;
  for (let w = 0; w < n; w++) {
    const x = new Float32Array(WIN);
    for (let i = 0; i < WIN; i++) x[i] = (y[w * move + i - LAP / 2] ?? 0) / (top + 1e-9);
    const got = await run('notes', x, [1, WIN, 1]);
    const a = got[Object.keys(got).find((name) => name.endsWith('2'))!];
    const per = a.length / 88 - 30;
    // A window gives 142 frames and moves on by 141.27: each moment takes the first that isn't before it.
    for (; t < T; t++) {
      let i = Math.max(0, Math.ceil((t * HOP - HOP / 2 - (w * move + 15 * HOP - LAP / 2)) / HOP));
      if (i >= per && w + 1 < n) break;
      i = Math.min(i, per - 1);
      onset.v.set(a.subarray((i + 15) * 88, (i + 16) * 88), t * 88);
    }
    step();
  }
  // (From .6 on it counts about as many strikes as there are; at its makers' .5 it makes up a third to a half more.)
  return { onset, bar: 0.6, by: 'basic-pitch' };
}
