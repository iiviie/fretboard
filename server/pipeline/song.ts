/**
 * The whole sequence for one song, for the command line and for the app's job runner alike:
 * resolve → repair → validate → build, and the files written only at the very end (atomically),
 * so a failed run leaves no half song in data/songs/.
 */
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { trackIdFor } from '../audio';
import { buildSong, type BuildOptions } from './build';
import { PIPELINE, validateRecipe, type Recipe } from './recipe';
import { hearSong, noRecordingWords } from './ear';
import { takenAsGiven } from './recording';
import { repairSong } from './repair';
import type { Report } from './report';
import { resolveSong, type RefreshPart, type ResolveOptions } from './resolve';
import { toolVersions } from './tools';

/** The catalog's recipes and reports (FRETBOARD_SONGS moves it: the evaluation set uses its own). */
export const SONGS = resolve(process.env.FRETBOARD_SONGS || 'data/songs');
/**
 * Where writeSong writes: data/songs, or a scratch run's own folder (FRETBOARD_SONGS_OUT), whose
 * result is promoted to data/songs only if the caller keeps it (server/pipeline/scratch.ts).
 * Existing recipes are always read from data/songs (their pins).
 */
export const SONGS_OUT = process.env.FRETBOARD_SONGS_OUT ? resolve(process.env.FRETBOARD_SONGS_OUT) : SONGS;
export const recipeFile = (id: string) => join(SONGS, `${id}.recipe.json`);
export const reportFile = (id: string) => join(SONGS, `${id}.report.json`);
type Log = (s: string) => void;
type OnStage = BuildOptions['onStage'];

/** Write a file whole or not at all: to a temporary name, then renamed over the old one. */
export function writeAtomic(file: string, value: unknown) {
  mkdirSync(join(file, '..'), { recursive: true });
  const tmp = `${file}.${process.pid}.tmp`;
  writeFileSync(tmp, JSON.stringify(value, null, 2) + '\n');
  renameSync(tmp, file);
}

/** A song's committed recipe, checked against the schema. */
export function readRecipe(id: string): Recipe {
  if (!existsSync(recipeFile(id))) throw new Error(`No recipe for ${id}: run resolve first (data/songs/${id}.recipe.json).`);
  const v = validateRecipe(JSON.parse(readFileSync(recipeFile(id), 'utf8')));
  if (!v.ok) throw new Error(`${id}.recipe.json is invalid:\n  ${v.errors.join('\n  ')}`);
  return v.recipe;
}

/**
 * A recipe written by an older pipeline version, read as this version: every field the pipeline
 * added since is optional, so a recipe of the same shape validates once its version is bumped.
 * Null when there is no recipe or it doesn't validate even so.
 */
export function migrateRecipe(id: string): { recipe: Recipe; from: number } | null {
  if (!existsSync(recipeFile(id))) return null;
  const raw = JSON.parse(readFileSync(recipeFile(id), 'utf8'));
  if (typeof raw?.pipeline !== 'number') return null;
  const v = validateRecipe({ ...raw, pipeline: PIPELINE });
  return v.ok ? { recipe: v.recipe, from: raw.pipeline } : null;
}

/** The current recipe if valid at this pipeline version; an older one only through `older`. */
function existingRecipe(id: string): { current: Recipe | null; older: Recipe | null } {
  if (!existsSync(recipeFile(id))) return { current: null, older: null };
  const raw = JSON.parse(readFileSync(recipeFile(id), 'utf8'));
  if (raw?.pipeline === PIPELINE) return { current: readRecipe(id), older: null };
  return { current: null, older: migrateRecipe(id)?.recipe ?? null };
}

export function readReport(id: string): Report | null {
  return existsSync(reportFile(id)) ? (JSON.parse(readFileSync(reportFile(id), 'utf8')) as Report) : null;
}

/** Recipe then report, each atomically (the report last: a report always has its recipe). */
export function writeSong(recipe: Recipe, report: Report, dir = SONGS_OUT) {
  writeAtomic(join(dir, `${recipe.canonical.id}.recipe.json`), recipe);
  writeAtomic(join(dir, `${recipe.canonical.id}.report.json`), report);
}

/** Whether a request keeps the song's chord sheet through the repairs: it had one, and the chords aren't chosen again. */
export const keepsSheet = (existing: Recipe | null, refresh: RefreshPart[], resolved: Recipe) =>
  !!existing?.chords && !refresh.includes('chords') && resolved.chords?.url === existing.chords.url;

