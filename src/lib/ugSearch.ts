/**
 * Ultimate Guitar search results as the app shows them: one row per song, the best version of
 * each kind. Shared by the search page, the song page and the song pipeline (server/pipeline), so
 * the pipeline opens exactly the version the app would.
 */
import type { SearchHit } from './api';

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

export interface SongGroup<H extends Pick<SearchHit, 'artist' | 'song' | 'type' | 'rating' | 'votes'> = SearchHit> {
  key: string;
  song: string;
  artist: string;
  best: number;
  /** Best version per view (chords, tab, …). */
  views: { label: string; hit: H; count: number }[];
}

/** Collapse UG's many versions into one row per song, keeping the best of each kind. */
export function groupHits<H extends Pick<SearchHit, 'artist' | 'song' | 'type' | 'rating' | 'votes'> = SearchHit>(hits: H[]): SongGroup<H>[] {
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
        .map(([label, list]) => ({ label, hit: [...list].sort((a, b) => score(b) - score(a))[0], count: list.length }))
        .sort((a, b) => ORDER.indexOf(a.label) - ORDER.indexOf(b.label));
      return { key, song: g.song, artist: g.artist, views, best: Math.max(...views.map((v) => score(v.hit))) };
    })
    .sort((a, b) => b.best - a.best);
}
