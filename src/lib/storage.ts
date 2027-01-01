import { decodeEntities } from './entities';

/** localStorage helpers. Every access is wrapped: storage can be missing or full. */

export function load<T>(key: string, fallback: T): T {
  try {
    const raw = localStorage.getItem('fretboard:' + key);
    return raw ? (JSON.parse(raw) as T) : fallback;
  } catch {
    return fallback;
  }
}

export function save(key: string, value: unknown) {
  try {
    localStorage.setItem('fretboard:' + key, JSON.stringify(value));
  } catch {
    /* ignore */
  }
}

/** Drops a key that is no longer used. */
export function forget(key: string) {
  try {
    localStorage.removeItem('fretboard:' + key);
  } catch {
    /* ignore */
  }
}

export interface SongRef {
  /** Route to open it, e.g. "#/song/demo-amazing-grace" or "#/tab?url=…". */
  href: string;
  title: string;
  artist: string;
  type: string;
  key?: string;
  /** One of the old hits (src/lib/oldHits.ts): it has its page though no list of the server's has the song. */
  hit?: true;
}

export function pushRecent(ref: SongRef) {
  const list = load<SongRef[]>('recent', []).filter((r) => r.href !== ref.href);
  save('recent', [ref, ...list].slice(0, 12));
}

export function getRecent(): SongRef[] {
  // Names saved before entities were decoded ("Beyonc&eacute;") read right too.
  return load<SongRef[]>('recent', []).map((r) => ({ ...r, title: decodeEntities(r.title ?? ''), artist: decodeEntities(r.artist ?? '') }));
}

/** A page that is gone, or under another name: the same where it is remembered. */
export function forgetPage(href: string) {
  const is = (r: SongRef) => r.href === href || r.href.startsWith(`${href}?`);
  for (const key of ['recent', 'saved']) {
    const list = load<SongRef[]>(key, []);
    if (list.some(is)) save(key, list.filter((r) => !is(r)));
  }
}
export function renamePage(href: string, to: { title: string; artist: string }) {
  const is = (r: SongRef) => r.href === href || r.href.startsWith(`${href}?`);
  for (const key of ['recent', 'saved']) {
    const list = load<SongRef[]>(key, []);
    if (list.some(is)) save(key, list.map((r) => (is(r) ? { ...r, title: to.title, artist: to.artist } : r)));
  }
}

export function getSaved(): SongRef[] {
  return load<SongRef[]>('saved', []);
}

export function toggleSaved(ref: SongRef): boolean {
  const list = getSaved();
  const has = list.some((r) => r.href === ref.href);
  save('saved', has ? list.filter((r) => r.href !== ref.href) : [ref, ...list]);
  return !has;
}

/** Per-song settings (transpose, capo, …) so a song opens how you left it. */
export function songPrefs<T extends object>(id: string, fallback: T): T {
  return { ...fallback, ...load<Partial<T>>('song:' + id, {}) };
}

/** How a song was left, forgotten: a sheet's settings, and every part's of a score. */
export function forgetSong(id: string) {
  try {
    const mine = [`fretboard:song:${id}`, `fretboard:song:flat:${id}`];
    for (const key of Object.keys(localStorage)) if (mine.some((m) => key === m || key.startsWith(`${m}-`))) localStorage.removeItem(key);
  } catch {
    /* ignore */
  }
}

export function saveSongPrefs(id: string, prefs: object) {
  save('song:' + id, prefs);
}
