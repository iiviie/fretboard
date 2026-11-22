/**
 * Choosing a song's recording from SoundCloud search results: pure functions, shared by the app's
 * findSource (server/audio.ts) and the song pipeline's resolve (server/pipeline/recording.ts), so
 * the two never disagree about which hit is the song.
 *
 * 1. Filter: a title that says it is something else than the plain recording (a remix, a sped-up
 *    copy, a cover by another performer…) is rejected. Only what the title adds to the song's own
 *    name is judged, with whole words, after Unicode normalisation ("𝙨𝙥𝙚𝙚𝙙 𝙪𝙥" is "speed up";
 *    "Oliver" is not "live", "edition" is not "edit").
 * 2. Score: title words + artist (findSource's score).
 * 3. Rank by evidence available before downloading: a length that matches a known version of the
 *    song (reference.ts) first, then score, then closeness. A hit that matches no version goes to
 *    the back, not out (it may be an unlisted cut).
 */
import { matchVersion, primaryVersions, type KnownVersion } from './pipeline/reference';
import { THRESHOLDS } from './pipeline/thresholds';

/** Small capitals NFKC leaves alone ("ꜱʟᴏᴡᴇᴅ"), mapped to plain letters. */
const SMALL_CAPS: Record<string, string> = {
  ᴀ: 'a', ʙ: 'b', ᴄ: 'c', ᴅ: 'd', ᴇ: 'e', ꜰ: 'f', ɢ: 'g', ʜ: 'h', ɪ: 'i', ᴊ: 'j', ᴋ: 'k', ʟ: 'l', ᴍ: 'm',
  ɴ: 'n', ᴏ: 'o', ᴘ: 'p', ǫ: 'q', ʀ: 'r', ꜱ: 's', ᴛ: 't', ᴜ: 'u', ᴠ: 'v', ᴡ: 'w', ʏ: 'y', ᴢ: 'z',
};

/**
 * Text compared loosely: compatibility forms folded (fancy "math" letters, full-width, superscript),
 * small capitals and combining marks dropped, case folded, every run of punctuation or spacing one
 * space. Any script is kept.
 */
export const loose = (s: string) =>
  s
    .normalize('NFKC')
    .replace(/[ᴀ-ᴢʙʜɪʟɴʀʏɢꜰꜱꞯǫ]/g, (c) => SMALL_CAPS[c] ?? c)
    .normalize('NFKD')
    .replace(/\p{M}+/gu, '')
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim();

/**
 * Words (on loose text) that say a hit isn't the plain recording. Each entry: the phrase, matched
 * as whole words, and the reason recorded for it.
 */
const NOT_THE_RECORDING: [RegExp, string][] = [
  [/\b(?:remix|rmx|remixed|bootleg|vip mix|flip|flipped|remodel|rework|reworked|refix|mashup|mash up|medley|edit|extended|re edit)\b/, 'remix'],
  [/\b(?:sped|speed|spedup|speedup|nightcore|daycore|slowed|slow down|slowed down|reverb|reverbed|chopped|screwed|8d|bass boosted|bassboosted|pitched|pitch shifted)\b/, 'speed'],
  [/\b(?:cover|covers|covered|tribute|parody|karaoke|instrumental|acapella|a cappella|backing track|minus one|music box|lullaby|8 bit|lofi|lo fi)\b/, 'cover'],
  [/\b(?:live|unplugged|session|sessions|concert|rehearsal|demo|bbc)\b/, 'live'],
  [/\b(?:(?:electric|acoustic|piano|orchestral|stripped|podcast|alternate|alt|guitar|drum|bass|violin|cello|russian|spanish|female|male|tiktok) version|acoustic|vinyl|vinyl rip)\b/, 'version'],
  [/\b(?:drop [a-g](?: sharp| flat)?|[a-g] standard|half step down|tuned down)\b/, 'retuned'],
  [/\b(?:skip a minute|1 hour|\d+ hours?|loop|looped|reaction|tutorial|lesson|playthrough|how to play|type beat|prod by|freestyle)\b/, 'not the song'],
  [/(?:^| )x(?: |$)/, 'mashup'],
  [/на русском|\bin russian\b/, 'cover'],
];

