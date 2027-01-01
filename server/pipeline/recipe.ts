/**
 * A song's recipe: every input and every decision the build needs, pinned, so nothing after
 * `resolve` ever searches or ranks again. Written to data/songs/<id>.recipe.json and committed.
 * Links, ids, numbers and decisions only: never lyric or tab text.
 *
 * The TypeScript types and the JSON schema live together here; `validateRecipe` checks a parsed
 * file against the schema (a small validator for the subset of JSON Schema used below).
 */
import { createHash } from 'node:crypto';

/** Bump when a recipe or report changes shape or a stage changes what it measures. */
export const PIPELINE = 5;

export type ShiftSource = 'sheet' | 'scan' | 'requester';

export interface ReferenceSource {
  source: 'songsterr' | 'youtube' | 'musicbrainz' | 'lrclib';
  /** What was looked at, e.g. "songsterr 3709 tempo map" or "3 official YouTube uploads". */
  what: string;
  url?: string;
  /** This source's single value (its own consensus when it had several). */
  durationSec: number | null;
  bpm?: number | null;
  /** Every raw value the source gave, for the record. */
  values?: number[];
  /** The raw lengths with what each one is (an official video, a MusicBrainz recording on some release). */
  items?: { durationSec: number; kind: string; label: string }[];
  note?: string;
}

export interface RecordingCandidate {
  title: string;
  uploader: string;
  url: string;
  durationSec: number | null;
  /** findSource's score (title words + artist match). */
  score: number;
  /** Why it isn't the song at all ("short", 'remix: "flip"', "another performer: …"), or absent. */
  rejected?: string;
  chosen: boolean;
  /** Download order (1 = first; server/sourcePick.ts rankCandidates), or null when never tried. */
  rank?: number | null;
  /** The known version its listed length matches, before downloading. */
  versionMatch?: { source: string; kind: string; durationSec: number; off: number } | null;
  /** What the downloaded file measured, when it was downloaded. */
  probe?: CandidateProbe;
  /** What happened to it: chosen, failed its probe (why), not tried (why). */
  decision?: string;
  /** Its key (chord scan) against the sheet's declared shift. */
  keyCheck?: { sheetShift: number; scanShift: number; margin: number; vouchedBy?: string; sheetUrl?: string };
  /** Who uploaded it, and the uploader's account slug. */
  provenance?: 'artist' | 'label' | 'requester' | 'third-party';
  uploaderSlug?: string;
  /** Where it was found (absent: SoundCloud). */
  source?: 'soundcloud' | 'youtube';
}

export interface CandidateProbe {
  sha256: string;
  durationSec: number;
  tuningOffsetSemitones: number;
  /** The known version the measured length matches, or null; and how far the nearest is. */
  matchedVersion: { source: string; kind: string; durationSec: number; off: number; primary?: boolean } | null;
  nearestOff: number | null;
  /** Matches a known version and is in tune (and sane): taken outright. */
  passes: boolean;
  /** Content evidence when it was checked as an unlisted cut (chords / tab passing every hard gate). */
  clearedBy?: string[];
}

export interface RecipeRecording {
  url: string;
  title: string;
  uploader: string;
  durationSec: number;
  sha256: string;
  chosenBecause: string;
  candidatesConsidered: RecordingCandidate[];
  /**
   * The host's stable address for the same file (SoundCloud's api.soundcloud.com/tracks/<id>),
   * tried when `url` stops working (an uploader renaming their account changes the page URL).
   */
  apiUrl?: string;
  /** search: resolve's choice; requester: the requester's link or file (judged, never replaced); cache: milestone 1's cached file. */
  origin?: 'search' | 'requester' | 'cache';
  /** A requester's local file: its name and the sha256 of the file as given (the path is not kept). */
  requesterFile?: { name: string; sha256: string };
  /**
   * The recording's key (chord scan) against the sheet's declared shift. `vouchedBy`: what
   * independent evidence lets a key that differs from the sheet's stand (the requester; a second
   * upload in that key; another version of the sheet). Without it the scan never overrides the sheet.
   */
  keyCheck?: { sheetShift: number; scanShift: number; margin: number; vouchedBy?: string; sheetUrl?: string };
  /**
   * Who uploaded it: the artist (uploader or account is the artist's), the requester, or a third
   * party. No gate proves a third-party upload is the original recording: it is only made likely.
   * ('label' is reserved: there is no sound way yet to tell a label's account.)
   */
  provenance?: 'artist' | 'label' | 'requester' | 'third-party';
  uploaderSlug?: string;
  /**
   * A YouTube recording: the video, its channel, the audio format taken (by the rule
   * YOUTUBE_FORMAT in server/audio.ts) and the downloaded stream's sha256 before the pinned
   * transcode. verify fetches the same video id and format again. `channelProvenance`: whose
   * channel it is by youtubeChannelProvenance (server/sourcePick.ts) — for a requester's link the
   * recording's `provenance` stays 'requester', and this says whose upload it is.
   */
  youtube?: YouTubePin;
  /** How each search went when it was chosen ('refused': YouTube's bot check on this network). */
  sources?: RecordingSources;
}

