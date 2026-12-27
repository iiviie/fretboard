/**
 * Sideways swipes over the song (trackpad two-finger swipe, shift + wheel, a mouse's side
 * wheel) move the playhead: a note or chord at a time ("notes"), or scrubbing by time
 * ("seconds"). This is the pure part: wheel deltas in, steps and seconds out.
 *
 * Direction: a positive deltaX (scrolling right; with natural scrolling, fingers moving left)
 * goes later in the song. That's dragging the tape the way it moves while playing (notes run
 * right to left past the playhead), and moving along the timeline left to right.
 *
 * Feel:
 * - A gesture is a run of wheel events less than `gestureGapMs` apart. Its axis is decided by
 *   its first event: mostly vertical gestures are left alone (the page scrolls as before).
 * - Notes: deltaX adds up and every `stepPx` is one step (a slow drag is exact), quicker
 *   movement counting for more (up to `flickGain` times, from `slowPx` to `fastPx` per 16 ms),
 *   so a fast flick travels 4–6 notes; never two steps closer than `minStepMs`, and a step held
 *   back by that is not banked: a flick moves a few notes, not thirty. Trackpads keep sending ever smaller deltas after the fingers lift ("momentum"):
 *   once deltas only shrink for a few events in a row they count for `momentumNotes` of
 *   their size, so the fling's tail adds a note or two rather than ten.
 * - Seconds: deltaX × `secondsPerPx`, scaled by speed (slow drags get fine control, quick
 *   swipes go further), the momentum tail at `momentumSeconds`.
 */

export type SwipeMode = 'notes' | 'seconds' | 'off';
export const SWIPE_MODES = ['notes', 'seconds', 'off'] as const;

export interface SwipeTuning {
  /** Sideways pixels per note (or chord) step. Larger: slower. */
  stepPx: number;
  /** Fewest milliseconds between two steps. Larger: flicks move fewer notes. */
  minStepMs: number;
  /**
   * Speed counts: below `slowPx` sideways pixels per 16 ms a swipe moves a note per `stepPx`
   * (1:1); from there up to `fastPx` each pixel counts for more, up to `flickGain` times, so a
   * quick flick travels several notes and a slow drag stays exact.
   */
  slowPx: number;
  fastPx: number;
  flickGain: number;
  /** A pause longer than this ends a gesture. */
  gestureGapMs: number;
  /** Seconds per pixel at a moderate speed. Larger: scrubbing goes further. */
  secondsPerPx: number;
  /** Shrinking deltas this many events in a row: the fingers have lifted (momentum). */
  momentumRun: number;
  /** How much a momentum event counts, in notes and in seconds. */
  momentumNotes: number;
  momentumSeconds: number;
  /** deltaMode 1 (lines) and 2 (pages) in pixels. A wheel's notch is usually 3 lines: one step. */
  linePx: number;
  pagePx: number;
}

export const TUNING: SwipeTuning = {
  stepPx: 60,
  minStepMs: 60,
  slowPx: 12,
  fastPx: 45,
  flickGain: 2.6,
  gestureGapMs: 180,
  secondsPerPx: 0.014,
  momentumRun: 3,
  momentumNotes: 0.2,
  momentumSeconds: 0.6,
  linePx: 25,
  pagePx: 800,
};

/**
 * A finger: it has no momentum events of its own (the glide after it lifts is `glide`, below), and a
 * finger resting mid-drag hasn't ended it. A little less far to a step than on a trackpad.
 */
export const TOUCH: SwipeTuning = { ...TUNING, stepPx: 44, gestureGapMs: Infinity, momentumRun: Infinity };

/** A finger this near a side edge is the browser's own swipe (back and forward). */
export const EDGE_PX = 24;
/** A finger has to go this far before it's a drag, and which way it went by then is the drag's direction. */
export const SLOP_PX = 8;

/** Which way a finger is going, once it has gone far enough to tell. */
export const dragAxis = (dx: number, dy: number): 'x' | 'y' | null => (Math.hypot(dx, dy) < SLOP_PX ? null : Math.abs(dx) > Math.abs(dy) ? 'x' : 'y');

/**
 * After a flick the song glides on: this many pixels in the next `ms`, and the speed (px/ms) left.
 * A quick flick (1.5 px/ms) goes about 240 px further: a couple of seconds of tape, or a few chords.
 */
export function glide(v: number, ms: number): { px: number; v: number } {
  const next = v * 0.9 ** (ms / 16);
  if (Math.abs(next) < 0.06) return { px: 0, v: 0 };
  return { px: ((v + next) / 2) * ms, v: next };
}

/** A finger's speed as it lifts (px/ms), from where it was over its last ~80 ms; 0 when it had come to rest. */
export function liftSpeed(track: { x: number; t: number }[], now: number): number {
  const recent = track.filter((p) => now - p.t <= 80);
  if (recent.length < 2) return 0;
  const a = recent[0];
  const b = recent[recent.length - 1];
  return b.t - a.t < 8 ? 0 : (b.x - a.x) / (b.t - a.t);
}

