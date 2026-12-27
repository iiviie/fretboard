import { useEffect, useMemo, useRef, useState } from 'react';
import Account from './components/Account';
import Home from './components/Home';
import HumanCheck from './components/HumanCheck';
import ScorePage from './components/ScorePage';
import RequestPage from './components/RequestPage';
import RetunePage from './components/RetunePage';
import SearchPage from './components/SearchPage';
import SongPage from './components/SongPage';
import VideoPage from './components/VideoPage';
import VideoTabPage from './components/VideoTabPage';
import { LEARNING } from './data/library';
import { destinationFor, hrefFor, parseRoute, splitQuery, type Route } from './lib/routes';
import { viewWord } from './lib/songViews';
import { loadCatalog, loose, type CatalogEntry } from './lib/songs';
import { loadMe, useMe, useSession } from './lib/session';
import { getRecent, load, save } from './lib/storage';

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

type Theme = 'dark' | 'light';

export default function App() {
  const route = useHashRoute();
  const [theme, setTheme] = useState<Theme>(() => load<Theme>('theme', 'dark'));
  const [palette, setPalette] = useState(false);
  const [help, setHelp] = useState(false);
  // The public site checks for a person before anything else (the local server never asks).
  const { me, gate, error } = useSession();
  useEffect(() => void loadMe(), []);
  // Once in, the page stays mounted under a later check, and carries on when it has passed.
  const [entered, setEntered] = useState(false);
  if (!entered && me?.human && !gate) setEntered(true);
  const checking = gate || (!me && !!error);

  useEffect(() => {
    document.documentElement.dataset.theme = theme;
    save('theme', theme);
  }, [theme]);

  useEffect(() => {
    const on = (e: KeyboardEvent) => {
      const typing = (e.target as Element | null)?.closest?.('input, textarea, select');
      if ((e.key === 'k' && (e.metaKey || e.ctrlKey)) || (e.key === '/' && !typing)) {
        e.preventDefault();
        setHelp(false);
        setPalette(true);
      } else if (e.key === '?' && !typing && !e.metaKey && !e.ctrlKey) {
        e.preventDefault();
        setPalette(false);
        setHelp((h) => !h);
      } else if (e.key === 'Escape' && help) {
        e.preventDefault();
        e.stopPropagation();
        setHelp(false);
      }
    };
    addEventListener('keydown', on, true);
    return () => removeEventListener('keydown', on, true);
  }, [help]);

  // A control you clicked doesn't hold on to the keyboard: the next key is the page's (Space plays, arrows
  // move), and no focus ring lights up around a word you clicked a while ago. Tab and Enter still work it,
  // and a control reached with Tab keeps its focus.
  useEffect(() => {
    let clicked = false;
    const down = () => (clicked = true);
    const key = (e: KeyboardEvent) => {
      if (e.key === 'Tab') clicked = false;
      const el = document.activeElement;
      if (clicked && e.key !== 'Tab' && e.key !== 'Enter' && !['Shift', 'Meta', 'Control', 'Alt'].includes(e.key) && el instanceof HTMLElement && el.matches('button, a')) el.blur();
    };
    // A menu keeps swallowing Space and the arrows after you've chosen from it.
    const chose = (e: Event) => clicked && e.target instanceof HTMLSelectElement && e.target.blur();
    addEventListener('pointerdown', down, true);
    addEventListener('keydown', key, true);
    addEventListener('change', chose);
    return () => {
      removeEventListener('pointerdown', down, true);
      removeEventListener('keydown', key, true);
      removeEventListener('change', chose);
    };
  }, []);

  return (
    <div className={`app ${route.name === 'flat' || route.name === 'songsterr' ? 'wide' : ''}`}>
      <header className="top">
        <a className="brand" href="#/" aria-label="Fretboard home">
          <span className="brand-dot" aria-hidden="true" />
          fretboard
        </a>
        <nav className="top-nav">
          {me?.videos.on && (
            <a className={`link nav-video ${route.name === 'video' ? 'on' : ''}`} href={hrefFor.video()} aria-current={route.name === 'video' ? 'page' : undefined}>
              video
            </a>
          )}
          <a className={`link ${route.name === 'retune' ? 'on' : ''}`} href={hrefFor.retune()} aria-current={route.name === 'retune' ? 'page' : undefined}>
            retune
          </a>
          {route.name !== 'home' && (
            <button className="link" onClick={() => setPalette(true)}>
              search <kbd>⌘K</kbd>
            </button>
          )}
          <button className="link" onClick={() => setTheme(theme === 'dark' ? 'light' : 'dark')} aria-label="Switch theme">
            {theme === 'dark' ? 'light' : 'dark'}
          </button>
          <Account />
        </nav>
      </header>
      <main>
        {checking && <HumanCheck theme={theme} />}
        {entered && (
          // No box of its own: the pages lay out in <main> as before; hidden while a check is shown.
          <div className="routes" style={{ display: checking ? 'none' : 'contents' }}>
            {route.name === 'home' && <Home />}
            {route.name === 'search' && <SearchPage key={route.q} q={route.q} />}
            {route.name === 'request' && <RequestPage key={JSON.stringify(route.params)} params={route.params} />}
            {route.name === 'retune' && <RetunePage />}
            {route.name === 'video' && (route.id ? <VideoTabPage key={route.id} id={route.id} /> : <VideoPage />)}
            {route.name === 'demo' && <SongPage source={{ kind: 'demo', id: route.id }} />}
            {route.name === 'ug' && <SongPage source={{ kind: 'ug', url: route.url }} />}
            {route.name === 'flat' && <ScorePage source={{ kind: 'flat', id: route.id, key: route.key }} />}
            {route.name === 'songsterr' && <ScorePage source={{ kind: 'songsterr', id: route.id, part: route.part }} />}
          </div>
        )}
      </main>
      {palette && !checking && <Palette onClose={() => setPalette(false)} />}
      {help && !checking && <Shortcuts route={route.name} onClose={() => setHelp(false)} />}
    </div>
  );
}

