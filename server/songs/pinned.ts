/**
 * What a page plays and follows for a catalog song: exactly what the build measured.
 *
 * The aligner request is made from the recipe (the pinned sheet at its sounding shift, the beat
 * grid repair, the harmonic stems; the pinned tab part at its tempo scale on the 4-stem split), so
 * it is the build's request and hits the build's own cache entry. If that entry isn't in the cache
 * (a fresh clone, a cleared cache), nothing is aligned here: the caller queues a build job.
 *
 * The requests are the build's own (`chordsRequestFor` / `tabRequestFor`), looked up with
 * `syncCached` (the aligner's cache, never the aligner): a page never waits minutes.
 */
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import type { ChordSync, NoteSync } from '../../src/lib/track';
import { appAlignerStems, CACHE, fileSha256, stemStatus, syncCached, trackInfo, type TrackInfo } from '../audio';
import { chordsRequestFor, loadScore, tabRequestFor } from '../pipeline/build';
import { placeOnGrid, type GridSync } from '../pipeline/gridPlace';
import type { Recipe } from '../pipeline/recipe';

const AUDIO = join(CACHE, 'audio');
const STEMS6 = join(CACHE, 'stems', 'htdemucs_6s');

/** The recipe's recording is the track in the cache (the same file, or the same link). */
export async function pinnedTrackReady(recipe: Recipe): Promise<TrackInfo | null> {
  const rec = recipe.recording;
  const t = trackInfo(recipe.canonical.id);
  if (!rec || !t) return null;
  if (t.source.url === rec.url) return t;
  return (await fileSha256(join(AUDIO, `${recipe.canonical.id}.m4a`))) === rec.sha256 ? t : null;
}

export type Prepared<T> = { ok: true; sync: T } | { ok: false; missing: string };

/** The gated chords alignment from the cache, or what is missing for it. Never runs the aligner. */
export async function gatedChords(recipe: Recipe): Promise<Prepared<ChordSync>> {
  const id = recipe.canonical.id;
  let harmonic: string | null = null;
  if (recipe.chords!.chroma === 'harmonic') {
    if (stemStatus(id).state !== 'ready') return { ok: false, missing: 'the parts split' };
    harmonic = join(STEMS6, id, 'harmonic.flac');
    if (!existsSync(harmonic)) return { ok: false, missing: 'the harmonic stems' };
  }
  const s = await syncCached<ChordSync>(await chordsRequestFor(recipe, harmonic), {});
  return s ? { ok: true, sync: s } : { ok: false, missing: 'the chords alignment' };
}

export async function gatedTab(recipe: Recipe): Promise<Prepared<NoteSync>> {
  const id = recipe.canonical.id;
  const stems = recipe.tab!.alignerStems === 'htdemucs' ? appAlignerStems(id) : {};
  if (recipe.tab!.alignerStems === 'htdemucs' && Object.keys(stems).length < 3) return { ok: false, missing: 'the aligner’s stems' };
  const s = await syncCached<NoteSync>(await tabRequestFor(recipe), stems);
  return s ? { ok: true, sync: s } : { ok: false, missing: 'the tab alignment' };
}

/**
 * Another part of the tab, on the pinned part's grid (one bar grid per tab: a part is never aligned
 * on its own). Pure once the pinned alignment is known: its notes at their notated beats.
 */
export async function partOnGrid(recipe: Recipe, pinned: NoteSync, part: number): Promise<{ ok: true; sync: GridSync } | { ok: false; why: string }> {
  const { score } = await loadScore(recipe, part);
  try {
    return { ok: true, sync: placeOnGrid(score, pinned.bars, pinned.secondsPerBeat) };
  } catch {
    return { ok: false, why: 'this part doesn’t match the tab’s bars' };
  }
}
