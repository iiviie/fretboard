import { readGuesses } from './guess';
import { decodeEntities } from './entities';
import { apiFetch, noteRefused } from './session';
import type { Related, SongsterrHit } from './related';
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
  /** What the version covers when it isn't the whole song ("intro", "solo"); "" or "album" for the whole song. */
  part?: string;
  /** Transcribed from a live performance. */
  live?: boolean;
}

/** Names as text: an answer kept from before the server decoded them still says "Beyonc&eacute;". */
const named = <T extends { artist: string; song: string }>(x: T): T => ({ ...x, artist: decodeEntities(x.artist ?? ''), song: decodeEntities(x.song ?? '') });

async function get<T>(path: string, signal?: AbortSignal): Promise<T> {
  const res = await apiFetch(path, { signal });
  const body = await res.json().catch(() => ({ error: 'Bad response from server' }));
  if (!res.ok) {
    noteRefused(body.refused);
    throw new Error(body.error || `Request failed (${res.status})`);
  }
  return body as T;
}

export const searchTabs = (q: string, page = 1, signal?: AbortSignal) =>
  get<{ results: SearchHit[]; pages: number }>(`/api/search?q=${encodeURIComponent(q)}&page=${page}`, signal).then((r) => ({ ...r, results: r.results.map(named) }));

export const fetchTab = (url: string, signal?: AbortSignal) => get<RawTab>(`/api/tab?url=${encodeURIComponent(url)}`, signal).then(named);

export const findVideo = (q: string, signal?: AbortSignal) =>
  get<{ videoId: string | null }>(`/api/youtube?q=${encodeURIComponent(q)}`, signal);

export { isUgUrl, normalizeUgUrl } from './ugUrl';

/** The songs these words may mean, the likeliest first (only where a song is taken by its names: /api/me `anySong`). */
export const guessSongs = (q: string, signal?: AbortSignal) => get<unknown>(`/api/guess?q=${encodeURIComponent(q.trim())}`, signal).then(readGuesses);

/** A song's other views and its tempo (server/related.ts). */
export const fetchRelated = (artist: string, song: string, signal?: AbortSignal) =>
  get<Related>(`/api/related?artist=${encodeURIComponent(artist)}&song=${encodeURIComponent(song)}`, signal);

/** Songsterr's search hits with each song's parts (names, instruments, views), for matching a search row the way /api/related does. */
export const songsterrHits = (q: string, signal?: AbortSignal) => get<SongsterrHit[]>(`/api/songsterr/hits?q=${encodeURIComponent(q)}`, signal);

export interface SyncedLyricsResponse {
  source: 'lrclib' | 'none';
  /** The version's number at LRCLIB. */
  id?: number;
  matched?: string;
  durationSec?: number | null;
  lines: { start: number; end: number; text: string }[];
  /** All of them as they were written down, where they were asked for without times. */
  plain?: string;
}

/** Live time-synced lyrics from LRCLIB (matched to artist, title and recording duration; or the version with this number there). */
export const fetchLyrics = (artist: string, song: string, duration?: number | null, signal?: AbortSignal, version?: number) => {
  const qs = new URLSearchParams({ artist, song });
  if (version) qs.set('version', String(version));
  if (duration && Number.isFinite(duration)) qs.set('duration', String(Math.round(duration)));
  return get<SyncedLyricsResponse>(`/api/lyrics?${qs.toString()}`, signal);
};
/** One of LRCLIB's versions without its times, by its number there. */
export const fetchPlainLyrics = (artist: string, song: string, version: number, signal?: AbortSignal) =>
  get<SyncedLyricsResponse>(`/api/lyrics?${new URLSearchParams({ artist, song, version: String(version), plain: '1' })}`, signal);
