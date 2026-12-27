/** One start, one job: how it ends, and what the queue is told each time. */
import { spawn } from 'node:child_process';
import { EventEmitter } from 'node:events';
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { ClaimedJob, RunnerClient } from './client';
import type { JobNow, Outcome } from './runner';

const dir = mkdtempSync(join(tmpdir(), 'box-'));
let B: typeof import('./box');
let C: typeof import('./client');
beforeAll(async () => {
  process.env.FRETBOARD_JOBS = join(dir, 'jobs');
  process.env.FRETBOARD_DEMUCS_LOCK = join(dir, 'split.lock');
  [B, C] = await Promise.all([import('./box'), import('./client')]);
});
afterAll(() => {
  delete process.env.FRETBOARD_JOBS;
  delete process.env.FRETBOARD_DEMUCS_LOCK;
  rmSync(dir, { recursive: true, force: true });
});

const claimed: ClaimedJob = { id: '0123456789abcdef', kind: 'request', target: 'a-b', artist: 'A', title: 'B', request: { refresh: [] }, view: {}, attempts: 1 } as ClaimedJob;

function start(work: (own: RunnerClient, now: JobNow) => Promise<Outcome>, o: { job?: ClaimedJob | null; refuse?: number; old?: boolean; limits?: { minutes: number | null; memoryMb: number | null }; finishMs?: number } = {}) {
  const told: [string, ...unknown[]][] = [];
  const signals = new EventEmitter();
  let closed = false;
  let claims = 0;
  const say = (fn: string) => async (_j: unknown, ...a: unknown[]) => {
    told.push([fn, ...a]);
    if (o.refuse) throw new C.RunnerApiError(o.refuse, 'no');
  };
  const client = {
    checkVersion: async () => {
      if (o.old) throw new C.RunnerApiError(426, 'the site runs an older version than this runner');
    },
    claim: async () => {
      claims++;
      return o.job === undefined ? claimed : o.job;
    },
    release: say('release'),
    finish: say('finish'),
    another: () => ({ close: () => (closed = true) }),
  } as unknown as RunnerClient;
  const lines: string[] = [];
  const code = B.oneJob(client, (l) => lines.push(l), { limits: o.limits ?? { minutes: null, memoryMb: null }, signals: signals as never, finishMs: o.finishMs, work: (own, _j, _l, now) => work(own, now) });
  return { code, told, claims: () => claims, lines, signals, closed: () => closed };
}
const never = () => new Promise<Outcome>(() => {});
const soon = () => new Promise((ok) => setTimeout(ok, 20));

