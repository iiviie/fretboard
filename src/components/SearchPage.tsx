import { useEffect, useMemo, useState, type FormEvent } from 'react';
import { searchTabs, songsterrHits, type SearchHit } from '../lib/api';
import { relatedSongsterr, type SongsterrHit } from '../lib/related';
import { songViews } from '../lib/songViews';
import { destinationFor, hrefFor, splitQuery } from '../lib/routes';
import { filterSongs, loose } from '../lib/songs';
import { ownRows, withOwn } from '../lib/recent';
import { outside, useOwn } from '../lib/ownTabs';
import { pasteTab } from '../lib/pasted';
import { heardRow, useHeard } from '../lib/heard';
import { useMe, useRefused } from '../lib/session';
import { inOrder, viewWord } from '../lib/songViews';
import { groupPages, SEARCH_PAGES } from '../lib/ugSearch';
import { Hint } from './Controls';
import { ADD_WORDS, DROP_ANY, useTabDrop } from './fileDrop';
import HearLink from './HearLink';
import Meant from './Meant';
import { ViewA, ViewLinks } from './SongHeader';
import { notHeard } from '../lib/oldHits';
import { useHits } from './useHits';
import { useSongs } from './useSongs';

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
          const nothing = /^nothing is there/.test(e.message);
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

/** Search results, from as far as this site may look. */
export default function SearchPage({ q }: { q: string }) {
  return useRefused().includes('ug') ? <SearchHere q={q} /> : <SearchWeb q={q} />;
}

/**
 * Ultimate Guitar can't be searched from here: what matches among the catalog's songs and the visitor's own,
 * then where to look for the rest, and how to bring it here.
 */
function SearchHere({ q }: { q: string }) {
  const refused = useRefused();
  const songs = useSongs();
  const { anySong, hear } = useMe();
  const heard = useHeard();
  const all = useOwn();
  const [typed, setTyped] = useState(q);
  const found = useMemo(() => {
    const list = withOwn(songs ?? [], all, refused);
    return filterSongs([...ownRows(all, list), ...heard.map(heardRow), ...list], q);
  }, [songs, all, heard, refused, q]);
  const { hits, failed, again } = useHits(q, songs, 40);
  const shown = [...notHeard(found, hits), ...(hits ?? [])];
  const named = splitQuery(q);
  const known = { ...(named.artist ? { artist: named.artist } : {}), title: named.title };
  const words = encodeURIComponent(q.trim());
  const over = useTabDrop(known);
  const go = (e: FormEvent) => {
    e.preventDefault();
    const to = destinationFor(typed, refused.includes('songsterr') ? songs ?? [] : []);
    if (to) location.hash = to;
  };
  return (
    <div className="page results">
      <form className="results-field" onSubmit={go} role="search">
        <input
          value={typed}
          onChange={(e) => setTyped(e.target.value)}
          onPaste={(e) => {
            if (pasteTab(e)) location.hash = hrefFor.add();
          }}
          aria-label="Search a song, or paste a flat.io link"
          placeholder="a song, or a flat.io link"
          enterKeyHint="search"
          autoCapitalize="none"
          autoCorrect="off"
          spellCheck={false}
        />
      </form>
      {(!songs || (!hits && !failed && !found.length)) && <p className="note pulse">searching…</p>}
      {songs && failed && (
        <p className="note">
          couldn’t look through all the songs just now ·{' '}
          <button type="button" className="link text-btn" onClick={again}>
            try again
          </button>
        </p>
      )}
      {songs && hits && !shown.length && <p className="note">nothing in your songs matches “{q}”</p>}
      {shown.length > 0 && (
        <section className="list">
          {shown.map((s) => (
            <div key={s.id} className="row">
              <a className="row-main" href={s.views[0]?.href ?? '#/'}>
                <span className="row-title">{s.title}</span>
                <span className="row-sub">{s.artist}</span>
              </a>
              <span className="row-views">
                {inOrder(s.views).map((v) => (
                  <ViewA key={v.label + v.href} href={v.href} out={outside(all, s, v.href, refused)}>
                    {viewWord(v)}
                  </ViewA>
                ))}
              </span>
            </div>
          ))}
        </section>
      )}
      {songs && hits && anySong && !shown.length && <Meant q={q} songs={songs} />}
      {songs && (
        <section className="elsewhere">
          <p className="note">{refused.includes('songsterr') ? 'Fretboard can’t search Ultimate Guitar or Songsterr.' : 'Fretboard can’t search Ultimate Guitar.'}</p>
          <p className="links">
            <a className="link" href={`https://www.ultimate-guitar.com/search.php?search_type=title&value=${words}`} target="_blank" rel="noreferrer">
              look on Ultimate Guitar ↗
            </a>
            <a className="link" href={`https://www.songsterr.com/?pattern=${words}`} target="_blank" rel="noreferrer">
              look on Songsterr ↗
            </a>
          </p>
          <p className="links">
            <a className="link" href={hrefFor.add(known)}>
              {over ? (hear ? DROP_ANY : ADD_WORDS) : 'add your own'}
            </a>
            <HearLink song={known}>have it as a file? get its chords</HearLink>
            {/* (Above, where the song may be asked for by its names.) */}
            {!(anySong && !shown.length) && (
              <a className="link" href={hrefFor.request(known)}>
                request this song
              </a>
            )}
          </p>
        </section>
      )}
    </div>
  );
}

function SearchWeb({ q }: { q: string }) {
  const { found, error, again, asking } = useSearch(q);
  const ss = found.songsterr ?? [];
  const groups = useMemo(() => groupPages(found.pages), [found.pages]);
  // Results already in the catalog say so, and open its checked views. The rows wait for it: a row that
  // learned it a moment later would grow a line, and move the ones below from under a finger.
  const songs = useSongs();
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
          <HearLink song={named.artist ? { ...named } : { title: named.title }} className="link text-btn hear-link">
            have it as a file? get its chords
          </HearLink>
        </p>
      )}
    </div>
  );
}
