/**
 * The tabs and chord sheets a visitor added, kept in this browser (IndexedDB) and nowhere else: nothing
 * here is sent anywhere. What was pasted or dropped is kept as it was, and read again each time it is
 * opened (src/lib/ownFile.ts). Where the browser won't keep it (a private window, a full disk), it is
 * there until the page closes, and `kept` says so.
 */
import { useSyncExternalStore } from 'react';
import type { OwnData, OwnKind } from './ownFile';
import { hrefFor, samePage, siteOf } from './routes';
import type { Site } from './sites';
import { forgetPage, forgetSong, renamePage } from './storage';

export interface Own {
  /** Hex, with no "-": a score's id is split there. */
  id: string;
  title: string;
  artist: string;
  /** The catalog song it was added to, if it was added on one. */
  song: string | null;
  view: 'chords' | 'tab';
  kind: OwnKind;
  /** The file's name, or '' for pasted text. */
  name: string;
  addedAt: number;
}

/** Where they are kept: a browser's database, or a map in the tests. */
export interface Shelf {
  list(): Promise<Own[]>;
  data(id: string): Promise<OwnData | undefined>;
  put(own: Own, data?: OwnData): Promise<void>;
  remove(id: string): Promise<void>;
}

const DB = 'fretboard-own';
const ABOUT = 'tabs';
const DATA = 'data';

function open(): Promise<IDBDatabase> {
  return new Promise((ok, fail) => {
    if (typeof indexedDB === 'undefined') return fail(new Error('no IndexedDB'));
    const r = indexedDB.open(DB, 1);
    r.onupgradeneeded = () => {
      r.result.createObjectStore(ABOUT, { keyPath: 'id' });
      r.result.createObjectStore(DATA, { keyPath: 'id' });
    };
    r.onsuccess = () => ok(r.result);
    r.onerror = () => fail(r.error);
    r.onblocked = () => fail(new Error('blocked'));
  });
}

async function tx<T>(mode: IDBTransactionMode, f: (store: (name: string) => IDBObjectStore) => IDBRequest<T> | void): Promise<T | undefined> {
  const db = await open();
  try {
    return await new Promise<T | undefined>((ok, fail) => {
      const t = db.transaction([ABOUT, DATA], mode);
      const req = f((name) => t.objectStore(name));
      t.oncomplete = () => ok(req ? req.result : undefined);
      t.onerror = () => fail(t.error);
      t.onabort = () => fail(t.error);
    });
  } finally {
    db.close();
  }
}

const browser: Shelf = {
  list: async () => (await tx<Own[]>('readonly', (s) => s(ABOUT).getAll() as IDBRequest<Own[]>)) ?? [],
  data: async (id) => (await tx<{ data: OwnData } | undefined>('readonly', (s) => s(DATA).get(id)))?.data,
  put: async (own, data) => {
    await tx('readwrite', (s) => {
      s(ABOUT).put(own);
      if (data !== undefined) s(DATA).put({ id: own.id, data });
    });
  },
  remove: async (id) => {
    await tx('readwrite', (s) => {
      s(ABOUT).delete(id);
      s(DATA).delete(id);
    });
  },
};

/** (Its first digit is a letter: an id of figures alone would read as a part's number where a score's id is split.) */
const hex = () => [...crypto.getRandomValues(new Uint8Array(8))].map((b, i) => (i ? b : b | 0xa0).toString(16).padStart(2, '0')).join('');

