/**
 * The cue: where Play starts, and how it moves. The pure part of both song pages' transport, so
 * the rules can be tested without a browser.
 *
 * Chords page: the cue is a chord (a click on it, ← →) or a moment of the recording (the
 * timeline, a lyric without a chord, a swipe in seconds). A moment can fall where no chord is
 * sounding (the intro): Play starts there, not at the chord cued before it.
 *
 * Tab page: Play starts a second before a note, bar or word somebody chose, so you hear it coming;
 * else exactly where the clock is. Pausing moves the
 * cue to the start of the bar being played, except during that lead-in second: then play hasn't
 * reached the cue yet and the cue stays put (quick Space taps never walk it backwards).
 */
import { indexAt } from './track';

export interface ChordCue {
  /** The chord cued (index in playing order). */
  idx: number;
  /** A moment of the recording, when the cue came from a time rather than a chord. */
  time: number | null;
}

/** A chord was chosen (clicked, ← →, a heading): the cue is that chord. */
export const cueChord = (idx: number): ChordCue => ({ idx, time: null });

/** A moment was chosen: the cue is that moment, and the chord sounding there (if any) is the one shown. */
export const cueTime = (cue: ChordCue, t: number, idxAt: number): ChordCue => ({ idx: idxAt >= 0 ? idxAt : cue.idx, time: t });

/**
 * The same song written down otherwise (its words came late, so its chords stand over them now): the cue stays at the
 * moment it was at. `was`, `now`: when each chord begins, before and after. A moment inside a chord is kept as that moment.
 */
export function cueAgain(cue: ChordCue, was: (number | null)[], now: (number | null)[]): ChordCue {
  const t = cue.time ?? was[cue.idx] ?? null;
  if (t === null) return cueChord(0);
  const idx = Math.max(0, indexAt(now, t + 0.01));
  return { idx, time: cue.time === null && Math.abs((now[idx] ?? Infinity) - t) < 0.02 ? null : t };
}

/**
 * Where Play should put the recording before playing (null: play on from where it is). A cued
 * moment: exactly there. A cued chord: a beat (`lead` s) before it so it's heard coming, unless
 * the recording already sits on that chord (the chord shown is the one cued, and the audio is
 * near it).
 */
export function chordPlayFrom(cue: ChordCue, chordTime: number | null, now: number, shownIdx: number, lead: number): number | null {
  if (cue.time !== null) return Math.max(0, cue.time);
  if (chordTime === null) return null;
  if (cue.idx === shownIdx && now >= chordTime - 4 && now <= chordTime + 30) return null;
  return Math.max(0, chordTime - lead);
}

/** How close to the end of the recording counts as "at the end" (Play starts over from the cue). */
export const END_SLACK = 0.1;

/**
 * Tab page: where Play starts the recording. `lead` seconds before where it's paused (which
 * is the cue's moment, or a moment chosen outside the tab): a second to a note somebody chose, else
 * none; at the end of the recording, from the cue (not the recording's last second over again).
 */
export function recPlayStart(cueTime: number, now: number, duration: number, lead: number): number {
  const atEnd = duration > 0 && now >= duration - END_SLACK;
  return Math.max(0, (atEnd ? cueTime : now) - lead);
}

/**
 * Tab page, pausing: the new cue. `from`: the beat play was started for (the cue then); `pos`:
 * the playhead's beat (null outside the tab's part of the recording, or during a count-in);
 * `barStart`: the start of the bar the playhead is in.
 */
export function pausedTabCue(s: { cue: number; from: number | null; pos: number | null; barStart: number | null }): number {
  if (s.pos === null || s.barStart === null) return s.cue;
  // Still in the lead-in: play hasn't reached the cue, which stays.
  if (s.from !== null && s.pos < s.from - 1e-3) return s.cue;
  return s.barStart;
}

/**
 * A loop turns back when play runs over its end, not when the position jumped past it (the
 * timeline, a lyric outside the tab: those play on from there). `prev`: the time at the last
 * frame and the recording's seek count then; `seeks`: the count now. Only a seek tells a jump
 * from playback, so the playback rate, a buffering stall or frames held back (a background
 * window) never matter: whatever passes the end without a seek in between wraps.
 */
export function loopWraps(prev: { t: number; seeks: number } | null, t: number, seeks: number, end: number): boolean {
  return !!prev && prev.seeks === seeks && prev.t < end && t >= end;
}

/** How far before its first note a loop turns back to, in seconds, so the note's attack is heard whole. */
export const LOOP_LEAD = 0.05;

/**
 * `t` is in that hair before the loop's start (`from`): the page shows the loop's first beat already, not
 * the last one of the bar before. (A little more than the lead: players land a few hundredths early.)
 */
export const inLoopTurn = (t: number, from: number) => t < from && t > from - LOOP_LEAD - 0.05;

/**
 * The moment the words describe: during Play's lead-in (the second before the cue) the cued
 * moment, so the line shown is the same one paused and playing; the real time after it.
 */
export const lyricTime = (t: number, leadUntil: number | null) => (leadUntil !== null && t < leadUntil ? leadUntil : t);

/**
 * What the hand has ready: the chord at `idx` (sounding, or the first to come: an intro, a lead-in) and the
 * next one it moves to. A chord that is only struck again is the same shape, so it is passed over; and where
 * none is told (null), the next one that is.
 */
export function handChords(names: (string | null)[], idx: number): { ready: string | null; soon: string | null } {
  const left = idx < 0 ? [] : names.slice(idx).filter((n) => n !== null);
  const ready = left[0] ?? null;
  return { ready, soon: left.find((n) => n !== ready) ?? null };
}

/**
 * A gesture over a playing synth (dragging the timeline, a swipe): while it goes on only the cue
 * moves (the synth is silent, as a tape is while dragged), and the synth starts again once, from
 * where the gesture ended, without a count-in. `move(target, true)` settles by itself after
 * `settleMs` without a new move (swipes have no "up"); `move(target, false)` waits for `settle()`
 * (a drag's pointerup). `cancel()` drops it (Stop, Esc, switching to the recording).
 */
export class Scrub<T> {
  target: T | null = null;
  private timer: ReturnType<typeof setTimeout> | null = null;

  constructor(
    private restart: (target: T) => void,
    readonly settleMs = 150,
  ) {}

  get active() {
    return this.target !== null;
  }

  move(target: T, settleByItself: boolean) {
    this.target = target;
    this.clear();
    if (settleByItself) this.timer = setTimeout(() => this.settle(), this.settleMs);
  }

  settle() {
    this.clear();
    const t = this.target;
    this.target = null;
    if (t !== null) this.restart(t);
  }

  cancel() {
    this.clear();
    this.target = null;
  }

  private clear() {
    if (this.timer !== null) clearTimeout(this.timer);
    this.timer = null;
  }
}
