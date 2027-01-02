/**
 * From sound to what the networks are given (scripts/ear/ears.py, which has librosa 0.10.2 do it): constant-Q spectra, the tuning, the twelve notes and the
 * bass, the mel spectrum of the beats. Written anew here, no code of librosa's; held against it by scripts/ear/browser.
 */
import { count, fft, frames, hann } from './fft';
import { mat, median, percentile, type Mat } from './num';

export const SR = 22050;
export const HOP = 2048; // of the answers: 93 ms
const C1 = 32.70319566257483;
const F_SHARP_0 = 440 * 2 ** (-51 / 12);
const HANN_WIDE = 1.50018310546875; // the bandwidth of a Hann window, in bins

// ---------------------------------------------------------------- half the rate

/** A low pass for taking every other sample: flat to 0.92 of the new top, nothing above it. */
const LOW = (() => {
  const [half, beta, cut] = [190, 12.5, 0.9574];
  const bessel = (x: number) => {
    let s = 1;
    for (let k = 1, t = 1; k < 60; k++) s += t *= (x / 2 / k) ** 2;
    return s;
  };
  const h = Float64Array.from({ length: half + 1 }, (_, i) => (i ? Math.sin((Math.PI * i * cut) / 2) / (Math.PI * i) : cut / 2) * (bessel(beta * Math.sqrt(1 - (i / half) ** 2)) / bessel(beta)));
  const all = 2 * h.reduce((a, b) => a + b, 0) - h[0];
  return h.map((x) => x / all);
})();

/** The sound at half its rate, and louder by the root of two: as strong as before. By way of its spectrum, a stretch at a time. */
function halved(y: Float32Array): Float32Array {
  const n = 4096;
  const pad = LOW.length - 1;
  const step = n - 2 * pad - ((n - 2 * pad) % 2);
  const fr = new Float64Array(n);
  const fi = new Float64Array(n);
  LOW.forEach((x, i) => (fr[i] = fr[(n - i) % n] = (x * Math.SQRT2) / n));
  fft(fr, fi);
  const out = new Float32Array(Math.ceil(y.length / 2));
  const re = new Float64Array(n);
  const im = new Float64Array(n);
  // (The filter is real and the same both ways, so its spectrum is real: two stretches go through at once.)
  for (let a = 0; a < y.length; a += 2 * step) {
    for (let i = 0; i < n; i++) {
      re[i] = y[a - pad + i] ?? 0;
      im[i] = y[a + step - pad + i] ?? 0;
    }
    fft(re, im);
    for (let i = 0; i < n; i++) {
      re[i] *= fr[i];
      im[i] *= -fr[i]; // turned round, so that the same transform goes back
    }
    fft(re, im);
    for (let i = 0; i < step; i += 2) {
      const at = (a + i) / 2;
      if (at < out.length) out[at] = re[pad + i];
      if (at + step / 2 < out.length) out[at + step / 2] = -im[pad + i];
    }
  }
  return out;
}

/** A sound and its halves, each made once. */
export class Sound {
  private at: Float32Array[];
  constructor(readonly y: Float32Array) {
    this.at = [y];
  }
  halves(n: number): Float32Array {
    while (this.at.length <= n) this.at.push(halved(this.at[this.at.length - 1]));
    return this.at[n];
  }
  /** The halves go; the sound stays. */
  free(): void {
    this.at.length = 1;
  }
}

// ---------------------------------------------------------------- constant Q

/** One bin's filter as a spectrum, where it is anything. */
interface Filter {
  at: Uint16Array;
  re: Float64Array;
  im: Float64Array;
}

