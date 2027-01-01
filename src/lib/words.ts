/**
 * A recording's words with times, as the app's lyrics route has them (/api/lyrics), asked once a visit: another
 * view of the song, or another part of its tab, has them from the start.
 */
import { fetchLyrics, type SyncedLyricsResponse } from './api';
import type { Track } from './track';

export const lrcKnown = new Map<string, SyncedLyricsResponse | null>();
export const lrcKeyOf = (track: Pick<Track, 'id'>, artist: string, title: string, version?: number) => `${track.id}|${artist}|${title}${version ? `|${version}` : ''}`;

/** Null when there are none. `version`: one of LRCLIB's by its number there, else the one that goes best with the recording's length. */
export async function songWords(track: Pick<Track, 'id' | 'duration'>, artist: string, title: string, signal?: AbortSignal, version?: number): Promise<SyncedLyricsResponse | null> {
  const key = lrcKeyOf(track, artist, title, version);
  const had = lrcKnown.get(key);
  if (had !== undefined) return had;
  const res = await fetchLyrics(artist, title, track.duration, signal, version);
  const words = res.source === 'lrclib' && res.lines.length >= 2 ? res : null;
  lrcKnown.set(key, words);
  return words;
}