export interface RequestOptions extends Omit<ResolveOptions, 'existing' | 'log' | 'refresh' | 'onStage'> {
  /** Choose these again even though the song's recipe pins them ('all': everything). */
  refresh?: (RefreshPart | 'all')[];
  /** Don't write data/songs (the caller decides). */
  dryRun?: boolean;
}

/**
 * Request a song: resolve (keeping an existing recipe's pins unless refreshed), repair, validate,
 * build; then write recipe and report (unless dryRun). Nothing is written if any step fails.
 * `onStage(stage, line)`: progress, by stage (reference, recording, stems, chords, tab).
 *
 * `opts.ear`: with no sheet and no tab. Its chords are heard in the recording instead and kept beside the song
 * (./ear.ts earFile); without a recording or without chords there is no song, and it says why.
 */
export async function requestSong(artist: string, title: string, opts: RequestOptions = {}, log: Log = () => {}, onStage?: OnStage): Promise<{ recipe: Recipe; report: Report }> {
  const id = trackIdFor(artist, title);
  // A recipe from an older pipeline version is no existing choice: everything is resolved again,
  // keeping only the links the requester gave (not a local file: it is gone).
  const { current: existing, older } = existingRecipe(id);
  if (older) {
    const l = older.requesterLinks;
    opts = { ...opts, chords: opts.chords ?? l.chords, tab: opts.tab ?? l.tab, audio: opts.audio ?? (l.audio && /^https?:/i.test(l.audio) ? l.audio : undefined) };
  }
  const parts: RefreshPart[] = ['reference', 'recording', 'chords', 'tab'];
  const refresh = (opts.refresh ?? []).includes('all') ? parts : ((opts.refresh ?? []) as RefreshPart[]);
  const recipe = await resolveSong(artist, title, { ...opts, existing, refresh, log, onStage });
  if (opts.ear && !recipe.recording) {
    for (const c of recipe.recordingNone?.candidatesConsidered ?? []) log(`  "${c.title}" (${c.uploader}): ${c.decision ?? c.rejected ?? 'not tried'}`);
    throw new Error(noRecordingWords(recipe.recordingNone, !!opts.audio));
  }
  // The song's own chord sheet stays unless the chords are chosen again: a recording-only refresh
  // never swaps it for another version (Iss Tarah's 6168377 became 6186683 that way).
  await repairSong(recipe, log, onStage, { keepSheet: keepsSheet(existing, refresh, recipe) });
  recipe.tools = await toolVersions(id);
  const v = validateRecipe(recipe);
  if (!v.ok) throw new Error(`resolve made an invalid recipe:\n  ${v.errors.join('\n  ')}`);
  const report = await buildSong(recipe, log, { onStage, ...(opts.ear ? { only: ['reference', 'recording', 'stems'] } : {}) });
  if (opts.ear) {
    if (recipe.recording?.requesterFile) takenAsGiven(report);
    if (report.overall.recording === 'fail') throw new Error('the recording found doesn’t pass for this song · add a link to one or an audio file');
    await hearSong({ id, artist, title }, log, onStage);
  }
  if (!opts.dryRun) writeSong(recipe, report);
  return { recipe, report };
}

/**
 * Build an existing recipe again (no search, no repair). Writes nothing: returns the committed
 * report (if any) beside the new one, and the caller decides (`writeSong`).
 */
export async function rebuildSong(id: string, log: Log = () => {}, onStage?: OnStage): Promise<{ recipe: Recipe; previous: Report | null; report: Report; migratedFrom?: number }> {
  // A recipe from an older pipeline version is migrated when it has the same shape; otherwise the
  // song has to be requested again, said plainly.
  const { current, older } = existingRecipe(id);
  const recipe = current ?? older;
  if (!recipe) {
    if (!existsSync(recipeFile(id))) throw new Error(`No recipe for ${id}: request the song first.`);
    throw new Error(`${id}'s recipe is from an older version of the pipeline and can't be read by this one: request the song again.`);
  }
  const report = await buildSong(recipe, log, { onStage });
  return { recipe, previous: readReport(id), report, ...(older ? { migratedFrom: migrateRecipe(id)!.from } : {}) };
}
