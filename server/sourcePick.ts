/**
 * Choosing a song's recording from SoundCloud search results: pure functions, shared by the app's
 * findSource (server/audio.ts) and the song pipeline's resolve (server/pipeline), so the two never
 * disagree about which hit is the song.
 */

/** Text compared loosely: any script, case, spacing and punctuation ignored ("a / b" = "a b"). */
export const loose = (s: string) => s.normalize('NFKC').toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim();

export const REJECT = /remix|cover|slowed|sped|speed|reverb|nightcore|instrumental|karaoke|live|edit|rework|8d|lofi|lo-fi|acoustic version|mashup/i;

/** A SoundCloud search hit as yt-dlp's --flat-playlist -j gives it. */
export interface ScHit {
  title?: string;
  uploader?: string;
  duration?: number;
  /** The API address (api.soundcloud.com/tracks/…), which yt-dlp can download. */
  url?: string;
  /** The page a person can open. */
  webpage_url?: string;
}

export interface ScoredHit {
  title: string;
  uploader: string;
  /** The page (or the API address when no page is known). */
  url: string;
  /** What to hand yt-dlp. */
  apiUrl: string;
  durationSec: number | null;
  /** Title words + artist match: 1 per full title, +1 uploader is the artist, +0.5 artist named in the title. */
  score: number;
  /** Why it is skipped ("short", "reject:remix"), or absent. */
  rejected?: string;
}

/** Every hit with its score and why it would be skipped; best first (skipped ones last). */
export function scoreCandidates(hits: ScHit[], artist: string, title: string): ScoredHit[] {
  const norm = (s: string) => loose(s).replace(/ /g, '');
  const a = norm(artist);
  // Short Latin words ("a", "of") say nothing; one CJK character can be a whole word.
  const words = loose(title)
    .split(' ')
    .filter((w) => w.length > 2 || /[^\x00-\x7f]/.test(w));
  return hits
    .map((h) => {
      const t = (h.title ?? '').toLowerCase();
      let score = words.filter((w) => t.includes(w)).length / Math.max(1, words.length);
      const up = norm(h.uploader ?? '');
      // An empty name on either side matches everything: it must not count.
      if (a && up && (up.includes(a) || a.includes(up))) score += 1;
      else if (a && norm(t).includes(a)) score += 0.5;
      const rejected = (h.duration ?? 0) <= 90 ? 'short' : REJECT.test(h.title ?? '') ? `reject:${REJECT.exec(h.title ?? '')![0].toLowerCase()}` : undefined;
      return {
        title: h.title ?? '',
        uploader: h.uploader ?? '',
        url: h.webpage_url ?? h.url ?? '',
        apiUrl: h.url ?? h.webpage_url ?? '',
        durationSec: typeof h.duration === 'number' ? h.duration : null,
        score: Math.round(score * 100) / 100,
        ...(rejected ? { rejected } : {}),
      };
    })
    .sort((x, y) => Number(!!x.rejected) - Number(!!y.rejected) || y.score - x.score);
}

/** findSource's pick: the best-scoring hit not rejected, if it scores ≥ 0.8. */
export const findSourcePick = <T extends { rejected?: string; score: number }>(scored: T[]) => scored.find((c) => !c.rejected && c.score >= 0.8) ?? null;
