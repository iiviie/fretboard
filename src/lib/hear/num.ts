/** Numpy's small change, as src/lib/hear needs it: what rounds, sorts or breaks a tie does it the way the Python listener's does, so that both tell the same song. */

/** A table of numbers, row by row. */
export interface Mat {
  n: number;
  k: number;
  v: Float32Array | Float64Array;
}

export const mat = (n: number, k: number, fill = 0): Mat => ({ n, k, v: fill ? new Float64Array(n * k).fill(fill) : new Float64Array(n * k) });
export const mod = (a: number, b: number) => ((a % b) + b) % b;
export const clip = (x: number, lo: number, hi: number) => (x < lo ? lo : x > hi ? hi : x);
export const sum = (a: ArrayLike<number>) => {
  let s = 0;
  for (let i = 0; i < a.length; i++) s += a[i];
  return s;
};
export const mean = (a: ArrayLike<number>) => sum(a) / a.length;
export const diff = (a: ArrayLike<number>) => Array.from({ length: Math.max(0, a.length - 1) }, (_, i) => a[i + 1] - a[i]);

/** The first of the largest. */
export function argmax(a: ArrayLike<number>): number {
  let at = 0;
  for (let i = 1; i < a.length; i++) if (a[i] > a[at]) at = i;
  return at;
}

/** To the nearest whole number, and from the middle to the even one. */
export function even(x: number): number {
  const f = Math.floor(x);
  const r = x - f;
  return r > 0.5 || (r === 0.5 && f % 2 !== 0) ? f + 1 : f;
}

/** Python's round(x, digits): by the number's exact value, which toFixed goes by too, but for the exact middle. */
export function round(x: number, digits: number): number {
  const twice = x * 2 ** (digits + 1);
  if (Number.isInteger(twice) && twice % 2 !== 0 && Number.isInteger(x * 10 ** digits * 2)) return even(x * 10 ** digits) / 10 ** digits;
  return Number(x.toFixed(digits)) || 0;
}

export function median(a: ArrayLike<number>): number {
  const s = Float64Array.from(a).sort();
  const m = s.length >> 1;
  return !s.length ? NaN : s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
}

export function percentile(a: ArrayLike<number>, q: number): number {
  const s = Float64Array.from(a).sort();
  const at = (s.length - 1) * (q / 100);
  const i = Math.floor(at);
  const t = at - i;
  const [lo, hi] = [s[i], s[Math.min(i + 1, s.length - 1)]];
  return t >= 0.5 ? hi - (hi - lo) * (1 - t) : lo + (hi - lo) * t;
}

/** Steps of the same value: [first, after the last, value]. */
export function stretches(p: ArrayLike<number>): [number, number, number][] {
  const out: [number, number, number][] = [];
  for (let i = 0, a = 0; i < p.length; i++) {
    if (i + 1 < p.length && p[i + 1] === p[i]) continue;
    out.push([a, i + 1, p[a]]);
    a = i + 1;
  }
  return out;
}

const bits = new DataView(new ArrayBuffer(4));
/** A number as a half-precision one holds it: the Python keeps what it heard that way, and two that are alike there are alike here. */
export function half(x: number): number {
  const a = Math.abs(x);
  if (!(a > 0)) return x;
  bits.setFloat32(0, a);
  const e = Math.max((bits.getUint32(0) >>> 23) - 127, -14);
  const step = 2 ** (e - 10);
  const r = even(a / step) * step;
  return x < 0 ? -r : r;
}
export function halves(v: ArrayLike<number>): Float32Array {
  const out = new Float32Array(v.length);
  for (let i = 0; i < v.length; i++) out[i] = half(v[i]);
  return out;
}
