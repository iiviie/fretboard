/**
 * The words of a song heard in the browser. They come from LRCLIB by the song's names and its length, by the app's own lyrics route, as every page's do; of the song only
 * those are asked with, and nothing without an artist. Their times are believed only where the recording bears them out (./voice.ts). Else the page has them
 * after the chords, not timed, as it has an old song's (src/lib/oldHits.ts, `loose`). Kept are numbers, never words.
 */
import { fetchLyrics, fetchPlainLyrics } from '../api';
import type { EarWords } from '../ear';
import { people, tidyNames, type Names } from '../guess';
import { wordsOf } from '../spelling';
import { plainLines } from '../words';
import { measurable, movedTo, surely } from './voice';

export interface Settled {
  words: EarWords | null;
  /** The version whose words go under the chords, and how many lines it has. */
  loose: { id: number; lines: number } | null;
}
const NONE: Settled = { words: null, loose: null };

/** What the words were looked for with: other names, and they are looked for again. */
export const askedAs = (n: Names) => `${n.artist}|${n.title}`;

/** Whether what was found ("The Artist – The Song") is this song, going by its names: the whole title, and one of its people whole. The route alone takes a song that only looks like it. */
export function isTheSong(matched: string | undefined, { artist, title }: Names): boolean {
  const has = wordsOf(matched ?? '');
  const all = (s: string) => wordsOf(s).length > 0 && wordsOf(s).every((w) => has.includes(w));
  return all(title.replace(/[([][^)\]]*[)\]]/g, ' ').trim() || title) && people(artist).some(all);
}

/** Throws when nobody answers: then it isn't known, and is asked another time. */
export async function wordsFor(song: Names & { seconds: number; middle: Float32Array }, signal?: AbortSignal, ask = { lyrics: fetchLyrics, plain: fetchPlainLyrics }): Promise<Settled> {
  const names = tidyNames(song);
  if (!names.artist || !names.title) return NONE;
  const r = await ask.lyrics(names.artist, names.title, song.seconds, signal);
  if (r.source !== 'lrclib' || r.lines.length < 2 || !r.id || !isTheSong(r.matched, names)) return NONE;
  const starts = measurable(r.lines, song.seconds);
  const shift = surely(movedTo(song.middle, starts), starts.length);
  if (shift !== null) return { words: { lines: r.lines.length, first: r.lines[0].start, shift, id: r.id }, loose: null };
  const lines = plainLines((await ask.plain(names.artist, names.title, r.id, signal)).plain);
  return { words: null, loose: lines ? { id: r.id, lines } : null };
}
