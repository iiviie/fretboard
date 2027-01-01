/**
 * Which song the typed words mean, where a song can be asked for by its names alone: the likeliest few
 * (/api/guess: LRCLIB), or else the names as they could be read off the words. One of them chosen is asked for at
 * once, or handed to the form (`pick`).
 */
import { useEffect, useState } from 'react';
import { guessSongs } from '../lib/api';
import { splits, type Guess, type Names } from '../lib/guess';
import { hrefFor, splitQuery } from '../lib/routes';
import { askFor, loose, type CatalogEntry } from '../lib/songs';
import { EAR_WAIT } from './JobStages';

export default function Meant({ q, songs, pick }: { q: string; songs: CatalogEntry[]; pick?: (n: Names) => void }) {
  const [got, setGot] = useState<{ q: string; list: Guess[] } | null>(null);
  const [asking, setAsking] = useState<Names | null>(null);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    setError(null);
    if (!q.trim()) return;
    const ctl = new AbortController();
    const settle = (list: Guess[]) => !ctl.signal.aborted && setGot({ q, list });
    // (In the form the words are still being typed.) Nobody to tell: the names as they are written do.
    const t = setTimeout(() => guessSongs(q, ctl.signal).then(settle, () => settle([])), pick ? 500 : 0);
    return () => (clearTimeout(t), ctl.abort());
  }, [q, !pick]); // eslint-disable-line react-hooks/exhaustive-deps
  if (!q.trim()) return null;
  if (got?.q !== q) return pick ? null : <p className="note pulse">looking for the song…</p>;
  const known = got.list.length > 0;
  const list: (Names & Partial<Guess>)[] = known ? got.list : splits(q);
  if (!list.length && pick) return null;

  const choose = (n: Names) => {
    if (pick) return pick(n);
    if (asking) return;
    setAsking(n);
    setError(null);
    askFor({ artist: n.artist, title: n.title }).then(
      (to) => (location.hash = to),
      (e: Error) => (setError(e.message), setAsking(null)),
    );
  };
  const { artist, title } = splitQuery(q);
  return (
    <section className="list meant" aria-label="Which song">
      <p className="note">
        {pick ? (known ? list.length > 1 ? 'is it one of these?' : 'is it this one?' : 'which is the artist?') : !list.length ? 'Fretboard can work its chords out by ear from a recording. It needs the artist and the title.' : known ? `Fretboard can work its chords out by ear, in ${EAR_WAIT}. ${list.length > 1 ? 'Which one is it?' : 'Is it this one?'}` : `Fretboard can work its chords out by ear, in ${EAR_WAIT}. Which is the artist?`}
      </p>
      {list.map((g) => {
        const here = songs.find((s) => loose(s.artist) === loose(g.artist) && loose(s.title) === loose(g.title));
        const names = (
          <>
            <span className="row-title">{g.title}</span>
            <span className="row-sub">{g.artist}</span>
          </>
        );
        return (
          <div key={`${g.artist}|${g.title}`} className="row">
            {here?.views[0] ? (
              <a className="row-main" href={here.views[0].href}>
                {names}
              </a>
            ) : (
              <button type="button" className="row-main" onClick={() => choose(g)} disabled={!!asking} aria-label={pick ? `${g.title} by ${g.artist}` : `Get the chords of ${g.title} by ${g.artist}`}>
                {names}
              </button>
            )}
            <span className={`row-note ${asking === g ? 'pulse-soft' : ''}`}>{here ? 'here already' : asking === g ? 'asking…' : known && !g.words ? 'its words aren’t known' : ''}</span>
            {!pick && !here && (
              <span className="row-views">
                <button type="button" className="text-btn link accent" onClick={() => choose(g)} disabled={!!asking} tabIndex={-1} aria-hidden="true">
                  get its chords
                </button>
              </span>
            )}
          </div>
        );
      })}
      {error && (
        <p className="note" role="alert">
          {error}
        </p>
      )}
      {!pick && (
        <p className="links">
          <a className="link" href={hrefFor.request({ ...(artist ? { artist } : {}), title })}>
            {list.length ? `${list.length > 1 ? 'none of these' : 'not this one'}? write its names` : 'write its names'}
          </a>
        </p>
      )}
    </section>
  );
}