/** The visitor's tabs over a shelf. `list` is null until the shelf has answered. */
export function ownTabs(shelf: Shelf, now: () => number = Date.now) {
  let list: Own[] | null = null;
  /** The ones the browser wouldn't keep: here until the page closes. */
  const here = new Map<string, { own: Own; data: OwnData }>();
  const subs = new Set<() => void>();
  let loading: Promise<Own[]> | null = null;

  const newest = (all: Own[]) => all.sort((a, b) => b.addedAt - a.addedAt || (a.id < b.id ? 1 : -1));
  const set = (all: Own[]) => {
    list = newest(all);
    subs.forEach((f) => f());
  };
  /** What the shelf has now: another window may have added one. */
  const load = (): Promise<Own[]> =>
    (loading ??= shelf
      .list()
      .catch(() => [] as Own[])
      .then((all) => {
        loading = null;
        set([...all.filter((o) => !here.has(o.id)), ...[...here.values()].map((h) => h.own)]);
        return list!;
      }));

  /** After a change: a look that began before it would come back without it. */
  const loadAnew = async () => {
    if (loading) await loading;
    return load();
  };

  return {
    list: () => list,
    load,
    subscribe(f: () => void) {
      subs.add(f);
      if (!list) void load();
      return () => void subs.delete(f);
    },
    /** Whether the browser took it, or it is only here until the page closes. */
    kept: (id: string) => !here.has(id),
    async add(o: Omit<Own, 'id' | 'addedAt'>, data: OwnData): Promise<Own> {
      const own: Own = { ...o, id: hex(), addedAt: now() };
      try {
        await shelf.put(own, data);
      } catch {
        here.set(own.id, { own, data });
      }
      await loadAnew();
      return own;
    },
    async rename(id: string, title: string, artist: string): Promise<void> {
      const own = (list ?? (await load())).find((o) => o.id === id);
      if (!own || !title.trim()) return;
      const next = { ...own, title: title.trim(), artist: artist.trim() };
      if (here.has(id)) here.set(id, { ...here.get(id)!, own: next });
      else await shelf.put(next);
      renamePage(ownHref(id), next);
      await loadAnew();
    },
    /** Gone, with what was remembered about it: how it was left, and its place among the recent songs. */
    async remove(id: string): Promise<void> {
      if (!here.delete(id)) await shelf.remove(id);
      forgetPage(ownHref(id));
      forgetSong('own-' + id);
      await loadAnew();
    },
    async data(id: string): Promise<{ own: Own; data: OwnData } | null> {
      const h = here.get(id);
      if (h) return h;
      const own = (list ?? (await load())).find((o) => o.id === id);
      const data = own && (await shelf.data(id).catch(() => undefined));
      return own && data !== undefined ? { own, data } : null;
    },
  };
}

/** A tab's own address: it opens there wherever it was added. */
export const ownHref = (id: string, part?: number) => hrefFor.own(id, part);

export const own = ownTabs(browser);

if (typeof window !== 'undefined')
  // Added or removed in another window: looked at again when this one is.
  window.addEventListener?.('focus', () => void (own.list() && own.load()));

/** The visitor's tabs, newest first; null until the browser has answered. */
export const useOwn = (): Own[] | null => useSyncExternalStore(own.subscribe, own.list);

interface ViewOf {
  label: string;
  href: string;
}
const refuses = (href: string, refused: readonly Site[]) => {
  const site = siteOf(href);
  return !!site && refused.includes(site);
};

/** The visitor's tab for a catalog song's view: the one added last. */
export const ownFor = (all: Own[] | null, song: string, view: 'chords' | 'tab'): Own | null => (all ?? []).find((o) => o.song === song && o.view === view) ?? null;

/**
 * The visitor's tab that stands at this address: the address is a view of a song in the catalog, its site
 * doesn't let itself be read, and a tab of that kind was added to the song.
 */
export function ownAt(all: Own[] | null, songs: { id: string; views: ViewOf[] }[], href: string, refused: readonly Site[]): Own | null {
  if (!refuses(href, refused)) return null;
  for (const s of songs) {
    const v = s.views.find((x) => samePage(x.href, href));
    if (v) return ownFor(all, s.id, v.label === 'chords' ? 'chords' : 'tab');
  }
  return null;
}

/** What a kept tab is called among a song's views: a file has every note in time, so it is a "full tab". */
export const ownWord = (o: Pick<Own, 'view' | 'kind'>) => (o.view === 'chords' ? 'chords' : o.kind === 'text' ? 'tab' : 'full tab');

/**
 * Where to find the visitor's tabs of a catalog song besides at its own addresses: one of a kind the song
 * has no page for goes by its kind, one beside a page that works is "yours". The last added of each kind.
 */
export function ownViews(all: Own[] | null, song: { id: string; views: ViewOf[] } | null, refused: readonly Site[]): ViewOf[] {
  if (!song) return [];
  return (['chords', 'tab'] as const).flatMap((view) => {
    const o = ownFor(all, song.id, view);
    const theirs = song.views.find((v) => v.label === view);
    if (!o || (theirs && refuses(theirs.href, refused))) return [];
    return [{ label: theirs ? 'yours' : ownWord(o), href: ownHref(o.id) }];
  });
}

/** Where a tab opens: at its song's own address when it stands there, else at its own. */
export function ownPlace(all: Own[] | null, songs: { id: string; views: ViewOf[] }[], o: Own, refused: readonly Site[]): string {
  const theirs = songs.find((s) => s.id === o.song)?.views.find((v) => v.label === o.view);
  return theirs && refuses(theirs.href, refused) && ownFor(all, o.song!, o.view)?.id === o.id ? theirs.href : ownHref(o.id);
}
