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
export const PIPELINE = 1;

export type ShiftSource = 'sheet' | 'scan' | 'requester';

export interface ReferenceSource {
  source: 'songsterr' | 'youtube' | 'musicbrainz';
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
  /** Why findSource would skip it ("short", "reject:remix"), or absent. */
  rejected?: string;
  chosen: boolean;
}

export interface RecipeRecording {
  url: string;
  title: string;
  uploader: string;
  durationSec: number;
  sha256: string;
  chosenBecause: string;
  candidatesConsidered: RecordingCandidate[];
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
  /** Which stems the note aligner reads: the 4-stem htdemucs split (as the app does when it exists) or none. */
  alignerStems: 'htdemucs' | 'none';
  url: string;
  chosenBecause: string;
}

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
}

export interface Recipe {
  pipeline: number;
  requested: { artist: string; title: string };
  canonical: { artist: string; title: string; id: string };
  reference: { durationSec: number | null; bpm: number | null; sources: ReferenceSource[] };
  recording: RecipeRecording | null;
  chords: RecipeChords | null;
  tab: RecipeTab | null;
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
            source: { enum: ['songsterr', 'youtube', 'musicbrainz'] },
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
      obj({
        url: str,
        title: str,
        uploader: str,
        durationSec: num,
        sha256: { type: 'string', pattern: '^[0-9a-f]{64}$' },
        chosenBecause: str,
        candidatesConsidered: {
          type: 'array',
          items: obj({ title: str, uploader: str, url: str, durationSec: nullable(num), score: num, rejected: str, chosen: { type: 'boolean' } }, ['title', 'uploader', 'url', 'durationSec', 'score', 'chosen']),
        },
      }),
    ),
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
      }),
    ),
    tab: nullable(
      obj(
        {
          source: { enum: ['songsterr', 'flat'] },
          id: str,
          revision: str,
          partIndex: { type: 'integer', minimum: 0 },
          partName: str,
          melody: { enum: ['instrument', 'voice'] },
          tempoScale: { type: 'number', exclusiveMinimum: 0 },
          alignerStems: { enum: ['htdemucs', 'none'] },
          url: str,
          chosenBecause: str,
        },
        ['source', 'id', 'partIndex', 'partName', 'melody', 'tempoScale', 'alignerStems', 'url', 'chosenBecause'],
      ),
    ),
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
    }),
    requesterLinks: obj({ chords: str, tab: str, audio: str }, []),
    resolvedAt: str,
  }),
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