/** The filters of some bins at a rate, as spectra; each one's weakest hundredth is left out. */
function filters(freqs: number[], sr: number, q: number, least = 0): { n: number; of: Filter[] } {
  const lengths = freqs.map((f) => (q * sr) / f);
  const wide = 2 ** Math.ceil(Math.log2(Math.max(...lengths)));
  const n = Math.max(wide, least);
  const of = freqs.map((f, k) => {
    const from = Math.floor(-lengths[k] / 2);
    const size = Math.floor(lengths[k] / 2) - from;
    const w = hann(size);
    const total = w.reduce((a, b) => a + b, 0);
    const re = new Float64Array(n);
    const im = new Float64Array(n);
    const lead = Math.floor((wide - size) / 2);
    for (let i = 0; i < size; i++) {
      const a = ((from + i) * 2 * Math.PI * f) / sr;
      const x = ((w[i] / total) * lengths[k]) / n;
      re[lead + i] = Math.cos(a) * x;
      im[lead + i] = Math.sin(a) * x;
    }
    fft(re, im);
    const size2 = n / 2 + 1;
    const loud = Float64Array.from({ length: size2 }, (_, i) => Math.hypot(re[i], im[i]));
    const sorted = loud.slice().sort();
    const all = sorted.reduce((a, b) => a + b, 0);
    let [i, sum] = [0, sorted[0]];
    while (sum / all < 0.01) sum += sorted[++i];
    const at = Uint16Array.from([...loud.keys()].filter((j) => loud[j] >= sorted[i]));
    return { at, re: Float64Array.from(at, (j) => re[j]), im: Float64Array.from(at, (j) => im[j]) };
  });
  return { n, of };
}

const quality = (perOctave: number) => {
  const r = 2 ** (2 / perOctave);
  return (r + 1) / (r - 1);
};
const bins = (lowest: number, n: number, perOctave: number) => Array.from({ length: n }, (_, i) => lowest * 2 ** (i / perOctave));

/** How strong each of `n` bins from `lowest` on is, `perOctave` to an octave, every `hop` samples: an octave at a time, each lower one at half the rate. */
export function constantQ(s: Sound, lowest: number, n: number, perOctave: number, hop: number): Mat {
  const q = quality(perOctave);
  const freqs = bins(lowest, n, perOctave);
  const octaves = Math.ceil(n / perOctave);
  const top = freqs[n - 1] * (1 + (0.5 * HANN_WIDE) / q);
  const twos = Math.log2(hop & -hop);
  const early = Math.min(Math.max(0, Math.ceil(Math.log2(SR / 2 / top)) - 2), Math.max(0, twos - octaves + 1));
  const T = count(s.y.length, hop);
  const out: Mat = { n: T, k: n, v: new Float32Array(T * n) };
  let down = early;
  let end = n;
  for (let o = 0; o < octaves; o++) {
    const begin = Math.max(0, n - perOctave * (o + 1));
    const sr = SR / 2 ** down;
    const f = filters(freqs.slice(begin, end), sr, q);
    // (Each bin is measured against its filter's length at the first octave's rate.)
    const scale = freqs.slice(begin, end).map((x) => Math.sqrt(2 ** (down - early)) / Math.sqrt((q * SR) / 2 ** early / x));
    frames(s.halves(down), f.n, hop / 2 ** down, null, (t, re, im) => {
      if (t >= T) return;
      for (let k = 0; k < f.of.length; k++) {
        const { at, re: fr, im: fi } = f.of[k];
        let x = 0;
        let y = 0;
        for (let i = 0; i < at.length; i++) {
          const j = at[i];
          x += re[j] * fr[i] - im[j] * fi[i];
          y += re[j] * fi[i] + im[j] * fr[i];
        }
        out.v[t * n + begin + k] = Math.sqrt(x * x + y * y) * scale[k];
      }
    });
    end = begin;
    if (o + 1 < octaves && (hop / 2 ** down) % 2 === 0) down++;
  }
  return out;
}

