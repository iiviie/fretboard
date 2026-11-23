/**
 * Whether a recording can be the site's. The page plays a song's recording from its YouTube video,
 * embedded with the IFrame API, and the site serves no audio of its own: so the recording must be
 * one YouTube video whose owner lets it be played on other sites. Anything else (a SoundCloud track,
 * a dropped file, a video with embedding turned off) gets no recording on the site: the song plays
 * with the synth there.
 *
 * Two signals, and either can say no:
 *   - yt-dlp's `playable_in_embed` (the video page's own flag), when the video's info was read;
 *   - YouTube's oEmbed endpoint (`/oembed?url=<watch url>&format=json`, no key, no cookies): 200
 *     for a video that can be embedded, 401/403 for one that can't, 400/404 for one that is
 *     private or gone.
 * Neither answering (a network failure) is "unknown", never "yes".
 */
import { youtubeVideo } from './songs/validate';

/** The video's id when the link is one YouTube video (watch?v=, youtu.be/…), else null. Pure. */
export function youtubeVideoId(link: string): string | null {
  let u: URL;
  try {
    u = new URL(link.trim());
  } catch {
    return null;
  }
  if (!/^https?:$/.test(u.protocol) || !/(^|\.)(youtube\.com|youtu\.be)$/i.test(u.hostname)) return null;
  const v = youtubeVideo(u);
  return 'url' in v ? new URL(v.url).searchParams.get('v') : null;
}

export const NOT_YOUTUBE = 'it isn’t a YouTube video, and the site plays a recording only from its YouTube video, embedded in the page';
export const NO_EMBED = 'the video’s owner doesn’t allow it to be played on other sites (embedding is off)';
export const VIDEO_GONE = 'the video is private or no longer on YouTube';

export type Embed = { embeddable: true } | { embeddable: false; why: string } | { embeddable: null; why: string };

export interface EmbedEvidence {
  /** yt-dlp's `playable_in_embed` for the video, if its info was read. */
  playableInEmbed?: boolean | null;
  /** The oEmbed endpoint's HTTP status, or null when it couldn't be reached. */
  oembedStatus?: number | null;
}

/** The verdict from what is known. Pure. */
export function embedVerdict(link: string, e: EmbedEvidence): Embed {
  if (!youtubeVideoId(link)) return { embeddable: false, why: NOT_YOUTUBE };
  if (e.playableInEmbed === false) return { embeddable: false, why: NO_EMBED };
  const s = e.oembedStatus;
  if (s === 401 || s === 403) return { embeddable: false, why: NO_EMBED };
  if (s === 400 || s === 404) return { embeddable: false, why: VIDEO_GONE };
  if (s === 200) return { embeddable: true };
  // oEmbed didn't answer, but the video's own page says it plays embedded.
  if (e.playableInEmbed === true && (s === undefined || s === null || s >= 500)) return { embeddable: true };
  return { embeddable: null, why: `couldn’t check whether the video can be embedded (YouTube’s oEmbed answered ${s ?? 'nothing'})` };
}

const sleep = (ms: number) => new Promise<void>((ok) => setTimeout(ok, ms));

/**
 * YouTube oEmbed's status for one video (200, 401, 403, 404…), or null when it couldn't be reached.
 * A network failure or a 5xx is tried again (`attempts` in all); a 4xx is YouTube's answer.
 */
export async function oembedStatus(videoId: string, o: { fetch?: typeof fetch; attempts?: number; backoffMs?: number } = {}): Promise<number | null> {
  const f = o.fetch ?? fetch;
  const url = `https://www.youtube.com/oembed?url=${encodeURIComponent(`https://www.youtube.com/watch?v=${videoId}`)}&format=json`;
  let last: number | null = null;
  for (let i = 0; i < (o.attempts ?? 3); i++) {
    if (i > 0) await sleep((o.backoffMs ?? 1000) * 2 ** (i - 1));
    try {
      const res = await f(url, { headers: { accept: 'application/json' }, signal: AbortSignal.timeout(15_000) });
      await res.arrayBuffer().catch(() => undefined);
      if (res.status < 500) return res.status;
      last = res.status;
    } catch {
      last = null;
    }
  }
  return last;
}

/** Whether the recording at `link` can be the site's (see the top of this file). */
export async function checkEmbeddable(link: string, o: { playableInEmbed?: boolean | null; fetch?: typeof fetch; attempts?: number; backoffMs?: number } = {}): Promise<Embed> {
  const id = youtubeVideoId(link);
  if (!id) return embedVerdict(link, {});
  if (o.playableInEmbed === false) return embedVerdict(link, { playableInEmbed: false });
  return embedVerdict(link, { playableInEmbed: o.playableInEmbed, oembedStatus: await oembedStatus(id, o) });
}
