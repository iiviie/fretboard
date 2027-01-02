/**
 * Whether a song's words with times go with a recording nobody separated into parts. The pipeline asks the voice part (server/pipeline/lyricsAlign.ts, scripts/words_shift.py):
 * the lines have to begin where it comes in, at one shift clearly above any other, the same in both halves of the song. A browser has no voice part. It has the middle of the
 * stereo picture, where a voice stands nearly always, and asks the same of that, with limits of its own: docs/song-pipeline.md, "The words".
 */
import { fft, hann } from './fft';
import { clip, mean } from './num';

/** Looks at the sound a second. */
const A_SECOND = 20;
const N = 2048;
/** Hz: where a voice is, and a bass and a kick aren't. */
const BAND = [200, 5000] as const;
/** What is this much under the loudest is as good as silence, dB. */
const FLOOR = 60;
/** How far the words may be off, and how far off a rival is looked for, s. */
const [REACH, RIVALS, NEAR, STEP] = [10, 40, 0.5, 0.05];
/** dB: so much louder the middle gets where the lines begin, and so much more than at any other shift. */
export const RISE = 3;
export const AHEAD = 0.8;
/** Fewer lines than this can agree by chance. */
export const LINES_ENOUGH = 12;

/** When the lines begin that can be measured: those with words, and not past the recording's end. (Times are often another cut's: with a few lines after the end, the second half of the song has too few left to say anything.) */
export const measurable = (lines: { start: number; text: string }[], seconds: number | null | undefined, scale = 1): number[] =>
  lines.filter((l) => /[\p{L}\p{N}]/u.test(l.text)).map((l) => l.start * scale).filter((t) => !seconds || t < seconds - 1);

/** How loud the middle is, dB, twenty times a second. `mid` is both sides together, `side` what they differ in (none: a sound of one channel), at `rate` a second. */
export function middleOf(mid: Float32Array, side: Float32Array | null, rate: number): Float32Array {
  const out = new Float32Array(Math.floor((mid.length / rate) * A_SECOND));
  const w = hann(N);
  const [re, im] = [new Float64Array(N), new Float64Array(N)];
  const [lo, hi] = BAND.map((f) => Math.round((f * N) / rate));
  for (let t = 0; t < out.length; t++) {
    const a = Math.round((t * rate) / A_SECOND) - N / 2;
    for (let i = 0; i < N; i++) {
      re[i] = (mid[a + i] ?? 0) * w[i];
      im[i] = (side?.[a + i] ?? 0) * w[i];
    }
    fft(re, im);
    let sum = 0;
    for (let k = lo; k < hi; k++) {
      // (Two real sounds in one transform: they come apart by symmetry.)
      const m = N - k;
      const both = Math.hypot(re[k] + re[m], im[k] - im[m]) / 2;
      const only = Math.hypot(im[k] + im[m], re[m] - re[k]) / 2;
      sum += Math.max(both - only, 0) ** 2;
    }
    out[t] = sum;
  }
  const top = out.reduce((a, b) => Math.max(a, b), 1e-12);
  return out.map((x) => 10 * Math.log10(Math.max(x / top, 10 ** (-FLOOR / 10))));
}

export interface Moved {
  /** Seconds the lines have to be moved by. */
  shift: number;
  /** dB it gets louder there, on average; the most at any other shift; and the best shift of each half of the lines. */
  rise: number;
  next: number;
  halves: [number, number];
}

/** Where lines that begin at `starts` go best with what `middle` says; null with too few of them in it. */
export function movedTo(middle: Float32Array, starts: number[]): Moved | null {
  const n = middle.length;
  const total = new Float64Array(n + 1);
  for (let i = 0; i < n; i++) total[i + 1] = total[i] + middle[i];
  const half = A_SECOND / 2;
  /** How much louder the half second after they begin is than the one before. */
  const rise = (of: number[], by: number): number => {
    const ks = of.map((t) => Math.round((t + by) * A_SECOND)).filter((k) => k >= half && k <= n - half);
    return ks.length < Math.max(3, 0.7 * of.length) ? -Infinity : mean(ks.map((k) => (total[k + half] - 2 * total[k] + total[k - half]) / half));
  };
  const shifts = (reach: number) => Array.from({ length: Math.round((2 * reach) / STEP) + 1 }, (_, i) => Math.round((i * STEP - reach) * 100) / 100);
  const best = (of: number[]) =>
    shifts(REACH).reduce<[number, number]>((a, by) => {
      const r = rise(of, by);
      return r > a[1] ? [by, r] : a;
    }, [0, -Infinity]);
  const [shift, most] = best(starts);
  if (!Number.isFinite(most)) return null;
  const next = Math.max(...shifts(RIVALS).filter((by) => Math.abs(by - shift) > NEAR).map((by) => rise(starts, by)));
  const mid = starts.length >> 1;
  return { shift, rise: most, next, halves: [best(starts.slice(0, mid))[0], best(starts.slice(mid))[0]] };
}

/** The seconds to move the lines by, where that is sure enough; else null, and nobody says when they are sung. */
export function surely(m: Moved | null, lines: number): number | null {
  return m && lines >= LINES_ENOUGH && m.rise >= RISE && m.rise - m.next >= AHEAD && m.halves.every((h) => Math.abs(h - m.shift) <= NEAR) ? m.shift : null;
}

/** As it is kept: a byte for each look. */
export const packed = (middle: Float32Array): Uint8Array => Uint8Array.from(middle, (x) => clip(Math.round(-x * 4), 0, 255));
export const unpacked = (kept: Uint8Array): Float32Array => Float32Array.from(kept, (x) => -x / 4);
