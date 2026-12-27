import { describe, expect, it } from 'vitest';
import { dragAxis, glide, liftSpeed, SLOP_PX, stepThrough, SwipeTracker, TOUCH, TUNING, wheelPixels } from './swipe';

/** Feeds deltas (one event every `dt` ms from `t0`) and totals what comes out. */
function run(deltas: [number, number][], dt = 16, tracker = new SwipeTracker(), t0 = 1000) {
  let steps = 0;
  let seconds = 0;
  let horizontal = 0;
  let stepEvents = 0;
  deltas.forEach(([dx, dy], i) => {
    const o = tracker.push(dx, dy, t0 + i * dt);
    steps += o.steps;
    seconds += o.seconds;
    if (o.horizontal) horizontal++;
    if (o.steps) stepEvents++;
  });
  return { steps, seconds, horizontal, stepEvents, tracker };
}

const repeat = <T,>(n: number, f: (i: number) => T) => Array.from({ length: n }, (_, i) => f(i));

/** A trackpad flick: a quick rise, then a long momentum tail that decays. */
const flick = (peak: number, sign = 1): [number, number][] => [
  ...[0.2, 0.5, 0.8, 1].map((f) => [sign * peak * f, 0] as [number, number]),
  ...repeat(60, (k) => [sign * Math.max(1, Math.round(peak * 0.93 ** (k + 1))), 0] as [number, number]),
];

describe('wheel deltas', () => {
  it('turns lines and pages into pixels', () => {
    expect(wheelPixels({ deltaX: 3, deltaY: 0, deltaMode: 1 })).toEqual({ dx: 75, dy: 0 });
    expect(wheelPixels({ deltaX: 0, deltaY: -1, deltaMode: 2 })).toEqual({ dx: 0, dy: -800 });
    expect(wheelPixels({ deltaX: 12, deltaY: 2, deltaMode: 0 })).toEqual({ dx: 12, dy: 2 });
  });

  it('turns shift + a plain wheel sideways, unless the system already did', () => {
    expect(wheelPixels({ deltaX: 0, deltaY: 100, deltaMode: 0, shiftKey: true })).toEqual({ dx: 100, dy: 0 });
    expect(wheelPixels({ deltaX: 100, deltaY: 0, deltaMode: 0, shiftKey: true })).toEqual({ dx: 100, dy: 0 });
  });
});

describe('swipe gestures', () => {
  it('leaves mostly vertical scrolling alone, all the way through', () => {
    const r = run(repeat(30, (i) => [i % 3 === 0 ? 3 : -2, 14]));
    expect(r.horizontal).toBe(0);
    expect(r.steps).toBe(0);
    expect(r.seconds).toBe(0);
  });

  it('steps once per stepPx on a slow drag, in the direction of deltaX', () => {
    // 600px over ~1.3 s, 7-8 px per event: about ten notes.
    const fwd = run(repeat(80, () => [7.5, 0.5]));
    expect(fwd.horizontal).toBe(80);
    expect(fwd.steps).toBe(Math.floor(600 / TUNING.stepPx));
    const back = run(repeat(80, () => [-7.5, 0]));
    expect(back.steps).toBe(-fwd.steps);
  });

  it('a fast flick travels 4-6 notes, not thirty (speed counts, then rate limit + momentum)', () => {
    const r = run(flick(70));
    const total = flick(70).reduce((s, [dx]) => s + dx, 0);
    expect(total / TUNING.stepPx).toBeGreaterThan(15); // undamped, that would be many notes
    expect(r.steps).toBeGreaterThanOrEqual(4);
    expect(r.steps).toBeLessThanOrEqual(6);
  });

  it('speed matters: a gentle flick moves less than a fast one, a big fast one a little more', () => {
    const gentle = run(flick(30)).steps;
    const fast = run(flick(70)).steps;
    const huge = run(flick(100)).steps;
    expect(gentle).toBeLessThan(fast);
    expect(huge).toBeGreaterThanOrEqual(fast);
    expect(huge).toBeLessThanOrEqual(8);
  });

  it('never steps faster than minStepMs, and banks nothing while held back', () => {
    // Huge deltas every 16 ms for 200 ms: one step per minStepMs at most.
    const r = run(repeat(13, () => [400, 0]));
    expect(r.steps).toBeLessThanOrEqual(Math.ceil(200 / TUNING.minStepMs));
    // And the moment it stops, nothing is left over to fire.
    const tr = r.tracker;
    expect(tr.push(1, 0, 1000 + 13 * 16 + 130).steps).toBe(0);
  });

  it('a pause starts a new gesture, which decides its own axis', () => {
    const tr = new SwipeTracker();
    expect(tr.push(20, 1, 0).horizontal).toBe(true);
    expect(tr.push(10, 12, 100).horizontal).toBe(true); // same gesture: still sideways
    expect(tr.push(1, 20, 500).horizontal).toBe(false); // new gesture, vertical
  });

  it('a clear vertical scroll right after a swipe is let through', () => {
    const tr = new SwipeTracker();
    tr.push(30, 0, 0);
    expect(tr.push(0, 25, 30).horizontal).toBe(false);
  });

  it('scrubs about 5-10 s on a comfortable swipe, and finely on a slow drag', () => {
    // A comfortable swipe: ~350 px with the fingers on, then a short fling.
    const comfy = run([...repeat(14, () => [25, 1] as [number, number]), ...repeat(25, (k) => [Math.round(25 * 0.9 ** (k + 1)), 0] as [number, number])]);
    expect(comfy.seconds).toBeGreaterThan(5);
    expect(comfy.seconds).toBeLessThan(10);
    // A slow drag of 100 px at 2 px per event: well under a second.
    const slow = run(repeat(50, () => [2, 0]));
    expect(slow.seconds).toBeGreaterThan(0.3);
    expect(slow.seconds).toBeLessThan(1);
    // Backwards is the same, negative.
    const back = run(repeat(50, () => [-2, 0]));
    expect(back.seconds).toBeCloseTo(-slow.seconds, 6);
  });

  it('steps once per notch of a mouse wheel (shift + wheel, in lines)', () => {
    const notch = () => wheelPixels({ deltaX: 0, deltaY: 3, deltaMode: 1, shiftKey: true });
    // Notches ~200 ms apart (each its own gesture), then a quick spin (one gesture).
    const tr = new SwipeTracker();
    let slow = 0;
    for (let i = 0; i < 5; i++) slow += tr.push(notch().dx, notch().dy, i * 200).steps;
    expect(slow).toBe(5);
    const spin = new SwipeTracker();
    let fast = 0;
    for (let i = 0; i < 10; i++) fast += spin.push(notch().dx, notch().dy, 5000 + i * 40).steps;
    // 10 notches in 400 ms: quick, so each counts for more, but the rate limit keeps it to a handful.
    expect(fast).toBeGreaterThanOrEqual(3);
    expect(fast).toBeLessThanOrEqual(6);
  });

  it('one huge delta is one step, not many', () => {
    const tr = new SwipeTracker();
    expect(tr.push(800, 0, 0).steps).toBe(1);
    expect(tr.push(1, 0, 200).steps).toBe(0);
  });
});

