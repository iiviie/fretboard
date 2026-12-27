import { useEffect, useMemo, useState } from 'react';
import { searchTabs, songsterrHits, type SearchHit } from '../lib/api';
import { relatedSongsterr, type SongsterrHit } from '../lib/related';
import { songViews } from '../lib/songViews';
import { hrefFor, splitQuery } from '../lib/routes';
import { lastCatalog, loadCatalog, loose, type CatalogEntry } from '../lib/songs';
import { groupPages, SEARCH_PAGES } from '../lib/ugSearch';
import { Hint } from './Controls';
import { ViewLinks } from './SongHeader';

export function compact(n: number) {
  return n >= 1000 ? (n / 1000).toFixed(n >= 10000 ? 0 : 1) + 'k' : String(n);
}

/** What a search has found so far. */
interface Found {
  /** Ultimate Guitar's answer, a page at a time. */
  pages: SearchHit[][];
  /** Another page is still to come. */
  more: boolean;
  /** Songsterr's transcriptions for the same words (null: not answered yet). */
  songsterr: SongsterrHit[] | null;
}

/** The last searches, so that Back finds the results as they were, at once. */
const kept = new Map<string, Found>();
const KEEP = 8;
function keep(q: string, f: Found) {
  kept.delete(q);
  kept.set(q, f);
  if (kept.size > KEEP) kept.delete(kept.keys().next().value!);
}

/**
 * A search's results as they arrive (the page is made anew for other words: App.tsx keys it).
 * `again` asks once more after an error; what was said stays until the answer is here (`asking`).
 */
function useSearch(q: string): { found: Found; error: string | null; again: () => void; asking: boolean } {
  const [found, setFound] = useState<Found>(() => kept.get(q) ?? { pages: [], more: true, songsterr: null });
  const [error, setError] = useState<string | null>(null);
  const [tries, setTries] = useState(0);
  const [asking, setAsking] = useState(false);
  useEffect(() => {
    const ctl = new AbortController();
    let now = found;
    const add = (f: Partial<Found>) => {
      if (ctl.signal.aborted) return;
      now = { ...now, ...f };
      if (now.pages.length) keep(q, now);
      setFound(now);
    };
    const settle = (why: string | null) => {
      if (ctl.signal.aborted) return;
      setError(why);
      setAsking(false);
    };
    // A song's bass and ukulele versions are often on the next page (read as /api/related reads them).
    const second = () =>
      searchTabs(q, 2, ctl.signal).then(
        (n) => add({ pages: [...now.pages, n.results], more: false }),
        () => add({ more: false }),
      );
    if (now.more && now.pages.length) void second();
    else if (now.more)
      searchTabs(q, 1, ctl.signal)
        .then((r) => {
          const more = r.pages >= 2 && SEARCH_PAGES >= 2;
          add({ pages: [r.results], more });
          settle(null);
          if (more) void second();
        })
        // Ultimate Guitar answers 404 when a search finds nothing: that's "nothing found", not an error.
        .catch((e) => {
          const nothing = /404/.test(e.message);
          if (nothing) add({ pages: [[]], more: false });
          settle(nothing ? null : e.message);
        });
    // Matched to each row as the song's page matches them (src/lib/related.ts).
    if (!now.songsterr) songsterrHits(q, ctl.signal).then((songsterr) => add({ songsterr }), () => {});
    return () => ctl.abort();
  }, [q, tries]); // eslint-disable-line react-hooks/exhaustive-deps
  const again = () => {
    setAsking(true);
    setTries((n) => n + 1);
  };
  return { found, error, again, asking };
}

export default function SearchPage({ q }: { q: string }) {
  const { found, error, again, asking } = useSearch(q);
  const ss = found.songsterr ?? [];
  const groups = useMemo(() => groupPages(found.pages), [found.pages]);
  // Results already in the catalog say so, and open its checked views. The rows wait for it: a row that
  // learned it a moment later would grow a line, and move the ones below from under a finger.
  const [songs, setSongs] = useState<CatalogEntry[] | null>(() => lastCatalog()?.songs ?? null);
  useEffect(() => {
    loadCatalog().then((c) => setSongs(c.songs), () => setSongs((s) => s ?? []));
  }, []);
  const ready = found.pages.length > 0 && songs !== null;
  const inCatalog = (artist: string, song: string) => songs?.find((s) => loose(s.artist) === loose(artist) && loose(s.title) === loose(song)) ?? null;
  const named = splitQuery(q);
  const requestLink = hrefFor.request({ ...(named.artist ? { artist: named.artist } : {}), title: named.title });

  return (
    <div className="page">
      <h1 className="label">
        results for <span className="text">{q}</span>
      </h1>

      {error && (
        <>
          <p className="note">couldn’t search right now: {error}</p>
          <p className="search-again">
            <button type="button" className="link text-btn" onClick={again} disabled={asking}>
              {asking ? 'asking again…' : 'try again'}
            </button>
          </p>
        </>
      )}
      {!ready && !error && <p className="note pulse">searching…</p>}
      {ready && !groups.length && !found.more && !error && <p className="note">nothing found for “{q}” · try just the song title, or request it below</p>}

      <section className="list">
        {ready && groups.map((g) => {
          const top = g.views[0].hit;
          const mine = inCatalog(g.artist, g.song);
          // The same set the song's pages show: chords · tab · full tab, then "more".
          const t = relatedSongsterr(ss, g.artist, g.song);
          const views = songViews({
            title: g.song,
            entry: mine,
            ug: g.views.map((v) => ({ label: v.label, url: v.hit.url })),
            songsterr: t && { id: t.id, title: t.title, others: t.others, machine: t.machine },
          });
          if (mine)
            return (
              <div key={g.key} className="row">
                <a className="row-main" href={mine.views[0]?.href ?? hrefFor.ug(top.url)}>
                  <span className="row-title">{g.song}</span>
                  <span className="row-sub">{g.artist}</span>
                </a>
                <span className="row-views">
                  <ViewLinks views={views} minimum={1} />
                  {/* The song's own state, with the app's delayed hint. */}
                  <Hint text={mine.note ? `In your songs: ${mine.note}.` : 'In your songs, following its recording.'} side="bottom">
                    <span className="row-meta">{mine.note ? `in your songs · ${mine.note}` : 'in your songs'}</span>
                  </Hint>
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
                <ViewLinks views={views} minimum={1} />
                <span className="row-meta">{top.votes ? `★ ${top.rating.toFixed(1)} · ${compact(top.votes)}` : ''}</span>
              </span>
            </div>
          );
        })}
        {/* The next page's songs go here, under the ones already shown. */}
        {ready && found.more && (
          <div className="row">
            <span className="note pulse">looking for more…</span>
          </div>
        )}
      </section>
      {((ready && !found.more) || error) && (
        <p className="list-foot">
          <a className="link" href={requestLink}>
            not here? request it
          </a>
        </p>
      )}
    </div>
  );
}