export interface RecordingSources {
  youtube: 'ok' | 'refused' | 'failed' | 'off';
  soundcloud: 'ok' | 'failed';
  notes?: string[];
  albumQuery?: string;
}

export interface YouTubePin {
  videoId: string;
  channel: string;
  channelId: string;
  /** YouTube marks the channel verified (part of the channel rule). */
  channelIsVerified?: boolean;
  format: { id: string; ext: string; acodec: string; abr: number | null };
  sourceSha256: string;
  channelProvenance: 'artist' | 'third-party';
  channelKind: 'topic' | 'vevo' | 'channel' | null;
}

/** No recording qualified: what was found, and what the requester can supply. */
export interface RecordingNone {
  message: string;
  candidatesConsidered: RecordingCandidate[];
  sources?: RecordingSources;
}

export interface RecipeChords {
  /** The Ultimate Guitar page (tabs.ultimate-guitar.com/tab/...). */
  url: string;
  version: number | null;
  type: string;
  rating: number;
  votes: number;
  /** sha256 of the sheet text as fetched, so a changed sheet is noticed (the text is never stored). */
  contentSha256: string;
  chosenBecause: string;
  capo: number;
  /** UG's tuning field as given, e.g. "Eb Ab Db Gb Bb Eb". */
  tuning: string;
  tuningOffsetSemitones: number;
  /** What is added to the written chords to get what sounds: capo + tuning offset. */
  soundingShift: number;
  shiftSource: ShiftSource;
  /** How the shift was read (UG fields, header phrases), and any disagreement between them. */
  shiftEvidence: string[];
  /**
   * The beat tracker is started near this tempo (the reference bpm) instead of finding its own;
   * set by the beat-grid repair when the free tracker locked onto 2/3, 1/2… of the song's tempo.
   */
  beatBpm?: number | null;
  /** Where the aligner reads the pitch content: the harmonic stems (mix − drums − vocals) or the mix. Absent: the mix. */
  chroma?: 'harmonic' | 'mix';
  /** What the repairs tried and decided, in order. */
  repairs?: string[];
  /** Ultimate Guitar versions tried when the first failed (the first included), and how each did. */
  versionsTried?: { url: string; version: number | null; rating: number; votes: number; outcome: string }[];
}

export interface RecipeTab {
  source: 'songsterr' | 'flat';
  id: string;
  /** Songsterr revisionId / flat.io revision or modification stamp. */
  revision?: string;
  partIndex: number;
  partName: string;
  melody: 'instrument' | 'voice';
  /** Multiplies the tab's notated tempo before aligning (1 = as notated, today's behaviour). */
  tempoScale: number;
  /** Which stems the note aligner reads: the 4-stem htdemucs split (made by the build; the app makes it too) or none (milestone 1, when it didn't exist). */
  alignerStems: 'htdemucs' | 'none';
  /** Every part of the transcription (Songsterr), so a page can offer them; the chosen one is partIndex. */
  parts?: { index: number; name: string; instrument: string; vocal: boolean }[];
  /** What the tab repairs tried and decided, in order. */
  repairs?: string[];
  url: string;
  chosenBecause: string;
}

/** A transcription's name across the app: `songsterr:608186`, `flat:61e75489c065e90013fa1480` (a page's `tab=`). */
export const tabKey = (t: Pick<RecipeTab, 'source' | 'id'>) => `${t.source}:${t.id}`;

