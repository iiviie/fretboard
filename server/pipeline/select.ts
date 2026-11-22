/**
 * Today's selection rules, as the app applies them, so `resolve` picks exactly what the app would.
 * TODO(pipeline): these are copies. findSource's scoring lives (unexported) in server/audio.ts and
 * groupHits / score in src/components/SearchPage.tsx; move both to shared modules and import them.
 */
import type { RecordingCandidate } from './recipe';

/* ---------- server/audio.ts findSource ---------- */

const loose = (s: string) => s.normalize('NFKC').toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
export const REJECT = /remix|cover|slowed|sped|speed|reverb|nightcore|instrumental|karaoke|live|edit|rework|8d|lofi|lo-fi|acoustic version|mashup/i;

export interface ScHit {
  title?: string;
  uploader?: string;
  duration?: number;
  url?: string;
  webpage_url?: string;
}

/** Every SoundCloud search hit with findSource's score and why it would be skipped; best first. */
export function scoreCandidates(hits: ScHit[], artist: string, title: string): (Omit<RecordingCandidate, 'chosen'> & { apiUrl: string })[] {
  const norm = (s: string) => loose(s).replace(/ /g, '');
  const a = norm(artist);
  const words = loose(title)
    .split(' ')
    .filter((w) => w.length > 2 || /[^\x00-\x7f]/.test(w));
  return hits
    .map((h) => {
      const t = (h.title ?? '').toLowerCase();
      let score = words.filter((w) => t.includes(w)).length / Math.max(1, words.length);
      const up = norm(h.uploader ?? '');
      if (a && up && (up.includes(a) || a.includes(up))) score += 1;
      else if (a && norm(t).includes(a)) score += 0.5;
      const rejected = (h.duration ?? 0) <= 90 ? 'short' : REJECT.test(h.title ?? '') ? `reject:${REJECT.exec(h.title ?? '')![0].toLowerCase()}` : undefined;
      return {
        title: h.title ?? '',
        uploader: h.uploader ?? '',
        url: h.webpage_url ?? h.url ?? '',
        apiUrl: h.url ?? '',
        durationSec: typeof h.duration === 'number' ? h.duration : null,
        score: Math.round(score * 100) / 100,
        ...(rejected ? { rejected } : {}),
      };
    })
    .sort((x, y) => Number(!!x.rejected) - Number(!!y.rejected) || y.score - x.score);
}

/** findSource's pick: the best-scoring hit not rejected, if it scores ≥ 0.8. */
export const findSourcePick = <T extends { rejected?: string; score: number }>(scored: T[]) => scored.find((c) => !c.rejected && c.score >= 0.8) ?? null;

/* ---------- src/components/SearchPage.tsx groupHits ---------- */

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

export const ugScore = (h: { rating: number; votes: number }) => ((h.rating * h.votes + 4 * 20) / (h.votes + 20)) * Math.log10(h.votes + 10);

function viewLabel(type: string) {
  const t = type.toLowerCase();
  if (t.includes('bass')) return 'bass';
  if (t.includes('ukulele')) return 'ukulele';
  if (t.includes('chord')) return 'chords';
  return 'tab';
}

const looseTitle = (s: string) => s.normalize('NFKC').toLowerCase().replace(/\([^)]*\)/g, ' ').replace(/[^\p{L}\p{N}]+/gu, ' ').trim();

/**
 * The chords version the app opens for a song: UG's search for "<artist> <title>" grouped by song
 * (the search page's rows), the row a person would click (same artist and title), its best-scored
 * chords version. Without a row of that title, the row whose artist matches, else the top row: what
 * useChordSheet (src/components/chordSheet.ts) falls back to, which matches the artist only.
 * TODO(app): useChordSheet ignores the title: for "System of a Down Aerials" it opens Lonely Day.
 */
export function appChordsPick(hits: UgHit[], artist: string, title = ''): { hit: UgHit; score: number; group: string; versionsInGroup: number } | null {
  const groups = new Map<string, UgHit[]>();
  for (const h of hits) {
    const k = `${h.artist}|${h.song}`.toLowerCase();
    groups.set(k, [...(groups.get(k) ?? []), h]);
  }
  const best = (list: UgHit[]) => Math.max(...list.map(ugScore));
  // groupHits' group score: the best of each view's best hit = the best hit overall.
  const ordered = [...groups.entries()].sort((a, b) => best(b[1]) - best(a[1]));
  const sameArtist = ([, list]: [string, UgHit[]]) => list[0].artist.toLowerCase() === artist.toLowerCase();
  const g =
    ordered.find((e) => sameArtist(e) && !!title && looseTitle(e[1][0].song) === looseTitle(title) && e[1].some((h) => viewLabel(h.type) === 'chords')) ??
    ordered.find(sameArtist) ??
    ordered[0];
  if (!g) return null;
  const chords = g[1].filter((h) => viewLabel(h.type) === 'chords').sort((a, b) => ugScore(b) - ugScore(a));
  if (!chords.length) return null;
  return { hit: chords[0], score: Math.round(ugScore(chords[0]) * 1000) / 1000, group: g[0], versionsInGroup: chords.length };
}