describe('stepping through notes', () => {
  const onsets = [0, 1, 1.5, 2, 4, 6];
  it('goes to the next and previous onset', () => {
    expect(stepThrough(onsets, 1, 1)).toBe(1.5);
    expect(stepThrough(onsets, 1, -1)).toBe(0);
    expect(stepThrough(onsets, 1.2, -1)).toBe(1); // mid-note: back to its start
    expect(stepThrough(onsets, 1.2, 2)).toBe(2);
  });
  it('stops at the ends, and inside a loop', () => {
    expect(stepThrough(onsets, 6, 1)).toBeNull();
    expect(stepThrough(onsets, 0, -1)).toBeNull();
    expect(stepThrough(onsets, -5, 1)).toBe(0); // before the tab: its first note
    expect(stepThrough(onsets, 1.5, 1, 1, 2)).toBe(2);
    expect(stepThrough(onsets, 2, 1, 1, 2)).toBeNull();
    expect(stepThrough(onsets, 1, -1, 1, 2)).toBeNull();
  });
});

describe('a finger', () => {
  it('is a drag once it has gone far enough to say which way', () => {
    expect(dragAxis(SLOP_PX - 2, 1)).toBeNull();
    expect(dragAxis(-12, 5)).toBe('x');
    expect(dragAxis(6, -12)).toBe('y');
  });
  it('steps by the distance, however long it rests on the way', () => {
    const tr = new SwipeTracker(TOUCH);
    let steps = 0;
    for (let i = 0; i < 20; i++) steps += tr.push(6, 0, i * 100 + (i > 10 ? 3000 : 0)).steps;
    expect(steps).toBe(Math.floor(120 / TOUCH.stepPx));
  });
  it('lifts at the speed of its last moments: at rest, nothing', () => {
    const track = [0, 16, 32, 48].map((t) => ({ x: t * 1.5, t }));
    expect(liftSpeed(track, 50)).toBeCloseTo(1.5);
    expect(liftSpeed(track, 400)).toBe(0);
    expect(liftSpeed([{ x: 0, t: 0 }], 1)).toBe(0);
  });
  it('a flick glides on, slows and stops, the same whatever the frame rate', () => {
    const far = (ms: number) => {
      let v = 1.5;
      let px = 0;
      let n = 0;
      while (v && n++ < 1000) {
        const g = glide(v, ms);
        px += g.px;
        v = g.v;
      }
      expect(n).toBeLessThan(1000);
      return px;
    };
    expect(far(16)).toBeGreaterThan(150);
    expect(far(16)).toBeLessThan(300);
    expect(Math.abs(far(8) - far(16))).toBeLessThan(15);
    expect(glide(-1, 16).px).toBeLessThan(0);
  });
});
