/**
 * Where a visitor's own songs are: what was heard, and the sound file it was heard in, in this browser's database (IndexedDB) and nowhere else. A file is put here
 * before it is listened to, so that a page that closes midway leaves something to go on from. Nothing is thrown out to make room: only the visitor removes them,
 * or the browser. Where it won't keep one (a private window, a full disk) it is here until the page closes, and `passing` says so.
 */
import type { Ear } from '../ear';
import { hrefFor } from '../routes';
import { heardSongs, setHeard, setUndone, undoneSongs, type HeardSong } from '../heard';
import { forgetPage, forgetSong, renamePage } from '../storage';
import type { Settled } from './words';

export interface Shelved {
  id: string;
  title: string;
  artist: string;
  seconds: number | null;
  bytes: number;
  at: number;
  /** What was heard; not there until it is done. */
  ear?: Ear;
  /** How loud the middle is (./voice.ts), to place other words when its names are put right. */
  middle?: Uint8Array;
  /** What its words came to, and the names they were asked for with; not there while nobody has answered. */
  words?: Settled & { as: string };
  /** Why it came to nothing. */
  why?: string;
}

/** A browser's database, or a map in the tests. */
export interface Rack {
  all(): Promise<Shelved[]>;
  get(id: string): Promise<Shelved | undefined>;
  file(id: string): Promise<Blob | undefined>;
  put(s: Shelved, file: Blob): Promise<void>;
  /** False when it is gone: another window removed it. */
  change(id: string, to: Partial<Shelved>): Promise<boolean>;
  remove(id: string): Promise<void>;
}

const [SONGS, FILES] = ['songs', 'files'];
function open(): Promise<IDBDatabase> {
  return new Promise((ok, fail) => {
    if (typeof indexedDB === 'undefined') return fail(new Error('no IndexedDB'));
    const r = indexedDB.open('fretboard-heard', 1);
    r.onupgradeneeded = () => {
      r.result.createObjectStore(SONGS, { keyPath: 'id' });
      r.result.createObjectStore(FILES, { keyPath: 'id' });
    };
    r.onsuccess = () => ok(r.result);
    r.onerror = () => fail(r.error);
    r.onblocked = () => fail(new Error('blocked'));
  });
}
async function tx<T>(stores: string[], mode: IDBTransactionMode, f: (store: (name: string) => IDBObjectStore) => IDBRequest<T> | void): Promise<T | undefined> {
  const db = await open();
  try {
    return await new Promise<T | undefined>((ok, fail) => {
      const t = db.transaction(stores, mode);
      const req = f((name) => t.objectStore(name));
      t.oncomplete = () => ok(req ? req.result : undefined);
      t.onerror = t.onabort = () => fail(t.error);
    });
  } finally {
    db.close();
  }
}
const browser: Rack = {
  all: async () => (await tx<Shelved[]>([SONGS], 'readonly', (s) => s(SONGS).getAll() as IDBRequest<Shelved[]>)) ?? [],
  get: (id) => tx<Shelved>([SONGS], 'readonly', (s) => s(SONGS).get(id) as IDBRequest<Shelved>),
  file: async (id) => (await tx<{ file: Blob } | undefined>([FILES], 'readonly', (s) => s(FILES).get(id)))?.file,
  put: async (song, file) =>
    void (await tx([SONGS, FILES], 'readwrite', (s) => {
      s(SONGS).put(song);
      s(FILES).put({ id: song.id, file });
    })),
  // (Looked for and changed in one transaction: none is brought back.)
  change: async (id, to) =>
    !!(await tx([SONGS], 'readwrite', (s) => {
      const there = s(SONGS).get(id);
      there.onsuccess = () => void (there.result && s(SONGS).put({ ...there.result, ...to }));
      return there;
    })),
  remove: async (id) =>
    void (await tx([SONGS, FILES], 'readwrite', (s) => {
      s(SONGS).delete(id);
      s(FILES).delete(id);
    })),
};