/** Why a title isn't the plain recording, judged only on what it adds to the song's own name; or null. */
export function titleRejection(hitTitle: string, artist: string, title: string): string | null {
  let rest = ` ${loose(hitTitle)} `;
  // Remove the song's own words (and the artist's) once each: "Live Forever" may be the song.
  for (const w of [...loose(title).split(' '), ...loose(artist).split(' ')]) if (w) rest = rest.replace(` ${w} `, ' ');
  for (const [re, why] of NOT_THE_RECORDING) {
    const m = re.exec(rest);
    if (m) return `${why}: "${m[0].trim()}"`;
  }
  return null;
}

/** The categories that also apply to a description, genre, tags and URL slugs (not mashup / length words). */
const META_KINDS = new Set(['remix', 'speed', 'cover', 'live']);

/**
 * What the upload's own metadata says it is: its description, genre, tags, track permalink and
 * account slug, judged with the same vocabulary as titles (whole words, after removing the song's
 * and the artist's own words once). "Here's my cover of …", genre "Cover", tag "… Cover", an
 * account called "…-covers": not the recording. Null when nothing says so.
 */
export function metadataRejection(h: ScHit, artist: string, title: string): string | null {
  const slug = (u?: string, i = -1) => {
    try {
      const parts = new URL(u ?? '').pathname.split('/').filter(Boolean);
      return parts.at(i) ?? '';
    } catch {
      return '';
    }
  };
  const fields: [string, string][] = [
    ['description', h.description ?? ''],
    ['genre', h.genre ?? ''],
    ['tags', Array.isArray(h.tags) ? h.tags.join(' · ') : ''],
    ['permalink', slug(h.webpage_url).replace(/[-_]+/g, ' ')],
    ['account', slug(h.uploader_url).replace(/[-_]+/g, ' ')],
  ];
  for (const [field, text] of fields) {
    if (!text.trim()) continue;
    let rest = ` ${loose(text)} `;
    for (const w of [...loose(title).split(' '), ...loose(artist).split(' ')]) if (w) rest = rest.replace(` ${w} `, ' ');
    for (const [re, why] of NOT_THE_RECORDING) {
      if (!META_KINDS.has(why)) continue;
      const m = re.exec(rest);
      if (m) return `${why} (${field}): "${m[0].trim()}"`;
    }
  }
  return null;
}

/** Who uploaded it: the artist (uploader name or account slug is the artist's, after folding), or someone else. */
export function provenanceOf(h: { uploader?: string; uploader_url?: string }, artist: string): { provenance: 'artist' | 'third-party'; uploaderSlug: string } {
  const fold = (x: string) => loose(x).replace(/^the /, '').replace(/ /g, '');
  let slug = '';
  try {
    slug = new URL(h.uploader_url ?? '').pathname.split('/').filter(Boolean)[0] ?? '';
  } catch {
    slug = '';
  }
  const a = fold(artist);
  const same = (x: string) => {
    const ok = [a, `${a}official`, `${a}music`, `official${a}`, `${a}band`];
    // An account may write the artist's leading "the" without a space ("thetesters").
    const f = fold(x);
    return f.length >= 3 && a.length >= 3 && (ok.includes(f) || ok.includes(f.replace(/^the/, '')));
  };
  return { provenance: same(h.uploader ?? '') || same(slug.replace(/[-_]+/g, ' ')) ? 'artist' : 'third-party', uploaderSlug: slug };
}

