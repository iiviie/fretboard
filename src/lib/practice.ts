import { Clock, audio, chuck, click, hat, kick, pluck, snare, strum } from './audio';
import type { Stroke } from './song';
import type { ParsedTab } from './tabs';
import { beatClock, tempoPoints } from './track';

export interface PracticeOptions {
  bpm: number;
  beatsPerBar: number;
  beatsPerChord: number;
  strokes: Stroke[];
  division: number; // 8 or 16
  strum: boolean;
  drums: boolean;
  click: boolean;
  countIn: boolean;
  loop: boolean;
}

export interface PracticeCallbacks {
  /** Index into the chord sequence (or -1 during count-in). */
  onChord: (index: number) => void;
  onSlot: (slot: number, beat: number) => void;
  onEnd: () => void;
}

/**
 * Plays a chord sequence in time: strums the pattern, adds drums and a click,
 * and reports the current chord and strum slot back to the UI.
 */
export class PlayAlong {
  private clock: Clock;
  private from = 0;
  /** This run's count-in, fixed at start: the live opts never change it mid-run. */
  private countIn = true;

  constructor(
    /** `beats`: how long it lasts, where the song says (else all last `beatsPerChord`), `beat`: on which beat of its bar it comes. */
    private sequence: () => { notes: number[]; beats?: number; beat?: number }[],
    public opts: PracticeOptions,
    private cb: PracticeCallbacks,
  ) {
    this.clock = new Clock(
      () => 60 / this.opts.bpm / this.slotsPerBeat(),
      (step, time) => this.tick(step, time),
    );
  }

  private slotsPerBeat() {
    return Math.max(1, this.opts.division / 4);
  }

  get playing() {
    return this.clock.running;
  }

  /** `countIn`: a bar of clicks first (default: the options'); a restart after scrubbing has none. */
  start(fromIndex = 0, countIn = this.opts.countIn) {
    this.from = fromIndex;
    this.countIn = countIn;
    this.clock.start();
  }

  stop() {
    this.clock.stop();
  }

  private tick(step: number, time: number): boolean | void {
    const o = this.opts;
    const spb = this.slotsPerBeat();
    const countSlots = this.countIn ? o.beatsPerBar * spb : 0;
    const seq = this.sequence();

    if (step < countSlots) {
      if (step % spb === 0) {
        const beat = step / spb;
        click(time, beat === 0);
        this.clock.at(time, () => {
          this.cb.onChord(-1);
          this.cb.onSlot(-1, beat);
        });
      }
      return;
    }

    const s = step - countSlots;
    if (seq[this.from]?.beats) return this.inTime(seq, s, spb, time);
    const slotsPerChord = o.beatsPerChord * spb;
    let index = this.from + Math.floor(s / slotsPerChord);
    if (index >= seq.length) {
      if (!o.loop || !seq.length) {
        this.clock.at(time, () => this.cb.onEnd());
        return false;
      }
      // From the top, wherever this run began.
      index %= seq.length;
    }
    const inChord = s % slotsPerChord;
    const beatInBar = Math.floor(s / spb) % o.beatsPerBar;
    const slotInBeat = s % spb;
    const patternSlot = s % Math.max(1, o.strokes.length);

    if (inChord === 0) this.clock.at(time, () => this.cb.onChord(index));
    this.clock.at(time, () => this.cb.onSlot(patternSlot, beatInBar));

    if (o.strum) {
      const stroke = o.strokes[patternSlot] ?? '-';
      if (stroke !== '-') strum(seq[index].notes, time, stroke, 0.3, 60 / o.bpm * 2);
    }
    if (o.click && slotInBeat === 0) click(time, beatInBar === 0);
    if (o.drums) this.drums(beatInBar, slotInBeat, spb, time);
  }

  /** Each chord as long as the song has it. */
  private inTime(seq: { notes: number[]; beats?: number; beat?: number }[], s: number, spb: number, time: number): boolean | void {
    const o = this.opts;
    const long = (i: number) => Math.max(1, Math.round((seq[i].beats ?? o.beatsPerChord) * spb));
    let index = this.from;
    let left = s;
    while (left >= long(index)) {
      left -= long(index);
      if (++index < seq.length) continue;
      if (!o.loop) {
        this.clock.at(time, () => this.cb.onEnd());
        return false;
      }
      index = 0;
    }
    const slotInBeat = left % spb;
    const beatInBar = ((seq[index].beat ?? 0) + Math.floor(left / spb)) % o.beatsPerBar;
    // (From the bar's beginning, wherever the run began; a pattern of two bars goes by the run.)
    const inBar = beatInBar * spb + slotInBeat;
    const slot = (o.strokes.length > o.beatsPerBar * spb ? s : inBar) % Math.max(1, o.strokes.length);
    if (left === 0) this.clock.at(time, () => this.cb.onChord(index));
    this.clock.at(time, () => this.cb.onSlot(slot, beatInBar));
    const stroke = o.strokes[slot] ?? '-';
    // (A chord that comes where the pattern is silent is struck all the same.)
    if (o.strum && (stroke !== '-' || left === 0)) strum(seq[index].notes, time, stroke === '-' ? 'D' : stroke, 0.3, (60 / o.bpm) * 2);
    if (o.click && slotInBeat === 0) click(time, beatInBar === 0);
    if (o.drums) this.drums(beatInBar, slotInBeat, spb, time);
  }

