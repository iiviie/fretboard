import { describe, expect, it } from 'vitest';
import { judgeTake, MOST_SEC, plainRate } from './roomTake';

const RATE = 8000;
/** Seconds of a tone this loud, one piece after the other. */
const sound = (...parts: [number, number][]) => Float32Array.from(parts.flatMap(([sec, loud]) => Array.from({ length: sec * RATE }, (_, i) => loud * Math.sin(i * 0.3))));

describe('a song played in the room', () => {
  it('loses the quiet before and after it, and nothing in between', () => {
    const t = judgeTake(sound([10, 0.0005], [40, 0.3], [5, 0.0005], [30, 0.3], [20, 0.0005]), RATE);
    expect(t.ok && t.samples.length / RATE).toBeCloseTo(76, 0);
  });
  it('is made louder when it is quiet, and never softer', () => {
    const peak = (x: Float32Array) => x.reduce((m, v) => Math.max(m, Math.abs(v)), 0);
    const quiet = judgeTake(sound([70, 0.05]), RATE);
    const loud = judgeTake(sound([70, 0.95]), RATE);
    expect(quiet.ok && peak(quiet.samples)).toBeCloseTo(0.9, 2);
    expect(loud.ok && peak(loud.samples)).toBeCloseTo(0.95, 2);
  });
  it('fits into one upload at whatever rate the sound card gives', () => {
    for (const rate of [44_100, 48_000, 88_200, 96_000, 192_000]) {
      const r = plainRate(new Float32Array(rate), rate);
      expect(r.samples.length, String(rate)).toBe(r.rate);
      expect(2 * r.rate * MOST_SEC).toBeLessThanOrEqual(60 * 1024 * 1024);
      expect(r.rate).toBeGreaterThanOrEqual(44_100);
    }
    expect([...plainRate(Float32Array.from([1, 0, 0.5, 0.5]), 96_000).samples]).toEqual([0.5, 0.5]);
  });
  it('is refused in words when it is too short, silent or crackles', () => {
    const why = (x: Float32Array) => { const t = judgeTake(x, RATE); return t.ok ? '' : t.why; };
    expect(why(sound([30, 0.3]))).toMatch(/under a minute/);
    expect(why(sound([10, 0.3], [70, 0.0001]))).toMatch(/nothing was heard/);
    expect(why(sound([70, 0.001]))).toMatch(/nothing was heard/);
    expect(why(sound([40, 0.0005], [50, 0.3]))).toMatch(/under a minute of it/);
    expect(why(sound([70, 3]).map((v) => Math.max(-1, Math.min(1, v))))).toMatch(/crackles/);
    expect(why(new Float32Array())).toMatch(/under a minute/);
  });
});
