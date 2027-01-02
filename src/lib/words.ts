/**
 * A recording's words with times, as the app's lyrics route has them (/api/lyrics), asked once a visit: another
 * view of the song, or another part of its tab, has them from the start.
 */
import { fetchLyrics, fetchPlainLyrics, type SyncedLyricsResponse } from './api';
import { onlySung } from './onlySung';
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

const linesOf = (plain: string | undefined) => (plain ?? '').split(/\r?\n/);
/** How many lines words have as they were written down: what `versesOf` goes by. */
export const plainLines = (plain: string | undefined): number => linesOf(plain).filter((l) => l.replace(/\[[^\]]*\]/g, '').trim()).length;
/** Words as they were written down, verse by verse, without what isn't sung (./onlySung.ts); null where they aren't as many lines as were looked at. */
export function versesOf(plain: string | undefined, lines: number, of?: { title: string; artist: string }): string[][] | null {
  const all = linesOf(plain);
  if (plainLines(plain) !== lines) return null;
  const out: string[][] = [[]];
  for (const l of onlySung(all, of)) l ? out[out.length - 1].push(l) : out[out.length - 1].length && out.push([]);
  return out.filter((v) => v.length);
}
const loose = new Map<number, string[][] | null>();
/** A song's words where nobody can say when each line is sung (src/lib/oldHits.ts, `loose`), asked for once a visit. */
export async function looseWords(of: { id: number; lines: number }, artist: string, title: string, signal?: AbortSignal): Promise<string[][] | null> {
  const had = loose.get(of.id);
  if (had !== undefined) return had;
  const verses = versesOf((await fetchPlainLyrics(artist, title, of.id, signal)).plain, of.lines, { title, artist });
  loose.set(of.id, verses);
  return verses;
}
