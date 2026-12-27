import { isUgUrl, normalizeUgUrl } from './ugUrl';
import { parseFlatUrl } from './flat';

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
  | { name: 'songsterr'; id: number; part?: number };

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
};

/** Do these two addresses open the same song page (a transcription's parts are one song)? */
export function samePage(a: string, b: string): boolean {
  const [x, y] = [parseRoute(a), parseRoute(b)];
  if (x.name === 'ug' && y.name === 'ug') return x.url === y.url;
  if (x.name === 'flat' && y.name === 'flat') return x.id === y.id;
  if (x.name === 'songsterr' && y.name === 'songsterr') return x.id === y.id;
  return x.name === 'demo' && y.name === 'demo' && x.id === y.id;
}

/** Search box input → where to go. A pasted UG or flat.io link opens directly. */
export function destinationFor(input: string): string | null {
  const q = input.trim();
  if (!q) return null;
  if (isUgUrl(q)) return hrefFor.ug(normalizeUgUrl(q));
  const flat = parseFlatUrl(q);
  if (flat) return hrefFor.flat(flat.id, flat.key);
  const ss = /songsterr\.com\/.*-s(\d+)(?:t(\d+))?/.exec(q);
  if (ss) return hrefFor.songsterr(Number(ss[1]), ss[2] ? Number(ss[2]) : undefined);
  return hrefFor.search(q);
}

/** "Artist - Title" (or "–", "—", " by "-less text: all title) → the request form's two names. */
export function splitQuery(q: string): { artist: string; title: string } {
  const t = q.trim();
  const m = /^(.+?)\s+[-–—]\s+(.+)$/.exec(t);
  return m ? { artist: m[1].trim(), title: m[2].trim() } : { artist: '', title: t };
}
