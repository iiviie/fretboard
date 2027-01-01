/**
 * How long the song really is (and its tempo), from sources that don't depend on the recording we
 * picked: Songsterr's tempo map, YouTube search metadata (official uploads; metadata only, never
 * audio), MusicBrainz recording lengths. The pure parts (consensus, tempo-map length, filters)
 * are here; the fetching is in resolve.ts.
 */
import type { ReferenceSource } from './recipe';
import { people, tidyNames } from '../../src/lib/guess';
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
export function youtubeReference(hits: YouTubeHit[], artist: string, title: string): { value: number | null; used: YouTubeHit[]; official: boolean; items: VersionItem[] } {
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
  const items = ok.map((h) => ({ durationSec: h.durationSec!, kind: youtubeKind(h.title), label: h.url }));
  return { value: group.length ? median(group) : null, used: pool.filter((h) => group.includes(h.durationSec!)), official: official.length > 0, items };
}

/** What kind of upload a YouTube title says it is. */
export function youtubeKind(title: string): string {
  if (/official\s+(music\s+|hd\s+|4k\s+)?video/i.test(title)) return 'official video';
  if (/official\s+audio|\btopic\b|\(audio\)/i.test(title)) return 'official audio';
  if (/official/i.test(title)) return 'official upload';
  if (/lyric/i.test(title)) return 'lyric upload';
  return 'upload';
}

export interface MbRecording {
  title: string;
  artist: string;
  lengthSec: number | null;
  disambiguation: string;
  officialRelease: boolean;
  /** The first official release it is on (a label for the record). */
  release?: string;
}

/**
 * MusicBrainz lengths of this song by this artist on official releases. Live recordings count only
 * when the request itself asks for a live version ("(MTV Unplugged)", "live"). The value is the
 * median of the biggest agreeing group, and needs at least two recordings in it.
 */
export function musicbrainzReference(recs: MbRecording[], artist: string, title: string): { value: number | null; values: number[]; considered: number; items: VersionItem[] } {
  const wantsLive = /\b(live|unplugged|session)\b/i.test(title);
  const ok = recs.filter(
    (r) => r.lengthSec && r.officialRelease && sameArtist(r.artist, artist) && sameTitle(r.title, title) && (wantsLive || !/\blive\b/i.test(r.disambiguation)),
  );
  const values = ok.map((r) => r.lengthSec!);
  const group = largestCluster(values);
  const items = ok.map((r) => ({ durationSec: r.lengthSec!, kind: r.disambiguation ? `recording (${r.disambiguation.slice(0, 60)})` : 'recording', label: (r.release ?? '').slice(0, 80) }));
  return { value: group.length >= 2 ? median(group) : null, values, considered: ok.length, items };
}

/** A version of a song at LRCLIB: whose, which, on what, how long. */
export interface LrcRow {
  artistName?: unknown;
  trackName?: unknown;
  albumName?: unknown;
  duration?: unknown;
}

/**
 * How long the song is by the versions LRCLIB has of it, for a song made by ear alone: each is the length of the file
 * somebody had it as. Only by somebody the song is asked for by, and none that says it is another take.
 */
export function lrclibReference(rows: LrcRow[], artist: string, title: string): { value: number | null; items: VersionItem[] } {
  const asked = people(artist);
  const seen = new Set<string>();
  const items: VersionItem[] = [];
  for (const r of rows) {
    const [by, name, album] = [r.artistName, r.trackName, r.albumName].map((x) => (typeof x === 'string' ? x : ''));
    if (typeof r.duration !== 'number' || r.duration <= 90 || !sameTitle(tidyNames({ artist: by, title: name }).title, title)) continue;
    if (!people(by).some((p) => asked.includes(p)) || (NOT_ORIGINAL.test(`${name} ${album}`) && !NOT_ORIGINAL.test(title))) continue;
    // (The same file added twice is one.)
    const one = `${loose(album)}|${Math.round(r.duration)}`;
    if (!seen.has(one)) items.push({ durationSec: Math.round(r.duration * 10) / 10, kind: 'version', label: album.slice(0, 80) });
    seen.add(one);
  }
  const group = largestCluster(items.map((i) => i.durationSec));
  return { value: group.length >= 2 ? median(group) : null, items };
}

/* ---------------- known versions ---------------- */

/** One raw length a source gave: an upload, a MusicBrainz recording. */
export interface VersionItem {
  durationSec: number;
  kind: string;
  label: string;
}

/** A cut of the song that is known to exist (album, video, the tab's tempo map…). */
export interface KnownVersion {
  source: 'songsterr' | 'youtube' | 'musicbrainz' | 'lrclib';
  kind: string;
  durationSec: number;
  /** How many items (uploads, recordings) have this length. */
  count: number;
  labels: string[];
}

/**
 * Every version of the song the sources know of, kept apart rather than averaged: a song exists
 * in several cuts (album 235 s, video 244 s). Per source, lengths within `tol` are one version.
 * Songsterr: its tempo map's length. YouTube: an "official" upload, or a length at least two
 * uploads share (one stray upload could be anything). MusicBrainz: every length on an official release.
 */
