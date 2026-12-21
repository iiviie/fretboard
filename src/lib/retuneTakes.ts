/**
 * Retune's takes: what one is, its file names, the waveform's outline, asking the server to
 * shift one, and keeping the last few in IndexedDB so a reload doesn't lose them.
 */
import { encodeWav, readWavMono } from './retuneWav';

export interface Take {
  id: string;
  /** "take 3", or a dropped file's name. */
  label: string;
  /** Takes are numbered as they're recorded (files too, for ordering). */
  n: number;
  sampleRate: number;
  samples: Float32Array;
  createdAt: number;
  source: 'mic' | 'file';
}

export interface Method {
  name: string;
  label: string;
}

/** Most takes kept (in memory and stored): the oldest go first. */
export const KEEP_TAKES = 12;
/** A take can be this long (the server's limit too). */
export const MAX_SECONDS = 10 * 60;

export const takeSeconds = (t: Take) => t.samples.length / t.sampleRate;

export const mmss = (secs: number) => {
  const s = Math.floor(secs);
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
};

/** A file's name as a take's label: no extension, no clutter, at most ~28 characters (cut at a word). */
export function fileLabel(name: string): string {
  const base = name.replace(/\.[A-Za-z0-9]{1,5}$/, '').replace(/[_]+/g, ' ').replace(/\s+/g, ' ').trim() || 'file';
  if (base.length <= 28) return base;
  const cut = base.slice(0, 28);
  const at = cut.lastIndexOf(' ');
  return at > 12 ? cut.slice(0, at) : cut;
}

/** A label as a file-name word: "take 1" → "take-1". */
export const slugWord = (s: string) =>
  s
    .normalize('NFKD')
    .replace(/[^\w\s-]/g, '')
    .trim()
    .replace(/[\s_]+/g, '-')
    .replace(/-+/g, '-')
    .slice(0, 48) || 'take';

/** "take-1-drop-B.wav"; the method's name too when it isn't the default one. */
export function retunedFileName(take: Take, tuningWord: string, method?: string): string {
  return `${slugWord(take.label)}-${tuningWord}${method ? `-${slugWord(method)}` : ''}.wav`;
}

/** The waveform's outline: the loudest sample in each of `columns` stretches. */
export function envelope(samples: Float32Array, columns: number): Float32Array {
  const out = new Float32Array(Math.max(0, columns));
  if (!samples.length || columns <= 0) return out;
  const per = samples.length / columns;
  for (let c = 0; c < columns; c++) {
    const a = Math.floor(c * per);
    const b = Math.max(a + 1, Math.floor((c + 1) * per));
    let m = 0;
    for (let i = a; i < b && i < samples.length; i++) {
      const v = samples[i] < 0 ? -samples[i] : samples[i];
      if (v > m) m = v;
    }
    out[c] = m;
  }
  return out;
}

/* ---------- the server ---------- */

export interface MethodList {
  methods: Method[];
  default: string;
  lab: boolean;
  labError?: string;
  /** Methods that move each string by its own amount (none until the lab has them; an older server leaves it out). */
  stringMethods?: Method[];
  stringDefault?: string;
  stringError?: string;
  /** The lab is still being set up (a fresh checkout): ask again in a little while. */
  settingUp?: boolean;
  /** This server can't shift recordings at all (the public site): recording and listening still work. */
  unavailable?: boolean;
}

export async function loadMethods(): Promise<MethodList> {
  const r = await fetch('/api/retune/methods');
  // The public site says 501; one deployed before it knew of retune, 404.
  if (r.status === 501 || r.status === 404) return { methods: [], default: '', lab: false, stringMethods: [], unavailable: true };
  if (!r.ok) throw new Error((await r.json().catch(() => null))?.error ?? `methods: HTTP ${r.status}`);
  return r.json();
}

export interface Retuned {
  samples: Float32Array;
  sampleRate: number;
  blob: Blob;
  /** How long the server took. */
  ms: number;
}

