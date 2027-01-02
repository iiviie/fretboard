/** Fourier transforms of a power of two, and the spectrum of a sound a window at a time. */

interface Plan {
  cos: Float64Array;
  sin: Float64Array;
  turn: Uint32Array;
}
const plans = new Map<number, Plan>();

function plan(n: number): Plan {
  let p = plans.get(n);
  if (p) return p;
  const cos = new Float64Array(n / 2);
  const sin = new Float64Array(n / 2);
  for (let i = 0; i < n / 2; i++) {
    cos[i] = Math.cos((2 * Math.PI * i) / n);
    sin[i] = -Math.sin((2 * Math.PI * i) / n);
  }
  const turn = new Uint32Array(n);
  for (let i = 1, j = 0; i < n; i++) {
    let bit = n >> 1;
    for (; j & bit; bit >>= 1) j ^= bit;
    j ^= bit;
    turn[i] = j;
  }
  plans.set(n, (p = { cos, sin, turn }));
  return p;
}

/** In place. */
export function fft(re: Float64Array, im: Float64Array): void {
  const n = re.length;
  const { cos, sin, turn } = plan(n);
  for (let i = 0; i < n; i++) {
    const j = turn[i];
    if (j > i) {
      const [a, b] = [re[i], im[i]];
      re[i] = re[j];
      im[i] = im[j];
      re[j] = a;
      im[j] = b;
    }
  }
  for (let len = 2; len <= n; len <<= 1) {
    const h = len >> 1;
    const step = n / len;
    for (let i = 0; i < n; i += len) {
      for (let j = 0, k = 0; j < h; j++, k += step) {
        const a = i + j;
        const b = a + h;
        const x = re[b] * cos[k] - im[b] * sin[k];
        const y = re[b] * sin[k] + im[b] * cos[k];
        re[b] = re[a] - x;
        im[b] = im[a] - y;
        re[a] += x;
        im[a] += y;
      }
    }
  }
}

export const hann = (n: number) => Float64Array.from({ length: n }, (_, i) => 0.5 - 0.5 * Math.cos((2 * Math.PI * i) / n));

/** How many windows `frames` gives of a sound. */
export const count = (length: number, hop: number) => 1 + Math.floor(length / hop);

/**
 * The spectrum of each window of `n` samples, `hop` apart, the first around the first sample: `take(frame, real, imaginary)`, n / 2 + 1 numbers each, which are
 * written over afterwards. Beyond the sound's ends there is silence, or the sound mirrored.
 */
export function frames(y: Float32Array, n: number, hop: number, window: Float64Array | null, take: (t: number, re: Float64Array, im: Float64Array) => void, mirror = false): void {
  const h = n / 2;
  // (Two windows at once, one as the real part and one as the imaginary.)
  const re = new Float64Array(n);
  const im = new Float64Array(n);
  const [ar, ai, br, bi] = [0, 0, 0, 0].map(() => new Float64Array(h + 1));
  const T = count(y.length, hop);
  const last = y.length - 1;
  const fill = (to: Float64Array, t: number) => {
    const a = t * hop - h;
    for (let i = 0; i < n; i++) {
      const at = a + i;
      const x = at >= 0 && at <= last ? y[at] : mirror ? (y[at < 0 ? -at : 2 * last - at] ?? 0) : 0;
      to[i] = window ? x * window[i] : x;
    }
  };
  for (let t = 0; t < T; t += 2) {
    fill(re, t);
    if (t + 1 < T) fill(im, t + 1);
    else im.fill(0);
    fft(re, im);
    for (let k = 0; k <= h; k++) {
      const m = (n - k) % n;
      ar[k] = (re[k] + re[m]) / 2;
      ai[k] = (im[k] - im[m]) / 2;
      br[k] = (im[k] + im[m]) / 2;
      bi[k] = (re[m] - re[k]) / 2;
    }
    take(t, ar, ai);
    if (t + 1 < T) take(t + 1, br, bi);
  }
}
