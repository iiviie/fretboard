import { useEffect, useMemo, useRef, useState } from 'react';
import Home from './components/Home';
import ScorePage from './components/ScorePage';
import SearchPage from './components/SearchPage';
import SongPage from './components/SongPage';
import { LEARNING } from './data/library';
import { destinationFor, parseRoute, type Route } from './lib/routes';
import { getRecent } from './lib/storage';
import { useTheme } from './lib/theme';

export { destinationFor, hrefFor, parseRoute } from './lib/routes';

function useHashRoute(): Route {
  const [route, setRoute] = useState(() => parseRoute(location.hash));
  useEffect(() => {
    const on = () => {
      setRoute(parseRoute(location.hash));
      window.scrollTo(0, 0);
    };
    addEventListener('hashchange', on);
    return () => removeEventListener('hashchange', on);
  }, []);
  return route;
}


export default function App() {
  const route = useHashRoute();
  const [theme, setTheme] = useTheme();
  const [palette, setPalette] = useState(false);


  useEffect(() => {
    const on = (e: KeyboardEvent) => {
      const typing = (e.target as HTMLElement).closest('input, textarea, select');
      if ((e.key === 'k' && (e.metaKey || e.ctrlKey)) || (e.key === '/' && !typing)) {
        e.preventDefault();
        setPalette(true);
      }
    };
    // The song switcher's "find another song" opens the same search.
    const open = () => setPalette(true);
    addEventListener('keydown', on);
    addEventListener('open-palette', open);
    return () => {
      removeEventListener('keydown', on);
      removeEventListener('open-palette', open);
    };
  }, []);

  return (
    <div className={`app ${route.name === 'flat' || route.name === 'songsterr' ? 'wide' : ''}`}>
      <header className="top">
        <a className="brand" href="#/" aria-label="Fretboard home">
          <span className="brand-dot" aria-hidden="true" />
          <span className="brand-name">fretboard</span>
        </a>
        {/* Song pages put their name, views and setup here (see SongHeader). */}
        <div className="top-slot" id="top-slot" />
        <nav className="top-nav">
          {route.name !== 'home' && (
            <button className="link search-link" onClick={() => setPalette(true)} title="Search for a song, or paste a link">
              search <kbd>⌘K</kbd>
            </button>
          )}
          <button className="link theme-link" onClick={() => setTheme(theme === 'dark' ? 'light' : 'dark')} title={`Switch to ${theme === 'dark' ? 'light' : 'dark'} theme`}>
            {theme === 'dark' ? 'light' : 'dark'}
          </button>
        </nav>
      </header>
      <main>
        {route.name === 'home' && <Home />}
        {route.name === 'search' && <SearchPage key={route.q} q={route.q} />}
        {route.name === 'demo' && <SongPage source={{ kind: 'demo', id: route.id }} />}
        {route.name === 'ug' && <SongPage source={{ kind: 'ug', url: route.url }} />}
        {route.name === 'flat' && <ScorePage source={{ kind: 'flat', id: route.id, key: route.key }} />}
        {route.name === 'songsterr' && <ScorePage source={{ kind: 'songsterr', id: route.id, part: route.part }} />}
      </main>
      {palette && <Palette onClose={() => setPalette(false)} />}
    </div>
  );
}

interface Item {
  title: string;
  sub: string;
  href: string;
}

/** ⌘K: jump to a song you know, or search for a new one. */
function Palette({ onClose }: { onClose: () => void }) {
  const [q, setQ] = useState('');
  const [sel, setSel] = useState(0);
  const input = useRef<HTMLInputElement>(null);

  const known: Item[] = useMemo(() => {
    const items: Item[] = [];
    for (const s of LEARNING) for (const v of s.views) items.push({ title: s.title, sub: `${s.artist} · ${v.label}`, href: v.href });
    // Recents saved under an older link for the same song and view would repeat it.
    for (const r of getRecent()) {
      const sub = `${r.artist} · ${r.type.toLowerCase()}`;
      if (!items.some((i) => i.href === r.href || (i.title === r.title && i.sub === sub))) items.push({ title: r.title, sub, href: r.href });
    }
    return items;
  }, []);

  const items = useMemo(() => {
    const t = q.trim().toLowerCase();
    const local = t ? known.filter((i) => `${i.title} ${i.sub}`.toLowerCase().includes(t)) : known;
    const go = destinationFor(q);
    const search: Item[] = go ? [{ title: go.startsWith('#/search') ? `search “${q.trim()}”` : 'open link', sub: '', href: go }] : [];
    // What you already know comes first; a fresh search is always last.
    return [...local.slice(0, 8), ...search];
  }, [q, known]);

  useEffect(() => input.current?.focus(), []);
  useEffect(() => setSel(0), [q]);

  const open = (i: Item | undefined) => {
    if (!i) return;
    location.hash = i.href;
    onClose();
  };

  return (
    <div className="palette-bg" onMouseDown={onClose}>
      <div className="palette" role="dialog" aria-label="Search" onMouseDown={(e) => e.stopPropagation()}>
        <input
          ref={input}
          value={q}
          onChange={(e) => setQ(e.target.value)}
          placeholder="search a song, or paste a link"
          aria-label="Search a song"
          onKeyDown={(e) => {
            if (e.key === 'Escape') onClose();
            else if (e.key === 'ArrowDown') {
              e.preventDefault();
              setSel((s) => Math.min(items.length - 1, s + 1));
            } else if (e.key === 'ArrowUp') {
              e.preventDefault();
              setSel((s) => Math.max(0, s - 1));
            } else if (e.key === 'Enter') open(items[sel]);
          }}
        />
        {items.length > 0 && (
          <ul className="palette-list" role="listbox">
            {items.map((i, n) => (
              <li key={i.href + n} role="option" aria-selected={n === sel} className={n === sel ? 'sel' : ''} onMouseEnter={() => setSel(n)} onClick={() => open(i)}>
                <span>{i.title}</span>
                <span className="sub">{i.sub}</span>
              </li>
            ))}
          </ul>
        )}
      </div>
    </div>
  );
}
