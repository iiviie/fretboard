/**
 * One song's views wherever you meet it: the chord sheet and text tab from Ultimate Guitar, the
 * Songsterr full transcription, and one best-known tempo. Pure (no fetch, no React), so the song
 * page, the search page and both servers (server/related.ts) decide the same way.
 *
 * - UG views: the search's own grouping (groupHits, one row per song), the row that is this song
 *   (sheetMatch's matchSong, as the pipeline and the chord sheet lookup use it).
 * - Songsterr: the same artist and title, a plain transcription before "(Live)", "(Acoustic)",
 *   "(Easy)"… variants of it.
 * - Tempo: Songsterr's tempo automation, then a chord sheet's strumming bpm, then a tempo written
 *   in a sheet's text; only then a guess.
 */
import type { SearchHit } from './api';
import { matchSong, normSong } from './sheetMatch';
import { groupHits, score, viewLabel } from './ugSearch';

/** Bumped when the shape changes, so cached answers of the old shape aren't served. */
export const RELATED_VERSION = 2;

export type ViewLabel = 'chords' | 'tab' | 'bass' | 'ukulele';

export interface RelatedView {
  label: ViewLabel;
  /** The best-scored version of this kind (tabs.ultimate-guitar.com/tab/…). */
  url: string;
  type: string;
  rating: number;
  votes: number;
  /** How many versions of this kind the search found. */
  count: number;
}

export type PartRole = 'lead' | 'rhythm' | 'guitar' | 'bass' | 'drums' | 'vocals' | 'keys' | 'other';

export interface RelatedPart {
  index: number;
  /** Songsterr's own name for the part ("Don Felder | Gibson Les Paul Standard | Lead Guitar"). */
  name: string;
  /** Its General MIDI instrument ("Overdriven Guitar"). */
  instrument: string;
  role: PartRole;
  acoustic: boolean;
  views: number;
}

/** A guitarist's way into a transcription: which part is the lead, the rhythm, the acoustic, the bass. */
export type PickLabel = 'lead' | 'rhythm' | 'acoustic' | 'guitar' | 'bass';
export interface PartPick {
  label: PickLabel;
  index: number;
}

export interface RelatedSongsterr {
  id: number;
  artist: string;
  title: string;
  /** The part Songsterr opens with (its most popular guitar part). */
  defaultPart: number;
  parts: RelatedPart[];
  picks: PartPick[];
  /** Other transcriptions of the same song by the same artist ("(Acoustic)", "(Live 1977)"…). */
  others: { id: number; title: string }[];
  /** Made by Songsterr's machine transcription (its meta's aiGenerated, or every part "(regenerated)"): may be rough. */
  machine: boolean;
}

export type TempoFrom = 'songsterr' | 'strumming' | 'text' | 'guess';

export interface Tempo {
  bpm: number;
  from: TempoFrom;
  /** Not known for sure: nothing said a tempo (90), or only a sheet few people voted on did. Shown "~90 bpm". */
  guess: boolean;
  /** Where it was read (a UG tab url or a Songsterr song url); none for the plain guess. */
  url?: string;
  /** The votes of the sheet whose strumming it is. */
  votes?: number;
  /** Half of what the source says: it counted double time, and another source has the half. */
  halved?: boolean;
}

export interface Related {
  v: number;
  artist: string;
  song: string;
  /** UG's best version of each kind, guitar first: chords, tab, then bass, ukulele. */
  views: RelatedView[];
  songsterr: RelatedSongsterr | null;
  tempo: Tempo;
  /** A source couldn't be read this time (the answer is kept only briefly). */
  partial?: boolean;
}

/** The tempo when nothing says one. Shown as a guess ("~90 bpm"). */
export const GUESS_BPM = 90;

/* ---------------- Ultimate Guitar ---------------- */

const ORDER: ViewLabel[] = ['chords', 'tab', 'bass', 'ukulele'];

/**
 * UG's views of this song from a search's hits: the search page's row for it (the same group key
 * when there is one, else the row matchSong takes for it), the best version of each kind.
 */
export function ugViews(hits: SearchHit[], artist: string, song: string): RelatedView[] {
  const g = ugGroup(hits, artist, song);
  if (!g) return [];
  return g.views
    .map((v) => ({ label: viewLabel(v.hit.type) as ViewLabel, url: v.hit.url, type: v.hit.type, rating: v.hit.rating, votes: v.hit.votes, count: v.count }))
    .sort((a, b) => ORDER.indexOf(a.label) - ORDER.indexOf(b.label));
}

