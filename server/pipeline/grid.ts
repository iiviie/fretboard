/**
 * One bar grid per tab: the pinned part's alignment places every bar, and every other part of the
 * same transcription is placed on that grid (its notes at their notated beats, linear within each
 * bar), never aligned on its own. Grid-placed notes are not snapped to attacks.
 */
import type { NoteSync } from '../../src/lib/track';
import { appAlignerStems, ensureStems, syncCached, syncWithStems } from '../audio';
import { loadScore, tabRequestFor } from './build';
import { placeOnGrid, type GridSync } from './gridPlace';
import type { Recipe } from './recipe';

export { placeOnGrid, timeAtBeat, type GridSync } from './gridPlace';

/**
 * Any part of a recipe's tab on the pinned part's grid: the same shape a page gets for the pinned
 * part (NoteSync), with `placement: 'grid'`. Uses the cached pinned alignment (computing it, and
 * the 4-stem split it needs, only if it isn't cached). The pinned part itself comes back as the
 * aligner placed it.
 */
export async function placePartOnGrid(recipe: Recipe, partIndex: number): Promise<NoteSync | GridSync> {
  if (!recipe.tab) throw new Error(`${recipe.canonical.id} has no tab`);
  const id = recipe.canonical.id;
  const body = await tabRequestFor(recipe);
  let pinned = await syncCached<NoteSync>(body, appAlignerStems(id));
  if (!pinned) {
    await ensureStems(id);
    pinned = (await syncWithStems<NoteSync>(body, appAlignerStems(id))).result;
  }
  if (partIndex === recipe.tab.partIndex) return pinned;
  const [{ score }, { score: grid }] = await Promise.all([loadScore(recipe, partIndex), loadScore(recipe)]);
  return placeOnGrid(score, pinned.bars, pinned.secondsPerBeat, grid.measures);
}
