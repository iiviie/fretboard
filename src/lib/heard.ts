/**
 * The songs a visitor had heard in this browser from files of their own (src/lib/hear): which there are, for the lists, and whether one is being heard now.
 * The songs and the files are in the browser's database (src/lib/hear/shelf.ts), which only their own pages open; this is the little every page needs.
 */
import { useSyncExternalStore } from 'react';
import { hrefFor, parseRoute } from './routes';
import type { CatalogEntry } from './songs';
import { load, save } from './storage';

export interface HeardSong {
  /** mine-<16 hex of the file's sha256>: the same file is the same song. */
  id: string;
  title: string;
  artist: string;
  at: number;
  tab: boolean;
  /** The browser wouldn't keep it: it is here until the page closes. */
  passing?: true;
}
/** Whether a song's address is one of these: nothing of it is asked of the server. */
export const isHeardHere = (id: string) => /^mine-[0-9a-f]{16}$/.test(id);

const KEY = 'heard';
const kept = (): HeardSong[] => load<HeardSong[]>(KEY, []).filter((h) => h && isHeardHere(h.id) && typeof h.title === 'string' && typeof h.artist === 'string');
let list: HeardSong[] | null = null;
const subs = new Set<() => void>();
const tell = () => subs.forEach((f) => f());
const subscribe = (f: () => void) => {
  subs.add(f);
  return () => void subs.delete(f);
};
export const heardSongs = (): HeardSong[] => (list ??= kept());
export function setHeard(all: HeardSong[]) {
  list = [...all].sort((a, b) => b.at - a.at);
  save(KEY, list.filter((h) => !h.passing));
  tell();
}
/** The files that are in this browser and have no chords yet: one is being heard, or was left midway. Said on home and the add page, or nobody would know of them. */
const UNDONE = 'heard-not-yet';
const keptUndone = () => load<string[]>(UNDONE, []).filter((id) => typeof id === 'string' && isHeardHere(id));
let undone: string[] | null = null;
export const undoneSongs = (): string[] => (undone ??= keptUndone());
export function setUndone(ids: string[]) {
  if (JSON.stringify(ids) === JSON.stringify(undoneSongs())) return;
  undone = ids;
  save(UNDONE, ids);
  tell();
}
export const useUndone = (): string[] => useSyncExternalStore(subscribe, undoneSongs, undoneSongs);

if (typeof window !== 'undefined')
  // Heard, renamed or removed in another window.
  window.addEventListener?.('storage', (e) => {
    if (e.key === `fretboard:${UNDONE}`) return (undone = keptUndone()), tell();
    if (e.key !== `fretboard:${KEY}`) return;
    list = [...(list ?? []).filter((h) => h.passing), ...kept()];
    tell();
  });
/** Newest first. */
export const useHeard = (): HeardSong[] => useSyncExternalStore(subscribe, heardSongs, heardSongs);

/** What is being heard now, in a few words for a list; null when nothing is. */
let now: string | null = null;
export function setHearing(words: string | null) {
  if (words === now) return;
  now = words;
  tell();
}
export const useHearing = (): string | null => useSyncExternalStore(subscribe, () => now, () => now);

/** The song as its pages take it. */
export const heardEntry = (h: HeardSong): CatalogEntry => ({ ...heardRow(h), ear: true, earTab: h.tab });
/** …and as the lists do: a song of the visitor's own. (Not as one of the catalog's that only a program heard: what people wrote down stands beside it, not before it.) */
export const heardRow = (h: HeardSong): CatalogEntry => ({
  id: h.id,
  title: h.title,
  artist: h.artist,
  views: [{ label: 'chords', href: hrefFor.ear(h.id), from: 'ear' }, ...(h.tab ? [{ label: 'tab' as const, href: hrefFor.earTab(h.id), from: 'ear' }] : [])],
  verdicts: { chords: 'none', tab: 'none', recording: 'ok', stems: 'none' },
  note: 'yours',
  addedAt: new Date(h.at).toISOString(),
  job: null,
});
/** Whether a page is of one that isn't here (any more). */
export const goneFrom = (all: HeardSong[], href: string) => {
  const r = parseRoute(href);
  return (r.name === 'ear' || r.name === 'earTab') && isHeardHere(r.id) && !all.some((h) => h.id === r.id);
};