export interface RecipeTools {
  python: string | null;
  librosa: string | null;
  numpy: string | null;
  scipy: string | null;
  demucs: string | null;
  torch: string | null;
  ffmpeg: string | null;
  ytDlp: string | null;
  node: string;
  demucsModel: string;
  demucsDevice: string;
  demucsShifts: number;
  numba?: string | null;
  demucsSeed?: number;
  /** sha256 (12 hex) of scripts/requirements-audio.txt / -demucs.txt: the exact Python packages. */
  audioEnvLock?: string;
  demucsEnvLock?: string;
}

export interface Recipe {
  pipeline: number;
  requested: { artist: string; title: string };
  canonical: { artist: string; title: string; id: string };
  reference: { durationSec: number | null; bpm: number | null; sources: ReferenceSource[] };
  recording: RecipeRecording | null;
  /** Set when recording is null because nothing qualified (not when nothing was searched). */
  recordingNone?: RecordingNone;
  chords: RecipeChords | null;
  tab: RecipeTab | null;
  /**
   * Other transcriptions of the song, each lined up and gated on its own exactly as `tab` is (the
   * learning list's other tab links): their pages follow the recording too. `tab` stays the song's
   * own (the one its views name); these only follow on their own pages.
   */
  alsoTabs?: RecipeTab[];
  tools: RecipeTools;
  requesterLinks: { chords?: string; tab?: string; audio?: string };
  /** When resolve ran (information only: nothing reads it to decide anything). */
  resolvedAt: string;
}

/* ---------------- JSON schema ---------------- */

type Schema = Record<string, any>;
const str: Schema = { type: 'string' };
const num: Schema = { type: 'number' };
const int: Schema = { type: 'integer' };
const nullable = (s: Schema): Schema => ({ ...s, type: [s.type, 'null'] });
const obj = (properties: Record<string, Schema>, required: string[] = Object.keys(properties), extra = false): Schema => ({
  type: 'object',
  properties,
  required,
  additionalProperties: extra,
});
/** One transcription: the song's tab, or one of its alsoTabs. */
const TAB: Schema = obj(
  {
    source: { enum: ['songsterr', 'flat'] },
    id: str,
    revision: str,
    partIndex: { type: 'integer', minimum: 0 },
    partName: str,
    melody: { enum: ['instrument', 'voice'] },
    tempoScale: { type: 'number', exclusiveMinimum: 0 },
    alignerStems: { enum: ['htdemucs', 'none'] },
    parts: { type: 'array', items: obj({ index: int, name: str, instrument: str, vocal: { type: 'boolean' } }) },
    repairs: { type: 'array', items: str },
    url: str,
    chosenBecause: str,
  },
  ['source', 'id', 'partIndex', 'partName', 'melody', 'tempoScale', 'alignerStems', 'url', 'chosenBecause'],
);

const SOURCES = obj({ youtube: { enum: ['ok', 'refused', 'failed', 'off'] }, soundcloud: { enum: ['ok', 'failed'] }, notes: { type: 'array', items: { type: 'string' } }, albumQuery: str }, ['youtube', 'soundcloud']);
const YOUTUBE_PIN = obj({
  videoId: str,
  channel: str,
  channelId: str,
  channelIsVerified: { type: 'boolean' },
  format: obj({ id: str, ext: str, acodec: str, abr: nullable(num) }),
  sourceSha256: { type: 'string', pattern: '^[0-9a-f]{64}$' },
  channelProvenance: { enum: ['artist', 'third-party'] },
  channelKind: { enum: ['topic', 'vevo', 'channel', null] },
}, ['videoId', 'channel', 'channelId', 'format', 'sourceSha256', 'channelProvenance', 'channelKind']);
const VERSION_MATCH = nullable(obj({ source: str, kind: str, durationSec: num, off: num, primary: { type: 'boolean' } }, ['source', 'kind', 'durationSec', 'off']));
const KEY_CHECK = obj({ sheetShift: int, scanShift: int, margin: num, vouchedBy: str, sheetUrl: str }, ['sheetShift', 'scanShift', 'margin']);
const CANDIDATE = obj(
  {
    title: str,
    uploader: str,
    url: str,
    durationSec: nullable(num),
    score: num,
    rejected: str,
    chosen: { type: 'boolean' },
    rank: nullable(int),
    versionMatch: VERSION_MATCH,
    probe: obj(
      { sha256: str, durationSec: num, tuningOffsetSemitones: num, matchedVersion: VERSION_MATCH, nearestOff: nullable(num), passes: { type: 'boolean' }, clearedBy: { type: 'array', items: str } },
      ['sha256', 'durationSec', 'tuningOffsetSemitones', 'matchedVersion', 'nearestOff', 'passes'],
    ),
    decision: str,
    keyCheck: KEY_CHECK,
    provenance: { enum: ['artist', 'label', 'requester', 'third-party'] },
    uploaderSlug: str,
    source: { enum: ['soundcloud', 'youtube'] },
  },
  ['title', 'uploader', 'url', 'durationSec', 'score', 'chosen'],
);

