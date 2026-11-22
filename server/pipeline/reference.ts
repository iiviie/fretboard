/**
 * How long the song really is (and its tempo), from sources that don't depend on the recording we
 * picked: Songsterr's tempo map, YouTube search metadata (official uploads; metadata only, never
 * audio), MusicBrainz recording lengths. The pure parts (consensus, tempo-map length, filters)
 * are here; the fetching is in resolve.ts.
 */
import type { ReferenceSource } from './recipe';
import { THRESHOLDS } from './thresholds';

export const median = (xs: number[]) => {
  const s = [...xs].sort((a, b) => a - b);
  const n = s.length;
  return n ? (n % 2 ? s[(n - 1) / 2] : (s[n / 2 - 1] + s[n / 2]) / 2) : NaN;
};

/**
 * The biggest group of values that agree (each within `tol` of the group's first, smallest
 * member). Ties: the tighter group, then the shorter value. Returns its members, sorted.
 */
export function largestCluster(values: number[], tol: number = THRESHOLDS.reference.agree): number[] {
  const s = values.filter((v) => Number.isFinite(v) && v > 0).sort((a, b) => a - b);
  let best: number[] = [];
  for (let i = 0; i < s.length; i++) {
    const group = s.filter((v) => v >= s[i] && v <= s[i] * (1 + tol));
    const spread = (g: number[]) => g[g.length - 1] - g[0];
    if (group.length > best.length || (group.length === best.length && spread(group) < spread(best))) best = group;
  }
  return best;
}

export interface Consensus {
  value: number | null;
  /** 'agree': at least two sources within tolerance; 'single': only one source had a value; 'disagree': none agree; 'none'. */
  agreement: 'agree' | 'single' | 'disagree' | 'none';
  /** Sources whose value is in the agreeing group. */
  used: string[];
  /** Sources outside it, with how far off they are. */
  outliers: { source: string; value: number; off: number }[];
}

/**
 * One reference number from several sources' values. Each source has one vote. Two that agree
 * (within `tol`) settle it: their median. A lone source is taken as it is ('single'). Sources that
 * all disagree give no reference: better "unverified" than a wrong yardstick.
 */
export function consensus(sources: { label: string; value: number | null | undefined }[], tol: number = THRESHOLDS.reference.agree): Consensus {
  const have = sources.filter((s): s is { label: string; value: number } => typeof s.value === 'number' && Number.isFinite(s.value) && s.value > 0);
  if (!have.length) return { value: null, agreement: 'none', used: [], outliers: [] };
  if (have.length === 1) return { value: have[0].value, agreement: 'single', used: [have[0].label], outliers: [] };
  const group = largestCluster(
    have.map((s) => s.value),
    tol,
  );
  if (group.length < 2) return { value: null, agreement: 'disagree', used: [], outliers: have.map((s) => ({ source: s.label, value: s.value, off: 0 })) };
  const value = median(group);
  const inGroup = new Set<number>();
  const used: string[] = [];
  const outliers: Consensus['outliers'] = [];
  for (const s of have) {
    const i = group.findIndex((g, k) => g === s.value && !inGroup.has(k));
    if (i >= 0) {
      inGroup.add(i);
      used.push(s.label);
    } else outliers.push({ source: s.label, value: s.value, off: Math.round(((s.value - value) / value) * 1000) / 1000 });
  }
  return { value, agreement: 'agree', used, outliers };
}

/** The reference duration and bpm from a recipe's pinned sources (pure: the build calls this). */
export function referenceOf(sources: ReferenceSource[]) {
  const label = (s: ReferenceSource, i: number) => `${s.source}#${i}`;
  const duration = consensus(sources.map((s, i) => ({ label: label(s, i), value: s.durationSec })));
  const bpms = sources.map((s, i) => ({ label: label(s, i), value: s.bpm ?? null }));
  const bpm = consensus(bpms, 0.04);
  return { duration, bpm };
}

/* ---------------- Songsterr tempo map ---------------- */

export interface TempoMarker {
  measure: number;
  bpm: number;
  /** The note value that gets the beat: 4 = quarter, 8 = eighth. */
  type?: number;
}

/**
 * A transcription's own length in seconds and its main tempo: every measure (lengths in quarter
 * beats, as the app's parser gives them) at the tempo in force when it starts.
 */