function ugGroup(hits: SearchHit[], artist: string, song: string) {
  const groups = groupHits(hits);
  const key = `${artist}|${song}`.toLowerCase();
  return groups.find((x) => x.key === key) ?? matchSong(groups, artist, song);
}

/** This song's chord sheets on UG, most voted first (a strumming tempo counts from the most voted sheet that has one). */
export function chordSheets(hits: SearchHit[], artist: string, song: string): { url: string; votes: number }[] {
  const g = ugGroup(hits, artist, song);
  if (!g) return [];
  const key = (h: SearchHit) => `${h.artist}|${h.song}`.toLowerCase();
  return hits
    .filter((h) => key(h) === g.key && viewLabel(h.type) === 'chords')
    .sort((a, b) => b.votes - a.votes || score(b) - score(a))
    .map((h) => ({ url: h.url, votes: h.votes }));
}

/* ---------------- Songsterr ---------------- */

/** A Songsterr search hit as its API gives it (only what's read here). */
export interface SongsterrHit {
  songId: number;
  artist: string;
  title: string;
  hasPlayer?: boolean;
  defaultTrack?: number;
  popularTrackGuitar?: number;
  tracks?: { instrument?: string; name?: string; views?: number; hash?: string; isVocalTrack?: boolean }[];
}

/** Search hits trimmed to what's read here (the search page gets them so, from /api/songsterr/hits). */
export function trimHits(raw: any[]): SongsterrHit[] {
  return (Array.isArray(raw) ? raw : []).map((h) => ({
    songId: h.songId,
    artist: h.artist,
    title: h.title,
    hasPlayer: h.hasPlayer,
    defaultTrack: h.defaultTrack,
    popularTrackGuitar: h.popularTrackGuitar,
    tracks: (h.tracks ?? []).map((t: any) => ({ instrument: t.instrument, name: t.name, views: t.views, hash: t.hash, isVocalTrack: t.isVocalTrack })),
  }));
}

/** Names compared with spacing ignored too: UG's "Cold - Mess" is Songsterr's "Coldmess". */
const tight = (s: string) => normSong(s).replace(/ /g, '');

/** The same artist: equal, or one of the names a shared credit lists ("Arijit Singh, Alka Yagnik"). */
function sameArtist(a: string, b: string): boolean {
  const x = tight(a);
  if (!x) return false;
  const credits = (s: string) => [s, ...s.split(/\s*(?:,|&|\band\b|\bfeat\.?|\bft\.?|\bx\b|\/)\s*/i)].map(tight).filter(Boolean);
  return credits(b).includes(x) || credits(a).includes(tight(b));
}

/** What a transcription's title adds to the song's own that makes it something other than the song as recorded. */
const VARIANT =
  /\b(live|acoustic|unplugged|cover|covers|solo|intro|riff|easy|simplified|simple|fingerstyle|fingerpicking|piano|bass|drums?|demo|remix|instrumental|version|lesson|tutorial|backing|chorus|verse|tab|tabs|chords|session|rehearsal|ver)\b/i;

/** Words only: case, accents and punctuation ignored, nothing left out. */
const words = (s: string) => s.toLowerCase().normalize('NFKD').replace(/[\u0300-\u036f]/g, '').replace(/[^\p{L}\p{N}]+/gu, ' ').trim();

const spaceless = (s: string) => words(s).replace(/ /g, '');
const noNotes = (s: string) => s.replace(/\([^)]*\)|\[[^\]]*\]/g, ' ');

/** What `title` adds to `base` ("Hotel California (Live 1977)" → "live 1977"). */
function extra(title: string, base: string): string {
  const t = words(title);
  const b = words(base);
  return (t.startsWith(b) ? t.slice(b.length) : t).trim();
}

/**
 * The Songsterr transcription of this song (same artist, same title once notes in brackets and
 * spacing are ignored), a plain one first: an exact title, then one whose addition isn't a
 * variant ("(Remastered)"); never only a "(Live)", "(Acoustic)" or "(Easy)" one. Search order
 * breaks ties. Also the song's other transcriptions, for a "more" list.
 */
