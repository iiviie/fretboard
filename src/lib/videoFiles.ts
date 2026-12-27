/**
 * The visitor's own copies of the videos they sent, kept in this browser (IndexedDB): the server
 * deletes its copy once it's read, so this one is what plays above the tab. Keeping one may fail
 * (private windows, a full disk): the page then asks for the file again.
 */

/** At most this many are kept, and this much in all: the oldest go first. */
export const KEEP_FILES = 8;
export const KEEP_BYTES = 500 * 1024 * 1024;

interface Kept {
  id: string;
  file: Blob;
  at: number;
}

const DB = 'fretboard-videos';
const STORE = 'files';

/** This visit's files: there even when nothing could be stored. */
const here = new Map<string, Blob>();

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

/** Which of the kept files go, so that `adding` more bytes fit: the oldest first. */
export function toDrop(kept: readonly { id: string; at: number; size: number }[], adding: number, files = KEEP_FILES, bytes = KEEP_BYTES): string[] {
  const newest = [...kept].sort((a, b) => b.at - a.at);
  let n = 1;
  let sum = adding;
  return newest.filter((k) => {
    if (n + 1 > files || sum + k.size > bytes) return true;
    n++;
    sum += k.size;
    return false;
  }).map((k) => k.id);
}

/** Keep a video for its tab. Never fails: at worst it's only there until the page closes. */
export async function keepFile(id: string, file: Blob): Promise<void> {
  here.set(id, file);
  try {
    const all = ((await tx<Kept[]>('readonly', (s) => s.getAll() as IDBRequest<Kept[]>)) ?? []).filter((k) => k.id !== id);
    const gone = toDrop(all.map((k) => ({ id: k.id, at: k.at, size: k.file?.size ?? 0 })), file.size);
    await tx('readwrite', (s) => {
      for (const g of gone) s.delete(g);
      s.put({ id, file, at: Date.now() } satisfies Kept);
    });
  } catch {
    /* not kept: it's still here until the page closes */
  }
}

export async function keptFile(id: string): Promise<Blob | null> {
  const now = here.get(id);
  if (now) return now;
  try {
    const k = await tx<Kept>('readonly', (s) => s.get(id) as IDBRequest<Kept>);
    return k?.file instanceof Blob && k.file.size > 0 ? k.file : null;
  } catch {
    return null;
  }
}

export async function dropFile(id: string): Promise<void> {
  here.delete(id);
  try {
    await tx('readwrite', (s) => void s.delete(id));
  } catch {
    /* nothing stored */
  }
}