const about = (s: Shelved, passing: boolean): HeardSong => ({ id: s.id, title: s.title, artist: s.artist, at: s.at, tab: !!s.ear?.tab, ...(passing ? { passing: true as const } : {}) });

export function shelfOf(rack: Rack) {
  /** Those the browser wouldn't keep. */
  const here = new Map<string, { song: Shelved; file: Blob }>();
  const urls = new Map<string, string>();
  /** The lists' own record of it. */
  const listed = (s: Shelved | null, id: string) => {
    setHeard([...heardSongs().filter((h) => h.id !== id), ...(s?.ear ? [about(s, here.has(id))] : [])]);
    setUndone([...undoneSongs().filter((x) => x !== id), ...(s && !s.ear && !here.has(id) ? [id] : [])]);
  };
  const get = async (id: string): Promise<Shelved | null> => here.get(id)?.song ?? (await rack.get(id).catch(() => undefined)) ?? null;

  const shelf = {
    get,
    /** All there are, done or not. The lists go by this from then on. */
    async all(): Promise<Shelved[]> {
      const kept = await rack.all().catch(() => null);
      const all = [...(kept ?? []).filter((s) => !here.has(s.id)), ...[...here.values()].map((h) => h.song)].sort((a, b) => b.at - a.at);
      if (kept) {
        const now = all.filter((s) => s.ear).map((s) => about(s, here.has(s.id)));
        if (JSON.stringify(now) !== JSON.stringify(heardSongs())) setHeard(now);
        setUndone(kept.filter((s) => !s.ear && !here.has(s.id)).map((s) => s.id));
      }
      return all;
    },
    file: async (id: string): Promise<Blob | null> => here.get(id)?.file ?? (await rack.file(id).catch(() => undefined)) ?? null,
    /** An address to play its file by, the same as long as the page is open. */
    async src(id: string): Promise<string | null> {
      const had = urls.get(id);
      if (had) return had;
      const file = await shelf.file(id);
      if (!file) return null;
      const url = URL.createObjectURL(file);
      urls.set(id, url);
      return url;
    },
    /** Whether the browser took it. */
    async put(song: Shelved, file: Blob): Promise<boolean> {
      try {
        await rack.put(song, file);
        here.delete(song.id);
      } catch {
        here.set(song.id, { song, file });
      }
      listed(song, song.id);
      return !here.has(song.id);
    },
    /** False when it isn't here any more: another window removed it. */
    async change(id: string, to: Partial<Shelved>): Promise<boolean> {
      const h = here.get(id);
      if (h) h.song = { ...h.song, ...to };
      else {
        const was = to.ear && (await rack.file(id).catch(() => undefined));
        try {
          if (!(await rack.change(id, to))) return listed(null, id), false;
        } catch (e) {
          // No room for what was heard: the song is here until the page closes, all the same.
          const song = await get(id);
          if (!song || !was) throw e;
          here.set(id, { song: { ...song, ...to }, file: was });
        }
      }
      listed(await get(id), id);
      return true;
    },
    async rename(id: string, title: string, artist: string): Promise<void> {
      const to = { title: title.trim(), artist: artist.trim() };
      if (!to.title) return;
      await shelf.change(id, to);
      for (const href of [hrefFor.ear(id), hrefFor.earTab(id)]) renamePage(href, to);
    },
    /** Gone, with its file and what was remembered of it. */
    async remove(id: string): Promise<void> {
      if (!here.delete(id)) await rack.remove(id);
      if (urls.has(id)) URL.revokeObjectURL(urls.get(id)!);
      urls.delete(id);
      for (const href of [hrefFor.ear(id), hrefFor.earTab(id)]) forgetPage(href);
      for (const song of [`ear-${id}`, id]) forgetSong(song);
      listed(null, id);
    },
  };
  return shelf;
}
export type HeardShelf = ReturnType<typeof shelfOf>;
export const shelf = shelfOf(browser);
