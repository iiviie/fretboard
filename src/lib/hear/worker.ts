/**
 * Hears a song in the visitor's own browser, away from the page: a sound in, the song as it is written down out. It asks for the networks' files and for nothing
 * else, and sends nothing anywhere. src/lib/hear/hear.ts starts it.
 */
import type * as Ort from 'onnxruntime-web';
import { earFrom, type EarTab } from '../ear';
import type { Heard } from './decide';
import { bassOf, chromaOf, loudness, logMel, Sound, spectrum, SR, tuningOf } from './front';
import { tell, type Told } from './listen';
import { addressOf, NETS, SHELF, type Size } from './models';
import { beatSteps, chordSteps, hearBeats, hearChords, hearNotes, noteSteps, type NetName, type Run } from './nets';
import { halves, type Mat } from './num';
import { gridOf, rhythmOf } from './tab';
import { middleOf } from './voice';

export interface Ask {
  /** Mono at 22050. */
  y: Float32Array;
  /** What its two sides differ in, where it has two: for the words (./voice.ts). */
  side?: Float32Array;
  /** The folder the networks are in, with its last slash. */
  models: string;
  size: Size;
  /** The graphics card, where there is a way to it. */
  gpu: boolean;
  threads?: number;
  /** What was heard is sent back too: for scripts/ear/browser. */
  keep?: boolean;
}
/** short: no song. networks: their files didn't come. memory: the device hasn't enough. */
export type Why = 'short' | 'networks' | 'memory' | 'other';
export type Answer =
  | { kind: 'step'; at: 'networks' | 'sound' | 'chords' | 'rhythm'; done: number }
  | { kind: 'done'; told: Told; tab: EarTab | null; /** How loud the middle is (./voice.ts). */ middle: Float32Array; by: 'webgpu' | 'wasm'; took: Record<string, number>; heard?: Heard & { onset: Mat } }
  | { kind: 'failed'; why: Why; message: string; /** It was the graphics card's. */ card: boolean };

const LEAST = 10; // a shorter recording is no song, s
const say = (a: Answer, give: Transferable[] = []) => (self as unknown as Worker).postMessage(a, give);

class Failed extends Error {
  constructor(
    readonly why: Why,
    message: string,
  ) {
    super(message);
  }
}

const hex = (b: ArrayBuffer) => [...new Uint8Array(b)].map((x) => x.toString(16).padStart(2, '0')).join('');

/** A network's file: from this browser's own shelf, or fetched and put there. One that isn't what it should be is not used. */
async function file(ask: Ask, net: NetName, got: (bytes: number) => void): Promise<Uint8Array> {
  const { file, bytes, sha256 } = NETS[ask.size][net];
  const url = addressOf(ask.models, NETS[ask.size][net]);
  const right = async (b: Uint8Array) => b.length === bytes && (!globalThis.crypto?.subtle || hex(await crypto.subtle.digest('SHA-256', b as BufferSource)) === sha256);
  const shelf = await globalThis.caches?.open(SHELF).catch(() => undefined);
  const had = await shelf?.match(url).catch(() => undefined);
  if (had) {
    const b = new Uint8Array(await had.arrayBuffer());
    if (await right(b)) return got(bytes), b;
    await shelf!.delete(url);
  }
  const r = await fetch(url, { credentials: 'omit', referrerPolicy: 'no-referrer' }).catch((e: Error) => {
    throw new Failed('networks', `${file}: ${e.message}`);
  });
  if (!r.ok || !r.body) throw new Failed('networks', `${file}: ${r.status}`);
  const b = new Uint8Array(bytes);
  let at = 0;
  for (const reader = r.body.getReader(); ; ) {
    const { done, value } = await reader.read().catch((e: Error) => {
      throw new Failed('networks', `${file}: ${e.message}`);
    });
    if (done) break;
    if (at + value.length > bytes) throw new Failed('networks', `${file}: not the file it was`);
    b.set(value, at);
    at += value.length;
    got(value.length);
  }
  if (at !== bytes || !(await right(b))) throw new Failed('networks', `${file}: not the file it was`);
  // (A browser that keeps nothing, in a private window or with a full disk, fetches it again another time.)
  await shelf?.put(url, new Response(b as BodyInit, { headers: { 'content-type': 'application/octet-stream' } })).catch(() => {});
  return b;
}

/** Whether onnxruntime can use the graphics card here: it waits for it by way of JSPI, which Chrome has had since 137. */
async function card(): Promise<boolean> {
  if (!('Suspending' in WebAssembly)) return false;
  const gpu = (navigator as unknown as { gpu?: { requestAdapter(): Promise<unknown> } }).gpu;
  return !!(await gpu?.requestAdapter().catch(() => null));
}

