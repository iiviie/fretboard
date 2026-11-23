import { describe, expect, it } from 'vitest';
import { VideoClock, youTubeId } from './videoClock';

const FRAME = 1000 / 60;

/**
 * A video playing from `from` at `rate`, whose player reports its position every `every` ms,
 * each report `late` ms old by the time the page sees it. Calls `frame(perf, truth, out)` every frame.
 */
function play(c: VideoClock, opts: { ms: number; start?: number; from?: number; rate?: number; every?: number; late?: (i: number) => number; frame?: (perf: number, truth: number, out: number) => void }) {
  const { ms, start = 0, from = 0, rate = 1, every = 250, late = () => 20 } = opts;
  const truth = (perf: number) => from + ((perf - start) / 1000) * rate;
  let shown = from;
  let n = 0;
  let next = start + every;
  for (let perf = start; perf <= start + ms; perf += FRAME) {
    // A new report reaches the page: the position it carries was true `late` ms ago.
    while (next <= perf) {
      shown = truth(next - late(n++));
      next += every;
    }
    c.report(shown, perf);
    opts.frame?.(perf, truth(perf), c.now(perf));
  }
}

describe('VideoClock', () => {
  it('moves every frame, never backward, and stays within about a frame of the video', () => {
    const c = new VideoClock();
    c.setRunning(true, 0, 0);
    const outs: number[] = [];
    let worst = 0;
    let sum = 0;
    let n = 0;
    play(c, {
      ms: 20_000,
      every: 250,
      late: (i) => 5 + ((i * 37) % 60), // 5–65 ms old, irregular
      frame: (perf, truth, out) => {
        outs.push(out);
        if (perf > 2000) {
          worst = Math.max(worst, Math.abs(out - truth));
          sum += truth - out;
          n++;
        }
      },
    });
    for (let i = 1; i < outs.length; i++) expect(outs[i]).toBeGreaterThan(outs[i - 1]);
    // The reports are 5–65 ms old (35 on average): the clock can't know that, so it trails the
    // video by their average (plus half a frame, as a report is only seen on the next frame) and
    // never by more than the stalest of them.
    expect(sum / n).toBeGreaterThan(0.03);
    expect(sum / n).toBeLessThan(0.05);
    expect(worst).toBeLessThan(0.07);
    // Each frame's step stays close to one frame of video (no stutter).
    const steps = outs.slice(200).map((o, i, a) => (i ? o - a[i - 1] : FRAME / 1000)).slice(1);
    const mean = steps.reduce((a, b) => a + b, 0) / steps.length;
    const sd = Math.sqrt(steps.reduce((a, b) => a + (b - mean) ** 2, 0) / steps.length);
    expect(mean).toBeCloseTo(FRAME / 1000, 4);
    expect(sd).toBeLessThan(0.002);
  });

  it('follows a player whose own reports already move every frame', () => {
    const c = new VideoClock();
    c.setRunning(true, 0, 0);
    let worst = 0;
    play(c, { ms: 5000, every: FRAME, late: () => 3, frame: (perf, truth, out) => perf > 500 && (worst = Math.max(worst, Math.abs(out - truth))) });
    expect(worst).toBeLessThan(0.01);
  });

  it('plays at the playback rate', () => {
    const c = new VideoClock();
    c.setRate(0.5, 0);
    c.setRunning(true, 0, 10);
    let last = 0;
    play(c, { ms: 4000, from: 10, rate: 0.5, frame: (_, __, out) => (last = out) });
    expect(last).toBeGreaterThan(11.9);
    expect(last).toBeLessThan(12.1);
  });

  it('freezes while paused and settles on where the player stopped', () => {
    const c = new VideoClock();
    c.setRunning(true, 0, 0);
    play(c, { ms: 3000 });
    c.setRunning(false, 3000, 2.98);
    expect(c.now(3000)).toBe(2.98);
    expect(c.now(9000)).toBe(2.98);
    // Reports while paused change nothing.
    c.report(5, 9500);
    expect(c.now(10_000)).toBe(2.98);
  });

  it('freezes while buffering, then carries on from there', () => {
    const c = new VideoClock();
    c.setRunning(true, 0, 0);
    play(c, { ms: 2000 });
    c.setRunning(false, 2000);
    const held = c.now(2000);
    expect(c.now(2600)).toBe(held);
    c.setRunning(true, 2600, held);
    expect(c.now(2600 + FRAME)).toBeGreaterThan(held);
  });

  it('jumps back on a seek and ignores the old place the player still reports', () => {
    const c = new VideoClock();
    c.setRunning(true, 0, 0);
    play(c, { ms: 30_000 });
    c.seek(5, 30_000);
    expect(c.now(30_000)).toBe(5);
    // The player still says ~30 s for a moment: not believed.
    c.report(30.1, 30_050);
    const a = c.now(30_050);
    expect(a).toBeGreaterThanOrEqual(5);
    expect(a).toBeLessThan(5.1);
    // Buffering at the new place with the stale position: the clock stays at the seek.
    c.setRunning(false, 30_100, 30.15);
    expect(c.now(30_400)).toBeCloseTo(5.05, 1);
    c.setRunning(true, 30_400, 5.0);
    let last = 0;
    const outs: number[] = [];
    play(c, { ms: 2000, start: 30_400, from: 5, frame: (_, __, out) => (outs.push(out), (last = out)) });
    expect(last).toBeGreaterThan(6.9);
    expect(last).toBeLessThan(7.1);
    for (let i = 1; i < outs.length; i++) expect(outs[i]).toBeGreaterThanOrEqual(outs[i - 1]);
  });

  it('seeks while paused without moving until play', () => {
    const c = new VideoClock();
    c.seek(42, 0);
    expect(c.now(1000)).toBe(42);
    c.setRunning(true, 1000, 42);
    expect(c.now(2000)).toBeCloseTo(43, 1);
  });

  it('never steps backward while the reports lag behind it', () => {
    const c = new VideoClock();
    c.setRunning(true, 0, 0);
    const outs: number[] = [];
    // Reports 200 ms old and a burst where one arrives 600 ms late.
    play(c, { ms: 8000, late: (i) => (i === 10 ? 600 : 200), frame: (_, __, out) => outs.push(out) });
    for (let i = 1; i < outs.length; i++) expect(outs[i]).toBeGreaterThanOrEqual(outs[i - 1]);
  });

  it('goes straight to where the player is when it jumps by itself, and counts it', () => {
    const c = new VideoClock();
    c.setRunning(true, 0, 0);
    play(c, { ms: 3000 });
    c.report(60, 3000 + FRAME);
    expect(c.now(3000 + FRAME)).toBeCloseTo(60, 1);
    expect(c.jumps).toBe(1);
  });

  it('keeps time across a speed change', () => {
    const c = new VideoClock();
    c.setRunning(true, 0, 0);
    play(c, { ms: 2000 });
    const at = c.now(2000);
    c.setRate(0.75, 2000);
    let last = 0;
    play(c, { ms: 4000, start: 2000, from: at, rate: 0.75, frame: (_, __, out) => (last = out) });
    expect(last).toBeCloseTo(at + 3, 1);
  });
});

