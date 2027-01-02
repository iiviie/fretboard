/**
 * Words that surely are a song's, where nobody can say when each line is sung: the page shows them apart from the chords (docs/song-pipeline.md, "More words").
 * Two people or more gave LRCLIB the same words for this title and artist; or one did, under exactly these names.
 */
import { onlySung } from '../../src/lib/onlySung';
import { sameArtist, sameSong } from './names';
import { plainLine } from './likely';

export interface Plain {
  id: number;
  trackName?: string | null;
  artistName?: string | null;
  albumName?: string | null;
  duration?: number | null;
  instrumental?: boolean | null;
  plainLyrics?: string | null;
  syncedLyrics?: string | null;
}
/** The words' lines, without what isn't words: times, "[Chorus]". */
export const linesOf = (text: string): string[] => text.split(/\r?\n/).map((l) => l.replace(/\[[^\]]*\]/g, '').trim());
const title = (s: string) => sameSong({ title: s.replace(/\s+[-–/]\s+.*$/, ''), artist: '' });
/** Another way of singing it, or another language: not these words. */
const OTHER = /karaoke|instrumental|remix|medley|parody|translat|version fran|en español|deutsch|cover/i;

/** How much of the shorter one's words is in the other, 0 to 1. */
export function shared(a: string[], b: string[]): number {
  const words = (x: string[]) => {
    const all = x.map(plainLine).filter(Boolean).join(' ').split(' ');
    return new Set(all.slice(2).map((w, i) => `${all[i]} ${all[i + 1]} ${w}`));
  };
  const [x, y] = [words(a), words(b)];
  return [...x].filter((w) => y.has(w)).length / Math.max(1, Math.min(x.size, y.size));
}

export function named(v: Plain, song: { title: string; artist: string }): boolean {
  const name = v.trackName ?? '';
  return (!OTHER.test(name) || OTHER.test(song.title)) && title(name) === title(song.title) && sameArtist(v.artistName ?? '', song.artist);
}

/** Most who gave it to LRCLIB say that nobody sings in it. */
export const playedOnly = (versions: Plain[], song: { title: string; artist: string }): boolean => {
  const its = versions.filter((v) => named(v, song));
  return its.length > 0 && its.filter((v) => v.instrumental).length > its.length / 2;
};
/** …or some who did name a record of instrumentals it is on, whatever words they gave: those are of the tune as others sing it. To be asked only where no voice is marked. */
export const playedThere = (versions: Plain[], song: { title: string; artist: string }): boolean =>
  versions.filter((v) => named(v, song) && /\binstrumentals?\b/i.test(v.albumName ?? '')).length >= 2;

export function looseWords(versions: Plain[], song: { title: string; artist: string; seconds: number }): { id: number; lines: number } | null {
  const its = versions
    .filter((v) => named(v, song) && !v.instrumental && v.plainLyrics)
    .map((v) => ({ v, lines: linesOf(v.plainLyrics!) }))
    .map((x) => ({ ...x, n: x.lines.filter(Boolean).length }))
    .filter((x) => x.n >= 6 && x.n <= 200);
  if (!its.length) return null;
  // The one most of the others say too; of those, one for a recording as long, then one with little in it but words, then the oldest (its number stays).
  const say = its.map((x) => ({ ...x, like: its.filter((y) => y !== x && shared(x.lines, y.lines) >= 0.7).length, near: Math.abs((x.v.duration ?? 9999) - song.seconds) <= 5, besides: x.n - onlySung(x.v.plainLyrics!.split(/\r?\n/), song).filter(Boolean).length }));
  const most = Math.max(...say.map((x) => x.like));
  if (its.length > 1 && most < (its.length - 1) / 2) return null;
  const [top] = say.filter((x) => x.like >= most * 0.8).sort((x, y) => Number(y.near) - Number(x.near) || x.besides - y.besides || y.like - x.like || x.v.id - y.v.id);
  return { id: top.v.id, lines: top.n };
}
