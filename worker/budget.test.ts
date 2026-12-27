import { describe, expect, it } from 'vitest';
import { add, idleUse, INCLUDED, jobUse, leastCpu, monthOf, NONE, perSecond, PRICE, secondsLeft, usdBeyond, usdFull, useOf } from './budget';

const size = { vcpu: 4, memGb: 8, diskGb: 10 };

describe('what a month costs', () => {
  it('is nothing within the plan, then each part at its price', () => {
    expect(usdBeyond(NONE)).toBe(0);
    expect(usdBeyond(INCLUDED)).toBe(0);
    expect(usdBeyond({ ...INCLUDED, cpuSec: INCLUDED.cpuSec + 100_000 })).toBeCloseTo(2, 6);
    expect(usdBeyond({ ...INCLUDED, gbSec: INCLUDED.gbSec + 1_000_000 })).toBeCloseTo(2.5, 6);
    // Unused memory never pays for CPU.
    expect(usdBeyond({ cpuSec: INCLUDED.cpuSec + 50_000, gbSec: 0, diskGbSec: 0 })).toBeCloseTo(1, 6);
  });
  it('knows the plan’s amounts and prices', () => {
    expect(INCLUDED).toEqual({ cpuSec: 22_500, gbSec: 90_000, diskGbSec: 720_000 });
    expect(PRICE).toEqual({ cpuSec: 0.00002, gbSec: 0.0000025, diskGbSec: 0.00000007 });
  });
  it('is billed by the calendar month, UTC', () => {
    expect(monthOf(Date.UTC(2026, 11, 31, 23, 59, 59))).toBe('2026-12');
    expect(monthOf(Date.UTC(2027, 0, 1))).toBe('2027-01');
  });
});

describe('what a video cost', () => {
  it('is the Worker’s own time and the reader’s CPU, within what was possible', () => {
    expect(jobUse(size, 60, 150)).toEqual({ cpuSec: 150, gbSec: 480, diskGbSec: 600 });
    expect(jobUse(size, 60, 1e9).cpuSec).toBe(240);
  });
  it('counts every core busy when the reader doesn’t say', () => {
    for (const no of [undefined, null, 'x', NaN, 0, -5, Infinity]) expect(jobUse(size, 60, no).cpuSec).toBe(240);
  });
  it('never counts less than a quarter of the cores: whoever reports that isn’t reading videos', () => {
    expect(leastCpu(size, 60)).toBe(60);
    expect(jobUse(size, 60, 0.001).cpuSec).toBe(60);
    expect(jobUse(size, 60, 60.5).cpuSec).toBe(60.5);
    expect(leastCpu(size, -5)).toBe(0);
  });
  it('never goes below nothing (a clock that went back)', () => {
    expect(jobUse(size, -3, 10)).toEqual(NONE);
    expect(useOf(size, 10, -1).cpuSec).toBe(0);
  });
});

describe('a container’s time without a video', () => {
  it('is memory and disk, and a little CPU, while it is starting and waiting', () => {
    expect(idleUse(size, 100, 70, false)).toEqual({ cpuSec: 10, gbSec: 240, diskGbSec: 300 });
    expect(idleUse(size, 70, 70, false)).toEqual(NONE);
    expect(idleUse(size, 60, 70, false)).toEqual(NONE);
  });
  it('is every core busy when a video was left unfinished, or when it is too long to be waiting', () => {
    expect(idleUse(size, 30, 0, true).cpuSec).toBe(120);
    expect(idleUse(size, 300, 0, false).cpuSec).toBe(1200);
  });
});

describe('what a second of video costs', () => {
  it('is a guess at first, and the measured price once there is enough of it', () => {
    expect(perSecond({ ...NONE, seconds: 0 }, size)).toEqual({ cpuSec: 8, gbSec: 24, diskGbSec: 30 });
    const half = perSecond({ cpuSec: 600, gbSec: 1200, diskGbSec: 1500, seconds: 300 }, size);
    expect(half.cpuSec).toBeCloseTo(5, 6);
    const many = perSecond({ cpuSec: 2 * 30_000, gbSec: 0, diskGbSec: 0, seconds: 30_000 }, size);
    expect(many.cpuSec).toBeGreaterThan(2);
    expect(many.cpuSec).toBeLessThan(2.1);
  });
});

describe('how much more fits in the month', () => {
  const each = { cpuSec: 5, gbSec: 10, diskGbSec: 10 };
  it('is exactly where the cost reaches the budget', () => {
    for (const used of [NONE, { cpuSec: 20_000, gbSec: 200_000, diskGbSec: 5 }, { cpuSec: 200_000, gbSec: 0, diskGbSec: 900_000 }])
      for (const budget of [4, 5, 40]) {
        const s = secondsLeft(used, each, budget);
        expect(s).toBeGreaterThan(0);
        expect(usdBeyond(add(used, each, s))).toBeLessThanOrEqual(budget);
        expect(usdBeyond(add(used, each, s + 2))).toBeGreaterThan(budget);
      }
  });
  it('is only what the plan includes with a budget of nothing', () => {
    expect(secondsLeft(NONE, each, 0)).toBe(INCLUDED.cpuSec / each.cpuSec);
  });
  it('is nothing once the budget is spent, or passed', () => {
    const spent = { ...NONE, cpuSec: INCLUDED.cpuSec + 5 / PRICE.cpuSec };
    expect(secondsLeft(spent, each, 5)).toBe(0);
    expect(secondsLeft({ ...spent, cpuSec: spent.cpuSec * 2 }, each, 5)).toBe(0);
  });
  it('has an end even when reading looks free', () => {
    expect(secondsLeft(NONE, NONE, 5)).toBe(1e9);
  });
  it('pays for more than a thousand short videos a month, if a second of video takes 3 vCPU-seconds', () => {
    const s = secondsLeft(NONE, { cpuSec: 3, gbSec: 8, diskGbSec: 10 }, 5);
    expect(s / 40).toBeGreaterThan(1000);
  });
  it('full price of one video', () => {
    expect(usdFull({ cpuSec: 100, gbSec: 1000, diskGbSec: 0 })).toBeCloseTo(0.0045, 8);
  });
});
