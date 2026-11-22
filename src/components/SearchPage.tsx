import { useEffect, useMemo, useState } from 'react';
import { searchTabs, type SearchHit } from '../lib/api';
import { hrefFor, splitQuery } from '../lib/routes';
import { loadCatalog, loose, type CatalogEntry } from '../lib/songs';
import { groupHits } from '../lib/ugSearch';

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
  // Results already in the catalog say so, and open its checked views.
  const [songs, setSongs] = useState<CatalogEntry[]>([]);
  useEffect(() => {
    loadCatalog().then((c) => setSongs(c.songs), () => {});
  }, []);
  const inCatalog = (artist: string, song: string) => songs.find((s) => loose(s.artist) === loose(artist) && loose(s.title) === loose(song)) ?? null;
  const named = splitQuery(q);
  const requestLink = hrefFor.request({ ...(named.artist ? { artist: named.artist } : {}), title: named.title });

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
          const mine = inCatalog(g.artist, g.song);
          if (mine)
            return (
              <div key={g.key} className="row">
                <a className="row-main" href={mine.views[0]?.href ?? hrefFor.ug(top.url)}>
                  <span className="row-title">{g.song}</span>
                  <span className="row-sub">{g.artist}</span>
                </a>
                <span className="row-views">
                  {mine.views.map((v) => (
                    <a key={v.label} href={v.href} title="The checked version, lined up with its recording">
                      {v.label}
                    </a>
                  ))}
                  <span className="row-meta">in your songs</span>
                </span>
              </div>
            );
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
      {(hits || error) && (
        <p className="list-foot">
          <a className="link" href={requestLink}>
            not here? request it
          </a>
        </p>
      )}
    </div>
  );
}
