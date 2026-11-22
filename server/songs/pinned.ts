/**
 * What a page plays and follows for a catalog song: exactly what the build measured.
 *
 * The aligner request is made from the recipe (the pinned sheet at its sounding shift, the beat
 * grid repair, the harmonic stems; the pinned tab part at its tempo scale on the 4-stem split), so
 * it is the build's request and hits the build's own cache entry. If that entry isn't in the cache
 * (a fresh clone, a cleared cache), nothing is aligned here: the caller queues a build job.
 *
 * The requests are the build's own (`chordsRequestFor` / `tabRequestFor`). `cachedSync` looks the
 * answer up by syncWithStems' cache key without running the aligner: a page never waits minutes.
 */
import { createHash } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { ChordSync, NoteSync } from '../../src/lib/track';
import { appAlignerStems, CACHE, contentKeyOf, envKey, fileSha256, stemStatus, trackInfo, type AlignerStems, type TrackInfo } from '../audio';
import { chordsRequestFor, tabRequestFor } from '../pipeline/build';
import type { Recipe } from '../pipeline/recipe';

const AUDIO = join(CACHE, 'audio');
const SYNC = join(CACHE, 'sync');
const STEMS6 = join(CACHE, 'stems', 'htdemucs_6s');

/** syncWithStems' cache file for this request, if the aligner has already answered it. */
export async function cachedSync<T>(body: Record<string, unknown>, stems: AlignerStems): Promise<T | null> {
  const id = String(body.track);
  const req = { ...body, track: id, audio: join(AUDIO, `${id}.m4a`), ...stems };
  const k = await contentKeyOf(req);
  const h = createHash('sha1').update(JSON.stringify(k));
  for (const x of envKey('sync.py')) h.update(x);
  const file = join(SYNC, `${id}-${body.kind}-${h.digest('hex').slice(0, 16)}.json`);
  return existsSync(file) ? (JSON.parse(readFileSync(file, 'utf8')) as T) : null;
}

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
  const s = await cachedSync<ChordSync>(await chordsRequestFor(recipe, harmonic), {});
  return s ? { ok: true, sync: s } : { ok: false, missing: 'the chords alignment' };
}

export async function gatedTab(recipe: Recipe, part?: number): Promise<Prepared<NoteSync>> {
  const id = recipe.canonical.id;
  const stems = recipe.tab!.alignerStems === 'htdemucs' ? appAlignerStems(id) : {};
  if (recipe.tab!.alignerStems === 'htdemucs' && Object.keys(stems).length < 3) return { ok: false, missing: 'the aligner’s stems' };
  const s = await cachedSync<NoteSync>(await tabRequestFor(recipe, part), stems);
  return s ? { ok: true, sync: s } : { ok: false, missing: 'the tab alignment' };
}