export function songsterrMatch(hits: SongsterrHit[], artist: string, title: string): { hit: SongsterrHit; others: SongsterrHit[] } | null {
  // The song's own title, only notes in brackets left out (not normSong's " - …": "Cold - Mess" is a title).
  const t = spaceless(noNotes(title));
  if (!t) return null;
  // A transcription's title: its notes and kinds left out ("(Live)", " - Two Guitar Version"), or only its brackets.
  const same = hits.filter((h) => h.hasPlayer !== false && sameArtist(h.artist, artist) && (tight(h.title) === t || spaceless(noNotes(h.title)) === t));
  const exact = same.find((h) => spaceless(h.title) === spaceless(title));
  const plain = exact ?? same.find((h) => !VARIANT.test(extra(h.title, title)));
  if (!plain) return null;
  return { hit: plain, others: same.filter((h) => h !== plain) };
}

const isAcoustic = (instrument: string, name: string) => /^acoustic guitar/i.test(instrument) || /\b(acoustic|nylon|12[- ]?string)\b/i.test(name);

/** What a part is to a guitarist, from its instrument and its name. */
export function partRole(t: { instrument?: string; name?: string; hash?: string; isVocalTrack?: boolean }): { role: PartRole; acoustic: boolean } {
  const instrument = t.instrument ?? '';
  const name = t.name ?? '';
  // A part's name ends with its role ("Don Felder | Gibson Les Paul | Lead Guitar"); the player's name comes first.
  const tail = name.split('|').map((s) => s.trim()).filter(Boolean).pop() ?? '';
  const hash = t.hash ?? '';
  if (t.isVocalTrack || hash.startsWith('vocals') || /\bvocals?\b|\bvoice\b/i.test(tail)) return { role: 'vocals', acoustic: false };
  if (/\bbass\b/i.test(instrument) || /\bbass\b/i.test(tail) || hash.startsWith('bass')) return { role: 'bass', acoustic: false };
  if (/^drums?$|percussion/i.test(instrument) || /\b(drums?|percussion|tambourine|shaker)\b/i.test(tail)) return { role: 'drums', acoustic: false };
  if (/guitar/i.test(instrument) || /\b(guitar|gtr)\b/i.test(tail) || hash.startsWith('guitar')) {
    const acoustic = isAcoustic(instrument, name);
    if (/\b(lead|solo)\b/i.test(tail)) return { role: 'lead', acoustic };
    if (/\brhythm\b/i.test(tail)) return { role: 'rhythm', acoustic };
    return { role: 'guitar', acoustic };
  }
  if (/piano|organ|keys|keyboard|synth|clav|harpsichord|rhodes|mellotron/i.test(`${instrument} ${tail}`)) return { role: 'keys', acoustic: false };
  return { role: 'other', acoustic: false };
}

export function songsterrParts(hit: SongsterrHit): RelatedPart[] {
  return (hit.tracks ?? []).map((t, index) => ({
    index,
    name: String(t.name ?? t.instrument ?? `Part ${index + 1}`),
    instrument: String(t.instrument ?? ''),
    ...partRole(t),
    views: Number(t.views) || 0,
  }));
}

/** A song is played on both kinds of guitar when the less-opened kind still has this share of the guitar parts' views. */
const MIXED_SHARE = 0.2;

/**
 * The parts a guitarist reaches by name: lead, rhythm, acoustic (only in a song played on both
 * kinds of guitar: then lead and rhythm are the electric ones), else just "guitar"; and bass.
 * Each the most opened part of its kind on Songsterr; no part twice.
 */
export function partPicks(parts: RelatedPart[]): PartPick[] {
  const guitars = parts.filter((p) => p.role === 'lead' || p.role === 'rhythm' || p.role === 'guitar');
  const views = (ps: RelatedPart[]) => ps.reduce((n, p) => n + p.views, 0);
  const total = views(guitars);
  const acousticViews = views(guitars.filter((p) => p.acoustic));
  const mixed = total > 0 && Math.min(acousticViews, total - acousticViews) / total >= MIXED_SHARE;
  const top = (ps: RelatedPart[]) => [...ps].sort((a, b) => b.views - a.views || a.index - b.index)[0];
  const picks: PartPick[] = [];
  const used = new Set<number>();
  const add = (label: PickLabel, p: RelatedPart | undefined) => {
    if (p && !used.has(p.index)) {
      picks.push({ label, index: p.index });
      used.add(p.index);
    }
  };
  const pool = mixed ? guitars.filter((p) => !p.acoustic) : guitars;
  add('lead', top(pool.filter((p) => p.role === 'lead')) ?? (mixed ? top(guitars.filter((p) => p.role === 'lead')) : undefined));
  add('rhythm', top(pool.filter((p) => p.role === 'rhythm')));
  if (mixed) add('acoustic', top(guitars.filter((p) => p.acoustic && !used.has(p.index))));
  if (!picks.length) add('guitar', top(guitars));
  add('bass', top(parts.filter((p) => p.role === 'bass')));
  return picks;
}

