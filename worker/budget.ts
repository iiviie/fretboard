/**
 * What reading videos costs, and when to stop. Cloudflare has no hard spending limit for Containers,
 * so the app keeps its own: everything here is plain arithmetic on numbers from D1 (worker/videoLimits.ts).
 *
 * Prices and what Workers Paid includes each month: developers.cloudflare.com/containers/platform/pricing
 * as it stood on 7 December 2026. CPU is billed as it is used; memory and disk for all the time a
 * container runs, used or not.
 */
export interface Use {
  /** vCPU-seconds. */
  cpuSec: number;
  /** GiB-seconds of memory. */
  gbSec: number;
  /** GB-seconds of disk. */
  diskGbSec: number;
}

/** A container's size (worker/reader.ts starts it with this one). */
export interface Size {
  vcpu: number;
  memGb: number;
  diskGb: number;
}

export const PRICE: Use = { cpuSec: 0.00002, gbSec: 0.0000025, diskGbSec: 0.00000007 };
export const INCLUDED: Use = { cpuSec: 375 * 60, gbSec: 25 * 3600, diskGbSec: 200 * 3600 };

const PARTS = ['cpuSec', 'gbSec', 'diskGbSec'] as const;

export const NONE: Use = { cpuSec: 0, gbSec: 0, diskGbSec: 0 };

export const add = (a: Use, b: Use, times = 1): Use => ({ cpuSec: a.cpuSec + b.cpuSec * times, gbSec: a.gbSec + b.gbSec * times, diskGbSec: a.diskGbSec + b.diskGbSec * times });

/** Dollars this month's use costs beyond what the plan includes. */
export const usdBeyond = (u: Use): number => PARTS.reduce((sum, k) => sum + Math.max(0, u[k] - INCLUDED[k]) * PRICE[k], 0);

/** Dollars this much would cost with nothing included: what one video is worth. */
export const usdFull = (u: Use): number => PARTS.reduce((sum, k) => sum + u[k] * PRICE[k], 0);

/** The month a moment is billed in: '2026-12' (UTC). */
export const monthOf = (ms: number): string => new Date(ms).toISOString().slice(0, 7);

/** What a container of this size used in `wallSec`, with `cpuSec` of work done in it. */
export function useOf(size: Size, wallSec: number, cpuSec: number): Use {
  const wall = Math.max(0, wallSec);
  // More than every core working all the time can't have been billed.
  return { cpuSec: Math.min(Math.max(0, cpuSec), wall * size.vcpu), gbSec: wall * size.memGb, diskGbSec: wall * size.diskGb };
}

/** Reading a video keeps at least this part of a container's cores busy; the guess below has two thirds. To be set again from what the real image reports. */
const CPU_LEAST = 0.25;

/** The least CPU a video that took this long is charged: a report under it is wrong, or from a reader that isn't ours any more. */
export const leastCpu = (size: Size, wallSec: number): number => Math.max(0, wallSec) * size.vcpu * CPU_LEAST;

/**
 * What a video that was read cost. The time is the Worker's own (claim to finish), so a wrong report
 * can't make a month look free, or full. CPU is the reader's word, within what is possible and what is
 * likely; no word counts as every core busy.
 */
export function jobUse(size: Size, wallSec: number, reportedCpuSec: unknown): Use {
  const cpu = typeof reportedCpuSec === 'number' && Number.isFinite(reportedCpuSec) && reportedCpuSec > 0 ? reportedCpuSec : wallSec * size.vcpu;
  return useOf(size, wallSec, Math.max(cpu, leastCpu(size, wallSec)));
}

/** Work a container does before and between videos: starting, loading, asking for the next one. */
const IDLE_CPU_SEC = 10;
/** More unexplained time than this is not waiting: something ran and was never reported. */
const IDLE_MAX_SEC = 60;

/**
 * The part of a container's run no finished video accounts for. A minute of it is starting up and
 * waiting for work; anything longer, or a video left unfinished, counts as every core busy.
 */
export function idleUse(size: Size, runSec: number, videosSec: number, leftOne: boolean): Use {
  const rest = Math.max(0, runSec - videosSec);
  return useOf(size, rest, leftOne || rest > IDLE_MAX_SEC ? rest * size.vcpu : IDLE_CPU_SEC);
}

/** What the last videos cost together, and how long they were. */
export interface Recent extends Use {
  seconds: number;
}

/** Before anything is known: 8 vCPU-seconds and 3 seconds of a container for each second of video. */
const GUESS_CPU = 8;
const GUESS_WALL = 3;
/** The guess counts as this many seconds of video among the measured ones, so a few odd videos don't set the price. */
const GUESS_WEIGHT = 300;

/** What reading one second of video costs, going by the last ones. Long videos cost more than short ones, so it is per second. */
export function perSecond(recent: Recent, size: Size): Use {
  const guess = useOf({ ...size, vcpu: Infinity }, GUESS_WALL, GUESS_CPU);
  const all = add(recent, guess, GUESS_WEIGHT);
  const s = recent.seconds + GUESS_WEIGHT;
  return { cpuSec: all.cpuSec / s, gbSec: all.gbSec / s, diskGbSec: all.diskGbSec / s };
}

/**
 * How many more seconds of video this month's budget pays for, everything still waiting included.
 * The cost only ever grows with the seconds, so halving the range finds where it passes the budget.
 */
export function secondsLeft(used: Use, each: Use, budgetUsd: number): number {
  const over = (s: number) => usdBeyond(add(used, each, s)) > budgetUsd;
  if (over(0)) return 0;
  let hi = 1;
  while (!over(hi)) {
    hi *= 2;
    if (hi > 1e9) return 1e9;
  }
  let lo = 0;
  while (hi - lo > 0.5) {
    const mid = (lo + hi) / 2;
    if (over(mid)) hi = mid;
    else lo = mid;
  }
  return Math.floor(lo);
}