describe('one start, one job', () => {
  it('a job that ended, done or failed, is a finished start; the other ends have their own codes', async () => {
    expect(await start(async () => 'done').code).toBe(0);
    expect(await start(async () => 'failed').code).toBe(0);
    expect(await start(async () => 'outage').code).toBe(1);
    expect(await start(async () => 'lost').code).toBe(6);
    expect(await start(never, { job: null }).code).toBe(3);
  });

  it('a site older than this runner: said so, and nothing is claimed', async () => {
    const s = start(never, { old: true });
    expect(await s.code).toBe(1);
    expect(s.claims()).toBe(0);
    expect(s.lines.join()).toMatch(/older version than this runner/);
  });

  it('told to stop: the work is cut off from the queue, and the job given back', async () => {
    const s = start(never);
    await soon();
    s.signals.emit('SIGTERM');
    s.signals.emit('SIGTERM');
    expect(await s.code).toBe(4);
    expect(s.closed()).toBe(true);
    expect(s.told.map((t) => t[0])).toEqual(['release']);
    expect(s.signals.listenerCount('SIGTERM')).toBe(0);
  });

  it('told to stop when the song is already online: it only finishes', async () => {
    const s = start(async (_own, now) => {
      now.online = true;
      await new Promise((ok) => setTimeout(ok, 60));
      return 'done';
    });
    await soon();
    s.signals.emit('SIGTERM');
    expect(await s.code).toBe(0);
    expect(s.told).toEqual([]);
    expect(s.closed()).toBe(false);
  });

  it('told to stop, or over its time, while its result goes up: that is finished first, within a bound', async () => {
    const goesUp = (ms: number) => async (_own: RunnerClient, now: JobNow) => {
      now.stage = 'publish';
      await new Promise((ok) => setTimeout(ok, ms));
      return 'done' as const;
    };
    const s = start(goesUp(80));
    await soon();
    s.signals.emit('SIGTERM');
    expect(await s.code).toBe(0);
    expect([s.told, s.closed()]).toEqual([[], false]);
    const late = start(goesUp(80), { limits: { minutes: 0.0005, memoryMb: null } });
    expect(await late.code).toBe(0);
    expect(late.told).toEqual([]);
    const stuck = start(goesUp(60_000), { finishMs: 50 });
    await soon();
    stuck.signals.emit('SIGTERM');
    expect(await stuck.code).toBe(4);
    expect([stuck.told.map((t) => t[0]), stuck.closed()]).toEqual([['release'], true]);
  });

  it('told to stop while it splits: the separator is stopped with the worker that started it', async () => {
    const { localJobs } = await import('./publish');
    const { newJob } = await import('../songs/jobs');
    const lock = process.env.FRETBOARD_DEMUCS_LOCK!;
    // As in a request: a worker, a process of its own under it that holds the lock, and the separator in a group of its own.
    const owner = `const p = require('child_process').spawn('sleep', ['60'], { detached: true, stdio: 'ignore' }); require('fs').writeFileSync(${JSON.stringify(lock)}, JSON.stringify({ pid: process.pid, child: p.pid, at: Date.now() })); setInterval(() => {}, 1000)`;
    const worker = spawn(process.execPath, ['-e', `require('child_process').spawn(process.execPath, ['-e', ${JSON.stringify(owner)}], { stdio: 'ignore' }); setInterval(() => {}, 1000)`], { detached: true, stdio: 'ignore' });
    while (!existsSync(lock)) await soon();
    await soon();
    const separator = (JSON.parse(readFileSync(lock, 'utf8')) as { child: number }).child;
    localJobs().write({ ...newJob('request', { id: 'a-b', artist: 'A', title: 'B' }, { refresh: [] }, 1, claimed.id), state: 'running', pid: worker.pid });
    await B.stopWork(claimed);
    await soon();
    rmSync(lock);
    expect(() => process.kill(separator, 0)).toThrow();
  });

  it('told to stop when another runner already has the job: nothing to give back', async () => {
    const s = start(never, { refuse: 409 });
    await soon();
    s.signals.emit('SIGINT');
    expect(await s.code).toBe(6);
  });

  it('the time limit fails the job in plain words, so it isn’t tried twice more', async () => {
    const s = start(never, { limits: { minutes: 0.001, memoryMb: null } });
    expect(await s.code).toBe(5);
    expect(s.closed()).toBe(true);
    expect(s.told).toEqual([['finish', 'failed', expect.objectContaining({ state: 'failed', error: B.TOO_LONG(0.001) })]]);
  });

  it('limits are read strictly: a typo is not "no limit"', () => {
    expect(B.limitsFrom({})).toEqual({ minutes: null, memoryMb: null });
    expect(B.limitsFrom({ FRETBOARD_JOB_MINUTES: '90', FRETBOARD_JOB_MEMORY_MB: '3500' })).toEqual({ minutes: 90, memoryMb: 3500 });
    // In the container: stopped here, with words, before the system stops something without any.
    expect(B.limitsFrom({ FRETBOARD_PRIVATE: 'x.node' }, () => 4000)).toEqual({ minutes: null, memoryMb: 3680 });
    for (const v of ['0', '-1', 'ninety']) expect(() => B.limitsFrom({ FRETBOARD_JOB_MINUTES: v })).toThrow(/above 0/);
  });
});
