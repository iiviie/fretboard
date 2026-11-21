import type { View } from '../data/library';
import { Hint } from './Controls';

/** Title, artist and the chords/tab switch, shared by every kind of song page. */
export default function SongHeader({ title, artist, views, current }: { title: string; artist: string; views: View[]; current: string }) {
  return (
    <header className="song-head">
      <div>
        <h1>{title}</h1>
        <p className="artist">{artist}</p>
      </div>
      {views.length > 1 && (
        <nav className="views" aria-label="Views">
          {views.map((v) => (
            <Hint key={v.label} text={<>The song’s {v.label}, from {v.from}.</>} side="bottom">
              <a href={v.href} className={v.href === current ? 'on' : ''} aria-current={v.href === current ? 'page' : undefined}>
                {v.label}
              </a>
            </Hint>
          ))}
        </nav>
      )}
    </header>
  );
}