export function tempoMapLength(measureBeats: number[], markers: TempoMarker[]): { seconds: number; mainBpm: number | null } {
  const sorted = [...markers].filter((m) => m.bpm > 0).sort((a, b) => a.measure - b.measure);
  if (!sorted.length || !measureBeats.length) return { seconds: NaN, mainBpm: null };
  let seconds = 0;
  const time = new Map<number, number>();
  measureBeats.forEach((beats, i) => {
    const m = [...sorted].reverse().find((x) => x.measure <= i) ?? sorted[0];
    const qbpm = (m.bpm * 4) / (m.type || 4); // eighth-note bpm 120 = 60 quarter notes a minute
    const s = (beats * 60) / qbpm;
    seconds += s;
    time.set(Math.round(qbpm * 100) / 100, (time.get(Math.round(qbpm * 100) / 100) ?? 0) + s);
  });
  const mainBpm = [...time.entries()].sort((a, b) => b[1] - a[1] || a[0] - b[0])[0]?.[0] ?? null;
  return { seconds, mainBpm };
}

/* ---------------- matching search results ---------------- */

/** Loose text: any script, case, spacing and punctuation ignored (as server/audio.ts compares names). */
export const loose = (s: string) => s.normalize('NFKC').toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
const noParens = (s: string) => s.replace(/\([^)]*\)|\[[^\]]*\]/g, ' ');

/** Same song title: equal once case, punctuation and any "(…)" part are ignored. */
export const sameTitle = (a: string, b: string) => loose(noParens(a)) === loose(noParens(b)) && loose(noParens(a)) !== '';
export const sameArtist = (a: string, b: string) => {
  const x = loose(a).replace(/^the /, '');
  const y = loose(b).replace(/^the /, '');
  return !!x && x === y;
};

/** Words in a video title that mean it isn't the plain studio recording. */
export const NOT_ORIGINAL =
  /\b(?:live|cover|remix|sped|slowed|speed|reverb|nightcore|instrumental|karaoke|8d|lofi|lo-fi|mashup|edit|extended|hours?|loop|female|male|reaction|tutorial|lesson|guitar|bass|drums?|piano|acoustic|\d+\s*mins?|minutes?|version|flip|rework|teaser|shorts?)\b/i;

export interface YouTubeHit {
  title: string;
  durationSec: number | null;
  url: string;
}

/**
 * YouTube search results that look like the song itself: the artist and every title word in the
 * video title, none of NOT_ORIGINAL, longer than 90 s. "Official" uploads, if any, are preferred.
 * The value is the median of the biggest agreeing group of their lengths.
 */
export function youtubeReference(hits: YouTubeHit[], artist: string, title: string): { value: number | null; used: YouTubeHit[]; official: boolean } {
  const t = (h: YouTubeHit) => loose(h.title);
  const a = loose(artist);
  const words = loose(noParens(title)).split(' ').filter(Boolean);
  // Allow what the user asked for in brackets, e.g. "(MTV Unplugged)" when they asked for it.
  const askedExtra = loose(title.match(/\(([^)]*)\)/)?.[1] ?? '');
  const ok = hits.filter((h) => {
    if (!h.durationSec || h.durationSec <= 90) return false;
    const tt = t(h);
    if (!tt.includes(a) || !words.every((w) => tt.includes(w))) return false;
    // Judge only what the title adds to the song's own name (a song may be called "… Guitar …").
    let rest = ` ${tt} `;
    for (const w of [...a.split(' '), ...words, ...askedExtra.split(' ')]) if (w) rest = rest.replace(` ${w} `, ' ');
    return !NOT_ORIGINAL.test(rest);
  });
  const official = ok.filter((h) => /official/i.test(h.title));
  const pool = official.length ? official : ok;
  const group = largestCluster(pool.map((h) => h.durationSec!));
  return { value: group.length ? median(group) : null, used: pool.filter((h) => group.includes(h.durationSec!)), official: official.length > 0 };
}

export interface MbRecording {
  title: string;
  artist: string;
  lengthSec: number | null;
  disambiguation: string;
  officialRelease: boolean;
}

/**
 * MusicBrainz lengths of this song by this artist on official releases. Live recordings count only
 * when the request itself asks for a live version ("(MTV Unplugged)", "live"). The value is the
 * median of the biggest agreeing group, and needs at least two recordings in it.
 */
export function musicbrainzReference(recs: MbRecording[], artist: string, title: string): { value: number | null; values: number[]; considered: number } {
  const wantsLive = /\b(live|unplugged|session)\b/i.test(title);
  const ok = recs.filter(
    (r) => r.lengthSec && r.officialRelease && sameArtist(r.artist, artist) && sameTitle(r.title, title) && (wantsLive || !/\blive\b/i.test(r.disambiguation)),
  );
  const values = ok.map((r) => r.lengthSec!);
  const group = largestCluster(values);
  return { value: group.length >= 2 ? median(group) : null, values, considered: ok.length };
}
