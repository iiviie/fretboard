/**
 * The browser's history, as the app uses it, so that Back does what a phone's user expects:
 *
 * - What lies over a page (the search box, the list of keys) has a history entry of its own: the
 *   first Back closes it, and the page under it stays as it was.
 * - Every page visited has a place: what it leaves behind for when Back finds it again (how far down
 *   it was, and whatever else the page puts there). A page reached by a link starts afresh, at its top.
 *
 * Entries are told apart by an id kept in history.state; places live in memory, for this visit only.
 */

export interface Place {
  /** How far down the page was scrolled. */
  y?: number;
  /** What a page keeps for itself (home: what was typed, how far down its list was). */
  [more: string]: unknown;
}

interface Entry {
  id: string;
  /** What lies over the page on this entry. */
  over?: string;
}

/** What the trail needs of the window (or of a stand-in, in tests). */
export interface TrailWindow {
  history: Pick<History, 'state' | 'pushState' | 'replaceState' | 'back'> & { scrollRestoration?: ScrollRestoration };
  location: { hash: string; replace(to: string): void };
  scrollY: number;
  addEventListener(type: 'popstate' | 'hashchange', f: () => void): void;
}

export function createTrail(w: TrailWindow) {
  const places = new Map<string, Place>();
  const subs = new Set<() => void>();
  let made = 0;
  // Unique across reloads too: the browser keeps the entries of the page before the reload.
  const fresh = () => `${Date.now().toString(36)}.${made++}`;
  const entry = () => w.history.state as Entry | null;

  /** This history entry's id, given one when it's new. */
  const adopt = (): string => {
    const id = entry()?.id;
    if (id) return id;
    const next = fresh();
    w.history.replaceState({ id: next } satisfies Entry, '');
    return next;
  };

  // The browser would put the scroll back before the page is drawn again: the app does it (App.tsx).
  if ('scrollRestoration' in w.history) w.history.scrollRestoration = 'manual';
  let at = adopt();
  let hash = w.location.hash;
  let over: string | null = null;
  // Reloaded with something open: it's closed now.
  if (entry()?.over) w.history.replaceState({ id: at } satisfies Entry, '');

  const place = (): Place => {
    let p = places.get(at);
    if (!p) places.set(at, (p = {}));
    return p;
  };

  const moved = () => {
    // Safari leaves the old entry's state on the one that replaces it (location.replace); Chrome leaves none. An entry's hash never changes otherwise, so this one is a new page.
    if (entry()?.id === at && w.location.hash !== hash) w.history.replaceState(null, '');
    hash = w.location.hash;
    const id = adopt();
    const now = entry()?.over ?? null;
    if (id === at && now === over) return;
    // The page being left is still drawn: this is how far down it was.
    if (id !== at) place().y = w.scrollY;
    at = id;
    over = now;
    subs.forEach((f) => f());
  };
  w.addEventListener('popstate', moved);
  w.addEventListener('hashchange', moved);

  const trail = {
    /** Told of every move: another page, or something opened or closed over this one. */
    subscribe: (f: () => void) => {
      subs.add(f);
      return () => void subs.delete(f);
    },
    /** The page entry's id: the same while something is opened and closed over the page. */
    id: () => at,
    place,
    /** What lies over the page now. */
    over: () => over,
    open(name: string) {
      if (over === name) return;
      const state: Entry = { id: at, over: name };
      // One thing over the page at a time: another takes its place, and its entry.
      if (over) w.history.replaceState(state, '');
      else w.history.pushState(state, '');
      over = name;
      subs.forEach((f) => f());
    },
    close() {
      if (!over) return;
      over = null;
      subs.forEach((f) => f());
      w.history.back();
    },
    /** Go to a page; from something that lies over this one, in its place (Back then returns to this page). */
    go(href: string) {
      if (href === w.location.hash) return trail.close();
      if (over) w.location.replace(href);
      else w.location.hash = href;
    },
  };
  return trail;
}

export type Trail = ReturnType<typeof createTrail>;

/** The app's own (there is none without a window: tests make theirs). */
export const trail = (typeof window === 'undefined' ? null : createTrail(window)) as Trail;