/**
 * Whose YouTube channel it is. 'artist' when, after folding (case, accents, punctuation, spaces, a
 * leading "the"):
 *   - the channel is "<Artist> - Topic" (YouTube's auto-generated channel of the artist's releases);
 *   - the channel is "<Artist>VEVO" (the label's channel for the artist);
 *   - the channel's name is the artist's, or "<artist> official / music / band", "official <artist>"
 *     (the same forms as a SoundCloud account, provenanceOf), AND YouTube marks the channel
 *     verified (`channel_is_verified`). A name anyone can take is not enough on its own.
 * Anything else is 'third-party'. `kind` says which rule matched.
 */
export function youtubeChannelProvenance(channel: string, artist: string, verified?: boolean | null): { provenance: 'artist' | 'third-party'; kind: 'topic' | 'vevo' | 'channel' | null } {
  const fold = (x: string) => loose(x).replace(/^the /, '').replace(/ /g, '');
  const a = fold(artist);
  if (a.length < 2) return { provenance: 'third-party', kind: null };
  const topic = channel.match(/^(.*?)\s*-\s*topic\s*$/i);
  if (topic) return fold(topic[1]) === a || fold(topic[1]).replace(/^the/, '') === a ? { provenance: 'artist', kind: 'topic' } : { provenance: 'third-party', kind: null };
  const f = fold(channel);
  if (f.endsWith('vevo') && [a, `the${a}`].includes(f.slice(0, -4))) return { provenance: 'artist', kind: 'vevo' };
  return verified === true && provenanceOf({ uploader: channel }, artist).provenance === 'artist' ? { provenance: 'artist', kind: 'channel' } : { provenance: 'third-party', kind: null };
}

/**
 * "Performer - Song (Artist)": a title naming another performer first and the artist only in
 * brackets is a cover ("Spyglass - Song (Original Artist)"). Null when it isn't one.
 */
export function otherPerformer(hitTitle: string, artist: string, title: string, uploader?: string): string | null {
  const a = loose(artist).replace(/^the /, '');
  const t = loose(title);
  const parts = hitTitle.split(/\s+[-–—|:]+\s*|\s*[-–—|:]+\s+|\/\//).map((p) => p.trim()).filter(Boolean);
  const inBrackets = (s: string) => [...s.matchAll(/\(([^)]*)\)|\[([^\]]*)\]/g)].some((m) => loose(m[1] ?? m[2] ?? '').includes(a));
  // "Song (Artist)" uploaded by someone who isn't the artist: credited the way a cover is.
  if (parts.length < 2 && a && uploader !== undefined && loose(hitTitle.replace(/\([^)]*\)|\[[^\]]*\]/g, ' ')) === t && inBrackets(hitTitle) && provenanceOf({ uploader }, artist).provenance !== 'artist')
    return `another performer: "${uploader}" credits the artist in brackets`;
  if (parts.length < 2 || !a) return null;
  const withoutBrackets = (s: string) => loose(s.replace(/\([^)]*\)|\[[^\]]*\]/g, ' '));
  const songSide = parts.findIndex((p) => withoutBrackets(p).includes(t));
  if (songSide < 0) return null;
  const performer = parts.filter((_, i) => i !== songSide).map(withoutBrackets).join(' ').trim();
  if (!performer || performer.includes(a) || a.includes(performer)) return null;
  // The artist must be credited somewhere else (in brackets), or this is just an odd title.
  return inBrackets(hitTitle) ? `another performer: "${performer}"` : null;
}