/**
 * What to do to a take: one shift of the whole recording, or each string moved by its own amount
 * (low to high), with the open strings of the tuning it's in so the method knows each string's range.
 */
export type RetuneJob = { semitones: number } | { offsets: readonly number[]; open: readonly string[] };

/** The query asking for one job with one method. */
export function retuneQuery(job: RetuneJob, method: string): string {
  const q =
    'semitones' in job
      ? new URLSearchParams({ semitones: String(job.semitones), method })
      : new URLSearchParams({ strings: job.offsets.join(','), open: job.open.join(','), method });
  return q.toString();
}

/** A retuned copy's key: the take, what was done to it (each string's move and the open strings), the method. */
export const retuneKey = (takeId: string, job: RetuneJob, method: string) =>
  `${takeId}|${'semitones' in job ? `u${job.semitones}` : `s${job.offsets.join(',')}@${job.open.join(',')}`}|${method}`;

/** The take shifted as `job` says with `method`; the same length back. */
export async function retune(take: Take, job: RetuneJob, method: string, signal?: AbortSignal): Promise<Retuned> {
  const r = await fetch(`/api/retune?${retuneQuery(job, method)}`,{ method: 'POST', headers: { 'Content-Type': 'audio/wav' }, body: encodeWav(take.samples, take.sampleRate, 'f32'), signal });
  if (!r.ok) throw new Error((await r.json().catch(() => null))?.error ?? `HTTP ${r.status}`);
  const bytes = new Uint8Array(await r.arrayBuffer());
  const { samples, sampleRate } = readWavMono(bytes);
  return { samples, sampleRate, blob: new Blob([bytes], { type: 'audio/wav' }), ms: Number(r.headers.get('X-Retune-Ms')) || 0 };
}

/* ---------- kept across reloads (IndexedDB; quietly nothing where it isn't there) ---------- */

const DB = 'fretboard-retune';
const STORE = 'takes';

function open(): Promise<IDBDatabase> {
  return new Promise((ok, fail) => {
    if (typeof indexedDB === 'undefined') return fail(new Error('no IndexedDB'));
    const r = indexedDB.open(DB, 1);
    r.onupgradeneeded = () => r.result.createObjectStore(STORE, { keyPath: 'id' });
    r.onsuccess = () => ok(r.result);
    r.onerror = () => fail(r.error);
  });
}

async function tx<T>(mode: IDBTransactionMode, f: (s: IDBObjectStore) => IDBRequest<T> | void): Promise<T | undefined> {
  const db = await open();
  try {
    return await new Promise<T | undefined>((ok, fail) => {
      const t = db.transaction(STORE, mode);
      const req = f(t.objectStore(STORE));
      t.oncomplete = () => ok(req ? req.result : undefined);
      t.onerror = () => fail(t.error);
      t.onabort = () => fail(t.error);
    });
  } finally {
    db.close();
  }
}

export async function storedTakes(): Promise<Take[]> {
  try {
    const all = ((await tx<Take[]>('readonly', (s) => s.getAll() as IDBRequest<Take[]>)) ?? []).filter((t) => t?.samples instanceof Float32Array && t.sampleRate > 0);
    return all.sort((a, b) => b.n - a.n);
  } catch {
    return [];
  }
}

export async function storeTake(t: Take, keep: readonly Take[]): Promise<void> {
  try {
    await tx('readwrite', (s) => void s.put(t));
    // Only the takes the page keeps stay stored.
    const ids = new Set(keep.map((k) => k.id));
    const stored = await tx<IDBValidKey[]>('readonly', (s) => s.getAllKeys());
    for (const id of stored ?? []) if (!ids.has(String(id))) await tx('readwrite', (s) => void s.delete(id));
  } catch {
    /* not kept: fine, it's still here until the page closes */
  }
}

export async function forgetTake(id: string): Promise<void> {
  try {
    await tx('readwrite', (s) => void s.delete(id));
  } catch {
    /* nothing stored */
  }
}
