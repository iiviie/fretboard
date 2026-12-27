import { describe, expect, it } from 'vitest';
import { Meter, parseStat, treeOf, type Proc } from './meter';

const p = (pid: number, ppid: number, name: string, own: number, waited = 0, rssPages = 256): Proc => ({ pid, ppid, name, own, waited, rssPages });

describe('what a job uses', () => {
  it('reads a stat line, whatever the name holds', () => {
    const line = '42 (a (b) c) S 7 42 42 0 -1 4194560 100 0 0 0 150 50 30 20 20 0 4 0 100 1000000 512 18446744073709551615 0';
    expect(parseStat(line)).toEqual({ pid: 42, ppid: 7, name: 'a (b) c', own: 200, waited: 50, rssPages: 512 });
    expect(parseStat('garbage')).toBeNull();
    expect(parseStat('42 (x) S 7')).toBeNull();
  });

  it('counts a process and everything under it, nothing beside it', () => {
    const all = [p(1, 0, 'node', 1), p(5, 1, 'worker', 1), p(6, 5, 'ffmpeg', 1), p(9, 0, 'other', 1)];
    expect(treeOf(all, 1).map((x) => x.pid).sort()).toEqual([1, 5, 6]);
    expect(treeOf(all, 99)).toEqual([]);
  });

  it('gives each stage and program its time, keeps the highest memory, and never counts a moment twice', () => {
    let stage = 'start';
    let now: Proc[] = [p(1, 0, 'node', 100)];
    const held: number[] = [];
    const t0 = Date.now();
    const m = new Meter(() => stage, (mb) => held.push(mb), () => now, 1);
    m.look(t0);
    stage = 'stems';
    now = [p(1, 0, 'node', 110), p(2, 1, 'separator', 5000, 0, 256 * 1000)];
    m.look(t0 + 10_000);
    // Ended, and not yet waited for: its time is gone from the sum for a moment.
    now = [p(1, 0, 'node', 120)];
    m.look(t0 + 11_000);
    // Waited for: it is the parent's now, with the last second nobody saw it run.
    now = [p(1, 0, 'node', 130, 5100)];
    stage = 'chords';
    const u = m.stop(t0 + 12_000);
    expect(u.cpuSec).toBe(51.3);
    expect(u.stages.stems.cpuSec).toBe(50.1);
    expect(u.stages.chords.cpuSec).toBe(1.2);
    expect(u.programs).toMatchObject({ separator: 50, node: 1.3 });
    expect(u.peakMemoryMb).toBe(1001);
    expect(Math.max(...held)).toBeCloseTo(1001);
  });
});