export function knownVersions(sources: ReferenceSource[], tol: number = THRESHOLDS.recording.versionTolerance): KnownVersion[] {
  const out: KnownVersion[] = [];
  for (const s of sources) {
    if (s.source === 'songsterr') {
      if (s.durationSec) out.push({ source: 'songsterr', kind: 'tab tempo map', durationSec: s.durationSec, count: 1, labels: [s.what] });
      continue;
    }
    // A MusicBrainz recording that is part of a DJ mix, a megamix or a remix compilation is cut to
    // the mix, not the song: its length is no version of the song (99 Luftballons' 72, 111, 142 s;
    // Fast Car's 242 s on "Afro House Pop").
    const items = [...(s.items ?? (s.values ?? []).map((v) => ({ durationSec: v, kind: s.source === 'youtube' ? 'upload' : 'recording', label: '' })))]
      .filter((x) => !(s.source === 'musicbrainz' && isMixRelease(x.kind, x.label)))
      .sort((a, b) => a.durationSec - b.durationSec);
    let i = 0;
    while (i < items.length) {
      const g = items.filter((x) => x.durationSec >= items[i].durationSec && x.durationSec <= items[i].durationSec * (1 + tol));
      i += g.length;
      // An official upload counts on its own; a link the requester gave is one soft source: it
      // counts only beside another upload of the same length, never alone.
      const official = g.filter((x) => /official/.test(x.kind));
      if (s.source === 'youtube' && !official.length && g.length < 2) continue;
      // At LRCLIB anybody may add a version: two have to say the same, and however many do, they are no more than two sources.
      if (s.source === 'lrclib' && g.length < 2) continue;
      const kinds = [...new Set((official.length ? official : g).map((x) => x.kind))];
      out.push({ source: s.source, kind: kinds.join(' / '), durationSec: Math.round(median(g.map((x) => x.durationSec)) * 10) / 10, count: s.source === 'lrclib' ? Math.min(2, g.length - 1) : g.length, labels: byCount(g.map((x) => x.label).filter(Boolean)).slice(0, 3) });
    }
  }
  return out;
}

/** Distinct values, the most frequent first (ties in order of first appearance): a group's release titles. */
const byCount = (xs: string[]) => {
  const n = new Map<string, number>();
  for (const x of xs) n.set(x, (n.get(x) ?? 0) + 1);
  return [...n.keys()].sort((a, b) => n.get(b)! - n.get(a)!);
};

/** A MusicBrainz recording that is part of a DJ mix, megamix, non-stop or remix compilation. */
export const isMixRelease = (kind: string, label: string) =>
  /\bpart of\b/i.test(kind) || /\b(?:dj[‐ -]?mix|mixed by|megamix|mix|remix(?:es)?|non[‐ -]?stop|afro house|deep house|house pop|dance hits)\b/i.test(label);

/**
 * The song's primary version: the group of known versions within `tol` of each other with the
 * most releases and uploads behind it (MusicBrainz recordings + YouTube uploads); ties go to the
 * group with more independent sources, then the tab's own length, then an official YouTube upload.
 * A tab's tempo map carries no weight of its own: a length only Songsterr gives (Basket Case's
 * 175.2 s against 10 releases and 2 uploads at 181.5 s) never outvotes releases. Everything else
 * (a radio edit, a compilation cut, a live take) is a secondary version.
 */
export function primaryVersions(versions: KnownVersion[], tol: number = THRESHOLDS.recording.versionTolerance): KnownVersion[] {
  const sorted = [...versions].sort((a, b) => a.durationSec - b.durationSec);
  let best: KnownVersion[] = [];
  const score = (g: KnownVersion[]) => [
    g.filter((v) => v.source !== 'songsterr').reduce((a, v) => a + v.count, 0),
    new Set(g.map((v) => v.source)).size,
    Number(g.some((v) => v.source === 'songsterr')),
    Number(g.some((v) => v.source === 'youtube' && /official/.test(v.kind))),
  ];
  const better = (a: number[], b: number[]) => {
    for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) return a[i] > b[i];
    return false;
  };
  for (const v of sorted) {
    const g = sorted.filter((x) => x.durationSec >= v.durationSec && x.durationSec <= v.durationSec * (1 + tol));
    if (!best.length || better(score(g), score(best))) best = g;
  }
  return best;
}

/** The known version closest to `durationSec`, if within `tol`; with how far off it is. */
export function matchVersion(durationSec: number, versions: KnownVersion[], tol: number = THRESHOLDS.recording.versionTolerance): { version: KnownVersion; off: number } | null {
  const scored = versions.map((v) => ({ version: v, off: (durationSec - v.durationSec) / v.durationSec })).sort((a, b) => Math.abs(a.off) - Math.abs(b.off));
  return scored[0] && Math.abs(scored[0].off) <= tol ? { version: scored[0].version, off: Math.round(scored[0].off * 1000) / 1000 } : null;
}
