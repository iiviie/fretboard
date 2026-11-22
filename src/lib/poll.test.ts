import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { Backoff, catalogPoll, jobPoll, MAX_WAIT, pause, poll, QUEUED_WAIT, type Visibility } from './poll';

class Page implements Visibility {
  hidden = false;
  private fs = new Set<() => void>();
  addEventListener(_: 'visibilitychange', f: () => void) {
    this.fs.add(f);
  }
  removeEventListener(_: 'visibilitychange', f: () => void) {
    this.fs.delete(f);
  }
  show(hidden: boolean) {
    this.hidden = hidden;
    for (const f of [...this.fs]) f();
  }
  get listeners() {
    return this.fs.size;
  }
}

describe('Backoff', () => {
  it('keeps the pace while the answer changes, grows ×1.5 while it doesn’t (up to 30 s), and resets on a change', () => {
    const b = new Backoff(1000);
    expect(b.next('a')).toBe(1000);
    expect(b.next('a')).toBe(1500);
    expect(b.next('a')).toBe(2250);
    expect(b.next('b')).toBe(1000);
    expect(b.next('c')).toBe(1000);
    for (let i = 0; i < 20; i++) b.next('c');
    expect(b.next('c')).toBe(MAX_WAIT);
    expect(b.next('d')).toBe(1000);
  });
  it('never asks sooner than a floor (a queued job: 15 s)', () => {
    const b = new Backoff(1500);
    expect(b.next('queued', QUEUED_WAIT)).toBe(QUEUED_WAIT);
    expect(b.next('running')).toBe(1500);
  });
});

describe('poll', () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  it('asks at once, then backs off while nothing changes', async () => {
    const at: number[] = [];
    const t0 = Date.now();
    const stop = poll(async () => (at.push(Date.now() - t0), { answer: 'same' }), 1000, { doc: new Page() });
    await vi.advanceTimersByTimeAsync(1000 + 1500 + 2250 + 1);
    expect(at).toEqual([0, 1000, 2500, 4750]);
    stop();
    await vi.advanceTimersByTimeAsync(60_000);
    expect(at.length).toBe(4);
  });

  it('waits first with now: false, and stops when an ask answers null or throws', async () => {
    let n = 0;
    poll(async () => (++n < 3 ? { answer: String(n) } : null), 1000, { now: false, doc: new Page() });
    await vi.advanceTimersByTimeAsync(999);
    expect(n).toBe(0);
    await vi.advanceTimersByTimeAsync(60_000);
    expect(n).toBe(3);
    let m = 0;
    poll(async () => {
      m++;
      throw new Error('offline');
    }, 1000, { doc: new Page() });
    await vi.advanceTimersByTimeAsync(60_000);
    expect(m).toBe(1);
  });

  it('never asks while the page is hidden, and asks as soon as it shows again', async () => {
    const page = new Page();
    let n = 0;
    poll(async () => (n++, { answer: String(n) }), 1000, { doc: page });
    await vi.advanceTimersByTimeAsync(0);
    expect(n).toBe(1);
    page.show(true);
    await vi.advanceTimersByTimeAsync(10 * 60_000);
    expect(n).toBe(1);
    page.show(false);
    await vi.advanceTimersByTimeAsync(0);
    expect(n).toBe(2);
    // Shown again before the wait is over: the wait still counts.
    page.show(true);
    page.show(false);
    await vi.advanceTimersByTimeAsync(999);
    expect(n).toBe(2);
    await vi.advanceTimersByTimeAsync(1);
    expect(n).toBe(3);
  });

  it('a pause ends at once on abort, and leaves no listener behind', async () => {
    const page = new Page();
    page.hidden = true;
    const ctl = new AbortController();
    let done = false;
    void pause(1000, ctl.signal, page).then(() => (done = true));
    await vi.advanceTimersByTimeAsync(5000);
    expect(done).toBe(false);
    expect(page.listeners).toBe(1);
    ctl.abort();
    await vi.advanceTimersByTimeAsync(0);
    expect(done).toBe(true);
    expect(page.listeners).toBe(0);
  });
});

describe('what a page polls for', () => {
  it('a job: 15 s at least while queued, the usual pace once it runs', () => {
    expect(jobPoll({ state: 'queued' })).toEqual({ answer: '{"state":"queued"}', atLeast: QUEUED_WAIT });
    expect(jobPoll({ state: 'running' })?.atLeast).toBe(0);
  });
  it('the catalog: stops once nothing is pending; 15 s at least while nothing runs yet', () => {
    expect(catalogPoll([{ state: 'done' }, { state: 'failed' }], {})).toBeNull();
    expect(catalogPoll([{ state: 'queued' }], { a: 1 })).toEqual({ answer: '{"a":1}', atLeast: QUEUED_WAIT });
    expect(catalogPoll([{ state: 'queued' }, { state: 'running' }], {})?.atLeast).toBe(0);
  });
});
