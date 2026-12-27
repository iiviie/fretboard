/**
 * Ultimate Guitar search results as the app shows them: one row per song, the best version of
 * each kind. Shared by the search page, the song page and the song pipeline (server/pipeline), so
 * the pipeline opens exactly the version the app would.
 */
import type { SearchHit } from './api';

/**
 * How many pages of a search a song's views are read from, on the search page and in
 * /api/related alike: UG lists chords and tabs first, so a song's bass and ukulele versions are
 * often only on page 2.
 */
export const SEARCH_PAGES = 2;

/** Bayesian-ish score: high ratings only count when enough people voted. */
export function score(h: { rating: number; votes: number }): number {
  return ((h.rating * h.votes + 4 * 20) / (h.votes + 20)) * Math.log10(h.votes + 10);
}

export function viewLabel(type: string) {
  const t = type.toLowerCase();
  if (t.includes('bass')) return 'bass';
  if (t.includes('ukulele')) return 'ukulele';
  if (t.includes('chord')) return 'chords';
  return 'tab';
}

const ORDER = ['chords', 'tab', 'bass', 'ukulele'];

type Coverage = { part?: string; live?: boolean };

/** A version that covers only a piece of the song (UG's part "intro", "solo"…; "album" is the whole song). */
export const partOnly = (h: Coverage) => !!h.part && !/^(album|whole|full|song)$/i.test(h.part.trim());

/**
 * How far down a version goes when choosing the best of a kind: the whole studio song first, then
 * a live one, then a piece of it (an intro or solo tab), a live piece last. Score decides within.
 */
export const demotion = (h: Coverage) => (partOnly(h) ? 2 : 0) + (h.live ? 1 : 0);

/** The best of some versions of one kind: the whole studio song when there is one, best scored. */
export function bestVersion<H extends Coverage & { rating: number; votes: number }>(list: H[]): H {
  return [...list].sort((a, b) => demotion(a) - demotion(b) || score(b) - score(a))[0];
}

export interface SongGroup<H extends Pick<SearchHit, 'artist' | 'song' | 'type' | 'rating' | 'votes'> = SearchHit> {
  key: string;
  song: string;
  artist: string;
  best: number;
  /** Best version per view (chords, tab, …). */
  views: { label: string; hit: H; count: number }[];
}

/** Collapse UG's many versions into one row per song, keeping the best of each kind (bestVersion: whole studio songs first). */
export function groupHits<H extends Pick<SearchHit, 'artist' | 'song' | 'type' | 'rating' | 'votes'> & Coverage = SearchHit>(hits: H[]): SongGroup<H>[] {
  const map = new Map<string, { song: string; artist: string; byView: Map<string, H[]> }>();
  for (const h of hits) {
    const key = `${h.artist}|${h.song}`.toLowerCase();
    let g = map.get(key);
    if (!g) map.set(key, (g = { song: h.song, artist: h.artist, byView: new Map() }));
    const v = viewLabel(h.type);
    g.byView.set(v, [...(g.byView.get(v) ?? []), h]);
  }
  return [...map.entries()]
    .map(([key, g]) => {
      const views = [...g.byView.entries()]
        .map(([label, list]) => ({ label, hit: bestVersion(list), count: list.length }))
        .sort((a, b) => ORDER.indexOf(a.label) - ORDER.indexOf(b.label));
      return { key, song: g.song, artist: g.artist, views, best: Math.max(...views.map((v) => score(v.hit))) };
    })
    .sort((a, b) => b.best - a.best);
}

/**
 * The rows of a search whose pages arrive one after another. A row already shown keeps its place (a
 * finger may be on its way to it): a later page adds views to it, and new songs come after, best first.
 */
export function groupPages<H extends Pick<SearchHit, 'artist' | 'song' | 'type' | 'rating' | 'votes'> & Coverage = SearchHit>(pages: H[][]): SongGroup<H>[] {
  const place = new Map<string, number>();
  let groups: SongGroup<H>[] = [];
  for (let n = 1; n <= pages.length; n++) {
    groups = groupHits(pages.slice(0, n).flat());
    for (const g of groups) if (!place.has(g.key)) place.set(g.key, place.size);
  }
  return groups.sort((a, b) => place.get(a.key)! - place.get(b.key)!);
}
