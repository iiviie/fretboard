import { lazy, Suspense, useEffect, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore, type ComponentType } from 'react';
import Account from './components/Account';
import AddTab from './components/AddTab';
import EarSong from './components/EarSong';
import Home from './components/Home';
import HumanCheck from './components/HumanCheck';
import OwnPage, { ClosedPage } from './components/OwnPage';
import ScorePage from './components/ScorePage';
import RequestPage from './components/RequestPage';
import SearchPage from './components/SearchPage';
import SongPage from './components/SongPage';
import VideoNav from './components/VideoNav';
import VideoPage from './components/VideoPage';
import VideoTabPage from './components/VideoTabPage';
import { useHits } from './components/useHits';
import { listed } from './components/useSongs';
import { LEARNING } from './data/library';
import { goneFrom, heardRow, isHeardHere, useHeard } from './lib/heard';
import { outside, useOwn } from './lib/ownTabs';
import { pasteTab } from './lib/pasted';
import { destinationFor, hrefFor, parseRoute, samePage, splitQuery, type Route } from './lib/routes';
import { lastCatalog, loadCatalog, loose, type CatalogEntry } from './lib/songs';
import { knownPages, ownRows, withOwn, type Known } from './lib/recent';
import { loadMe, useMe, useRefused, useSession } from './lib/session';
import { getRecent, load, save } from './lib/storage';
import { onTouch } from './lib/touch';
import { setTitle } from './lib/title';
import { trail } from './lib/trail';

export { destinationFor, hrefFor, parseRoute } from './lib/routes';

/** The page the address names. A new page starts at its top; one that Back returns to, where it was left. */
function useHashRoute(): Route {
  const hash = useSyncExternalStore(trail.subscribe, () => location.hash);
  const visit = useSyncExternalStore(trail.subscribe, trail.id);
  // Once the page is drawn and before it is shown: nothing flashes at the top first.
  // (Braces: scrolling answers with a promise in new browsers, which isn't an effect's to return.)
  useLayoutEffect(() => {
    window.scrollTo(0, trail.place().y ?? 0);
  }, [visit]);
  return useMemo(() => parseRoute(hash), [hash]);
}

/** A page few visitors open: it comes when it is opened. One that doesn't come (there is no connection, or the site was made anew since) says so. */
const later = <P,>(load: () => Promise<{ default: ComponentType<P> }>) =>
  lazy(() =>
    load().catch((): { default: ComponentType<P> } => ({
      default: () => (
        <div className="page making">
          <p className="note">this page couldn’t be fetched</p>
          <p className="note">
            <button type="button" className="link text-btn" onClick={() => location.reload()}>
              try again
            </button>
          </p>
        </div>
      ),
    })),
  );
const HearPage = later(() => import('./components/HearPage'));
const RetunePage = later(() => import('./components/RetunePage'));
const HeardSong = later(() => import('./components/HeardSong'));

type Theme = 'dark' | 'light';

/** What the browser's tab says of a page before the page itself knows more. */
function titleOf(route: Route): string[] {
  if (route.name === 'search') return [route.q, 'search'];
  if (route.name === 'request') return [[route.params.title, route.params.artist].filter(Boolean).join(' · '), route.params.queue ? 'requests' : 'request a song'];
  if (route.name === 'retune') return ['retune'];
  if (route.name === 'video') return ['video to tab'];
  if (route.name === 'add') return ['add your own tab'];
  if (route.name === 'hear') return ['chords from your own file'];
  return [];
}

