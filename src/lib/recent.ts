/**
 * Songs opened lately (this browser's list, src/lib/storage.ts) beside the catalog's: home keeps the
 * ones found by searching in its list, and the search box offers what was opened last first. Pure.
 */
import { loose, type CatalogEntry } from './songs';
import { viewWord } from './songViews';
import type { SongRef } from './storage';

type Song = Pick<CatalogEntry, 'id' | 'artist' | 'title' | 'addedAt' | 'note' | 'job'> & { views: { label: string; href: string }[] };

export const nameOf = (s: { artist: string; title: string }) => `${loose(s.artist)}|${loose(s.title)}`;

/** The catalog song a recent page belongs to: one of its own views, or another version of it. */
const songOf = <T extends Song>(songs: T[], r: SongRef): T | undefined => songs.find((s) => s.views.some((v) => v.href === r.href) || nameOf(s) === nameOf(r));

/**
 * Recently opened songs that aren't in the catalog, most recent first: one each, with every view of
 * it that was opened.
 */
export function recentSongs(songs: Song[], recents: SongRef[]): Song[] {
  const out = new Map<string, Song>();
  for (const r of recents) {
    if (songOf(songs, r)) continue;
    const key = nameOf(r);
    const s = out.get(key) ?? { id: `recent:${key}`, artist: r.artist, title: r.title, addedAt: '', note: 'recent', job: null, views: [] };
    const label = viewWord({ label: r.type.toLowerCase().replace(/^tabs$/, 'tab'), href: r.href });
    // The latest version of each kind (another version of the chords is still "chords").
    if (!s.views.some((v) => v.label === label)) s.views.push({ label, href: r.href });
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
  const all: Known[] = songs.flatMap((s) => s.views.map((v) => ({ title: s.title, sub: `${s.artist} · ${viewWord(v)}`, href: v.href })));
  const first: Known[] = [];
  for (const r of recents) {
    const sub = `${r.artist} · ${viewWord({ label: r.type.toLowerCase().replace(/^tabs$/, 'tab'), href: r.href })}`;
    // Saved under an older link for the same song and view: the catalog's own link.
    const page = all.find((i) => i.href === r.href || (i.title === r.title && i.sub === sub)) ?? { title: r.title, sub, href: r.href };
    if (!first.some((i) => i.href === page.href || (i.title === page.title && i.sub === page.sub))) first.push(page);
  }
  return [...first, ...all.filter((i) => !first.includes(i))];
}
