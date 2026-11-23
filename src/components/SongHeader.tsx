import { useState } from 'react';
import type { ViewSet } from '../lib/songViews';
import { Chevron, Hint } from './Controls';

/**
 * A song's views as plain words, the one on screen lit: chords · tab · full tab, then a quiet
 * "more" that unfolds bass, ukulele and other transcriptions in place. Shared by the song pages'
 * header and the search rows, so a song offers the same set wherever it's met.
 */
export function ViewLinks({ views, current, side = 'bottom', minimum = 2 }: { views: ViewSet; current?: string; side?: 'bottom' | 'top'; minimum?: number }) {
  const [open, setOpen] = useState(false);
  if (views.main.length + views.more.length < minimum) return null;
  const link = (v: ViewSet['main'][number], extra = '') => (
    <Hint key={`${v.label}|${v.href}`} text={v.hint} side={side}>
      <a href={v.href} className={`${v.href === current ? 'on' : ''} ${extra}`.trim() || undefined} aria-current={v.href === current ? 'page' : undefined}>
        {v.label}
      </a>
    </Hint>
  );
  return (
    <>
      {views.main.map((v) => link(v))}
      {views.more.length > 0 && (
        <Hint text={open ? 'Fold them away again.' : `Also: ${views.more.map((v) => v.label).join(', ')}.`} side={side}>
          <button className={`text-btn view-more ${open ? 'open' : ''}`} onClick={() => setOpen(!open)} aria-expanded={open}>
            more
            <Chevron />
          </button>
        </Hint>
      )}
      {open && views.more.map((v) => link(v, 'folded'))}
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
