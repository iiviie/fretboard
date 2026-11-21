import { isUgUrl, normalizeUgUrl } from './api';
import { parseFlatUrl } from './flat';

export type Route =
  | { name: 'home' }
  | { name: 'search'; q: string }
  | { name: 'demo'; id: string }
  | { name: 'ug'; url: string }
  | { name: 'flat'; id: string; key?: string };

export function parseRoute(hash: string): Route {
  const [path, query = ''] = hash.replace(/^#/, '').split('?');
  const params = new URLSearchParams(query);
  if (path === '/search') return { name: 'search', q: params.get('q') ?? '' };
  if (path.startsWith('/song/')) return { name: 'demo', id: decodeURIComponent(path.slice(6)) };
  if (path === '/tab' && params.get('url')) return { name: 'ug', url: params.get('url')! };
  if (path.startsWith('/score/')) return { name: 'flat', id: path.slice(7), key: params.get('key') ?? undefined };
  return { name: 'home' };
}

export const hrefFor = {
  search: (q: string) => `#/search?q=${encodeURIComponent(q)}`,
  demo: (id: string) => `#/song/${encodeURIComponent(id)}`,
  ug: (url: string) => `#/tab?url=${encodeURIComponent(url)}`,
  flat: (id: string, key?: string) => `#/score/${id}${key ? `?key=${key}` : ''}`,
};

/** Search box input → where to go. A pasted UG or flat.io link opens directly. */
export function destinationFor(input: string): string | null {
  const q = input.trim();
  if (!q) return null;
  if (isUgUrl(q)) return hrefFor.ug(normalizeUgUrl(q));
  const flat = parseFlatUrl(q);
  if (flat) return hrefFor.flat(flat.id, flat.key);
  return hrefFor.search(q);
}