  private drums(beat: number, slot: number, spb: number, time: number) {
    const bars = this.opts.beatsPerBar;
    const eighth = spb === 1 || slot === spb / 2 || slot === 0;
    if (eighth) hat(time, slot === 0 ? 0.16 : 0.1);
    if (slot !== 0) {
      // Push into beat 3 for a little groove in 4/4.
      if (bars === 4 && beat === 2 && slot === spb / 2) kick(time, 0.6);
      return;
    }
    if (bars === 3) {
      if (beat === 0) kick(time);
      else snare(time, 0.25);
      return;
    }
    if (beat === 0 || beat === 2) kick(time);
    if (beat === 1 || beat === 3) snare(time);
  }
}

export interface TabPlayOptions {
  bpm: number;
  /** How many dash-columns make one beat. */
  colsPerBeat: number;
  tuning: number[];
  loop: boolean;
  click: boolean;
}

/** Plays parsed ASCII tab, column by column, moving a cursor in the UI. */
export class TabPlayer {
  private clock: Clock;
  private col = 0;
  private startCol = 0;
  /** Which time through a repeated block (0 = the first). */
  private pass = 0;

  constructor(
    private tab: ParsedTab,
    public opts: TabPlayOptions,
    private onCol: (col: number) => void,
    private onEnd: () => void,
  ) {
    this.clock = new Clock(
      () => 60 / this.opts.bpm / this.opts.colsPerBeat,
      (step, time) => this.tick(step, time),
    );
  }

  get playing() {
    return this.clock.running;
  }

  start(fromCol = 0) {
    this.startCol = fromCol;
    this.col = fromCol;
    this.pass = 0;
    this.clock.start();
  }

  stop() {
    this.clock.stop();
  }

  private tick(step: number, time: number): boolean | void {
    // A block marked "x3" plays three times, then ends (or loops) as one.
    if (this.col >= this.tab.width && this.pass + 1 < (this.tab.repeat ?? 1)) {
      this.pass++;
      this.col = 0;
    }
    if (this.col >= this.tab.width) {
      this.pass = 0;
      if (!this.opts.loop) {
        this.clock.at(time, () => this.onEnd());
        return false;
      }
      this.col = this.startCol;
    }
    const col = this.col++;
    this.clock.at(time, () => this.onCol(col));
    if (this.opts.click && step % this.opts.colsPerBeat === 0) click(time, false);
    const ev = this.tab.events.find((e) => e.col === col);
    if (ev) {
      for (const n of ev.notes) {
        const midi = (this.opts.tuning[n.string] ?? 40) + n.fret;
        pluck(midi, time, 0.42, 1.8);
      }
    }
  }
}

export interface ScorePlayOptions {
  /** The tempo asked for: the notation's own (`written`) as it is, or all of it slower or faster. */
  bpm: number;
  /** The tempo the notation gives (default: `bpm`), and where it changes on the way. */
  written?: number;
  tempoMap?: { beat: number; bpm: number }[];
  click: boolean;
  /** Beats [from, to) to repeat, or null to play to the end. */
  loop: { from: number; to: number } | null;
}

interface TimedNote {
  t: number;
  dur: number;
  midi: number[];
  /** Muted notes in it: a short click, no pitch. */
  muted: boolean;
}

/**
 * Plays a timed score (see lib/flat.ts) note by note with exact rhythm, tempo changes and all.
 * position() maps the audio clock back to a beat, so the UI can draw a smooth cursor.
 *
 * Beats become seconds in two steps: the notation's own time (`score`, its tempo map), then how
 * fast that is played (`speed`), so a tempo set by hand scales every change alike.
 */
export class ScorePlayer {
  private notes: TimedNote[];
  private timer = 0;
  private next = 0;
  private nextClick = 0;
  private score: ReturnType<typeof beatClock>;
  private written: number;
  /** Time base segments: the notation's second s0 sounds at audio time t0. A new one starts on loops and tempo changes. */
  private segs: { t0: number; s0: number; speed: number }[] = [];
  private ended = false;