describe('youTubeId', () => {
  it('reads the id from every common form of link', () => {
    expect(youTubeId('https://www.youtube.com/watch?v=rj5wZqReXQE')).toBe('rj5wZqReXQE');
    expect(youTubeId('https://youtube.com/watch?list=x&v=rj5wZqReXQE&t=30')).toBe('rj5wZqReXQE');
    expect(youTubeId('https://m.youtube.com/watch?v=rj5wZqReXQE')).toBe('rj5wZqReXQE');
    expect(youTubeId('https://music.youtube.com/watch?v=rj5wZqReXQE')).toBe('rj5wZqReXQE');
    expect(youTubeId('https://youtu.be/rj5wZqReXQE?t=4')).toBe('rj5wZqReXQE');
    expect(youTubeId('https://www.youtube.com/embed/rj5wZqReXQE')).toBe('rj5wZqReXQE');
    expect(youTubeId('https://www.youtube-nocookie.com/embed/rj5wZqReXQE?rel=0')).toBe('rj5wZqReXQE');
    expect(youTubeId('https://www.youtube.com/shorts/rj5wZqReXQE')).toBe('rj5wZqReXQE');
  });

  it('is null for anything that is not a YouTube video', () => {
    expect(youTubeId('https://soundcloud.com/chrisisaak/wicked-game')).toBeNull();
    expect(youTubeId('https://www.youtube.com/@oasis')).toBeNull();
    expect(youTubeId('https://www.youtube.com/watch?v=short')).toBeNull();
    expect(youTubeId('not a url')).toBeNull();
    expect(youTubeId(null)).toBeNull();
    expect(youTubeId(undefined)).toBeNull();
  });
});
