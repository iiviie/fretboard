import { useEffect, useState } from 'react';
import { createPortal } from 'react-dom';
import type { View } from '../data/library';

/**
 * The song's name and its few controls, placed in the app's top bar so the
 * page itself starts with the music: "● Wicked Game  Chris Isaak     chords tab   setup".
 */
export default function SongHeader({ title, artist, views, current, children }: { title: string; artist: string; views: View[]; current: string; children?: React.ReactNode }) {
  const [slot, setSlot] = useState<HTMLElement | null>(null);
  useEffect(() => setSlot(document.getElementById('top-slot')), []);
  const content = (
    <div className="song-head">
      <h1>
        {title} <span className="artist">{artist}</span>
      </h1>
      <div className="head-right">
        {views.length > 1 && (
          <nav className="views" aria-label="Views">
            {views.map((v) => (
              <a key={v.label} href={v.href} className={v.href === current ? 'on' : ''} aria-current={v.href === current ? 'page' : undefined} title={`from ${v.from}`}>
                {v.label}
              </a>
            ))}
          </nav>
        )}
        {children}
      </div>
    </div>
  );
  return slot ? createPortal(content, slot) : null;
}
