/**
 * This machine's own chords by ear (src/lib/ear.ts), for its own server: `npm run runner -- ear … --here` puts them
 * in .cache/ear, and a song that was made by ear alone has them there too (server/pipeline/ear.ts). Online they are a stored play (worker/runner.ts).
 */
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { Ear } from '../../src/lib/ear';
import { CACHE } from '../audio';
import { earFile } from '../pipeline/ear';
import type { Recipe } from '../pipeline/recipe';

export const EAR_HERE = join(CACHE, 'ear');

/** A song's, heard on the recording its recipe pins; else null. */
export function earHere(recipe: Pick<Recipe, 'canonical' | 'recording'>): Ear | null {
  const file = earFile(recipe.canonical.id);
  if (!recipe.recording || !existsSync(file)) return null;
  try {
    const ear = JSON.parse(readFileSync(file, 'utf8')) as Ear;
    return ear.audio === `audio/${recipe.canonical.id}.${recipe.recording.sha256.slice(0, 16)}.m4a` ? ear : null;
  } catch {
    return null;
  }
}