export default function App() {
  const route = useHashRoute();
  const [theme, setTheme] = useState<Theme>(() => load<Theme>('theme', 'dark'));
  // What lies over the page (search, or the list of keys) is in the history too: Back closes it first.
  const over = useSyncExternalStore(trail.subscribe, trail.over);
  const palette = over === 'search';
  const help = over === 'keys';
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
    // The phone's own bar, above the page, takes the page's colour.
    const bg = getComputedStyle(document.documentElement).getPropertyValue('--bg').trim();
    document.querySelector('meta[name="theme-color"]')?.setAttribute('content', bg);
  }, [theme]);

  // Before the page's own name for itself: a song's comes once it is known (SongHeader).
  useLayoutEffect(() => setTitle(...titleOf(route)), [route]);

  // For the styles: a song's page doesn't scroll, and nothing does under what lies over it. (Classes, not
  // html:has(…): that would have every change in a playing song looked over.)
  useLayoutEffect(() => {
    const { classList } = document.documentElement;
    classList.toggle('one-screen', ['demo', 'ug', 'flat', 'songsterr', 'own', 'ear', 'earTab'].includes(route.name) || (route.name === 'video' && !!route.id));
    classList.toggle('covered', !!over);
  }, [route, over]);

  useEffect(() => {
    const on = (e: KeyboardEvent) => {
      const typing = (e.target as Element | null)?.closest?.('input, textarea, select');
      const box = document.querySelector<HTMLElement>('.palette');
      if ((e.key === 'k' && (e.metaKey || e.ctrlKey)) || (e.key === '/' && !typing)) {
        e.preventDefault();
        trail.open('search');
        box?.querySelector('input')?.focus();
      } else if (e.key === '?' && !typing && !e.metaKey && !e.ctrlKey) {
        e.preventDefault();
        if (help) trail.close();
        else trail.open('keys');
      } else if (!over || !box) {
        return;
      } else if (e.key === 'Escape') {
        e.preventDefault();
        e.stopPropagation();
        trail.close();
      } else if (e.key === 'Tab') {
        // Only the field takes the focus here: the arrows choose among the rows.
        e.preventDefault();
        box.querySelector('input')?.focus();
      } else if (!box.contains(e.target as Node)) {
        // The page behind doesn't play or move under the box, and what's typed goes to its field.
        e.stopPropagation();
        if (!e.metaKey && !e.ctrlKey && !e.altKey) box.querySelector('input')?.focus();
      }
    };
    addEventListener('keydown', on, true);
    return () => removeEventListener('keydown', on, true);
  }, [over, help]);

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

  // A sheet or tab on a site that doesn't let itself be read isn't asked for: its page says so, or shows the visitor's own.
  const refused = useRefused();
  const closed = (route.name === 'ug' || route.name === 'flat' || route.name === 'songsterr') && refused.includes(route.name) ? route : null;
  // A transcription's page is wide; the visitor's own is one when it was a file.
  const own = useOwn();
  const wide = route.name === 'flat' || route.name === 'songsterr' || route.name === 'earTab' || (route.name === 'own' && own?.find((o) => o.id === route.id)?.kind !== 'text');

  return (
    <div className={`app ${wide ? 'wide' : ''}`}>
      <header className="top">
        <a className="brand" href="#/" aria-label="Fretboard home">
          <span className="brand-dot" aria-hidden="true" />
          <span className="brand-word">fretboard</span>
        </a>
        <nav className="top-nav">
          {me?.videos.on && <VideoNav route={route} />}
          <a className={`link ${route.name === 'retune' ? 'on' : ''}`} href={hrefFor.retune()} aria-current={route.name === 'retune' ? 'page' : undefined}>
            retune
          </a>
          {route.name !== 'home' && (
            <button className="link" onClick={() => trail.open('search')}>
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
            {route.name === 'home' && <Home key={trail.id()} />}
            {route.name === 'search' && <SearchPage key={route.q} q={route.q} />}
            {route.name === 'request' && <RequestPage key={JSON.stringify(route.params)} params={route.params} />}
            {route.name === 'video' && (route.id ? <VideoTabPage key={route.id} id={route.id} /> : <VideoPage />)}
            {route.name === 'demo' && <SongPage source={{ kind: 'demo', id: route.id }} />}
            {closed && <ClosedPage route={closed} />}
            {!closed && route.name === 'ug' && <SongPage source={{ kind: 'ug', url: route.url }} />}
            {!closed && route.name === 'flat' && <ScorePage source={{ kind: 'flat', id: route.id, key: route.key }} />}
            {!closed && route.name === 'songsterr' && <ScorePage source={{ kind: 'songsterr', id: route.id, part: route.part }} />}
            {route.name === 'own' && <OwnPage id={route.id} part={route.part} />}
            <Suspense fallback={null}>
              {route.name === 'retune' && <RetunePage />}
              {(route.name === 'ear' || route.name === 'earTab') && isHeardHere(route.id) && <HeardSong key={route.id} id={route.id} tab={route.name === 'earTab'} />}
              {route.name === 'hear' && <HearPage key={JSON.stringify(route.params)} params={route.params} />}
            </Suspense>
            {(route.name === 'ear' || route.name === 'earTab') && !isHeardHere(route.id) && <EarSong key={route.id} id={route.id} tab={route.name === 'earTab'} strum={route.name === 'earTab' && route.part === 'strum'} />}
            {route.name === 'add' && <AddTab key={trail.id()} params={route.params} />}
          </div>
        )}
      </main>
      {palette && !checking && <Palette onClose={trail.close} />}
      {help && !checking && <Shortcuts route={route.name} tab={wide} web={!refused.includes('ug')} onClose={trail.close} />}
    </div>
  );
}

