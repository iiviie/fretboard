import { isUgUrl, normalizeUgUrl } from './ugUrl';
import { parseFlatUrl } from './flat';
import type { Site } from './sites';

export type Route =
  | { name: 'home' }
  | { name: 'search'; q: string }
  /** Request a song (prefilled from the query), or follow a request (`job`). */
  | { name: 'request'; params: Record<string, string> }
  /** Record a take and hear it in another tuning. */
  | { name: 'retune' }
  /** A tab from a video: send one (no id), or play its tab. */
  | { name: 'video'; id?: string }
  | { name: 'demo'; id: string }
  | { name: 'ug'; url: string }
  | { name: 'flat'; id: string; key?: string }
  | { name: 'songsterr'; id: number; part?: number }
  /** A song of the catalog by its chords by ear (src/lib/ear.ts), while they are made too: `id` is the song's. */
  | { name: 'ear'; id: string }
  /** …and by the tab made from them (src/lib/earScore.ts); or, of an old song whose sheet has its tune, by that (src/lib/tune.ts), and `part` is the strum made from its chords. */
  | { name: 'earTab'; id: string; part?: 'strum' }
  /** A tab the visitor added, kept in this browser. */
  | { name: 'own'; id: string; part?: number }
  /** Add one, and the ones added: `params` prefill it ("song", "title", "artist"), or name the one to change (`own`). */
  | { name: 'add'; params: Record<string, string> }
  /** Have a sound file of one's own heard in this browser (src/lib/hear): the params say what it was looked for as. */
  | { name: 'hear'; params: Record<string, string> };