/** A machine transcription is offered only when guitarists use it: its most opened guitar part has this many views. */
export const MACHINE_MIN_VIEWS = 1000;

/** Songsterr's machine transcriptions name every part "… (regenerated)". */
export const regenerated = (hit: SongsterrHit) => !!hit.tracks?.length && hit.tracks.every((t) => /\(regenerated\)/i.test(t.name ?? ''));

/**
 * The Songsterr transcription to offer for this song, or null: one with a guitar or bass part. A machine one (`aiGenerated` from
 * Songsterr's meta when it's known, or every part "(regenerated)") only when its most opened
 * guitar part has MACHINE_MIN_VIEWS views; offered, it says it's a machine's.
 */
export function relatedSongsterr(hits: SongsterrHit[], artist: string, title: string, aiGenerated = false): RelatedSongsterr | null {
  const m = songsterrMatch(hits, artist, title);
  if (!m) return null;
  const parts = songsterrParts(m.hit);
  const machine = aiGenerated || regenerated(m.hit);
  const guitars = parts.filter((p) => p.role === 'lead' || p.role === 'rhythm' || p.role === 'guitar');
  // Nothing a guitarist (or bassist) plays: a drums-only transcription isn't a "full tab" for them.
  if (!guitars.length && !parts.some((p) => p.role === 'bass')) return null;
  const guitarViews = Math.max(0, ...guitars.map((p) => p.views));
  if (machine && guitarViews < MACHINE_MIN_VIEWS) return null;
  const def = m.hit.popularTrackGuitar ?? m.hit.defaultTrack ?? 0;
  return {
    id: m.hit.songId,
    artist: m.hit.artist,
    title: m.hit.title,
    defaultPart: def >= 0 && def < parts.length ? def : 0,
    parts,
    picks: partPicks(parts),
    // Another performer's cover isn't the song's own: left out.
    others: m.others.filter((h) => !/\bcover\b/i.test(h.title)).slice(0, 4).map((h) => ({ id: h.songId, title: h.title })),
    machine,
  };
}

/* ---------------- tempo ---------------- */

const plausible = (n: number) => Number.isFinite(n) && n >= 30 && n <= 300;

/**
 * The tempo of a Songsterr part as its page plays it (the first tempo marker, as
 * scoreFromSongsterr reads it), from the part's JSON text. The marker list sits at the end of the
 * part: only that slice is parsed, never the whole part.
 */
export function songsterrTempo(partText: string): number | null {
  const at = partText.lastIndexOf('"automations"');
  if (at < 0) return null;
  const open = partText.indexOf('{', at);
  if (open < 0) return null;
  // The automations object: braces counted (its values are numbers, so no strings to skip).
  let depth = 0;
  let end = -1;
  for (let i = open; i < partText.length; i++) {
    const c = partText[i];
    if (c === '{') depth++;
    else if (c === '}' && --depth === 0) {
      end = i;
      break;
    }
  }
  if (end < 0) return null;
  try {
    const bpm = Number(JSON.parse(partText.slice(open, end + 1))?.tempo?.[0]?.bpm);
    return plausible(bpm) ? bpm : null;
  } catch {
    return null;
  }
}

/** A chord sheet's strumming tempo (UG's strummings: the first pattern that has one). */
export function strummingTempo(strummings: { bpm?: unknown }[] | undefined): number | null {
  for (const s of strummings ?? []) {
    const bpm = Number(s?.bpm);
    if (plausible(bpm)) return bpm;
  }
  return null;
}

