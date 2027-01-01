/**
 * Which of LRCLIB's words go with each old hit (server/oldHits/words.ts), for scripts/old-hits.ts:
 *
 *   npx vite-node -c scripts/song.config.ts scripts/old-hits-words.ts <McGill-Billboard folder> <billboard-2.0-index.csv> <a folder outside the repo>
 *
 * LRCLIB is asked for the songs the folder has no answer for yet, one at a time with a pause, and its answers stay there: they are lyrics, and no lyrics go into the
 * repo. Written is data/old-hits-words.json: numbers only.
 */
import { existsSync, readdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { readAnnotation } from '../server/oldHits/annotation';
import { readIndex, sameSong } from '../server/oldHits/names';
import { placeWords, type Version } from '../server/oldHits/words';
import { trackIdFor } from '../server/trackId';
import type { EarWords } from '../src/lib/ear';

const [folder, indexFile, cache] = process.argv.slice(2).filter((a) => !a.startsWith('-'));
if (!cache) throw new Error('say where the annotations, their index and the kept answers are');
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
const plain = (s: string) => s.replace(/\([^)]*\)|"/g, '').replace(/\s+/g, ' ').trim();

const names = readIndex(readFileSync(indexFile, 'utf8'));
const seen = new Set<string>();
const words: Record<string, EarWords> = {};
const why: Record<string, number> = {};
for (const d of readdirSync(folder).filter((d) => /^\d+$/.test(d)).sort()) {
  const row = names.get(String(Number(d)))!;
  if (seen.has(sameSong(row))) continue;
  seen.add(sameSong(row));
  const a = readAnnotation(readFileSync(join(folder, d, 'salami_chords.txt'), 'utf8'));
  const file = join(cache, `${row.id}.json`);
  if (!existsSync(file)) {
    const [title, artist] = [plain(row.title) || row.title, plain(row.artist)];
    const first = artist.split(/ & | and /)[0];
    const long = (v: Version) => !!v.syncedLyrics && Math.abs((v.duration ?? 0) - a.seconds) <= 3;
    const got = new Map<number, Version>();
    const asked = new Set<string>();
    for (const q of [{ track_name: title, artist_name: artist }, { track_name: title, artist_name: first }, { q: `${first} ${title}` }] as Record<string, string>[]) {
      if ([...got.values()].some(long) || asked.has(JSON.stringify(q))) continue;
      asked.add(JSON.stringify(q));
      for (const v of await ask(q)) got.set(v.id, v);
    }
    writeFileSync(`${file}.part`, JSON.stringify([...got.values()]));
    renameSync(`${file}.part`, file);
  }
  const is = placeWords(a, a.seconds, JSON.parse(readFileSync(file, 'utf8')) as Version[]);
  why[is.why] = (why[is.why] ?? 0) + 1;
  if (is.words) words[trackIdFor(row.artist, row.title)] = is.words;
}
const lines = Object.keys(words).sort().map((id) => `${JSON.stringify(id)}: ${JSON.stringify(words[id])}`);
writeFileSync(resolve(import.meta.dirname, '../data/old-hits-words.json'), `{\n${lines.join(',\n')}\n}\n`);
console.log({ songs: seen.size, ...why });
