/**
 * The visitor's own copy of the sound they gave for a song, kept in this browser (IndexedDB): Fretboard deletes its own once
 * the chords are heard (worker/, server/cloud/publish.ts soundOf), so this one is what the song's page plays. Keeping one may fail (private
 * windows, a full disk): the page's guitar plays then. Also which songs this browser asked for: one that came from their own
 * sound and that nothing tells to be that song is in no other list.
 */
import { load, save } from './storage';
import { toDrop } from './videoFiles';

const FILES = 12;
const BYTES = 300 * 1024 * 1024;

interface Kept {
  id: string;
  file: Blob;
  /** sha256 of its bytes: the song says which file it was heard in. */
  of: string;
  take: boolean;
  name: string;
  at: number;
}

/** This visit's: there even when nothing could be stored. */
const here = new Map<string, Kept>();

function open(): Promise<IDBDatabase> {
  return new Promise((ok, fail) => {
    if (typeof indexedDB === 'undefined') return fail(new Error('no IndexedDB'));
    const r = indexedDB.open('fretboard-sound', 1);
    r.onupgradeneeded = () => r.result.createObjectStore('files', { keyPath: 'id' });
    r.onsuccess = () => ok(r.result);
    r.onerror = () => fail(r.error);
  });
}

async function tx<T>(mode: IDBTransactionMode, f: (s: IDBObjectStore) => IDBRequest<T> | void): Promise<T | undefined> {
  const db = await open();
  try {
    return await new Promise<T | undefined>((ok, fail) => {
      const t = db.transaction('files', mode);
      const req = f(t.objectStore('files'));
      t.oncomplete = () => ok(req ? req.result : undefined);
      t.onerror = t.onabort = () => fail(t.error);
    });
  } finally {
    db.close();
  }
}

async function sha256(file: Blob): Promise<string> {
  const d = new Uint8Array(await crypto.subtle.digest('SHA-256', await file.arrayBuffer()));
  return [...d].map((b) => b.toString(16).padStart(2, '0')).join('');
}

/** This browser gave that song its recording: a file, a take or a link. */
export function gave(song: string): void {
  const mine = load<string[]>('asked', []).filter((x) => x !== song);
  save('asked', [song, ...mine].slice(0, 200));
}

/** Keeps the sound given for a song. Never fails: at worst it is there until the page closes, or not at all. */
export async function keepSound(song: string, file: Blob, name: string, take: boolean): Promise<void> {
  gave(song);
  await store(song, file, name, take);
}
async function store(song: string, file: Blob, name: string, take: boolean): Promise<void> {
  try {
    const k: Kept = { id: song, file, of: await sha256(file), take, name, at: Date.now() };
    here.set(song, k);
    const all = ((await tx<Kept[]>('readonly', (s) => s.getAll() as IDBRequest<Kept[]>)) ?? []).filter((x) => x.id !== song);
    const gone = toDrop(all.map((x) => ({ id: x.id, at: x.at, size: x.file?.size ?? 0 })), file.size, FILES, BYTES);
    await tx('readwrite', (s) => {
      for (const g of gone) s.delete(g);
      s.put(k);
    });
  } catch {
    /* not kept beyond this visit */
  }
}

async function kept(song: string): Promise<Kept | null> {
  const now = here.get(song);
  if (now) return now;
  return (await tx<Kept>('readonly', (s) => s.get(song) as IDBRequest<Kept>).catch(() => undefined)) ?? null;
}

/** What was given for this song last, to send it again; null when nothing is here. */
export const soundGiven = async (song: string): Promise<{ file: File; take: boolean } | null> => {
  const k = await kept(song);
  return k && { file: new File([k.file], k.name, { type: k.file.type }), take: k.take };
};

const urls = new Map<string, string>();
/** An address to play this browser's copy by, when it is the very file the song was heard in. */
export async function soundHere(song: string, of: string): Promise<string | null> {
  const had = urls.get(of);
  if (had) return had;
  const k = await kept(song);
  if (!k || k.of !== of) return null;
  const url = URL.createObjectURL(k.file);
  urls.set(of, url);
  return url;
}

/** The visitor's file of a song whose chords need none (src/lib/oldHits.ts), to play along with: kept here, sent nowhere. */
export const keepFile = (song: string, file: File): Promise<void> => store(song, file, file.name, false);
export async function fileHere(song: string): Promise<{ file: Blob; of: string; src: string } | null> {
  const k = await kept(song).catch(() => null);
  const src = k && (await soundHere(song, k.of));
  return k && src ? { file: k.file, of: k.of, src } : null;
}
export async function dropFile(song: string): Promise<void> {
  const k = here.get(song);
  here.delete(song);
  if (k && urls.has(k.of)) URL.revokeObjectURL(urls.get(k.of)!), urls.delete(k.of);
  await tx('readwrite', (s) => void s.delete(song)).catch(() => {});
}

/** Whether this browser gave that song its recording. */
export const gaveSound = (song: string): boolean => load<string[]>('asked', []).includes(song);
