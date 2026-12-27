/**
 * Retune's A/B player: the original take and its retuned copy start together, at the same
 * sample, each through its own gain, and switching between them only moves the gains (a few
 * milliseconds' crossfade). Nothing restarts, so the playhead never jumps.
 */
import { leaveFloor, synthSilenced, takeFloor } from './floor';

export type Side = 'original' | 'retuned';

export class ABPlayer {
  private gains: Record<Side, GainNode>;
  private buffers: Record<Side, AudioBuffer | null> = { original: null, retuned: null };
  private sources: AudioBufferSourceNode[] = [];
  private t0 = 0;
  private pausedAt = 0;
  private run = 0;
  private want: Side = 'retuned';
  playing = false;
  /** Played to the end, or stopped from outside (a call, Siri). */
  onEnded: (() => void) | null = null;

  constructor(private ctx: AudioContext) {
    const g = () => {
      const n = ctx.createGain();
      n.connect(ctx.destination);
      return n;
    };
    this.gains = { original: g(), retuned: g() };
    this.applyGains(false);
    // (An iPhone's own state, for a call or Siri: the context stays silent until it is resumed.)
    ctx.addEventListener('statechange', () => (ctx.state as string) === 'interrupted' && synthSilenced());
  }

  /** One thing sounds at a time (and the screen stays awake for it). */
  private yield = () => {
    this.pause();
    this.onEnded?.();
  };

  get duration(): number {
    return this.buffers.original?.duration ?? 0;
  }

  /** What's heard now: the retuned copy only once there is one. */
  get hearing(): Side {
    return this.want === 'retuned' && this.buffers.retuned ? 'retuned' : 'original';
  }

  get side(): Side {
    return this.want;
  }

  position(): number {
    const t = this.playing ? this.ctx.currentTime - this.t0 : this.pausedAt;
    return Math.max(0, Math.min(this.duration, t));
  }

  /** A new take (`keep`: the same take, so the playhead stays). */
  load(original: AudioBuffer, retuned: AudioBuffer | null, keep = false) {
    const pos = keep ? this.position() : 0;
    const was = this.playing && keep;
    this.halt();
    this.buffers = { original, retuned };
    this.pausedAt = Math.min(pos, this.duration);
    this.applyGains(false);
    if (was) this.start(this.pausedAt);
    else leaveFloor(this.yield);
  }

  /** The retuned copy arrived (or went): carries on from where it is. */
  setRetuned(b: AudioBuffer | null) {
    if (this.buffers.retuned === b) return;
    this.load(this.buffers.original!, b, true);
  }

  listen(side: Side) {
    this.want = side;
    this.applyGains(true);
  }

  play() {
    if (!this.buffers.original) return;
    takeFloor(this.yield, true);
    if (this.ctx.state !== 'running') void this.ctx.resume().catch(() => {});
    if (this.pausedAt >= this.duration - 0.01) this.pausedAt = 0;
    this.start(this.pausedAt);
  }

  pause() {
    this.pausedAt = this.position();
    this.halt();
    leaveFloor(this.yield);
  }

  seek(t: number) {
    this.pausedAt = Math.max(0, Math.min(this.duration, t));
    if (this.playing) this.start(this.pausedAt);
  }

  stop() {
    this.halt();
    this.pausedAt = 0;
    leaveFloor(this.yield);
  }

  private start(at: number) {
    this.halt();
    const run = ++this.run;
    const when = this.ctx.currentTime + 0.03;
    for (const side of ['original', 'retuned'] as const) {
      const b = this.buffers[side];
      if (!b) continue;
      const s = this.ctx.createBufferSource();
      s.buffer = b;
      s.connect(this.gains[side]);
      s.start(when, at);
      if (side === 'original')
        s.onended = () => {
          if (run !== this.run) return;
          this.playing = false;
          this.pausedAt = this.duration;
          this.sources = [];
          leaveFloor(this.yield);
          this.onEnded?.();
        };
      this.sources.push(s);
    }
    this.t0 = when - at;
    this.playing = true;
  }

  private halt() {
    this.run++;
    for (const s of this.sources) {
      s.onended = null;
      try {
        s.stop();
      } catch {
        /* not started */
      }
      s.disconnect();
    }
    this.sources = [];
    this.playing = false;
  }

  private applyGains(smooth: boolean) {
    const hear = this.hearing;
    for (const side of ['original', 'retuned'] as const) {
      const g = this.gains[side].gain;
      const v = side === hear ? 1 : 0;
      g.cancelScheduledValues(this.ctx.currentTime);
      if (smooth) g.setTargetAtTime(v, this.ctx.currentTime, 0.004);
      else g.value = v;
    }
  }

  dispose() {
    this.halt();
    leaveFloor(this.yield);
    this.gains.original.disconnect();
    this.gains.retuned.disconnect();
  }
}