let onCard = false;
async function hear(ask: Ask): Promise<void> {
  const { y } = ask;
  if (y.length < LEAST * SR) throw new Failed('short', `the recording is only ${Math.round(y.length / SR)} s long`);
  const took: Record<string, number> = {};
  const timed = async <T>(name: string, f: () => T | Promise<T>): Promise<T> => {
    const t = performance.now();
    const r = await f();
    took[name] = (took[name] ?? 0) + Math.round(performance.now() - t);
    return r;
  };

  const names: NetName[] = ['beats_small0', 'btc', 'two', 'notes'];
  const all = names.reduce((a, n) => a + NETS[ask.size][n].bytes, 0);
  let bytes = 0;
  const gpu = ask.gpu && (await card());
  onCard = gpu;
  const by = gpu ? 'webgpu' : 'wasm';
  const [ort, ...files] = await timed('networks', () =>
    Promise.all([
      (gpu ? import('onnxruntime-web/jspi') : import('onnxruntime-web/wasm')).catch((e: Error) => {
        throw new Failed('networks', e.message);
      }) as Promise<typeof Ort>,
      ...names.map((n) => file(ask, n, (x) => say({ kind: 'step', at: 'networks', done: (bytes += x) / all }))),
    ]),
  );
  if (ask.threads) ort.env.wasm.numThreads = ask.threads;

  /** One network at a time: it goes when it has said what it had to. */
  const withNet = async <T>(net: NetName, f: (run: Run) => Promise<T>): Promise<T> => {
    const i = names.indexOf(net);
    const s = await timed(`${net} ready`, () => ort.InferenceSession.create(files[i], { executionProviders: [by], graphOptimizationLevel: 'all' }));
    files[i] = new Uint8Array();
    try {
      return await timed(net, () =>
        f(async (_, x, dims) => {
          const input = new ort.Tensor('float32', x, dims);
          const out = await s.run({ [s.inputNames[0]]: input });
          const got = Object.fromEntries(await Promise.all(Object.entries(out).map(async ([k, t]) => [k, (await t.getData()) as Float32Array] as const)));
          return got;
        }),
      );
    } finally {
      await s.release();
    }
  };

  say({ kind: 'step', at: 'sound', done: 0 });
  const s = new Sound(y);
  const mel = await timed('sound', () => logMel(y));
  const tune = await timed('sound', () => tuningOf(y));
  const spec = await timed('sound', () => spectrum(s, tune));
  const chroma = await timed('sound', () => chromaOf(s, tune));
  const bass = await timed('sound', () => bassOf(s, tune));
  const rms = loudness(y);
  s.free();
  const middle = await timed('sound', () => middleOf(y, ask.side ?? null, SR));
  delete ask.side;

  // (Of all the asking, the chords' two networks are by far the most.)
  const weigh = { beats: 3 * beatSteps(mel.n), chords: 6 * chordSteps(spec.n), notes: noteSteps(y.length) / 4 };
  const work = weigh.beats + 2 * weigh.chords + weigh.notes;
  let done = 0;
  const step = (x: number, at: 'chords' | 'rhythm') => () => say({ kind: 'step', at, done: Math.min(1, (done += x) / work) });
  const beat = await withNet('beats_small0', (run) => hearBeats(run, mel, step(3, 'rhythm')));
  const btc = await withNet('btc', (run) => hearChords(run, 'btc', spec, step(6, 'chords')));
  const two = await withNet('two', (run) => hearChords(run, 'two', spec, step(6, 'chords')));
  const { onset, ...strikes } = await withNet('notes', (run) => hearNotes(run, y, step(0.25, 'rhythm')));

  // (As the Python keeps them: what is alike there is alike here.)
  const kept = (m: Mat): Mat => ({ ...m, v: halves(m.v) });
  const heard: Heard = { seconds: y.length / SR, tune, rms, beat: kept(beat), btc_w_n: kept(btc), two_w_n: kept(two), chroma_w: kept(chroma), bass_w: kept(bass) };
  const told = await timed('rules', () => tell(heard));
  const tab = await timed('rules', () => {
    try {
      const grid = gridOf(earFrom(told, 'audio/x.0000000000000000.m4a', 'x'));
      return grid && rhythmOf(grid, { onset, ...strikes });
    } catch {
      return null; // nothing was heard surely enough to be shown: earFrom says so to whoever asks it for the page
    }
  });
  say({ kind: 'done', told, tab, middle, by, took, ...(ask.keep ? { heard: { ...heard, onset } } : {}) });
}

/** What a browser says when there is no more memory: each in its own words, and WebAssembly in none of them. */
const FULL = /memory|allocat|bad_alloc|out of range|too large|device.{0,20}lost/i;
/** …and onnxruntime when its own program, which it fetches itself, didn't come. */
const FETCH = /fetch/i;
const whyOf = (e: unknown): Why => (e instanceof Failed ? e.why : FETCH.test(String(e)) ? 'networks' : FULL.test(String(e)) ? 'memory' : 'other');
self.onmessage = (e: MessageEvent<Ask>) => void hear(e.data).catch((e: unknown) => say({ kind: 'failed', why: whyOf(e), message: e instanceof Error ? e.message : String(e), card: onCard }));