/** "Tempo: 73", "tempo 73bpm", "73 bpm", "BPM = 73", "♩ = 73", "q=73" written in a sheet. */
const TEMPO_TEXT = [/\btempo\b\s*(?:[:=-]\s*)?(?:approx\.?\s*|ca\.?\s*|~\s*|about\s*)?(\d{2,3})\b/i, /\b(\d{2,3})\s*bpm\b/i, /\bbpm\s*[:=]?\s*(\d{2,3})\b/i, /(?:♩|♪|\bq)\s*=\s*(\d{2,3})\b/];

export function textTempo(text: string | undefined): number | null {
  if (!text) return null;
  let best: { at: number; bpm: number } | null = null;
  for (const re of TEMPO_TEXT) {
    const m = re.exec(text);
    const bpm = m ? Number(m[1]) : NaN;
    if (m && plausible(bpm) && (!best || m.index < best.at)) best = { at: m.index, bpm };
  }
  return best?.bpm ?? null;
}

/** A strumming tempo is known only from a sheet this many people voted on; from fewer, it's a guess. */
export const TRUSTED_VOTES = 10;
/** Above this, a tempo may be counted in double time. */
const DOUBLE_ABOVE = 140;

/** What the sources say, each as read. */
export interface TempoClues {
  songsterr?: { bpm: number; url: string } | null;
  /** Chord sheets' strumming tempos, with each sheet's votes. */
  strumming?: { bpm: number; url: string; votes: number }[];
  /** Tempos written in a sheet's or tab's text. */
  text?: { bpm: number; url: string }[];
  /** Tempos too unsure to show (a machine transcription not offered) that may still say a tempo is double time. */
  witnesses?: number[];
}

/**
 * One tempo for the song. Songsterr's tempo marker wins. Then the strumming of the most voted
 * sheet that has one, when TRUSTED_VOTES people voted on it; then a tempo written in a sheet; then
 * a less voted sheet's strumming, shown as a guess; else 90, a guess. A tempo other than
 * Songsterr's above ~140 is halved when another source says about half of it (double time).
 */
export function chooseTempo(c: TempoClues): Tempo {
  if (c.songsterr && plausible(c.songsterr.bpm)) return { bpm: c.songsterr.bpm, from: 'songsterr', guess: false, url: c.songsterr.url };
  const strums = (c.strumming ?? []).filter((s) => plausible(s.bpm)).sort((a, b) => b.votes - a.votes);
  const texts = (c.text ?? []).filter((t) => plausible(t.bpm));
  const trusted = strums.find((s) => s.votes >= TRUSTED_VOTES);
  const t: Tempo | null = trusted
    ? { bpm: trusted.bpm, from: 'strumming', guess: false, url: trusted.url, votes: trusted.votes }
    : texts[0]
      ? { bpm: texts[0].bpm, from: 'text', guess: false, url: texts[0].url }
      : strums[0]
        ? { bpm: strums[0].bpm, from: 'strumming', guess: true, url: strums[0].url, votes: strums[0].votes }
        : null;
  if (!t) return { bpm: GUESS_BPM, from: 'guess', guess: true };
  const others = [...strums.map((s) => s.bpm), ...texts.map((x) => x.bpm), ...(c.witnesses ?? [])];
  const half = t.bpm / 2;
  if (t.bpm > DOUBLE_ABOVE && others.some((b) => Math.abs(b - half) <= half * 0.05)) return { ...t, bpm: Math.round(half), halved: true };
  return t;
}

/** Where a song's tempo comes from, in a musician's words (said on hover beside it). */
export function tempoHint(t: Pick<Tempo, 'from' | 'guess' | 'votes' | 'halved'> | null): string {
  if (!t) return 'From this page; the song’s own tempo is still being looked up.';
  const votes = t.votes === undefined ? '' : ` (${t.votes} vote${t.votes === 1 ? '' : 's'})`;
  const why =
    t.from === 'songsterr'
      ? 'From Songsterr’s full transcription.'
      : t.from === 'text'
        ? 'Written in the song’s sheet.'
        : t.from === 'strumming' && !t.guess
          ? `From the strumming on the most voted chord sheet${votes}.`
          : t.from === 'strumming'
            ? `A guess: the only tempo found is the strumming on a chord sheet with ${t.votes ?? 0} vote${t.votes === 1 ? '' : 's'}.`
            : 'No tempo found for this song: a guess.';
  return `${why}${t.halved ? ' Halved: it was counted in double time.' : ''}`;
}
