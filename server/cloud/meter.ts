/**
 * What a job uses, read from /proc (Linux; elsewhere there is no meter): CPU seconds and wall time
 * by stage and by program, and the memory all of the job's processes hold at once. A container is
 * billed by exactly these, so every job says them in its log; the memory limit is judged by them too.
 */
import { readdirSync, readFileSync } from 'node:fs';

export interface Proc {
  pid: number;
  ppid: number;
  name: string;
  /** CPU ticks (1/100 s) of its own, and of children it has waited for. */
  own: number;
  waited: number;
  rssPages: number;
}

/** A /proc/<pid>/stat line (the name is in parentheses and may hold spaces and parentheses). Pure. */
export function parseStat(line: string): Proc | null {
  const a = line.indexOf('(');
  const b = line.lastIndexOf(')');
  if (a < 0 || b < a) return null;
  // Fields from the 3rd on: state ppid … utime(14) stime(15) cutime(16) cstime(17) … rss(24).
  const f = line.slice(b + 2).split(' ');
  const n = (i: number) => Number(f[i - 3]);
  const p = { pid: Number(line.slice(0, a)), ppid: n(4), name: line.slice(a + 1, b), own: n(14) + n(15), waited: n(16) + n(17), rssPages: n(24) };
  return Object.values(p).some((x) => typeof x === 'number' && !Number.isFinite(x)) ? null : p;
}

/** `root` and every process under it. Pure. */
export function treeOf(all: Proc[], root: number): Proc[] {
  const kids = new Map<number, Proc[]>();
  for (const p of all) kids.set(p.ppid, [...(kids.get(p.ppid) ?? []), p]);
  const out: Proc[] = [];
  const todo = all.filter((p) => p.pid === root);
  while (todo.length) {
    const p = todo.pop()!;
    out.push(p);
    todo.push(...(kids.get(p.pid) ?? []));
  }
  return out;
}

function allProcs(): Proc[] {
  const out: Proc[] = [];
  for (const d of readdirSync('/proc')) {
    if (!/^\d+$/.test(d)) continue;
    try {
      const p = parseStat(readFileSync(`/proc/${d}/stat`, 'utf8'));
      if (p) out.push(p);
    } catch {
      /* ended meanwhile */
    }
  }
  return out;
}

export interface Usage {
  wallSec: number;
  cpuSec: number;
  peakMemoryMb: number;
  stages: Record<string, { wallSec: number; cpuSec: number; peakMemoryMb: number }>;
  /** CPU seconds by program (what ran between two looks and was gone is in `other`). */
  programs: Record<string, number>;
}

const TICKS = 100;
const PAGE = 4096;
const r1 = (n: number) => Math.round(n * 10) / 10;

export class Meter {
  private timer: ReturnType<typeof setInterval> | null = null;
  private t0 = Date.now();
  private last = { at: Date.now(), cpu: 0 };
  private cpu0: number | null = null;
  private peak = 0;
  private stages = new Map<string, { ms: number; ticks: number; mb: number }>();
  private seen = new Map<number, { name: string; ticks: number }>();

  /** `stage`: what the job is at now. `onMemory`: told the megabytes held, at every look. */
  constructor(
    private stage: () => string,
    private onMemory: (mb: number) => void = () => {},
    private procs: () => Proc[] = allProcs,
    private root = process.pid,
  ) {}

  /** A running meter, or null where there is no /proc. */
  static start(stage: () => string, onMemory?: (mb: number) => void, everyMs = 500): Meter | null {
    if (process.platform !== 'linux') return null;
    const m = new Meter(stage, onMemory);
    m.look();
    m.timer = setInterval(() => m.look(), everyMs);
    m.timer.unref?.();
    return m;
  }

  look(now = Date.now()) {
    const tree = treeOf(this.procs(), this.root);
    const cpu = tree.reduce((n, p) => n + p.own + p.waited, 0);
    this.cpu0 ??= cpu;
    const mb = (tree.reduce((n, p) => n + p.rssPages, 0) * PAGE) / 1024 / 1024;
    this.peak = Math.max(this.peak, mb);
    for (const p of tree) this.seen.set(p.pid, { name: p.name, ticks: p.own });
    // Never backwards: a process's time leaves the sum for a moment between its end and its parent's wait.
    const used = Math.max(this.last.cpu, cpu - this.cpu0);
    const s = this.stages.get(this.stage()) ?? { ms: 0, ticks: 0, mb: 0 };
    s.ms += now - this.last.at;
    s.ticks += used - this.last.cpu;
    s.mb = Math.max(s.mb, mb);
    this.stages.set(this.stage(), s);
    this.last = { at: now, cpu: used };
    this.onMemory(mb);
  }

  stop(now = Date.now()): Usage {
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
    this.look(now);
    const by = new Map<string, number>();
    for (const p of this.seen.values()) by.set(p.name, (by.get(p.name) ?? 0) + p.ticks);
    const total = this.last.cpu;
    const known = [...by.values()].reduce((a, b) => a + b, 0) - (this.cpu0 ?? 0);
    const programs = Object.fromEntries([...by].sort((a, b) => b[1] - a[1]).map(([k, v]) => [k, r1(v / TICKS)]));
    return {
      wallSec: r1((now - this.t0) / 1000),
      cpuSec: r1(total / TICKS),
      peakMemoryMb: Math.round(this.peak),
      stages: Object.fromEntries([...this.stages].map(([k, v]) => [k, { wallSec: r1(v.ms / 1000), cpuSec: r1(v.ticks / TICKS), peakMemoryMb: Math.round(v.mb) }])),
      programs: { ...programs, other: r1(Math.max(0, total - known) / TICKS) },
    };
  }
}