export interface WheelLike {
  deltaX: number;
  deltaY: number;
  deltaMode: number;
  shiftKey?: boolean;
}

/** A wheel event's deltas in pixels, shift + a plain wheel turned sideways. */
export function wheelPixels(e: WheelLike, t: SwipeTuning = TUNING): { dx: number; dy: number } {
  const k = e.deltaMode === 1 ? t.linePx : e.deltaMode === 2 ? t.pagePx : 1;
  let dx = e.deltaX * k;
  let dy = e.deltaY * k;
  // Some systems already turn shift + wheel into deltaX, some send deltaY with shift held.
  if (e.shiftKey && dx === 0) {
    dx = dy;
    dy = 0;
  }
  return { dx, dy };
}

export interface SwipeOut {
  /** Part of a sideways gesture: the page should not scroll (or go back) for it. */
  horizontal: boolean;
  /** Notes to move: -1, 0 or 1. */
  steps: number;
  /** Seconds to move (negative: earlier). */
  seconds: number;
}

const NONE: SwipeOut = { horizontal: false, steps: 0, seconds: 0 };

export class SwipeTracker {
  readonly tuning: SwipeTuning;
  private lastAt = -Infinity;
  private axis: 'x' | 'y' | null = null;
  private acc = 0;
  private lastStep = -Infinity;
  private prev = 0;
  private shrinking = 0;

  constructor(tuning: SwipeTuning = TUNING) {
    this.tuning = tuning;
  }

  /** One wheel event, in pixels (see wheelPixels), at `now` milliseconds. */
  push(dx: number, dy: number, now: number): SwipeOut {
    const t = this.tuning;
    const gap = now - this.lastAt;
    if (gap > t.gestureGapMs) this.reset();
    this.lastAt = now;
    if (this.axis === null) {
      if (!dx && !dy) return NONE;
      this.axis = Math.abs(dx) > Math.abs(dy) ? 'x' : 'y';
    } else if (this.axis === 'x' && Math.abs(dy) > 4 && Math.abs(dy) > 3 * Math.abs(dx)) {
      // A clear vertical scroll straight after a swipe: that's a new, vertical gesture.
      this.reset();
      this.axis = 'y';
    }
    if (this.axis === 'y') return NONE;

    const v = Math.abs(dx);
    // Momentum: the deltas only shrink once the fingers are off the pad.
    // (A steady drag repeats the same delta: that neither starts nor ends a run.)
    if (v > this.prev || v === 0) this.shrinking = 0;
    else if (v < this.prev) this.shrinking++;
    this.prev = v;
    const momentum = this.shrinking >= t.momentumRun;

    // Seconds: slow movements are scaled down (fine control), quick ones up.
    const gain = Math.min(1.6, 0.45 + v / 25);
    const seconds = dx * t.secondsPerPx * gain * (momentum ? t.momentumSeconds : 1);

    // Speed in pixels per 16 ms (the first event of a gesture: its own size).
    const speed = this.axis !== null && gap <= t.gestureGapMs ? (v * 16) / Math.max(8, gap) : v;
    const fast = Math.min(1, Math.max(0, (speed - t.slowPx) / (t.fastPx - t.slowPx)));
    const gainNotes = 1 + fast * (t.flickGain - 1);
    this.acc += dx * gainNotes * (momentum ? t.momentumNotes : 1);
    let steps = 0;
    if (Math.abs(this.acc) >= t.stepPx) {
      const dir = Math.sign(this.acc);
      if (now - this.lastStep >= t.minStepMs) {
        steps = dir;
        this.lastStep = now;
        // One event is one step at most (a mouse wheel's notch, a page of lines).
        this.acc = dir * Math.min(Math.abs(this.acc - dir * t.stepPx), t.stepPx * 0.5);
      }
      // Bank nothing: what the rate limit holds back is dropped, bar half a step of headway.
      else this.acc = dir * t.stepPx * 0.5;
    }
    return { horizontal: true, steps, seconds };
  }

  private reset() {
    this.axis = null;
    this.acc = 0;
    this.prev = 0;
    this.shrinking = 0;
  }
}

/** The previous or next point (a note's start, a bar line) from `at`, `n` of them over; within [lo, hi]. */
export function stepThrough(points: number[], at: number, n: number, lo = -Infinity, hi = Infinity, eps = 1e-3): number | null {
  const ps = points.filter((p) => p >= lo - eps && p <= hi + eps);
  if (!ps.length || !n) return null;
  let i: number;
  if (n > 0) {
    i = ps.findIndex((p) => p > at + eps);
    if (i < 0) return null;
    i = Math.min(ps.length - 1, i + n - 1);
  } else {
    i = -1;
    for (let k = 0; k < ps.length; k++) if (ps[k] < at - eps) i = k;
    if (i < 0) return null;
    i = Math.max(0, i + n + 1);
  }
  return ps[i];
}
