/**
 * The whole sequence for one song, for the command line and for the app's job runner alike:
 * resolve → repair → validate → build, and the files written only at the very end (atomically),
 * so a failed run leaves no half song in data/songs/.
 */
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { trackIdFor } from '../audio';
import { buildSong, type BuildOptions } from './build';
import { validateRecipe, type Recipe } from './recipe';
import { repairSong } from './repair';
import type { Report } from './report';
import { resolveSong, type RefreshPart, type ResolveOptions } from './resolve';
import { toolVersions } from './tools';

export const SONGS = resolve('data/songs');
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

export function readReport(id: string): Report | null {
  return existsSync(reportFile(id)) ? (JSON.parse(readFileSync(reportFile(id), 'utf8')) as Report) : null;
}

/** Recipe then report, each atomically (the report last: a report always has its recipe). */
export function writeSong(recipe: Recipe, report: Report, dir = SONGS_OUT) {
  writeAtomic(join(dir, `${recipe.canonical.id}.recipe.json`), recipe);
  writeAtomic(join(dir, `${recipe.canonical.id}.report.json`), report);
}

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
 */
export async function requestSong(artist: string, title: string, opts: RequestOptions = {}, log: Log = () => {}, onStage?: OnStage): Promise<{ recipe: Recipe; report: Report }> {
  const id = trackIdFor(artist, title);
  const existing = existsSync(recipeFile(id)) ? readRecipe(id) : null;
  const parts: RefreshPart[] = ['reference', 'recording', 'chords', 'tab'];
  const refresh = (opts.refresh ?? []).includes('all') ? parts : ((opts.refresh ?? []) as RefreshPart[]);
  const recipe = await resolveSong(artist, title, { ...opts, existing, refresh, log, onStage });
  await repairSong(recipe, log, onStage);
  recipe.tools = await toolVersions(id);
  const v = validateRecipe(recipe);
  if (!v.ok) throw new Error(`resolve made an invalid recipe:\n  ${v.errors.join('\n  ')}`);
  const report = await buildSong(recipe, log, { onStage });
  if (!opts.dryRun) writeSong(recipe, report);
  return { recipe, report };
}

/**
 * Build an existing recipe again (no search, no repair). Writes nothing: returns the committed
 * report (if any) beside the new one, and the caller decides (`writeSong`).
 */
export async function rebuildSong(id: string, log: Log = () => {}, onStage?: OnStage): Promise<{ recipe: Recipe; previous: Report | null; report: Report }> {
  const recipe = readRecipe(id);
  const report = await buildSong(recipe, log, { onStage });
  return { recipe, previous: readReport(id), report };
}
