/**
 * A recording's words with times, as the app's lyrics route has them (/api/lyrics), asked once a visit: another
 * view of the song, or another part of its tab, has them from the start.
 */
import { fetchLyrics, type SyncedLyricsResponse } from './api';
import type { Track } from './track';

export const lrcKnown = new Map<string, SyncedLyricsResponse | null>();
export const lrcKeyOf = (track: Pick<Track, 'id'>, artist: string, title: string) => `${track.id}|${artist}|${title}`;

/** Null when there are none. */
export async function songWords(track: Pick<Track, 'id' | 'duration'>, artist: string, title: string, signal?: AbortSignal): Promise<SyncedLyricsResponse | null> {
  const key = lrcKeyOf(track, artist, title);
  const had = lrcKnown.get(key);
  if (had !== undefined) return had;
  const res = await fetchLyrics(artist, title, track.duration, signal);
  const words = res.source === 'lrclib' && res.lines.length >= 2 ? res : null;
  lrcKnown.set(key, words);
  return words;
}