export const RECIPE_SCHEMA: Schema = {
  $schema: 'https://json-schema.org/draft/2020-12/schema',
  title: 'Fretboard song recipe',
  ...obj({
    pipeline: { type: 'integer', minimum: 1 },
    requested: obj({ artist: str, title: str }),
    canonical: obj({ artist: str, title: str, id: { type: 'string', pattern: '^[a-z0-9-]{1,80}$' } }),
    reference: obj({
      durationSec: nullable(num),
      bpm: nullable(num),
      sources: {
        type: 'array',
        items: obj(
          {
            source: { enum: ['songsterr', 'youtube', 'musicbrainz', 'lrclib'] },
            what: str,
            url: str,
            durationSec: nullable(num),
            bpm: nullable(num),
            values: { type: 'array', items: num },
            items: { type: 'array', items: obj({ durationSec: num, kind: str, label: str }) },
            note: str,
          },
          ['source', 'what', 'durationSec'],
        ),
      },
    }),
    recording: nullable(
      obj(
      {
        url: str,
        title: str,
        uploader: str,
        durationSec: num,
        sha256: { type: 'string', pattern: '^[0-9a-f]{64}$' },
        chosenBecause: str,
        candidatesConsidered: { type: 'array', items: CANDIDATE },
        apiUrl: str,
        keyCheck: KEY_CHECK,
        provenance: { enum: ['artist', 'label', 'requester', 'third-party'] },
        uploaderSlug: str,
        origin: { enum: ['search', 'requester', 'cache'] },
        requesterFile: obj({ name: str, sha256: { type: 'string', pattern: '^[0-9a-f]{64}$' } }),
        youtube: YOUTUBE_PIN,
        sources: SOURCES,
      }, ['url', 'title', 'uploader', 'durationSec', 'sha256', 'chosenBecause', 'candidatesConsidered']),
    ),
    recordingNone: obj({ message: str, candidatesConsidered: { type: 'array', items: CANDIDATE }, sources: SOURCES }, ['message', 'candidatesConsidered']),
    chords: nullable(
      obj({
        url: { type: 'string', pattern: '^https://tabs\\.ultimate-guitar\\.com/tab/' },
        version: nullable(int),
        type: str,
        rating: num,
        votes: int,
        contentSha256: { type: 'string', pattern: '^[0-9a-f]{64}$' },
        chosenBecause: str,
        capo: { type: 'integer', minimum: 0, maximum: 24 },
        tuning: str,
        tuningOffsetSemitones: { type: 'integer', minimum: -12, maximum: 12 },
        soundingShift: { type: 'integer', minimum: -24, maximum: 36 },
        shiftSource: { enum: ['sheet', 'scan', 'requester'] },
        shiftEvidence: { type: 'array', items: str },
        beatBpm: nullable(num),
        chroma: { enum: ['harmonic', 'mix'] },
        repairs: { type: 'array', items: str },
        versionsTried: { type: 'array', items: obj({ url: str, version: nullable(int), rating: num, votes: int, outcome: str }) },
      }, ['url', 'version', 'type', 'rating', 'votes', 'contentSha256', 'chosenBecause', 'capo', 'tuning', 'tuningOffsetSemitones', 'soundingShift', 'shiftSource', 'shiftEvidence']),
    ),
    tab: nullable(TAB),
    alsoTabs: { type: 'array', items: TAB },
    tools: obj({
      python: nullable(str),
      librosa: nullable(str),
      numpy: nullable(str),
      scipy: nullable(str),
      demucs: nullable(str),
      torch: nullable(str),
      ffmpeg: nullable(str),
      ytDlp: nullable(str),
      node: str,
      demucsModel: str,
      demucsDevice: str,
      demucsShifts: int,
      numba: nullable(str),
      demucsSeed: int,
      audioEnvLock: str,
      demucsEnvLock: str,
    }, ['python', 'librosa', 'numpy', 'scipy', 'demucs', 'torch', 'ffmpeg', 'ytDlp', 'node', 'demucsModel', 'demucsDevice', 'demucsShifts']),
    requesterLinks: obj({ chords: str, tab: str, audio: str }, []),
    resolvedAt: str,
  }, ['pipeline', 'requested', 'canonical', 'reference', 'recording', 'chords', 'tab', 'tools', 'requesterLinks', 'resolvedAt']),
};