type Shortcut = [keys: string[], does: string];

const ANYWHERE: Shortcut[] = [
  [['⌘K', '/'], 'search'],
  [['?'], 'this list'],
];

/** The keys that work on the page you're on. */
function shortcutsFor(route: Route['name']): Shortcut[] {
  if (route === 'retune')
    return [
      [['space', 'R'], 'record, stop'],
      [['P'], 'play, pause'],
      [['A'], 'original or retuned'],
      [['←', '→'], '5 seconds back, on'],
      [['↑', '↓'], 'the tuning you want'],
      ...ANYWHERE,
    ];
  if (route === 'video')
    return [
      [['space'], 'play, pause'],
      [['←', '→'], 'a note back, on (2 seconds while it plays)'],
      [['↑', '↓'], 'faster, slower'],
      [['L'], 'loop from here, to here, off'],
      [['esc'], 'back to the start'],
      ...ANYWHERE,
    ];
  if (route === 'home' || route === 'search' || route === 'request') return [[['↵'], 'search the web for what you typed'], ...ANYWHERE];
  const tab = route === 'flat' || route === 'songsterr';
  return [
    [['space'], 'play, pause'],
    [['←', '→'], tab ? 'a bar back, on' : 'a chord back, on'],
    [['esc'], tab ? 'back to the tab’s start' : 'back to the start'],
    ...(tab ? [] : ([[['[', ']'], 'key down, up']] as Shortcut[])),
    [['1', '–', '5'], 'vocals, drums, bass, guitar, other on or off'],
    [['0'], 'every part back on'],
    [['S'], 'fold the setup away'],
    ...ANYWHERE,
  ];
}

/** "?": the page's keys, in the search palette's own frame. */
function Shortcuts({ route, onClose }: { route: Route['name']; onClose: () => void }) {
  return (
    <div className="palette-bg" onMouseDown={onClose}>
      <div className="palette shortcuts" role="dialog" aria-modal="true" aria-label="Keyboard shortcuts" onMouseDown={(e) => e.stopPropagation()}>
        <h2 className="label">keys</h2>
        <dl>
          {shortcutsFor(route).map(([keys, does]) => (
            <div key={does}>
              <dt>{keys.map((k) => (k === '–' ? '–' : <kbd key={k}>{k}</kbd>))}</dt>
              <dd>{does}</dd>
            </div>
          ))}
        </dl>
      </div>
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

  const { videos } = useMe();
  const [songs, setSongs] = useState<CatalogEntry[] | null>(null);
  useEffect(() => {
    loadCatalog().then((c) => setSongs(c.songs), () => setSongs(null));
  }, []);
  const known: Item[] = useMemo(() => {
    const items: Item[] = [];
    // The catalog's songs (the learning list only when the server can't be reached).
    const list = songs ?? LEARNING.map((s) => ({ title: s.title, artist: s.artist, views: s.views }));
    for (const s of list) for (const v of s.views) items.push({ title: s.title, sub: `${s.artist} · ${viewWord(v)}`, href: v.href });
    // Recents saved under an older link for the same song and view would repeat it.
    for (const r of getRecent()) {
      const sub = `${r.artist} · ${r.type.toLowerCase()}`;
      if (!items.some((i) => i.href === r.href || (i.title === r.title && i.sub === sub))) items.push({ title: r.title, sub, href: r.href });
    }
    return items;
  }, [songs]);

  const items = useMemo(() => {
    const t = q.trim().toLowerCase();
    const local = t ? known.filter((i) => `${i.title} ${i.sub}`.toLowerCase().includes(t)) : known;
    const go = destinationFor(q);
    const search: Item[] = go ? [{ title: go.startsWith('#/search') ? `search “${q.trim()}”` : 'open link', sub: '', href: go }] : [];
    // Not in the catalog: ask for it to be lined up (the request form, prefilled).
    const named = splitQuery(q);
    // Already in your songs: it's in the list above; no request.
    const mine = (songs ?? []).some((x) => loose(x.title) === loose(named.title) && (!named.artist || loose(x.artist) === loose(named.artist)));
    const request: Item[] = mine
      ? []
      : go?.startsWith('#/search')
      ? [{ title: `request “${q.trim()}”`, sub: 'line it up · about 5 min', href: hrefFor.request({ ...(named.artist ? { artist: named.artist } : {}), title: named.title }) }]
      : [{ title: 'request a song', sub: 'line it up · about 5 min', href: hrefFor.request() }];
    // The app's other pages, found by their names (or with nothing typed yet).
    const pages: Item[] = [
      ...(videos.on && (!t || 'video to tab, tab from a video'.includes(t)) ? [{ title: 'video', sub: 'a guitar video’s tab', href: hrefFor.video() }] : []),
      ...(!t || 'retune a recording'.includes(t) ? [{ title: 'retune', sub: 'hear a take in another tuning', href: hrefFor.retune() }] : []),
    ];
    // What you already know comes first (the app's own pages too, once their names are typed); a fresh search, then a request, last.
    return t.length > 2 ? [...local.slice(0, 7), ...pages, ...search, ...request] : [...local.slice(0, 7), ...search, ...request, ...pages];
  }, [q, known, songs, videos.on]);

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
