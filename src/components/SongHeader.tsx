import { useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { LEARNING, type View } from '../data/library';
import { getRecent } from '../lib/storage';

/**
 * The song's place in the app's top bar, like a breadcrumb:
 * "● fretboard / Wicked Game ⌄ Chris Isaak     chords tab   setup".
 * The title opens a short list of your songs, so switching is one click.
 */
export default function SongHeader({ title, artist, views, current, children }: { title: string; artist: string; views: View[]; current: string; children?: React.ReactNode }) {
  const [slot, setSlot] = useState<HTMLElement | null>(null);
  useEffect(() => setSlot(document.getElementById('top-slot')), []);
  const content = (
    <div className="song-head">
      <span className="crumb-sep" aria-hidden="true">
        /
      </span>
      <SongSwitcher title={title} artist={artist} current={current} />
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

interface Choice {
  title: string;
  artist: string;
  href: string;
  on: boolean;
}

function SongSwitcher({ title, artist, current }: { title: string; artist: string; current: string }) {
  const [open, setOpen] = useState(false);
  const [sel, setSel] = useState(0);
  const box = useRef<HTMLDivElement>(null);

  const choices: Choice[] = useMemo(() => {
    if (!open) return [];
    const list: Choice[] = LEARNING.map((s) => ({ title: s.title, artist: s.artist, href: s.views[0].href, on: s.views.some((v) => v.href === current) }));
    for (const r of getRecent()) {
      if (list.length >= 7) break;
      if (list.some((c) => c.href === r.href || (c.title === r.title && c.artist === r.artist))) continue;
      list.push({ title: r.title, artist: r.artist, href: r.href, on: r.href === current });
    }
    return list;
  }, [open, current]);
  // The last row searches for something new.
  const count = choices.length + 1;

  useEffect(() => {
    if (!open) return;
    setSel(Math.max(0, choices.findIndex((c) => c.on)));
    const down = (e: MouseEvent) => {
      if (box.current && !box.current.contains(e.target as Node)) setOpen(false);
    };
    addEventListener('mousedown', down);
    return () => removeEventListener('mousedown', down);
  }, [open, choices]);

  const pick = (n: number) => {
    setOpen(false);
    if (n === choices.length) dispatchEvent(new Event('open-palette'));
    else if (!choices[n].on) location.hash = choices[n].href;
  };

  return (
    <div className="switcher" ref={box}>
      <button
        className={`switcher-btn ${open ? 'on' : ''}`}
        onClick={() => setOpen((o) => !o)}
        aria-haspopup="listbox"
        aria-expanded={open}
        title="Switch song"
        onKeyDown={(e) => {
          if (!open) return;
          if (e.key === 'Escape') {
            e.stopPropagation();
            setOpen(false);
          } else if (e.key === 'ArrowDown') {
            e.preventDefault();
            setSel((s) => (s + 1) % count);
          } else if (e.key === 'ArrowUp') {
            e.preventDefault();
            setSel((s) => (s - 1 + count) % count);
          } else if (e.key === 'Enter') {
            e.preventDefault();
            pick(sel);
          }
        }}
      >
        <h1>
          {title} <span className="artist">{artist}</span>
        </h1>
        <span className="chev" aria-hidden="true">
          ⌄
        </span>
      </button>
      {open && (
        <ul className="switcher-menu" role="listbox" aria-label="Your songs">
          {choices.map((c, n) => (
            <li key={c.href} role="option" aria-selected={c.on} className={`${n === sel ? 'sel' : ''} ${c.on ? 'on' : ''}`} onMouseEnter={() => setSel(n)} onClick={() => pick(n)}>
              <span>{c.title}</span>
              <span className="sub">{c.artist}</span>
            </li>
          ))}
          <li role="option" aria-selected={false} className={`find ${sel === choices.length ? 'sel' : ''}`} onMouseEnter={() => setSel(choices.length)} onClick={() => pick(choices.length)}>
            <span>find another song</span>
            <kbd>⌘K</kbd>
          </li>
        </ul>
      )}
    </div>
  );
}
