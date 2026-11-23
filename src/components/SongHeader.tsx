import type { ViewSet } from '../lib/songViews';
import { Chevron, Hint } from './Controls';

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

/** Title, artist and the views switch, shared by every kind of song page. `sub` sits under the switch (a transcription's parts). */
export default function SongHeader({ title, artist, views, current, sub }: { title: string; artist: string; views: ViewSet; current: string; sub?: React.ReactNode }) {
  const shown = views.main.length + views.more.length > 1;
  return (
    <header className="song-head">
      <div>
        <h1>{title}</h1>
        <p className="artist">{artist}</p>
      </div>
      {(shown || sub) && (
        <div className="views-col">
          {shown && (
            <nav className="views" aria-label="Views">
              <ViewLinks views={views} current={current} />
            </nav>
          )}
          {sub}
        </div>
      )}
    </header>
  );
}
