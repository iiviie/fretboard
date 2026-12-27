import { useEffect } from 'react';
import type { ViewSet } from '../lib/songViews';
import { setTitle } from '../lib/title';
import { Chevron, Hint } from './Controls';
import { railKeys, useCompact } from './layout';

/**
 * A song's views as plain words, the one on screen lit: chords · tab · full tab, then a quiet
 * "more ⌄" (the version picker's select and chevron) listing bass, ukulele and other
 * transcriptions; choosing one goes there. Nothing unfolds in the page, so nothing moves. Shared by
 * the song pages' header and the search rows, so a song offers the same set wherever it's met.
 */
export function ViewLinks({ views, current, side = 'bottom', minimum = 2 }: { views: ViewSet; current?: string; side?: 'bottom' | 'top'; minimum?: number }) {
  if (views.main.length + views.more.length < minimum) return null;
  return (
    <>
      {views.main.map((v) => (
        <Hint key={`${v.label}|${v.href}`} text={v.hint} side={side}>
          <a href={v.href} className={v.href === current ? 'on' : undefined} aria-current={v.href === current ? 'page' : undefined}>
            {v.label}
          </a>
        </Hint>
      ))}
      {views.more.length > 0 && (
        <Hint text={`Also: ${views.more.map((v) => v.label).join(', ')}.`} side={side}>
          <span className="select-wrap view-more">
            {/* To touch, the word is drawn here and the select over it is see-through (styles.css, "a finger…"). */}
            <span className="more-word" aria-hidden="true">
              more
            </span>
            <select className="select" value="" onChange={(e) => e.target.value && (location.hash = e.target.value.replace(/^#/, ''))} aria-label="More views">
              <option value="" disabled hidden>
                more
              </option>
              {views.more.map((v) => (
                <option key={v.href} value={v.href}>
                  {v.menu ?? v.label}
                </option>
              ))}
            </select>
            <Chevron />
          </span>
        </Hint>
      )}
    </>
  );
}

/**
 * Title, artist and the views switch, shared by every kind of song page. On a phone the title and the
 * artist share a line (set smaller when they're long), and on its side the views join them.
 *
 * `aside`: the page's "adjust", at the end of the header's last line. `more`: while a phone's header is
 * folded to that one line, the title opens the rest of it (and folds it away again).
 */
export default function SongHeader({ title, artist, views, current, aside, more }: { title: string; artist: string; views: ViewSet; current: string; aside?: React.ReactNode; more?: { open: boolean; toggle: () => void } }) {
  const compact = useCompact();
  const shown = views.main.length + views.more.length > 1;
  // On every draw: another part of the same song is another page, which App named afresh.
  useEffect(() => setTitle(title, artist, views.main.find((v) => v.href === current)?.label));
  const nav = shown && (
    <nav className="views" aria-label="Views" {...railKeys}>
      <ViewLinks views={views} current={current} />
    </nav>
  );
  if (!compact)
    return (
      <header className="song-head">
        <h1>{title}</h1>
        <p className="artist">{artist}</p>
        {nav}
      </header>
    );
  return (
    <header className={`song-head phone ${compact} ${shown ? '' : 'no-views'}`} style={{ '--title': title.length, '--artist': artist.length } as React.CSSProperties}>
      <div className="song-name">
        <h1>{title}</h1>
        <p className="artist">{artist}</p>
        {more && (
          <button type="button" className={`text-btn head-more ${more.open ? 'on' : ''}`} onClick={more.toggle} aria-expanded={more.open} aria-label={more.open ? 'Show less about the song' : 'Show more about the song'}>
            <Chevron />
          </button>
        )}
      </div>
      {nav}
      {aside && <div className="head-aside">{aside}</div>}
    </header>
  );
}
