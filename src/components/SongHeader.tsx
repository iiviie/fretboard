import type { View } from '../data/library';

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
            <a key={v.label} href={v.href} className={v.href === current ? 'on' : ''} aria-current={v.href === current ? 'page' : undefined} title={`from ${v.from}`}>
              {v.label}
            </a>
          ))}
        </nav>
      )}
    </header>
  );
}

