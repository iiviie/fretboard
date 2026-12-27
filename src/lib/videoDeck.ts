/**
 * What the tape over a video follows. A deck plays something and says where it is at every frame:
 * the video itself (FilmDeck), or, without a copy of it, a clock for the synth (SynthDeck). Both
 * go through a SteadyClock, so the tape glides: a video's own time comes in small uneven steps.
 */
import { audio, pluck } from './audio';
import type { VideoNote } from './videoTab';

/** Further out than this is a jump, not a wobble. */
const JUMP = 0.12;
/** How quickly the clock leans towards what it hears, seconds. */
const LEAN = 0.3;
/** Nothing new for this long: it has stopped (buffering), so the clock does too. */
const STILL_MS = 140;

/**
 * Runs on at the playing speed between what the player says, and leans gently towards it, so
 * uneven reports don't show. It waits while the player hasn't started, and jumps when it jumped.
 */
export class SteadyClock {
  private t = 0;
  private at = 0;
  private heard = 0;
  private movedAt = 0;
  private frameMs = 1000 / 60;
  waiting = true;

  /**
   * What a page draws in a frame is seen about one and a half screen frames after a video picture
   * reported in it (measured off screenshots: 25 ms at 60 a second): the tape is drawn that much ahead.
   * Seconds; nothing while it waits.
   */
  get lead() {
    return this.waiting ? 0 : (this.frameMs * 1.5) / 1000;
  }

  /** Start from `t`, and wait there until the player moves. */
  hold(t: number) {
    this.t = this.heard = t;
    this.waiting = true;
  }

  /** The time at `now` (ms), given what the player says it is and its speed. */
  tick(now: number, heard: number, rate: number): number {
    const dt = Math.min(0.25, Math.max(0, (now - this.at) / 1000));
    this.at = now;
    if (dt > 0.003 && dt < 0.05) this.frameMs += (dt * 1000 - this.frameMs) * 0.05;
    const moved = Math.abs(heard - this.heard) > 1e-4;
    this.heard = heard;
    if (moved) this.movedAt = now;
    if (this.waiting) {
      if (!moved) return this.t;
      this.waiting = false;
      return (this.t = heard);
    }
    if (!moved && now - this.movedAt > STILL_MS) {
      this.waiting = true;
      return (this.t = heard);
    }
    const on = this.t + dt * rate;
    const out = heard - on;
    this.t = Math.abs(out) > JUMP * Math.max(1, rate) ? heard : on + out * (1 - Math.exp(-dt / LEAN));
    return this.t;
  }
}

export interface Deck {
  readonly playing: boolean;
  /** Where the tape goes at this animation frame (`now`: the frame's own time, ms). */
  time(now: number): number;
  /** How far ahead of the sound that is, to be seen in time (seconds of the wall clock). */
  readonly lead: number;
  play(): void;
  pause(): void;
  seek(t: number): void;
  setRate(r: number): void;
  dispose(): void;
}

/**
 * When a loop turns back: as play runs over its end. A jump past the end (the timeline, the tape, a
 * step) plays on from there, as on the songs' pages, until it comes round to the loop again.
 */
export class LoopTurn {
  private past = false;
  /** Went to `t` by hand. */
  jumped(t: number, end: number) {
    this.past = t >= end;
  }
  /** Every frame while it plays: is it time to go back? */
  over(t: number, end: number): boolean {
    if (t < end) this.past = false;
    return t >= end && !this.past;
  }
}

/** Chrome and Safari tell when each picture is shown, and which one it is. */
type FrameMeta = { mediaTime: number; expectedDisplayTime: number };
type Film = HTMLVideoElement & {
  requestVideoFrameCallback?: (f: (now: number, m: FrameMeta) => void) => number;
  cancelVideoFrameCallback?: (id: number) => void;
  webkitPreservesPitch?: boolean;
  mozPreservesPitch?: boolean;
};

/** A picture older than this no longer says where the video is (ms). */
const FRAME_OLD = 450;

/** The visitor's own video. Its element stays the page's; only the listeners are this deck's. */
export class FilmDeck implements Deck {
  private clock = new SteadyClock();
  private frame: { t: number; shown: number } | null = null;
  private frameId = 0;
  /** Where a jump goes, until the video is there; a later one waits for it (a drag asks for many). */
  private target: number | null = null;
  private next: number | null = null;
  private off: (() => void)[] = [];
  private v: Film;

  constructor(video: HTMLVideoElement) {
    this.v = video;
    const on = (type: string, f: () => void) => {
      video.addEventListener(type, f);
      this.off.push(() => video.removeEventListener(type, f));
    };
    on('seeked', () => this.arrived());
    on('play', () => this.hold());
    on('pause', () => (this.frame = null));
    const see = (_: number, m: FrameMeta) => {
      this.frame = { t: m.mediaTime, shown: m.expectedDisplayTime };
      this.frameId = this.v.requestVideoFrameCallback!(see);
    };
    if (this.v.requestVideoFrameCallback) this.frameId = this.v.requestVideoFrameCallback(see);
    this.hold();
  }

