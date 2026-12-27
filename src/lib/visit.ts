/**
 * What this visit remembers of each song (where it was, its loop), by name. It is kept in the tab's own
 * storage, because a phone drops a page that waits behind a call or other apps and loads it again: the song
 * is then found as it was left. Another tab starts afresh, and so does this one after half a day.
 */

/** Left longer ago than this, a song opens at its start again. */
const KEEP = 12 * 3600_000;
/** What changes with every frame is written this often; at once when the page goes out of sight. */
const EVERY = 1000;

type Store = Pick<Storage, 'getItem' | 'setItem'>;

function tabStorage(): Store | null {
  try {
    return typeof sessionStorage === 'undefined' ? null : sessionStorage;
  } catch {
    return null;
  }
}

const hidden = () => typeof document !== 'undefined' && document.visibilityState === 'hidden';
const all = new Set<VisitMap<unknown>>();

export class VisitMap<V> {
  private map = new Map<string, { v: V; at: number }>();
  private wrote = -Infinity;
  private timer: ReturnType<typeof setTimeout> | null = null;

  constructor(
    name: string,
    private store: Store | null = tabStorage(),
    private key = `fretboard:visit:${name}`,
  ) {
    try {
      const got: unknown = JSON.parse(store?.getItem(this.key) ?? '[]');
      for (const [k, v, at] of got as [string, V, number][]) if (Date.now() - at < KEEP) this.map.set(k, { v, at });
    } catch {
      /* unreadable: nothing is remembered */
    }
    all.add(this as VisitMap<unknown>);
  }

  get(k: string): V | undefined {
    return this.map.get(k)?.v;
  }
  has(k: string): boolean {
    return this.map.has(k);
  }
  set(k: string, v: V) {
    this.map.set(k, { v, at: Date.now() });
    this.changed();
  }
  delete(k: string) {
    if (this.map.delete(k)) this.changed();
  }

  private changed() {
    const due = this.wrote + EVERY - Date.now();
    if (due <= 0 || hidden()) return this.write();
    this.timer ??= setTimeout(() => this.write(), due);
  }

  /** Write now what hasn't been written yet. */
  flush() {
    if (this.timer !== null) this.write();
  }

  private write() {
    if (this.timer !== null) clearTimeout(this.timer);
    this.timer = null;
    this.wrote = Date.now();
    try {
      this.store?.setItem(this.key, JSON.stringify([...this.map].map(([k, { v, at }]) => [k, v, at])));
    } catch {
      /* full, or not allowed: remembered until the page goes */
    }
  }
}

if (typeof document !== 'undefined') {
  const flush = () => all.forEach((m) => m.flush());
  addEventListener('pagehide', flush);
  document.addEventListener('visibilitychange', () => hidden() && flush());
}