export function parseRoute(hash: string): Route {
  const [path, query = ''] = hash.replace(/^#/, '').split('?');
  const params = new URLSearchParams(query);
  if (path === '/search') return { name: 'search', q: params.get('q') ?? '' };
  if (path === '/request') return { name: 'request', params: Object.fromEntries(params) };
  if (path === '/retune') return { name: 'retune' };
  if (path === '/video') return { name: 'video' };
  // The id is the permission: 32 random hex characters. Anything else is no video of anyone's.
  if (/^\/video\/[0-9a-f]{32}$/.test(path)) return { name: 'video', id: path.slice(7) };
  if (path.startsWith('/song/')) return { name: 'demo', id: decodeURIComponent(path.slice(6)) };
  if (path === '/tab' && params.get('url')) return { name: 'ug', url: params.get('url')! };
  if (path.startsWith('/score/')) return { name: 'flat', id: path.slice(7), key: params.get('key') ?? undefined };
  if (path.startsWith('/songsterr/')) {
    const part = params.get('part');
    return { name: 'songsterr', id: Number(path.slice(11)), part: part === null ? undefined : Number(part) };
  }
  if (/^\/chords\/[a-z0-9-]{1,100}$/.test(path)) return { name: 'ear', id: path.slice(8) };
  if (/^\/tab\/[a-z0-9-]{1,100}$/.test(path)) return { name: 'earTab', id: path.slice(5), ...(params.get('part') === 'strum' ? { part: 'strum' } : {}) };
  if (path === '/hear') return { name: 'hear', params: Object.fromEntries(params) };
  if (path === '/add') return { name: 'add', params: Object.fromEntries(params) };
  if (/^\/own\/[0-9a-f]{16}$/.test(path)) {
    const part = params.get('part');
    return { name: 'own', id: path.slice(5), part: part !== null && /^\d{1,3}$/.test(part) ? Number(part) : undefined };
  }
  return { name: 'home' };
}

export const hrefFor = {
  search: (q: string) => `#/search?q=${encodeURIComponent(q)}`,
  request: (p: Record<string, string> = {}) => `#/request${Object.keys(p).length ? `?${new URLSearchParams(p)}` : ''}`,
  retune: () => '#/retune',
  video: (id?: string) => (id ? `#/video/${id}` : '#/video'),
  demo: (id: string) => `#/song/${encodeURIComponent(id)}`,
  ug: (url: string) => `#/tab?url=${encodeURIComponent(url)}`,
  flat: (id: string, key?: string) => `#/score/${id}${key ? `?key=${key}` : ''}`,
  songsterr: (id: number, part?: number) => `#/songsterr/${id}${part !== undefined ? `?part=${part}` : ''}`,
  ear: (song: string) => `#/chords/${song}`,
  earTab: (song: string, part?: 'strum') => `#/tab/${song}${part ? `?part=${part}` : ''}`,
  hear: (p: Record<string, string> = {}) => `#/hear${Object.keys(p).length ? `?${new URLSearchParams(p)}` : ''}`,
  own: (id: string, part?: number) => `#/own/${id}${part !== undefined ? `?part=${part}` : ''}`,
  add: (p: Record<string, string> = {}) => `#/add${Object.keys(p).length ? `?${new URLSearchParams(p)}` : ''}`,
};

/** Do these two addresses open the same song page (a transcription's parts are one song)? */
export function samePage(a: string, b: string): boolean {
  const [x, y] = [parseRoute(a), parseRoute(b)];
  if (x.name === 'ug' && y.name === 'ug') return x.url === y.url;
  if (x.name === 'flat' && y.name === 'flat') return x.id === y.id;
  if (x.name === 'songsterr' && y.name === 'songsterr') return x.id === y.id;
  if (x.name === 'own' && y.name === 'own') return x.id === y.id;
  if ((x.name === 'ear' || x.name === 'earTab') && x.name === y.name) return x.id === (y as typeof x).id;
  return x.name === 'demo' && y.name === 'demo' && x.id === y.id;
}

/** The site a page's sheet or tab is read from; null for one that is read from none. */
export function siteOf(href: string): Site | null {
  const r = parseRoute(href);
  return r.name === 'ug' || r.name === 'songsterr' || r.name === 'flat' ? r.name : null;
}

/** A page's sheet or tab where it is kept, to open there. */
export function sourceHref(href: string): string | null {
  const r = parseRoute(href);
  if (r.name === 'ug') return isUgUrl(r.url) ? r.url : null;
  if (r.name === 'songsterr') return r.id > 0 ? `https://www.songsterr.com/a/wsa/song-tab-s${r.id}${r.part !== undefined ? `t${r.part}` : ''}` : null;
  return r.name === 'flat' ? `https://flat.io/score/${r.id}` : null;
}

/**
 * Search box input → where to go. A pasted UG or flat.io link opens directly.
 * `songs`: given while Songsterr can't be read. A link to a tab there says its song by name ("…/artist-title-tab-s1"),
 * and of one that has its chords by ear and nothing else, that page opens: the tab's own couldn't tell which song it is.
 */
export function destinationFor(input: string, songs: { id: string; views: { href: string }[] }[] = []): string | null {
  const q = input.trim();
  if (!q) return null;
  if (isUgUrl(q)) return hrefFor.ug(normalizeUgUrl(q));
  const flat = parseFlatUrl(q);
  if (flat) return hrefFor.flat(flat.id, flat.key);
  const ss = /songsterr\.com\/.*-s(\d+)(?:t(\d+))?/.exec(q);
  const named = ss && /([a-z0-9-]+)-tab-s\d+/i.exec(q)?.[1].toLowerCase();
  const ear = named && songs.find((s) => s.id === named)?.views.find((v) => parseRoute(v.href).name === 'ear');
  if (ear) return ear.href;
  if (ss) return hrefFor.songsterr(Number(ss[1]), ss[2] ? Number(ss[2]) : undefined);
  return hrefFor.search(q);
}

/** "Artist - Title" (or "–", "—", " by "-less text: all title) → the request form's two names. */
export function splitQuery(q: string): { artist: string; title: string } {
  const t = q.trim();
  const m = /^(.+?)\s+[-–—]\s+(.+)$/.exec(t);
  return m ? { artist: m[1].trim(), title: m[2].trim() } : { artist: '', title: t };
}
