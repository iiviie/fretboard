import { apiFetch } from './session';
import type { RawTab } from './song';

export interface SearchHit {
  id: number;
  song: string;
  artist: string;
  type: string;
  rating: number;
  votes: number;
  version: number;
  key: string;
  url: string;
}

async function get<T>(path: string, signal?: AbortSignal): Promise<T> {
  const res = await apiFetch(path, { signal });
  const body = await res.json().catch(() => ({ error: 'Bad response from server' }));
  if (!res.ok) throw new Error(body.error || `Request failed (${res.status})`);
  return body as T;
}

export const searchTabs = (q: string, page = 1, signal?: AbortSignal) =>
  get<{ results: SearchHit[]; pages: number }>(`/api/search?q=${encodeURIComponent(q)}&page=${page}`, signal);

export const fetchTab = (url: string, signal?: AbortSignal) => get<RawTab>(`/api/tab?url=${encodeURIComponent(url)}`, signal);

export const findVideo = (q: string, signal?: AbortSignal) =>
  get<{ videoId: string | null }>(`/api/youtube?q=${encodeURIComponent(q)}`, signal);

export function isUgUrl(s: string): boolean {
  try {
    const u = new URL(s.trim());
    return /(^|\.)ultimate-guitar\.com$/.test(u.hostname) && u.pathname.startsWith('/tab/');
  } catch {
    return false;
  }
}

/** UG sometimes links via www.ultimate-guitar.com/tab/...; the data lives on tabs.ultimate-guitar.com. */
export function normalizeUgUrl(s: string): string {
  const u = new URL(s.trim());
  u.hostname = 'tabs.ultimate-guitar.com';
  u.protocol = 'https:';
  u.search = '';
  u.hash = '';
  return u.toString();
}
