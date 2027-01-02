/** Hearing a song from a file the visitor has, without sending it anywhere: what a page calls. The work is src/lib/hear/worker.ts's. */
import { SR } from './front';
import type { Size } from './models';
import type { Answer, Ask } from './worker';

export type HeardSong = Extract<Answer, { kind: 'done' }>;
export class CantHear extends Error {
  constructor(
    readonly why: 'short' | 'networks' | 'other' | 'unreadable' | 'stopped',
    message: string,
  ) {
    super(message);
  }
}

/** A sound file as the listener takes it: mono at 22050, all sides averaged. The browser reads the file, whatever kinds it can. */
export async function soundOf(file: ArrayBuffer): Promise<Float32Array> {
  let b: AudioBuffer;
  try {
    b = await new OfflineAudioContext(1, 1, SR).decodeAudioData(file);
  } catch (e) {
    throw new CantHear('unreadable', (e as Error).message);
  }
  const y = b.getChannelData(0).slice();
  for (let c = 1; c < b.numberOfChannels; c++) {
    const x = b.getChannelData(c);
    for (let i = 0; i < y.length; i++) y[i] += x[i];
  }
  if (b.numberOfChannels > 1) for (let i = 0; i < y.length; i++) y[i] /= b.numberOfChannels;
  return y;
}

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

/** The song in a sound (soundOf), which is given away. Where the graphics card fails the processor does it, from the start. */
export async function hearSong(y: Float32Array, how: How): Promise<HeardSong> {
  const gpu = how.gpu ?? true;
  const once = (y: Float32Array, gpu: boolean) =>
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
      w.onerror = (e) => end(() => reject(new CantHear('other', e.message || 'the listener didn’t start')));
      w.onmessage = ({ data }: MessageEvent<Answer>) => {
        if (data.kind === 'step') how.step?.(data);
        else if (data.kind === 'done') end(() => resolve(data));
        else end(() => reject(new CantHear(data.why, data.message)));
      };
      const ask: Ask = { y, models: how.models, size: how.size ?? 'half', gpu, threads: how.threads, keep: how.keep };
      w.postMessage(ask, [y.buffer]);
    });
  if (!gpu) return once(y, false);
  const spare = y.slice();
  try {
    return await once(y, true);
  } catch (e) {
    if (!(e instanceof CantHear) || e.why !== 'other') throw e;
    return once(spare, false);
  }
}
