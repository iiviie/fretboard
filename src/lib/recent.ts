/**
 * Songs opened lately (this browser's list, src/lib/storage.ts) beside the catalog's: home keeps the
 * ones found by searching in its list, and the search box offers what was opened last first. Pure.
 */
import { loose, type CatalogEntry } from './songs';
import { viewWord } from './songViews';
import { ownHref, ownViews, ownWord, type Own } from './ownTabs';
import type { Site } from './sites';
import type { SongRef } from './storage';

type Song = Pick<CatalogEntry, 'id' | 'artist' | 'title' | 'addedAt' | 'note' | 'job'> & { views: { label: string; href: string }[] };

export const nameOf = (s: { artist: string; title: string }) => `${loose(s.artist)}|${loose(s.title)}`;

/** The catalog song a recent page belongs to: one of its own views, or another version of it. */
const songOf = <T extends Song>(songs: T[], r: SongRef): T | undefined => songs.find((s) => s.views.some((v) => v.href === r.href)) ?? songs.find((s) => nameOf(s) === nameOf(r));

/**
 * Recently opened songs that aren't in the catalog, most recent first: one each, with every view of
 * it that was opened. `own`: the visitor's own (ownRows), which come first and share a row with a
 * page of the same song.
 */
export function recentSongs(songs: Song[], recents: SongRef[], own: Song[] = []): Song[] {
  const out = new Map<string, Song>(own.map((s) => [nameOf(s), { ...s, views: [...s.views] }]));
  for (const r of recents) {
    // (A page of chords by ear, or of the tab made from them, is its catalog song's: without the song it has nothing to show.)
    if (songOf(songs, r) || r.href.startsWith('#/own/') || (!r.hit && (r.href.startsWith('#/chords/') || r.href.startsWith('#/tab/')))) continue;
    const key = nameOf(r);
    const s = out.get(key) ?? { id: `recent:${key}`, artist: r.artist, title: r.title, addedAt: '', note: 'recent', job: null, views: [] };
    const label = viewWord({ label: r.type.toLowerCase().replace(/^tabs$/, 'tab'), href: r.href });
    // The latest version of each kind (another version of the chords is still "chords").
    if (!s.views.some((v) => v.label === label)) s.views.push({ label, href: r.href });
    out.set(key, s);
  }
  return [...out.values()];
}

/** The catalog's songs with the visitor's own tabs of them, where those have no place at the song's own addresses. */
export const withOwn = <T extends { id: string; views: { label: string; href: string }[] }>(songs: T[], all: Own[] | null, refused: readonly Site[]): T[] =>
  songs.map((s) => {
    const more = ownViews(all, s, refused);
    return more.length ? { ...s, views: [...s.views, ...more] } : s;
  });

/**
 * The visitor's other tabs as rows like the recent ones, last added first: a song's chords and its tab share
 * one. Read from where they are kept, so none is lost when the recent ones are many.
 */
export function ownRows(all: Own[] | null, songs: { id: string }[]): Song[] {
  const out = new Map<string, Song>();
  for (const o of all ?? []) {
    if (songs.some((s) => s.id === o.song)) continue;
    const key = nameOf(o);
    const s = out.get(key) ?? { id: `recent:${key}`, artist: o.artist, title: o.title, addedAt: new Date(o.addedAt).toISOString(), note: 'yours', job: null, views: [] };
    const label = ownWord(o);
    if (!s.views.some((v) => v.label === label)) s.views.push({ label, href: ownHref(o.id) });
    out.set(key, s);
  }
  return [...out.values()];
}

/** The ids of what was opened, most recent first (catalog songs and recentSongs alike), for orderSongs. */
export function openedIds(songs: Song[], recents: SongRef[]): string[] {
  return [...new Set(recents.map((r) => songOf(songs, r)?.id ?? `recent:${nameOf(r)}`))];
}

export interface Known {
  title: string;
  sub: string;
  href: string;
}

/** Every page the search box knows, what was opened last first, then the catalog's in its own order. */
export function knownPages(songs: { artist: string; title: string; views: { label: string; href: string }[] }[], recents: SongRef[]): Known[] {
  const all: Known[] = songs.flatMap((s) => s.views.map((v) => ({ title: s.title, sub: [s.artist, viewWord(v)].filter(Boolean).join(' · '), href: v.href })));
  const first: Known[] = [];
  for (const r of recents) {
    const sub = `${r.artist} · ${viewWord({ label: r.type.toLowerCase().replace(/^tabs$/, 'tab'), href: r.href })}`;
    // Saved under an older link for the same song and view: the catalog's own link.
    const page = all.find((i) => i.href === r.href || (i.title === r.title && i.sub === sub)) ?? { title: r.title, sub, href: r.href };
    if (page.href.startsWith('#/chords/') && !r.hit && !all.includes(page)) continue;
    if (!first.some((i) => i.href === page.href || (i.title === page.title && i.sub === page.sub))) first.push(page);
  }
  return [...first, ...all.filter((i) => !first.includes(i))];
}
