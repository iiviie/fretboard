import { useEffect, useMemo, useState } from 'react';
import { searchTabs, type SearchHit } from '../lib/api';
import { hrefFor } from '../lib/routes';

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

interface SongGroup {
  key: string;
  song: string;
  artist: string;
  best: number;
  /** Best version per view (chords, tab, …). */
  views: { label: string; hit: SearchHit; count: number }[];
}

/** Collapse UG's many versions into one row per song, keeping the best of each kind. */
export function groupHits(hits: SearchHit[]): SongGroup[] {
  const map = new Map<string, { song: string; artist: string; byView: Map<string, SearchHit[]> }>();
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

export function compact(n: number) {
  return n >= 1000 ? (n / 1000).toFixed(n >= 10000 ? 0 : 1) + 'k' : String(n);
}

export default function SearchPage({ q }: { q: string }) {
  const [hits, setHits] = useState<SearchHit[] | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    const ctl = new AbortController();
    setHits(null);
    setError(null);
    searchTabs(q, 1, ctl.signal)
      .then((r) => setHits(r.results))
      .catch((e) => !ctl.signal.aborted && setError(e.message));
    return () => ctl.abort();
  }, [q]);

  const groups = useMemo(() => groupHits(hits ?? []), [hits]);

  return (
    <div className="page">
      <h1 className="label">
        results for <span className="text">{q}</span>
      </h1>

      {error && <p className="note">couldn’t search right now: {error}</p>}
      {!hits && !error && <p className="note pulse">searching…</p>}
      {hits && !groups.length && !error && <p className="note">nothing readable for “{q}”. try just the song title.</p>}

      <section className="list">
        {groups.map((g) => {
          const top = g.views[0].hit;
          return (
            <div key={g.key} className="row">
              <a className="row-main" href={hrefFor.ug(top.url)}>
                <span className="row-title">{g.song}</span>
                <span className="row-sub">{g.artist}</span>
              </a>
              <span className="row-views">
                {g.views.map((v) => (
                  <a key={v.label} href={hrefFor.ug(v.hit.url)} title={`${v.count} version${v.count > 1 ? 's' : ''}, best rated ${v.hit.rating.toFixed(1)} from ${v.hit.votes} votes`}>
                    {v.label}
                  </a>
                ))}
                <span className="row-meta">{top.votes ? `★ ${top.rating.toFixed(1)} · ${compact(top.votes)}` : ''}</span>
              </span>
            </div>
          );
        })}
      </section>
    </div>
  );
}