  constructor(
    events: { t: number; dur: number; notes: { string: number; fret: number; tied: boolean; dead?: boolean }[]; rest: boolean }[],
    /** What each string sounds at open (with the capo on). */
    open: number[],
    private total: number,
    private beatsPerBar: number,
    public opts: ScorePlayOptions,
    private onEnd: () => void,
  ) {
    this.written = opts.written ?? opts.bpm;
    this.score = beatClock(tempoPoints({ totalBeats: Math.max(total, 1), bpm: this.written, tempoMap: opts.tempoMap }));
    this.notes = events
      .filter((e) => !e.rest)
      .map((e) => {
        const struck = e.notes.filter((n) => !n.tied);
        return { t: e.t, dur: e.dur, midi: struck.filter((n) => !n.dead).map((n) => (open[n.string] ?? 40) + n.fret), muted: struck.some((n) => n.dead) };
      })
      .filter((n) => n.midi.length || n.muted);
  }

  get playing() {
    return this.timer !== 0;
  }

  private get seg() {
    return this.segs[this.segs.length - 1];
  }

  private get speed() {
    return this.opts.bpm / this.written;
  }

  private timeOf(beat: number) {
    return this.seg.t0 + (this.score.toTime(beat) - this.seg.s0) / this.seg.speed;
  }

  private indexAt(beat: number) {
    const i = this.notes.findIndex((n) => n.t >= beat - 1e-6);
    return i < 0 ? this.notes.length : i;
  }

  /** From here on, the notation runs from `beat` at audio time `t0`. */
  private from(beat: number, t0: number) {
    this.segs.push({ t0, s0: this.score.toTime(beat), speed: this.speed });
    if (this.segs.length > 8) this.segs.splice(0, this.segs.length - 8);
    this.next = this.indexAt(beat);
    this.nextClick = Math.ceil(beat - 1e-6);
  }

  start(fromBeat: number, countIn = true) {
    this.stop();
    const ctx = audio();
    const spb = (this.score.toTime(fromBeat + 1) - this.score.toTime(fromBeat)) / this.speed;
    const lead = countIn ? this.beatsPerBar * spb : 0;
    const t0 = ctx.currentTime + 0.1 + lead;
    for (let i = 0; i < (countIn ? this.beatsPerBar : 0); i++) click(t0 - lead + i * spb, i === 0);
    this.segs = [];
    this.from(fromBeat, t0);
    this.ended = false;
    this.timer = window.setInterval(() => this.tick(), 25);
    this.tick();
  }

  /** Change tempo without a jump: the current beat stays where it is. */
  setBpm(bpm: number) {
    this.opts.bpm = bpm;
    if (!this.playing) return;
    const now = audio().currentTime;
    const t0 = Math.max(now, this.seg.t0);
    const s0 = this.seg.s0 + (t0 - this.seg.t0) * this.seg.speed;
    // Notes already queued keep their times; everything after follows the new tempo.
    this.segs.push({ t0, s0, speed: this.speed });
  }

  /** Repeat these bars from now on. Playing somewhere else, it goes to their start. */
  setLoop(loop: ScorePlayOptions['loop']) {
    this.opts.loop = loop;
    const at = this.position();
    if (!loop || !this.playing || at === null || (at >= loop.from - 1e-6 && at < loop.to)) return;
    this.from(loop.from, audio().currentTime + 0.05);
  }

  /** Current beat, or null before the count-in ends. */
  position(): number | null {
    if (!this.segs.length) return null;
    const now = audio().currentTime;
    for (let i = this.segs.length - 1; i >= 0; i--) {
      const s = this.segs[i];
      if (now >= s.t0) return this.score.toBeat(s.s0 + (now - s.t0) * s.speed);
    }
    return null;
  }

  stop() {
    if (this.timer) clearInterval(this.timer);
    this.timer = 0;
  }

  private tick() {
    const ctx = audio();
    const horizon = ctx.currentTime + 0.15;
    const end = this.opts.loop ? this.opts.loop.to : this.total;
    for (;;) {
      const n = this.notes[this.next];
      const clickDue = this.opts.click && this.nextClick < end && this.timeOf(this.nextClick) < horizon;
      const noteDue = n && n.t < end - 1e-6 && this.timeOf(n.t) < horizon;
      if (clickDue && (!noteDue || this.nextClick <= n.t)) {
        click(Math.max(ctx.currentTime, this.timeOf(this.nextClick)), this.nextClick % this.beatsPerBar === 0);
        this.nextClick++;
        continue;
      }
      if (noteDue) {
        const t = Math.max(ctx.currentTime, this.timeOf(n.t));
        const ring = Math.min(3, this.timeOf(n.t + n.dur) - this.timeOf(n.t) + 0.35);
        n.midi.forEach((m, k) => pluck(m, t + k * 0.008, 0.42, ring));
        if (n.muted) chuck(t, 0.35);
        this.next++;
        continue;
      }
      break;
    }
    if (this.timeOf(end) < horizon) {
      if (this.opts.loop) this.from(this.opts.loop.from, this.timeOf(end));
      else if (!this.ended && ctx.currentTime >= this.timeOf(end)) {
        this.ended = true;
        this.stop();
        this.onEnd();
      }
    }
  }
}
