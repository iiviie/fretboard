import { useEffect, useState, type FormEvent } from 'react';
import Home from './components/Home';
import SearchPage from './components/SearchPage';
import SongPage from './components/SongPage';
import { Moon, Search, Sun } from './components/Icons';
import { isUgUrl, normalizeUgUrl } from './lib/api';
import { load, save } from './lib/storage';

export type Route =
  | { name: 'home' }
  | { name: 'search'; q: string }
  | { name: 'demo'; id: string }
  | { name: 'ug'; url: string };

export function parseRoute(hash: string): Route {
  const [path, query = ''] = hash.replace(/^#/, '').split('?');
  const params = new URLSearchParams(query);
  if (path === '/search') return { name: 'search', q: params.get('q') ?? '' };
  if (path.startsWith('/song/')) return { name: 'demo', id: decodeURIComponent(path.slice(6)) };
  if (path === '/tab' && params.get('url')) return { name: 'ug', url: params.get('url')! };
  return { name: 'home' };
}

export const hrefFor = {
  search: (q: string) => `#/search?q=${encodeURIComponent(q)}`,
  demo: (id: string) => `#/song/${encodeURIComponent(id)}`,
  ug: (url: string) => `#/tab?url=${encodeURIComponent(url)}`,
};

/** Search box input → where to go. A pasted UG link opens the tab directly. */
export function destinationFor(input: string): string | null {
  const q = input.trim();
  if (!q) return null;
  if (isUgUrl(q)) return hrefFor.ug(normalizeUgUrl(q));
  return hrefFor.search(q);
}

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

type Theme = 'dark' | 'light';

export default function App() {
  const route = useHashRoute();
  const [theme, setTheme] = useState<Theme>(() => load<Theme>('theme', matchMedia('(prefers-color-scheme: light)').matches ? 'light' : 'dark'));
  const [q, setQ] = useState(route.name === 'search' ? route.q : '');

  useEffect(() => {
    document.documentElement.dataset.theme = theme;
    save('theme', theme);
  }, [theme]);

  useEffect(() => {
    if (route.name === 'search') setQ(route.q);
  }, [route]);

  const submit = (e: FormEvent) => {
    e.preventDefault();
    const to = destinationFor(q);
    if (to) location.hash = to;
  };

  return (
    <div className="app">
      <header className="topbar">
        <a className="brand" href="#/" aria-label="Fretboard home">
          <span className="brand-mark" aria-hidden="true">
            <svg viewBox="0 0 32 32" width="26" height="26">
              <rect width="32" height="32" rx="8" fill="var(--accent)" />
              <path d="M9 7v18M14 7v18M19 7v18M24 7v18" stroke="var(--accent-ink)" strokeWidth="2" />
              <circle cx="16.5" cy="15" r="3" fill="var(--accent-ink)" />
            </svg>
          </span>
          <span className="brand-name">Fretboard</span>
        </a>
        {route.name !== 'home' && (
          <form className="top-search" onSubmit={submit} role="search">
            <Search size={16} />
            <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search songs or paste an Ultimate Guitar link" aria-label="Search songs" />
          </form>
        )}
        <div className="top-actions">
          <button className="icon-btn" onClick={() => setTheme(theme === 'dark' ? 'light' : 'dark')} aria-label="Toggle theme" title="Toggle theme">
            {theme === 'dark' ? <Sun /> : <Moon />}
          </button>
        </div>
      </header>
      <main className="main">
        {route.name === 'home' && <Home />}
        {route.name === 'search' && <SearchPage key={route.q} q={route.q} />}
        {route.name === 'demo' && <SongPage key={route.id} source={{ kind: 'demo', id: route.id }} />}
        {route.name === 'ug' && <SongPage key={route.url} source={{ kind: 'ug', url: route.url }} />}
      </main>
    </div>
  );
}