/* ---------------- validation ---------------- */

const typeOf = (v: unknown): string =>
  v === null ? 'null' : Array.isArray(v) ? 'array' : typeof v === 'number' && Number.isInteger(v) ? 'integer' : typeof v;

/** Errors (empty when valid) of `value` against the subset of JSON Schema used in this file. */
export function validate(schema: Schema, value: unknown, path = '$'): string[] {
  const errs: string[] = [];
  if (schema.type) {
    const types: string[] = Array.isArray(schema.type) ? schema.type : [schema.type];
    const t = typeOf(value);
    const ok = types.some((x) => x === t || (x === 'number' && t === 'integer'));
    if (!ok) return [`${path}: expected ${types.join(' or ')}, got ${t}`];
  }
  if (schema.enum && !schema.enum.includes(value)) errs.push(`${path}: must be one of ${schema.enum.join(', ')}`);
  if (typeof value === 'number') {
    if (!Number.isFinite(value)) errs.push(`${path}: must be finite`);
    if (schema.minimum !== undefined && value < schema.minimum) errs.push(`${path}: below ${schema.minimum}`);
    if (schema.maximum !== undefined && value > schema.maximum) errs.push(`${path}: above ${schema.maximum}`);
    if (schema.exclusiveMinimum !== undefined && value <= schema.exclusiveMinimum) errs.push(`${path}: must be above ${schema.exclusiveMinimum}`);
  }
  if (typeof value === 'string' && schema.pattern && !new RegExp(schema.pattern).test(value)) errs.push(`${path}: doesn't match ${schema.pattern}`);
  if (Array.isArray(value) && schema.items) value.forEach((v, i) => errs.push(...validate(schema.items, v, `${path}[${i}]`)));
  if (value && typeof value === 'object' && !Array.isArray(value) && schema.properties) {
    const o = value as Record<string, unknown>;
    for (const k of schema.required ?? []) if (!(k in o)) errs.push(`${path}.${k}: missing`);
    for (const [k, v] of Object.entries(o)) {
      if (v === undefined) continue;
      if (schema.properties[k]) errs.push(...validate(schema.properties[k], v, `${path}.${k}`));
      else if (schema.additionalProperties === false) errs.push(`${path}.${k}: not allowed`);
    }
  }
  return errs;
}

export function validateRecipe(value: unknown): { ok: true; recipe: Recipe } | { ok: false; errors: string[] } {
  const errors = validate(RECIPE_SCHEMA, value);
  if (!errors.length && (value as Recipe).pipeline !== PIPELINE) errors.push(`$.pipeline: this code builds pipeline ${PIPELINE}, the recipe is ${(value as Recipe).pipeline}`);
  if (!errors.length) {
    const r = value as Recipe;
    if (r.chords && r.chords.soundingShift !== r.chords.capo + r.chords.tuningOffsetSemitones && r.chords.shiftSource === 'sheet')
      errors.push('$.chords.soundingShift: a sheet shift must be capo + tuning offset');
  }
  return errors.length ? { ok: false, errors } : { ok: true, recipe: value as Recipe };
}

/** Same object → same text: keys sorted at every level. */
export function canonicalJson(v: unknown): string {
  if (Array.isArray(v)) return `[${v.map(canonicalJson).join(',')}]`;
  if (v && typeof v === 'object')
    return `{${Object.keys(v)
      .filter((k) => (v as any)[k] !== undefined)
      .sort()
      .map((k) => `${JSON.stringify(k)}:${canonicalJson((v as any)[k])}`)
      .join(',')}}`;
  return JSON.stringify(v);
}

/** What the build depends on: the recipe minus when it was resolved. */
export function recipeHash(r: Recipe): string {
  const { resolvedAt: _ignored, ...rest } = r;
  return createHash('sha256').update(canonicalJson(rest)).digest('hex').slice(0, 16);
}
