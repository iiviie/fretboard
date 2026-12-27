/**
 * Tiny synth: Karplus–Strong plucked strings, strums, a drum kit and a click.
 * Everything is generated in the browser, so there are no samples to download.
 */
import { playbackSession, synthSilenced } from './floor';
import { midiToFreq } from './music';

let ctx: AudioContext | null = null;
let master: GainNode;
let guitarBus: GainNode;
let drumBus: GainNode;
let clickBus: GainNode;
const strings = new Map<number, AudioBuffer>();
let noise: AudioBuffer;

export const mix = { guitar: 0.9, drums: 0.7, click: 0.6 };

export function audio(): AudioContext {
  if (!ctx) {
    ctx = new AudioContext({ latencyHint: 'interactive' });
    // An iPhone takes the sound away for a call or Siri ('interrupted', and it stays so): the synth stops, and says so.
    ctx.addEventListener('statechange', () => (ctx!.state as string) === 'interrupted' && synthSilenced());
    master = ctx.createGain();
    master.gain.value = 0.9;
    const comp = ctx.createDynamicsCompressor();
    comp.threshold.value = -14;
    comp.ratio.value = 3;
    master.connect(comp).connect(ctx.destination);

    guitarBus = ctx.createGain();
    const body = ctx.createBiquadFilter();
    body.type = 'peaking';
    body.frequency.value = 220;
    body.gain.value = 4;
    body.Q.value = 1.2;
    const tone = ctx.createBiquadFilter();
    tone.type = 'lowpass';
    tone.frequency.value = 5200;
    guitarBus.connect(body).connect(tone).connect(master);
    drumBus = ctx.createGain();
    drumBus.connect(master);
    clickBus = ctx.createGain();
    clickBus.connect(master);

    noise = ctx.createBuffer(1, ctx.sampleRate, ctx.sampleRate);
    const d = noise.getChannelData(0);
    for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1;
  }
  playbackSession();
  // ('suspended', or an iPhone's 'interrupted')
  if (ctx.state !== 'running') void ctx.resume().catch(() => {});
  guitarBus.gain.value = mix.guitar;
  drumBus.gain.value = mix.drums;
  clickBus.gain.value = mix.click;
  return ctx;
}

export function setMix(part: keyof typeof mix, value: number) {
  mix[part] = value;
  if (!ctx) return;
  ({ guitar: guitarBus, drums: drumBus, click: clickBus })[part].gain.setTargetAtTime(value, ctx.currentTime, 0.02);
}

/** Karplus–Strong: a burst of noise fed through a tuned, slightly lossy delay line. */
function stringBuffer(midi: number): { buffer: AudioBuffer; rate: number } {
  const c = audio();
  const sr = c.sampleRate;
  const f = midiToFreq(midi);
  const period = Math.max(2, Math.round(sr / f));
  let buffer = strings.get(midi);
  if (!buffer) {
    const seconds = 2.6;
    buffer = c.createBuffer(1, Math.floor(sr * seconds), sr);
    const y = buffer.getChannelData(0);
    // Softer pick for low strings, brighter for high.
    const bright = Math.min(0.85, 0.35 + (midi - 40) / 60);
    let prev = 0;
    for (let i = 0; i < period; i++) {
      const n = Math.random() * 2 - 1;
      prev = prev + bright * (n - prev);
      y[i] = prev;
    }
    const loss = 0.4985 + Math.min(0.0012, (64 - midi) * 0.00002);
    for (let i = period; i < y.length; i++) y[i] = loss * (y[i - period] + y[i - period - 1 >= 0 ? i - period - 1 : 0]);
    let peak = 0;
    for (let i = 0; i < y.length; i++) peak = Math.max(peak, Math.abs(y[i]));
    for (let i = 0; i < y.length; i++) y[i] /= peak || 1;
    strings.set(midi, buffer);
  }
  return { buffer, rate: f / (sr / period) };
}

/** Strings sounding or about to. */
const ringing = new Set<GainNode>();

/** Stop means stop: strings still ringing are damped (over a few hundredths of a second, so nothing clicks). */
export function hushStrings() {
  if (!ctx) return;
  const t = ctx.currentTime;
  for (const g of ringing) {
    g.gain.cancelScheduledValues(t);
    // (A note not begun yet has no value of its own to fade from: it never begins.)
    g.gain.setTargetAtTime(0, t, 0.02);
  }
  ringing.clear();
}

/** One string: how loud (`gain`), and how long it rings (`length`, seconds) before it is damped. Answers a way to stop it at once (even before it has sounded). */
export function pluck(midi: number, time: number, gain = 0.5, length = 2.4): () => void {
  const c = audio();
  const { buffer, rate } = stringBuffer(midi);
  const src = c.createBufferSource();
  src.buffer = buffer;
  src.playbackRate.value = rate;
  const g = c.createGain();
  g.gain.setValueAtTime(gain, time);
  g.gain.setTargetAtTime(0, time + length, 0.08);
  src.connect(g).connect(guitarBus);
  ringing.add(g);
  src.onended = () => void ringing.delete(g);
  src.start(time);
  src.stop(time + length + 0.5);
  return () => {
    const now = c.currentTime;
    // Not struck yet: it never is.
    if (now < time) return src.stop(0);
    g.gain.cancelScheduledValues(now);
    g.gain.setTargetAtTime(0, now, 0.015);
    src.stop(now + 0.1);
  };
}

