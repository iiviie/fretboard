/**
 * Today's selection rules, as the app applies them, so `resolve` picks exactly what the app would:
 * the shared recording scoring (server/sourcePick.ts) and the search page's grouping of Ultimate
 * Guitar results (src/lib/ugSearch.ts).
 */
import { matchSong } from '../../src/lib/sheetMatch';
import { groupHits, score as ugScore } from '../../src/lib/ugSearch';

export { findSourcePick, rankCandidates, scoreCandidates, type ScHit } from '../sourcePick';
export { ugScore };

export interface UgHit {
  id: number;
  song: string;
  artist: string;
  type: string;
  rating: number;
  votes: number;
  version: number;
  url: string;
}

/**
 * The chords version the app opens for a song: UG's search for "<artist> <title>" grouped by song
 * (the search page's rows), the row that is this song by this artist (src/lib/sheetMatch.ts, as
 * useChordSheet uses it), its best-scored chords version. No such row: no sheet.
 */
export function appChordsPick(hits: UgHit[], artist: string, title: string): { hit: UgHit; score: number; group: string; versionsInGroup: number } | null {
  const g = matchSong(groupHits(hits), artist, title);
  const chords = g?.views.find((v) => v.label === 'chords');
  if (!g || !chords) return null;
  return { hit: chords.hit, score: Math.round(ugScore(chords.hit) * 1000) / 1000, group: g.key, versionsInGroup: chords.count };
}