/** A SoundCloud search hit as yt-dlp's --flat-playlist -j gives it. */
export interface ScHit {
  title?: string;
  uploader?: string;
  duration?: number;
  /** The API address (api.soundcloud.com/tracks/…), which yt-dlp can download. */
  url?: string;
  /** The page a person can open. */
  webpage_url?: string;
  description?: string | null;
  genre?: string | null;
  tags?: string[] | null;
  /** The uploader's page (its last path segment is the account slug). */
  uploader_url?: string;
  /** Where the hit comes from (absent: SoundCloud). */
  source?: 'soundcloud' | 'youtube';
  /** A YouTube hit's channel id. */
  channel_id?: string;
  /** YouTube marks the channel verified. */
  channel_is_verified?: boolean | null;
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
  /** Why it is skipped ("short", "remix: \"flip\""), or absent. */
  rejected?: string;
  /** Who uploaded it: the artist, or someone else (whose upload no gate can prove to be the original). */
  provenance: 'artist' | 'third-party';
  uploaderSlug: string;
  source: 'soundcloud' | 'youtube';
  /**
   * Whose upload, by kind, for the download order (sourceTier): 0 the artist's release audio on
   * YouTube ("Provided to YouTube by …" on the artist's or its "- Topic" channel), 1 the artist's
   * own audio (YouTube official audio / lyric video, or the artist's SoundCloud account), 2 the
   * artist's official video, 3 anyone else's upload on either site.
   */
  sourceTier: 0 | 1 | 2 | 3;
  /** A YouTube hit's channel is marked verified (from the search). */
  channelIsVerified?: boolean;
}

/** The download-order tier of a hit (ScoredHit.sourceTier). */
export function sourceTierOf(h: ScHit, provenance: 'artist' | 'third-party'): 0 | 1 | 2 | 3 {
  if (provenance !== 'artist') return 3;
  if (h.source !== 'youtube') return 1;
  if (/^\s*provided to youtube by\b/i.test(h.description ?? '') || /\s-\s*topic\s*$/i.test(h.uploader ?? '')) return 0;
  // An official video (its own cut: intros, effects): by its title, or a description that opens by saying so.
  if (/\b(?:official (?:music |hd )?video|music ?video|musikvideo|official hd|video oficial|clip officiel)|\(mv\)|\[mv\]/i.test(h.title ?? '') || /^(?:[^.!?\n]{0,30}[.!?]\s*)?official (?:music |hd )?video\b/i.test(h.description ?? '')) return 2;
  return 1;
}

/** Below this score a hit isn't taken to be the song at all (findSource's rule). */
export const MIN_SCORE = 0.8;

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
      const t = loose(h.title ?? '');
      let score = words.filter((w) => t.includes(w)).length / Math.max(1, words.length);
      const up = norm(h.uploader ?? '');
      // An empty name on either side matches everything, and a one- or two-letter uploader ("A")
      // is inside most artist names: neither counts.
      if (a && up.length >= 3 && (up.includes(a) || a.includes(up))) score += 1;
      else if (a && norm(t).includes(a)) score += 0.5;
      // Whose upload: a YouTube channel by youtubeChannelProvenance, a SoundCloud account by provenanceOf.
      const prov = h.source === 'youtube' ? { provenance: youtubeChannelProvenance(h.uploader ?? '', artist, h.channel_is_verified).provenance, uploaderSlug: h.channel_id ?? '' } : provenanceOf(h, artist);
      // The artist's own YouTube channel is judged by the title only (its descriptions advertise
      // remixes, live dates and covers of other songs); everyone else's upload, on either site,
      // by title and metadata.
      const ownYouTube = h.source === 'youtube' && prov.provenance === 'artist';
      const rejected =
        (h.duration ?? 0) <= 90
          ? 'short'
          : titleRejection(h.title ?? '', artist, title) ?? otherPerformer(h.title ?? '', artist, title, h.uploader ?? '') ?? (ownYouTube ? null : metadataRejection(h, artist, title)) ?? undefined;
      return {
        title: h.title ?? '',
        uploader: h.uploader ?? '',
        url: h.webpage_url ?? h.url ?? '',
        apiUrl: h.url ?? h.webpage_url ?? '',
        durationSec: typeof h.duration === 'number' ? h.duration : null,
        score: Math.round(score * 100) / 100,
        ...(rejected ? { rejected } : {}),
        provenance: prov.provenance,
        uploaderSlug: prov.uploaderSlug,
        source: h.source ?? 'soundcloud',
        sourceTier: sourceTierOf(h, prov.provenance),
        ...(h.source === 'youtube' ? { channelIsVerified: h.channel_is_verified === true } : {}),
      };
    })
    .sort((x, y) => Number(!!x.rejected) - Number(!!y.rejected) || y.score - x.score);
}

