/**
 * Recording a take for Retune: the microphone as it is (no echo cancelling, noise suppression or
 * automatic gain, which would smear a guitar's attack and level), mono, captured sample by sample
 * through an AudioWorklet at the audio context's own rate. No MediaRecorder: its codec is lossy.
 */
import { leaveFloor, microphone, takeFloor } from './floor';

/** The worklet: hands the main thread its input in ~43 ms blocks (transferred, not copied). */
const WORKLET = `
class TakeCapture extends AudioWorkletProcessor {
  constructor() {
    super();
    this.on = true;
    this.buf = new Float32Array(2048);
    this.n = 0;
    this.port.onmessage = (e) => {
      if (e.data !== 'stop') return;
      this.flush();
      this.port.postMessage('stopped');
      this.on = false;
    };
  }
  flush() {
    if (!this.n) return;
    const block = this.buf.slice(0, this.n);
    this.n = 0;
    this.port.postMessage(block, [block.buffer]);
  }
  process(inputs) {
    const ch = inputs[0] && inputs[0][0];
    if (ch && this.on) {
      for (let i = 0; i < ch.length; i++) {
        this.buf[this.n++] = ch[i];
        if (this.n === this.buf.length) this.flush();
      }
    }
    return this.on;
  }
}
registerProcessor('take-capture', TakeCapture);
`;

const loaded = new WeakSet<BaseAudioContext>();

async function addWorklet(ctx: AudioContext) {
  if (loaded.has(ctx)) return;
  const url = URL.createObjectURL(new Blob([WORKLET], { type: 'text/javascript' }));
  try {
    await ctx.audioWorklet.addModule(url);
    loaded.add(ctx);
  } finally {
    URL.revokeObjectURL(url);
  }
}

/** What the page says when the microphone can't be had: one quiet line. */
export function micProblem(e: unknown): string {
  const name = (e as { name?: string } | null)?.name ?? '';
  if (name === 'NotAllowedError' || name === 'SecurityError') return 'the microphone is blocked · allow it for this site, or use a file';
  if (name === 'NotFoundError' || name === 'OverconstrainedError') return 'no microphone found · use a file';
  if (name === 'NotReadableError' || name === 'AbortError') return 'the microphone is busy in another app · or use a file';
  if (name === 'NoMic') return 'recording needs https or localhost here · use a file';
  return `couldn’t record · ${(e as Error)?.message || 'unknown error'}`;
}

export interface Recording {
  /** Samples so far. */
  readonly frames: number;
  readonly sampleRate: number;
  /** The loudest sample since last asked (for the meter), and whether any clipped. */
  takePeak(): { peak: number; clipped: boolean };
  /** Every block so far (the live waveform reads it). */
  readonly blocks: readonly Float32Array[];
  /** The whole take, the microphone let go. */
  stop(): Promise<Float32Array>;
  /** Let go without keeping anything. */
  cancel(): void;
}

/** A sample at or over this is taken as clipped (the converter's ceiling, give or take). */
export const CLIP = 0.995;

/**
 * Open the microphone (`deviceId`, or the system's default) and start recording at once.
 * Rejects with the getUserMedia error (see `micProblem`).
 */
export async function record(ctx: AudioContext, deviceId?: string): Promise<Recording> {
  if (!navigator.mediaDevices?.getUserMedia) throw Object.assign(new Error('no getUserMedia'), { name: 'NoMic' });
  // An iPhone has to be told the page records as well as plays; and a screen that sleeps would end the take.
  const take = () => {};
  microphone(true);
  takeFloor(take);
  const letGo = () => {
    leaveFloor(take);
    microphone(false);
  };
  const stream = await navigator.mediaDevices
    .getUserMedia({
      audio: {
        ...(deviceId ? { deviceId: { exact: deviceId } } : {}),
        echoCancellation: false,
        noiseSuppression: false,
        autoGainControl: false,
        channelCount: 1,
      },
    })
    .catch((e) => {
      letGo();
      throw e;
    });
  const release = () => {
    stream.getTracks().forEach((t) => t.stop());
    letGo();
  };
  try {
    await addWorklet(ctx);
    // Not awaited: without a click or key behind it, resume() waits for one, and the take shouldn't.
    if (ctx.state !== 'running') void ctx.resume().catch(() => {});
  } catch (e) {
    release();
    throw e;
  }
  const source = ctx.createMediaStreamSource(stream);
  const node = new AudioWorkletNode(ctx, 'take-capture', { numberOfInputs: 1, numberOfOutputs: 1, channelCount: 1, channelCountMode: 'explicit', channelInterpretation: 'speakers' });
  // Silent, but connected, so the browser keeps the worklet running.
  const mute = ctx.createGain();
  mute.gain.value = 0;
  source.connect(node).connect(mute).connect(ctx.destination);

  const blocks: Float32Array[] = [];
  let frames = 0;
  let peak = 0;
  let clipped = false;
  let stopped: (() => void) | null = null;
  node.port.onmessage = (e) => {
    if (e.data === 'stopped') return stopped?.();
    const b = e.data as Float32Array;
    blocks.push(b);
    frames += b.length;
    for (let i = 0; i < b.length; i++) {
      const a = Math.abs(b[i]);
      if (a > peak) peak = a;
    }
    if (peak >= CLIP) clipped = true;
  };
  const end = () => {
    node.port.onmessage = null;
    source.disconnect();
    node.disconnect();
    mute.disconnect();
    release();
  };
  return {
    get frames() {
      return frames;
    },
    sampleRate: ctx.sampleRate,
    blocks,
    takePeak() {
      const r = { peak, clipped };
      peak = 0;
      clipped = false;
      return r;
    },
    stop() {
      return new Promise<Float32Array>((ok) => {
        const finish = () => {
          end();
          const out = new Float32Array(frames);
          let at = 0;
          for (const b of blocks) out.set(b, (at += b.length) - b.length);
          ok(out);
        };
        // The worklet's last partial block, then done (or done anyway if it never answers).
        const t = setTimeout(finish, 500);
        stopped = () => (clearTimeout(t), finish());
        node.port.postMessage('stop');
      });
    },
    cancel: end,
  };
}

/** The microphones there are (names only once the page may use one). */
export async function microphones(): Promise<{ id: string; label: string }[]> {
  if (!navigator.mediaDevices?.enumerateDevices) return [];
  const all = await navigator.mediaDevices.enumerateDevices();
  return all
    .filter((d) => d.kind === 'audioinput' && d.deviceId && d.deviceId !== 'default' && d.deviceId !== 'communications')
    .map((d, i) => ({ id: d.deviceId, label: shortMicName(d.label) || `microphone ${i + 1}` }));
}

/** "MacBook Pro Microphone (Built-in)" → "MacBook Pro Microphone"; "Default - X" → "X". */
export function shortMicName(label: string): string {
  return label
    .replace(/^(Default|Communications)\s*-\s*/i, '')
    .replace(/\s*\([0-9a-f]{4}:[0-9a-f]{4}\)\s*$/i, '')
    .replace(/\s*\((Built-in|Virtual)\)\s*$/i, '')
    .trim();
}
