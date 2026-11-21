import { Clock, click, hat, kick, pluck, snare, strum } from './audio';
import type { Stroke } from './song';
import type { ParsedTab } from './tabs';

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

  constructor(
    private sequence: () => { notes: number[] }[],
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

  start(fromIndex = 0) {
    this.from = fromIndex;
    this.clock.start();
  }

  stop() {
    this.clock.stop();
  }

  private tick(step: number, time: number): boolean | void {
    const o = this.opts;
    const spb = this.slotsPerBeat();
    const countSlots = o.countIn ? o.beatsPerBar * spb : 0;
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
    const slotsPerChord = o.beatsPerChord * spb;
    let index = this.from + Math.floor(s / slotsPerChord);
    if (index >= seq.length) {
      if (!o.loop || !seq.length) {
        this.clock.at(time, () => this.cb.onEnd());
        return false;
      }
      index = this.from + ((index - this.from) % (seq.length - this.from));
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
    this.clock.start();
  }

  stop() {
    this.clock.stop();
  }

  private tick(step: number, time: number): boolean | void {
    if (this.col >= this.tab.width) {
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