export interface RankedHit extends ScoredHit {
  /** The known version its listed length matches (within the recording tolerance), or null; primary: the song's main version. */
  versionMatch: { source: string; kind: string; durationSec: number; off: number; primary?: boolean } | null;
  /** Position in the download order (1 = first), or null when it won't be tried. */
  rank: number | null;
  /** Listed length vs the nearest known version (fraction), or null when either is unknown. */
  nearestOff: number | null;
  /** Why an otherwise eligible hit isn't tried (its listed length can't qualify), or absent. */
  skipped?: string;
}

/**
 * The download order: hits that are the song (not rejected, score ≥ MIN_SCORE), those whose listed
 * length matches a known version first, then by score, then by how close the length is to the
 * nearest version. A listed length further than `unlistedCutMax` from every known version can
 * neither match nor be an unlisted cut, so it isn't downloaded (a 12-minute medley, an hour loop).
 * The rest follow with rank null.
 */
export function rankCandidates(scored: ScoredHit[], versions: KnownVersion[], unlistedCutMax = THRESHOLDS.recording.unlistedCutMax): RankedHit[] {
  const nearestOff = (d: number | null) => {
    if (d === null || !versions.length) return null;
    return versions.map((v) => d / v.durationSec - 1).sort((a, b) => Math.abs(a) - Math.abs(b))[0];
  };
  const primary = primaryVersions(versions);
  const withMatch = scored.map((h, i) => {
    // A length that matches the primary version beats one that only matches a secondary one
    // (a radio edit among 20 MusicBrainz lengths matches almost anything).
    const mp = h.durationSec === null ? null : matchVersion(h.durationSec, primary);
    const m = mp ?? (h.durationSec === null ? null : matchVersion(h.durationSec, versions));
    const off = nearestOff(h.durationSec);
    const song = !h.rejected && h.score >= MIN_SCORE;
    const tooFar = song && off !== null && Math.abs(off) > unlistedCutMax;
    return {
      h,
      i,
      eligible: song && !tooFar,
      skipped: tooFar ? `listed length ${h.durationSec} s is ${off! >= 0 ? '+' : ''}${Math.round(off! * 1000) / 10}% from the nearest known version: it can't be the song or an unlisted cut` : undefined,
      versionMatch: m ? { source: m.version.source, kind: m.version.kind, durationSec: m.version.durationSec, off: m.off, primary: !!mp } : null,
      off,
    };
  });
  const tier = (x: { versionMatch: { primary?: boolean } | null }) => (!x.versionMatch ? 0 : x.versionMatch.primary ? 2 : 1);
  const near = (x: { off: number | null }) => (x.off === null ? Infinity : Math.abs(x.off));
  // A listed length matching some known version first; among those, whose upload (the artist's
  // release audio, own audio, official video, then anyone's), then the primary version before a
  // secondary one, then score, then closeness.
  const order = withMatch.sort(
    (x, y) =>
      Number(y.eligible) - Number(x.eligible) ||
      Number(!!y.versionMatch) - Number(!!x.versionMatch) ||
      (x.h.sourceTier ?? 3) - (y.h.sourceTier ?? 3) ||
      tier(y) - tier(x) ||
      y.h.score - x.h.score ||
      near(x) - near(y) ||
      x.i - y.i,
  );
  let n = 0;
  return order.map((x) => ({
    ...x.h,
    versionMatch: x.versionMatch,
    rank: x.eligible ? ++n : null,
    nearestOff: x.off === null ? null : Math.round(x.off * 1000) / 1000,
    ...(x.skipped ? { skipped: x.skipped } : {}),
  }));
}

/** findSource's pick without known versions: the best-scoring hit not rejected, if it scores ≥ MIN_SCORE. */
export const findSourcePick = <T extends { rejected?: string; score: number }>(scored: T[]) => scored.find((c) => !c.rejected && c.score >= MIN_SCORE) ?? null;
