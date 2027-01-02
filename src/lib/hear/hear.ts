/** Hearing a song from a file the visitor has, without sending it anywhere: what a page calls. The work is src/lib/hear/worker.ts's. */
import { SR } from './front';
import type { Size } from './models';
import type { Answer, Ask, Why } from './worker';

export type HeardSong = Extract<Answer, { kind: 'done' }>;
export class CantHear extends Error {
  constructor(
    readonly why: Why | 'unreadable' | 'stopped',
    message: string,
    /** The graphics card was at it: the processor may still do it. */
    readonly card = false,
  ) {
    super(message);
  }
}

export interface Sound {
  /** Mono at 22050, all sides averaged: what the listener takes. */
  y: Float32Array;
  /** Half of what the two sides differ in; none for a sound of one channel, or of more than two. */
  side?: Float32Array;
}
/** A sound file as it is heard. The browser reads the file, whatever kinds it can. `file` is given away. */
export async function soundIn(file: ArrayBuffer): Promise<Sound> {
  let b: AudioBuffer;
  try {
    b = await new OfflineAudioContext(1, 1, SR).decodeAudioData(file);
  } catch (e) {
    if (e instanceof RangeError) throw new CantHear('memory', e.message);
    throw new CantHear('unreadable', (e as Error).message);
  }
  const y = b.getChannelData(0).slice();
  const side = b.numberOfChannels === 2 ? b.getChannelData(1).slice() : undefined;
  if (side) for (let i = 0; i < y.length; i++) side[i] = (y[i] - side[i]) / 2;
  for (let c = 1; c < b.numberOfChannels; c++) {
    const x = b.getChannelData(c);
    for (let i = 0; i < y.length; i++) y[i] += x[i];
  }
  if (b.numberOfChannels > 1) for (let i = 0; i < y.length; i++) y[i] /= b.numberOfChannels;
  return { y, side };
}
export const soundOf = async (file: ArrayBuffer): Promise<Float32Array> => (await soundIn(file)).y;

export interface How {
  /** The folder the networks are in, with its last slash. */
  models: string;
  size?: Size;
  gpu?: boolean;
  threads?: number;
  keep?: boolean;
  signal?: AbortSignal;
  step?: (at: Extract<Answer, { kind: 'step' }>) => void;
}

/** The song in a sound (soundIn, or soundOf), which is given away. Where the graphics card fails the processor does it, from the start. */
export async function hearSong(sound: Sound | Float32Array, how: How): Promise<HeardSong> {
  const gpu = how.gpu ?? 'gpu' in navigator;
  const given = sound instanceof Float32Array ? { y: sound } : sound;
  const once = ({ y, side }: Sound, gpu: boolean) =>
    new Promise<HeardSong>((resolve, reject) => {
      const w = new Worker(new URL('./worker.ts', import.meta.url), { type: 'module' });
      const stop = () => end(() => reject(new CantHear('stopped', 'stopped')));
      const end = (then: () => void) => {
        w.terminate();
        how.signal?.removeEventListener('abort', stop);
        then();
      };
      if (how.signal?.aborted) return stop();
      how.signal?.addEventListener('abort', stop);
      // (A program that couldn't be fetched says nothing of why; one that went wrong does.)
      w.onerror = (e) => end(() => reject(e.message ? new CantHear('other', e.message) : new CantHear('networks', 'the listener couldn’t be fetched')));
      w.onmessage = ({ data }: MessageEvent<Answer>) => {
        if (data.kind === 'step') how.step?.(data);
        else if (data.kind === 'done') end(() => resolve(data));
        else end(() => reject(new CantHear(data.why, data.message, data.card)));
      };
      const ask: Ask = { y, side, models: how.models, size: how.size ?? 'half', gpu, threads: how.threads, keep: how.keep };
      w.postMessage(ask, side ? [y.buffer, side.buffer] : [y.buffer]);
    });
  if (!gpu) return once(given, false);
  const spare = { y: given.y.slice(), side: given.side?.slice() };
  try {
    return await once(given, true);
  } catch (e) {
    // (Of memory too: it may be the card's that was too little.)
    if (!(e instanceof CantHear) || !e.card || (e.why !== 'other' && e.why !== 'memory')) throw e;
    return once(spare, false);
  }
}