type Shortcut = [keys: string[], does: string];

const ANYWHERE: Shortcut[] = [
  [['⌘K', '/'], 'search'],
  [['?'], 'this list'],
];

/** The keys that work on the page you're on. `tab`: it is a transcription's; `web`: searching looks further than your own songs. */
function shortcutsFor(route: Route['name'], tab: boolean, web: boolean): Shortcut[] {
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
  if (route === 'add' || route === 'hear') return ANYWHERE;
  if (route === 'home' || route === 'search' || route === 'request') return [[['↵'], web ? 'search the web for what you typed' : 'search for what you typed'], ...ANYWHERE];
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
function Shortcuts({ route, tab, web, onClose }: { route: Route['name']; tab: boolean; web: boolean; onClose: () => void }) {
  return (
    <div className="palette-bg" onMouseDown={onClose}>
      <div className="palette shortcuts" role="dialog" aria-modal="true" aria-label="Keyboard shortcuts" onMouseDown={(e) => e.stopPropagation()}>
        <h2 className="label">keys</h2>
        <dl>
          {shortcutsFor(route, tab, web).map(([keys, does]) => (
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

/** ⌘K: jump to a song you know, or search for a new one. */
function Palette({ onClose }: { onClose: () => void }) {
  const [q, setQ] = useState('');
  const [sel, setSel] = useState(0);
  const input = useRef<HTMLInputElement>(null);
  const bg = useRef<HTMLDivElement>(null);
  const [touch] = useState(onTouch);

  const { videos, anySong, hear } = useMe();
  const heard = useHeard();
  const [songs, setSongs] = useState<CatalogEntry[] | null>(() => (lastCatalog() ? listed(lastCatalog()!.songs) : null));
  useEffect(() => {
    loadCatalog().then((c) => setSongs(listed(c.songs)), () => setSongs(null));
  }, []);
  const own = useOwn();
  const refused = useRefused();
  // What you opened last, then the ones you added, then the catalog's songs (the learning list only when the server can't be reached).
  const known = useMemo(() => {
    const all = songs ?? LEARNING.map((s) => ({ id: s.title, title: s.title, artist: s.artist, views: s.views }));
    // (Only what opens here: a tab that can't be read, of a song whose chords can, would only lead to those.)
    const here = withOwn(all, own, refused).map((s) => ({ ...s, views: s.views.filter((v) => !outside(own, s, v.href, refused)) }));
    const gone = (r: { href: string }) => all.some((s) => s.views.some((v) => samePage(v.href, r.href)) && outside(own, s, r.href, refused));
    return knownPages([...ownRows(own, all), ...heard.map(heardRow), ...here], getRecent().filter((r) => !gone(r) && !goneFrom(heard, r.href)));
  }, [songs, own, heard, refused]);

  const { hits: found } = useHits(q, songs, 5);
  const items = useMemo(() => {
    const t = q.trim().toLowerCase();
    const mineHere = t ? known.filter((i) => `${i.title} ${i.sub}`.toLowerCase().includes(t)) : known;
    // (Old hits, when looked for: one line each, its chords. Its page leads to the tab.)
    const old: Known[] = (found ?? []).filter((s) => !mineHere.some((i) => s.views.some((v) => samePage(v.href, i.href)))).map((s) => ({ title: s.title, sub: `${s.artist} · chords, tab`, href: s.views[0].href }));
    const local = [...mineHere.slice(0, 7), ...old].slice(0, 7);
    const go = destinationFor(q, refused.includes('songsterr') ? songs ?? [] : []);
    const search: Known[] = go ? [{ title: go.startsWith('#/search') ? `search “${q.trim()}”` : 'open link', sub: '', href: go }] : [];
    // Not in the catalog: ask for it to be lined up (the request form, prefilled).
    const named = splitQuery(q);
    // Already in your songs: it's in the list above; no request.
    const mine = (songs ?? []).some((x) => loose(x.title) === loose(named.title) && (!named.artist || loose(x.artist) === loose(named.artist)));
    const request: Known[] = mine
      ? []
      : go?.startsWith('#/search')
      ? [{ title: `request “${q.trim()}”`, sub: anySong ? 'its chords, by ear' : 'line it up · about 5 min', href: hrefFor.request({ ...(named.artist ? { artist: named.artist } : {}), title: named.title }) }]
      : [{ title: 'request a song', sub: anySong ? 'its chords, by ear' : 'line it up · about 5 min', href: hrefFor.request() }];
    // The app's other pages, found by their names (or with nothing typed yet).
    const pages: Known[] = [
      ...(videos.on && (!t || 'video to tab, tab from a video'.includes(t)) ? [{ title: 'video', sub: 'a guitar video’s tab', href: hrefFor.video() }] : []),
      ...(!t || 'add your own tab'.includes(t) ? [{ title: 'add your own tab', sub: 'paste it, or give a file', href: hrefFor.add() }] : []),
      ...(hear && (!t || 'chords from your own file, a sound file'.includes(t)) ? [{ title: 'chords from your own file', sub: 'heard in this browser', href: hrefFor.hear() }] : []),
      ...(!t || 'retune a recording'.includes(t) ? [{ title: 'retune', sub: 'hear a take in another tuning', href: hrefFor.retune() }] : []),
    ];
    // On a phone the keys cover the list's end: the search for what's typed sits right under the field.
    if (t && touch) return [...search, ...local.slice(0, 7), ...pages, ...request];
    // What you already know comes first (the app's own pages too, once their names are typed); a fresh search, then a request, last.
    return t.length > 2 ? [...local.slice(0, 7), ...pages, ...search, ...request] : [...local.slice(0, 7), ...search, ...request, ...pages];
  }, [q, known, songs, found, refused, touch, videos.on, anySong, hear]);

  // The field takes the focus at once (while a phone still counts the tap that opened it: its keys come
  // up), and hands it back when the box closes over the same page.
  useLayoutEffect(() => {
    const from = document.activeElement;
    const page = trail.id();
    input.current?.focus();
    return () => {
      if (!onTouch() && trail.id() === page && from instanceof HTMLElement && from.isConnected) from.focus({ preventScroll: true });
    };
  }, []);
  useEffect(() => setSel(0), [q]);
  // The arrows carry the list along when it's taller than its room.
  const list = useRef<HTMLUListElement>(null);
  useEffect(() => {
    list.current?.children[sel]?.scrollIntoView({ block: 'nearest' });
  }, [sel, items]);

  // The part of the window the on-screen keys leave free: the box ends above them (its list scrolls).
  useLayoutEffect(() => {
    const v = window.visualViewport;
    if (!v) return;
    const fit = () => {
      // Pinched larger, the free part says nothing about the keys.
      const free = v.scale > 1.01 ? null : v;
      bg.current?.style.setProperty('--free-h', free ? `${free.height}px` : '100dvh');
      bg.current?.style.setProperty('--free-top', free ? `${free.offsetTop}px` : '0px');
    };
    fit();
    v.addEventListener('resize', fit);
    v.addEventListener('scroll', fit);
    return () => {
      v.removeEventListener('resize', fit);
      v.removeEventListener('scroll', fit);
    };
  }, []);

  const open = (i: Known | undefined) => i && trail.go(i.href);

  return (
    <div className="palette-bg" ref={bg} onMouseDown={onClose}>
      <div
        className="palette"
        role="dialog"
        aria-modal="true"
        aria-label="Search"
        onMouseDown={(e) => {
          e.stopPropagation();
          // A press on the box's edge or a row leaves the focus in the field.
          if (e.target !== input.current) e.preventDefault();
        }}
      >
        <div className="palette-field">
          <input
            ref={input}
            enterKeyHint="go"
            autoCapitalize="none"
            autoCorrect="off"
            spellCheck={false}
            value={q}
            onChange={(e) => setQ(e.target.value)}
            onPaste={(e) => pasteTab(e) && trail.go(hrefFor.add())}
            placeholder={touch ? 'search, or paste a link' : 'search a song, or paste a link'}
            aria-label="Search a song"
            role="combobox"
            aria-expanded={items.length > 0}
            aria-controls="palette-list"
            aria-activedescendant={items[sel] ? `palette-${sel}` : undefined}
            onKeyDown={(e) => {
              if (e.key === 'ArrowDown') {
                e.preventDefault();
                setSel((s) => Math.min(items.length - 1, s + 1));
              } else if (e.key === 'ArrowUp') {
                e.preventDefault();
                setSel((s) => Math.max(0, s - 1));
              } else if (e.key === 'Enter') open(items[sel]);
            }}
          />
          {/* No Esc on a phone, and little of the page left to tap beside the box. */}
          <button type="button" className="text-btn palette-close" onClick={onClose}>
            close
          </button>
        </div>
        {items.length > 0 && (
          <ul className="palette-list" id="palette-list" role="listbox" aria-label="Songs and pages" ref={list}>
            {items.map((i, n) => (
              <li key={i.href + n} id={`palette-${n}`} role="option" aria-selected={n === sel} className={n === sel ? 'sel' : ''} onMouseEnter={() => setSel(n)} onClick={() => open(i)}>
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