/** The same from 36 bins an octave, every 512 samples; the high bins, whose filters are short, from one spectrum without its phases. */
function wide(s: Sound, tune: number): Mat {
  const [n, perOctave, hop] = [288, 36, 512];
  const lowest = F_SHARP_0 * 2 ** (tune / 12);
  const q = quality(perOctave);
  const freqs = bins(lowest, n, perOctave);
  const full = freqs.filter((f) => 2 ** Math.ceil(Math.log2((q * SR) / f)) >= 2 * hop).length;
  const low = constantQ(s, lowest, full, perOctave, hop);
  const f = filters(freqs.slice(full), SR, q, 2 * hop);
  const loud = f.of.map((x) => x.re.map((a, i) => Math.hypot(a, x.im[i])));
  const out: Mat = { n: low.n, k: n, v: new Float32Array(low.n * n) };
  frames(s.y, f.n, hop, hann(f.n), (t, re, im) => {
    for (let k = 0; k < full; k++) out.v[t * n + k] = low.v[t * full + k];
    for (let k = full; k < n; k++) {
      const { at } = f.of[k - full];
      const w = loud[k - full];
      let x = 0;
      for (let i = 0; i < at.length; i++) x += Math.sqrt(re[at[i]] ** 2 + im[at[i]] ** 2) * w[i];
      out.v[t * n + k] = x / Math.sqrt(f.n);
    }
  });
  return out;
}

export const LOW_KEYS = 3;
/** What ChordMini's networks are given: log |CQT|, 24 bins an octave, from three semitones under C1, frames first. */
export function spectrum(s: Sound, tune: number): Mat {
  const c = constantQ(s, C1 * 2 ** ((tune - LOW_KEYS) / 12), 144 + 4 * LOW_KEYS, 24, HOP);
  for (let i = 0; i < c.v.length; i++) c.v[i] = Math.log(c.v[i] + 1e-6);
  return c;
}

/** How far the recording is from A = 440, in semitones, −0.5 to 0.5: the mean angle of its spectrum's peaks. */
export function tuningOf(y: Float32Array): number {
  const n = 4096;
  const per = SR / n;
  const [pitch, loud]: number[][] = [[], []];
  const m = new Float64Array(n / 2 + 1);
  const from = Math.ceil(80 / per);
  const to = Math.ceil(1600 / per);
  frames(y, n, HOP, hann(n), (_, re, im) => {
    let top = 0;
    for (let i = 0; i < m.length; i++) top = Math.max(top, (m[i] = Math.fround(Math.sqrt(re[i] ** 2 + im[i] ** 2))));
    top *= 0.1;
    for (let i = from; i < to; i++) {
      // (What is under a tenth of the window's loudest counts as nothing, on either side as well.)
      const [a, b, c] = [m[i - 1] > top ? m[i - 1] : 0, m[i], m[i + 1] > top ? m[i + 1] : 0];
      if (!(b > top && b > a && b >= c)) continue;
      const slope = (m[i + 1] - m[i - 1]) / 2;
      const bend = m[i + 1] + m[i - 1] - 2 * b;
      const off = Math.abs(slope) >= Math.abs(bend) ? 0 : -slope / bend;
      pitch.push((i + off) * per);
      loud.push(b + 0.5 * slope * off);
    }
  });
  if (!loud.length) return 0;
  const mid = median(loud.filter((x) => x > 0));
  let [x, z] = [0, 0];
  loud.forEach((l, i) => {
    if (l <= mid) return;
    const a = 2 * Math.PI * 12 * Math.log2(pitch[i] / 440);
    x += Math.sqrt(l) * Math.cos(a);
    z += Math.sqrt(l) * Math.sin(a);
  });
  return Math.atan2(z, x) / (2 * Math.PI);
}

/** (frames at HOP, 12): the twelve notes, each only from its middle bin and the two beside it. */
export function chromaOf(s: Sound, tune: number): Mat {
  const w = wide(s, tune);
  const top = percentile(w.v, 99) + 1e-9;
  const c = mat(w.n, 12);
  const x = new Float64Array(w.k);
  for (let t = 0; t < w.n; t++) {
    for (let i = 0; i < w.k; i++) x[i] = Math.log1p((20 * w.v[t * w.k + i]) / top);
    // What stands out of the 25 bins around it; seven octaves of it.
    for (let i = 0; i < 252; i++) {
      let around = 0;
      for (let j = Math.max(0, i - 12); j <= Math.min(251, i + 12); j++) around += x[j];
      const out = Math.max(x[i] - around / 25, 0);
      // (A note's bins: one under, itself, one over. The first is F sharp.)
      const at = i + 1;
      if (at < 252) c.v[t * 12 + ((Math.floor(at / 3) + 6) % 12)] += out * (at % 3 === 1 ? 1 : 0.5);
    }
  }
  const m = Math.floor((c.n + 3) / 4);
  const out = mat(m, 12);
  for (let t = 0; t < m; t++) for (let i = 0; i < 4; i++) for (let k = 0; k < 12; k++) out.v[t * 12 + k] += c.v[Math.min(Math.max(4 * t + i - 2, 0), c.n - 1) * 12 + k] / 4;
  return out;
}

