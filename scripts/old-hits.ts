/**
 * Makes the old hits' files (src/lib/oldHits.ts; docs/song-pipeline.md, "Old hits") from McGill University's Billboard set:
 *
 *   npx vite-node -c scripts/song.config.ts scripts/old-hits.ts <McGill-Billboard folder> <billboard-2.0-index.csv>
 *
 * Both are at https://ddmal.ca/research/The_McGill_Billboard_Project_(Chord_Analysis_Dataset)/ (CC0). Which of LRCLIB's versions goes with each song is
 * read from data/old-hits-words.json, as scripts/old-hits-words.ts writes it: numbers only. The same in, the same files out. Nothing is asked of anybody.
 */
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { readAnnotation } from '../server/oldHits/annotation';
import { buildHit } from '../server/oldHits/build';
import { readIndex, sameSong, type IndexRow } from '../server/oldHits/names';
import { trackIdFor } from '../server/trackId';
import type { EarWords } from '../src/lib/ear';
import type { HitRow } from '../src/lib/oldHits';
import { wordsOf } from '../src/lib/spelling';

const [folder, indexFile] = process.argv.slice(2).filter((a) => !a.startsWith('-'));
if (!folder || !indexFile) throw new Error('say where the annotations and their index are');
const OUT = resolve(import.meta.dirname, '../public/old-hits');

const names = readIndex(readFileSync(indexFile, 'utf8'));
const songs = new Map<string, { row: IndexRow; text: string; entries: number }>();
for (const d of readdirSync(folder).filter((d) => /^\d+$/.test(d)).sort()) {
  const row = names.get(String(Number(d)));
  if (!row) throw new Error(`entry ${d} has no name`);
  const key = sameSong(row);
  const had = songs.get(key);
  // (Entries of one song are the same annotation, but for Unchained Melody: the first is kept.)
  if (had) had.entries++;
  else songs.set(key, { row, text: readFileSync(join(folder, d, 'salami_chords.txt'), 'utf8'), entries: 1 });
}

const wordsFile = resolve(import.meta.dirname, '../data/old-hits-words.json');
const words: Record<string, EarWords> = existsSync(wordsFile) ? JSON.parse(readFileSync(wordsFile, 'utf8')) : {};
rmSync(OUT, { recursive: true, force: true });
mkdirSync(OUT, { recursive: true });
const rows: HitRow[] = [];
const sum = { songs: 0, entries: 0, capo: 0, words: 0, bars: 0, seconds: 0, plainer: 0, held: 0, cut: 0, rung: 0, pauses: 0, uneven: 0 };
for (const { row, text, entries } of songs.values()) {
  const a = readAnnotation(text);
  const { hit, odd, renamed } = buildHit(a, { title: row.title, artist: row.artist, year: row.year });
  const id = trackIdFor(row.artist, row.title);
  if (rows.some((r) => r[0] === id)) throw new Error(`two songs are called ${id}`);
  hit.words = words[id] ?? null;
  writeFileSync(join(OUT, `${id}.json`), JSON.stringify(hit));
  // What the annotators call it, where that is another name.
  const known = new Set(wordsOf(`${row.title} ${row.artist}`));
  const also = [...new Set(wordsOf(`${a.title} ${a.artist}`.replace(/&/g, ' ')))].filter((w) => !known.has(w) && w !== 'and' && w !== 'the');
  rows.push([id, row.title, row.artist, row.year, ...(also.length ? [also.join(' ')] : [])] as HitRow);
  sum.songs++;
  sum.entries += entries;
  sum.capo += hit.capo ? 1 : 0;
  sum.words += hit.words ? 1 : 0;
  sum.bars += hit.lines.reduce((n, l) => n + l[2].split('|').length, 0);
  for (const r of renamed.values()) (sum.seconds += r.seconds), (sum.plainer += r.less ? r.seconds : 0);
  for (const k of ['held', 'cut', 'rung', 'pauses', 'uneven'] as const) sum[k] += odd[k];
}
rows.sort((a, b) => (a[0] < b[0] ? -1 : 1));
writeFileSync(join(OUT, 'index.json'), `[\n${rows.map((r) => JSON.stringify(r)).join(',\n')}\n]\n`);
console.log({ ...sum, seconds: Math.round(sum.seconds), plainer: `${((100 * sum.plainer) / sum.seconds).toFixed(1)}%` });