/** Strum a chord. "D" goes low→high, "U" high→low; lowercase = muted "chuck". */
export function strum(midis: number[], time: number, stroke: 'D' | 'U' | 'd' | 'u', gain = 0.32, ring = 1.6) {
  if (!midis.length) return;
  if (stroke === 'd' || stroke === 'u') return chuck(time, stroke === 'd' ? 0.5 : 0.35);
  const order = stroke === 'D' ? midis : [...midis].reverse().slice(0, Math.max(3, midis.length - 2));
  const spread = stroke === 'D' ? 0.014 : 0.01;
  const level = stroke === 'D' ? gain : gain * 0.7;
  order.forEach((m, i) => pluck(m, time + i * spread, level * (1 - i * 0.04), ring));
}

/** A muted stroke: the strings' click, no pitch. */
export function chuck(time: number, gain: number) {
  const c = audio();
  const src = c.createBufferSource();
  src.buffer = noise;
  const bp = c.createBiquadFilter();
  bp.type = 'bandpass';
  bp.frequency.value = 1400;
  bp.Q.value = 0.9;
  const g = c.createGain();
  g.gain.setValueAtTime(gain, time);
  g.gain.exponentialRampToValueAtTime(0.001, time + 0.05);
  src.connect(bp).connect(g).connect(guitarBus);
  src.start(time, Math.random() * 0.5);
  src.stop(time + 0.07);
}

export function click(time: number, accent: boolean) {
  const c = audio();
  const o = c.createOscillator();
  o.frequency.value = accent ? 1760 : 1175;
  const g = c.createGain();
  g.gain.setValueAtTime(accent ? 0.5 : 0.3, time);
  g.gain.exponentialRampToValueAtTime(0.001, time + 0.04);
  o.connect(g).connect(clickBus);
  o.start(time);
  o.stop(time + 0.05);
}

export function kick(time: number, gain = 0.9) {
  const c = audio();
  const o = c.createOscillator();
  o.frequency.setValueAtTime(140, time);
  o.frequency.exponentialRampToValueAtTime(42, time + 0.12);
  const g = c.createGain();
  g.gain.setValueAtTime(gain, time);
  g.gain.exponentialRampToValueAtTime(0.001, time + 0.35);
  o.connect(g).connect(drumBus);
  o.start(time);
  o.stop(time + 0.4);
}

export function snare(time: number, gain = 0.5) {
  const c = audio();
  const src = c.createBufferSource();
  src.buffer = noise;
  const hp = c.createBiquadFilter();
  hp.type = 'highpass';
  hp.frequency.value = 1200;
  const g = c.createGain();
  g.gain.setValueAtTime(gain, time);
  g.gain.exponentialRampToValueAtTime(0.001, time + 0.18);
  src.connect(hp).connect(g).connect(drumBus);
  src.start(time, Math.random() * 0.5);
  src.stop(time + 0.2);
  const o = c.createOscillator();
  o.type = 'triangle';
  o.frequency.setValueAtTime(190, time);
  o.frequency.exponentialRampToValueAtTime(120, time + 0.08);
  const og = c.createGain();
  og.gain.setValueAtTime(gain * 0.7, time);
  og.gain.exponentialRampToValueAtTime(0.001, time + 0.1);
  o.connect(og).connect(drumBus);
  o.start(time);
  o.stop(time + 0.12);
}

export function hat(time: number, gain = 0.16, open = false) {
  const c = audio();
  const src = c.createBufferSource();
  src.buffer = noise;
  const hp = c.createBiquadFilter();
  hp.type = 'highpass';
  hp.frequency.value = 7500;
  const g = c.createGain();
  const len = open ? 0.25 : 0.045;
  g.gain.setValueAtTime(gain, time);
  g.gain.exponentialRampToValueAtTime(0.001, time + len);
  src.connect(hp).connect(g).connect(drumBus);
  src.start(time, Math.random() * 0.5);
  src.stop(time + len + 0.02);
}

/**
 * A look-ahead scheduler. `tick` is asked to schedule each step slightly before
 * it is due; UI callbacks queued with `at` fire on the animation frame when
 * their audio time arrives, so visuals stay in sync with what you hear.
 */
export class Clock {
  private timer: number | null = null;
  private raf = 0;
  private queue: { time: number; fn: () => void }[] = [];
  private next = 0;
  private step = 0;
  running = false;

  constructor(
    private stepSeconds: () => number,
    private tick: (step: number, time: number) => boolean | void,
  ) {}

  start(delay = 0.08) {
    const c = audio();
    this.stop();
    this.running = true;
    this.next = c.currentTime + delay;
    this.step = 0;
    this.timer = window.setInterval(() => this.pump(), 25);
    this.pump();
    const frame = () => {
      const now = c.currentTime - (c.outputLatency || 0);
      while (this.queue.length && this.queue[0].time <= now) this.queue.shift()!.fn();
      if (this.running || this.queue.length) this.raf = requestAnimationFrame(frame);
    };
    this.raf = requestAnimationFrame(frame);
  }

  at(time: number, fn: () => void) {
    this.queue.push({ time, fn });
    this.queue.sort((a, b) => a.time - b.time);
  }

  private pump() {
    const c = audio();
    while (this.running && this.next < c.currentTime + 0.15) {
      const done = this.tick(this.step, this.next);
      if (done === false) {
        this.running = false;
        if (this.timer) clearInterval(this.timer);
        this.timer = null;
        break;
      }
      this.next += this.stepSeconds();
      this.step++;
    }
  }

  stop() {
    this.running = false;
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
    cancelAnimationFrame(this.raf);
    this.queue = [];
  }
}