/** (frames at HOP, 12) how strongly each note is the bass's fundamental, C to B. */
export function bassOf(s: Sound, tune: number): Mat {
  const c = constantQ(s, C1 * 2 ** ((tune - 5) / 12), 60, 12, HOP);
  const out = mat(c.n, 12);
  const x = new Float64Array(60);
  for (let t = 0; t < c.n; t++) {
    for (let i = 0; i < 60; i++) x[i] = Math.sqrt(c.v[t * 60 + i]);
    for (let i = 0; i < 36; i++) {
      // A string's note and what rings above it; an octave too high, something sounds under it.
      const v = x[i] + 0.8 * x[i + 12] + 0.6 * (x[i + 19] ?? 0) + 0.5 * (x[i + 24] ?? 0) - 0.5 * (x[i - 12] ?? 0);
      const k = t * 12 + ((i + 7) % 12);
      out.v[k] = Math.max(out.v[k], v);
    }
  }
  return out;
}

/** How loud it is, every 512 samples. */
export function loudness(y: Float32Array): Float32Array {
  const [size, hop] = [2048, 512];
  return Float32Array.from({ length: count(y.length, hop) }, (_, t) => {
    let s = 0;
    for (let i = Math.max(0, t * hop - size / 2), to = Math.min(y.length, t * hop + size / 2); i < to; i++) s += y[i] * y[i];
    return Math.sqrt(s / size);
  });
}

/** The spectrum Beat This! was trained on: 50 frames a second, 128 mel bands from 30 to 11,000 Hz. */
export function logMel(y: Float32Array): Mat {
  const [n, hop, bands] = [1024, 441, 128];
  const step = 200 / 3;
  const bend = 1000 / step;
  const log = Math.log(6.4) / 27;
  const toMel = (f: number) => (f >= 1000 ? bend + Math.log(f / 1000) / log : f / step);
  const toHz = (m: number) => (m >= bend ? 1000 * Math.exp(log * (m - bend)) : m * step);
  const [lo, hi] = [toMel(30), toMel(11000)];
  const edge = Array.from({ length: bands + 2 }, (_, i) => toHz(lo + ((hi - lo) * i) / (bands + 1)));
  const band = Array.from({ length: bands }, (_, b) => {
    const w = Float64Array.from({ length: n / 2 + 1 }, (_, i) => {
      const f = (i * SR) / n;
      return Math.max(0, Math.min((f - edge[b]) / (edge[b + 1] - edge[b]), (edge[b + 2] - f) / (edge[b + 2] - edge[b + 1])));
    });
    const from = w.findIndex((x) => x > 0);
    return { from, w: w.slice(Math.max(from, 0), w.length - [...w].reverse().findIndex((x) => x > 0)) };
  });
  const T = count(y.length, hop);
  const out: Mat = { n: T, k: bands, v: new Float32Array(T * bands) };
  frames(
    y,
    n,
    hop,
    hann(n),
    (t, re, im) => {
      for (let b = 0; b < bands; b++) {
        const { from, w } = band[b];
        let s = 0;
        if (from >= 0) for (let i = 0; i < w.length; i++) s += w[i] * Math.sqrt(re[from + i] ** 2 + im[from + i] ** 2);
        out.v[t * bands + b] = Math.log1p((1000 * s) / 32);
      }
    },
    true,
  );
  return out;
}
