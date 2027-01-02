/**
 * Which of LRCLIB's words go with each song of the Rock Corpus (placeByNotes, server/oldHits/words.ts), for scripts/old-hits.ts:
 *
 *   npx vite-node -c scripts/song.config.ts scripts/rock-words.ts <rock_corpus_v2-1> <rs200.txt> <a folder outside the repo>
 *
 * LRCLIB is asked one question at a time, with a pause, for the songs the folder has no answer for yet. Its answers stay there: no lyrics go into the repo.
 * Written is data/rock-words.json: numbers only.
 */
import { existsSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { placeByNotes, type Version } from '../server/oldHits/words';
import { trackIdFor } from '../server/trackId';
import type { EarWords } from '../src/lib/ear';
import { rockSongs } from './rock-set';

const [folder, list, cache] = process.argv.slice(2).filter((a) => !a.startsWith('-'));
if (!cache) throw new Error('say where the corpus, its list and the kept answers are');
const wait = (s: number) => new Promise((ok) => setTimeout(ok, s * 1000));
async function ask(q: Record<string, string>): Promise<Version[]> {
  for (let n = 1; ; n++) {
    try {
      const res = await fetch(`https://lrclib.net/api/search?${new URLSearchParams(q)}`, { headers: { 'user-agent': 'Fretboard/1.0', accept: 'application/json' }, signal: AbortSignal.timeout(60_000) });
      if (!res.ok) throw new Error(`LRCLIB answered ${res.status}`);
      const got = (await res.json()) as Version[];
      await wait(1.3);
      return got;
    } catch (e) {
      if (n === 4) throw e;
      await wait(20 * n);
    }
  }
}

const words: Record<string, EarWords> = {};
const why: Record<string, number> = {};
for (const { file, title, artist, song } of rockSongs(folder, list)) {
  if (!song?.notes) continue;
  const kept = join(cache, `${file}.json`);
  if (!existsSync(kept)) {
    const plain = title.replace(/\([^)]*\)/g, '').replace(/\s+/g, ' ').trim();
    const first = artist.split(' & ')[0];
    const got = new Map<number, Version>();
    for (const q of [{ track_name: plain, artist_name: artist }, { track_name: plain, artist_name: first }, { q: `${first} ${plain}` }] as Record<string, string>[]) {
      if ([...got.values()].filter((v) => v.syncedLyrics).length >= 8) break;
      for (const v of await ask(q)) got.set(v.id, v);
    }
    writeFileSync(`${kept}.part`, JSON.stringify([...got.values()]));
    renameSync(`${kept}.part`, kept);
  }
  const is = placeByNotes(song.notes, song.seconds, JSON.parse(readFileSync(kept, 'utf8')) as Version[]);
  why[is.why] = (why[is.why] ?? 0) + 1;
  if (is.words) words[trackIdFor(artist, title)] = is.words;
}
const lines = Object.keys(words).sort().map((id) => `${JSON.stringify(id)}: ${JSON.stringify(words[id])}`);
writeFileSync(resolve(import.meta.dirname, '../data/rock-words.json'), `{\n${lines.join(',\n')}\n}\n`);
console.log(why);