  private hold() {
    this.frame = null;
    this.clock.hold(this.target ?? this.v.currentTime);
  }

  get playing() {
    return !this.v.paused && !this.v.ended;
  }
  get lead() {
    return this.clock.lead;
  }

  time(now: number) {
    if (this.next !== null) return this.next;
    if (this.target !== null) return this.target;
    if (!this.playing) return this.v.currentTime;
    const rate = this.v.playbackRate;
    const f = this.frame;
    // The picture on screen says best where the video is; without a recent one, the element's own time.
    const heard = f && now - f.shown < FRAME_OLD ? f.t + ((now - f.shown) / 1000) * rate : this.v.currentTime;
    return this.clock.tick(now, heard + this.clock.lead * rate, rate);
  }

  play() {
    // Refused (no tap yet) or cut short by a pause: the element's own events say how it stands.
    void this.v.play().catch(() => {});
  }
  pause() {
    this.v.pause();
  }

  seek(t: number) {
    if (this.target !== null && this.v.seeking) {
      this.next = t;
      return;
    }
    this.target = t;
    this.v.currentTime = t;
  }
  private arrived() {
    const again = this.next;
    this.next = null;
    this.target = null;
    this.hold();
    if (again !== null) this.seek(again);
  }

  setRate(r: number) {
    const v = this.v;
    // Slower, never lower (older browsers know it by their own names).
    v.preservesPitch = v.webkitPreservesPitch = v.mozPreservesPitch = true;
    v.defaultPlaybackRate = v.playbackRate = r;
    this.frame = null;
  }

  dispose() {
    this.off.forEach((f) => f());
    if (this.frameId) this.v.cancelVideoFrameCallback?.(this.frameId);
  }
}

/** How long after it's played a sound is heard (long with wireless headphones); browsers that don't know say nothing. */
const latency = () => audio().outputLatency || audio().baseLatency || 0;

/** No video here: time runs on the sound card's clock, which is what the synth is played by. */
export class SynthDeck implements Deck {
  private clock = new SteadyClock();
  private base = 0;
  private from = 0;
  private rate = 1;
  private late = 0;
  playing = false;

  constructor(private length: number) {}

  get lead() {
    return this.clock.lead;
  }

  private raw() {
    if (!this.playing) return this.base;
    return Math.min(this.length, this.base + Math.max(0, audio().currentTime - this.from - this.late) * this.rate);
  }
  private restart(t: number) {
    this.base = Math.min(this.length, Math.max(0, t));
    this.from = this.playing ? audio().currentTime : 0;
    this.late = this.playing ? latency() : 0;
    this.clock.hold(this.base);
  }

  time(now: number) {
    return this.playing ? this.clock.tick(now, this.raw() + this.clock.lead * this.rate, this.rate) : this.base;
  }
  play() {
    this.playing = true;
    this.restart(this.base);
  }
  pause() {
    this.base = this.raw();
    this.playing = false;
  }
  seek(t: number) {
    this.restart(t);
  }
  setRate(r: number) {
    this.base = this.raw();
    this.rate = r;
    this.restart(this.base);
  }
  dispose() {
    this.playing = false;
  }
}

/** Notes are handed to the sound card this long before they're due, seconds. */
const AHEAD = 0.16;

/** Plays a tab's notes on the app's own plucked synth, along with whatever deck is running. */
export class TabSynth {
  private i = 0;
  private late = 0;
  private ringing: { until: number; hush: () => void }[] = [];

  constructor(private notes: readonly VideoNote[]) {}

  /** From `t`, not the notes before it. */
  start(t: number) {
    this.hush();
    let i = 0;
    while (i < this.notes.length && this.notes[i].t < t - 0.02) i++;
    this.i = i;
    this.late = latency();
  }

  /** Every frame: the notes due next. `t` is what is heard now. */
  pump(t: number, rate: number) {
    const c = audio();
    for (; this.i < this.notes.length; this.i++) {
      const n = this.notes[this.i];
      const wait = (n.t - t) / rate - this.late;
      if (wait > AHEAD) break;
      // Came past while the page was busy: a late note is worse than a missing one.
      if (wait < -0.08 - this.late) continue;
      const when = c.currentTime + Math.max(0, wait);
      const long = Math.min(2.4, Math.max(0.12, (n.off - n.t) / rate));
      const soft = n.how === 'hammer' || n.how === 'pull' || n.how === 'slide';
      this.ringing.push({ until: when + long + 0.6, hush: pluck(n.midi, when, soft ? 0.32 : 0.45, long) });
    }
    if (this.ringing.length > 24) this.ringing = this.ringing.filter((r) => r.until > c.currentTime);
  }

  /** Quiet at once: paused, or gone elsewhere. */
  hush() {
    this.ringing.forEach((r) => r.hush());
    this.ringing = [];
  }
}
