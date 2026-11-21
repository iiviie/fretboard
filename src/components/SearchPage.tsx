import { useEffect, useMemo, useState } from 'react';
import { hrefFor } from '../App';
import { searchTabs, type SearchHit } from '../lib/api';
import { Star } from './Icons';

const FILTERS = ['All', 'Chords', 'Tabs', 'Bass Tabs', 'Ukulele Chords'] as const;

interface Group {
  key: string;
  song: string;
  artist: string;
  best: SearchHit;
  others: SearchHit[];
}

/** Bayesian-ish score: high ratings only count when enough people voted. */
export function score(h: SearchHit): number {
  return ((h.rating * h.votes + 4 * 20) / (h.votes + 20)) * Math.log10(h.votes + 10);
}

export default function SearchPage({ q }: { q: string }) {
  const [hits, setHits] = useState<SearchHit[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [filter, setFilter] = useState<(typeof FILTERS)[number]>('All');
  const [open, setOpen] = useState<Record<string, boolean>>({});

  useEffect(() => {
    const ctl = new AbortController();
    setHits(null);
    setError(null);
    searchTabs(q, 1, ctl.signal)
      .then((r) => setHits(r.results))
      .catch((e) => {
        if (!ctl.signal.aborted) setError(e.message);
      });
    return () => ctl.abort();
  }, [q]);

  const groups = useMemo(() => {
    const map = new Map<string, Group>();
    for (const h of hits ?? []) {
      if (filter !== 'All' && h.type !== filter) continue;
      const key = `${h.artist}|${h.song}|${h.type}`.toLowerCase();
      const g = map.get(key);
      if (!g) map.set(key, { key, song: h.song, artist: h.artist, best: h, others: [] });
      else if (score(h) > score(g.best)) {
        g.others.push(g.best);
        g.best = h;
      } else g.others.push(h);
    }
    return [...map.values()].sort((a, b) => score(b.best) - score(a.best));
  }, [hits, filter]);

  const counts = useMemo(() => {
    const c: Record<string, number> = { All: hits?.length ?? 0 };
    for (const h of hits ?? []) c[h.type] = (c[h.type] ?? 0) + 1;
    return c;
  }, [hits]);

  return (
    <div className="search-page">
      <div className="search-head">
        <h1>
          Results for <span className="hl">“{q}”</span>
        </h1>
        <div className="filters" role="tablist">
          {FILTERS.filter((f) => f === 'All' || counts[f]).map((f) => (
            <button key={f} role="tab" aria-selected={filter === f} className={`chip ${filter === f ? 'on' : ''}`} onClick={() => setFilter(f)}>
              {f} {hits && <span className="count">{counts[f] ?? 0}</span>}
            </button>
          ))}
        </div>
      </div>

      {error && (
        <div className="empty">
          <p>Couldn’t search right now: {error}</p>
          <p className="muted">Make sure the dev server is running (it fetches results from Ultimate Guitar for you).</p>
        </div>
      )}

      {!hits && !error && (
        <div className="results">
          {Array.from({ length: 6 }, (_, i) => (
            <div key={i} className="result skeleton" />
          ))}
        </div>
      )}

      {hits && !groups.length && !error && (
        <div className="empty">
          <p>No readable tabs found for “{q}”.</p>
          <p className="muted">Try only the song title, or check the spelling.</p>
        </div>
      )}

      <div className="results">
        {groups.map((g) => (
          <div key={g.key} className="result">
            <a className="result-main" href={hrefFor.ug(g.best.url)}>
              <div className="result-text">
                <div className="result-title">{g.song}</div>
                <div className="result-sub">{g.artist}</div>
              </div>
              <div className="result-meta">
                <span className={`tag t-${typeClass(g.best.type)}`}>{g.best.type}</span>
                {g.best.key && <span className="tag">Key {g.best.key}</span>}
                <Rating r={g.best.rating} votes={g.best.votes} />
              </div>
            </a>
            {g.others.length > 0 && (
              <>
                <button className="link-btn" onClick={() => setOpen((o) => ({ ...o, [g.key]: !o[g.key] }))}>
                  {open[g.key] ? 'Hide' : `${g.others.length} more version${g.others.length > 1 ? 's' : ''}`}
                </button>
                {open[g.key] && (
                  <div className="versions">
                    {[...g.others].sort((a, b) => score(b) - score(a)).map((h) => (
                      <a key={h.id} className="version" href={hrefFor.ug(h.url)}>
                        <span>Version {h.version}</span>
                        <Rating r={h.rating} votes={h.votes} />
                      </a>
                    ))}
                  </div>
                )}
              </>
            )}
          </div>
        ))}
      </div>
    </div>
  );
}

export function typeClass(t: string) {
  return t.toLowerCase().includes('chord') ? 'chords' : t.toLowerCase().includes('bass') ? 'bass' : 'tab';
}

export function Rating({ r, votes }: { r: number; votes: number }) {
  if (!votes) return null;
  return (
    <span className="rating" title={`${r.toFixed(2)} from ${votes.toLocaleString()} votes`}>
      <Star size={13} filled /> {r.toFixed(1)} <span className="muted">({compact(votes)})</span>
    </span>
  );
}

export function compact(n: number) {
  return n >= 1000 ? (n / 1000).toFixed(n >= 10000 ? 0 : 1) + 'k' : String(n);
}
