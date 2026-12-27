/**
 * Taking a song out of your songs: its recipe and report from data/songs, and everything the cache
 * holds for it (recording, every split, mixes, probes, alignments). Only when nothing is working on
 * it (the route checks).
 */
import { readdirSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { CACHE, STEM_FOLDERS } from '../audio';
import { SONGS } from '../pipeline/song';

export function removeSong(id: string, roots: { cache?: string; songs?: string } = {}) {
  if (!/^[a-z0-9-]{1,100}$/.test(id)) throw new Error('not a song id');
  const cache = roots.cache ?? CACHE;
  const songs = roots.songs ?? SONGS;
  // The report first: a recipe without a report is still a song (unbuilt); a report alone is nothing.
  rmSync(join(songs, `${id}.report.json`), { force: true });
  rmSync(join(songs, `${id}.recipe.json`), { force: true });
  for (const f of [['audio', `${id}.m4a`], ['audio', `${id}.json`]]) rmSync(join(cache, ...f), { force: true });
  for (const d of [...STEM_FOLDERS.map((s) => ['stems', s, id]), ['mix', id], ['pipeline', id]]) rmSync(join(cache, ...d), { recursive: true, force: true });
  try {
    for (const f of readdirSync(join(cache, 'sync'))) if (f.startsWith(`${id}-chords-`) || f.startsWith(`${id}-notes-`)) rmSync(join(cache, 'sync', f), { force: true });
  } catch {
    /* no sync folder */
  }
}
