/**
 * Makes the old hits' files (src/lib/oldHits.ts; docs/song-pipeline.md, "Old hits") from three collections:
 *
 *   npx vite-node -c scripts/song.config.ts scripts/old-hits.ts <McGill-Billboard folder> <billboard-2.0-index.csv> <rock_corpus_v2-1 folder> <rs200.txt> <folder of the anthology's .xml files>
 *
 * - McGill's Billboard set: https://ddmal.ca/research/The_McGill_Billboard_Project_(Chord_Analysis_Dataset)/ (CC0)
 * - the Rock Corpus, version 2.1, and its list of songs: http://rockcorpus.midside.com/ (CC BY 4.0)
 * - the Public Domain Song Anthology's MusicXML files: https://doi.org/10.18130/V3/C4RD06 (CC0)
 *
 * Which of LRCLIB's versions goes with each song is read from data/old-hits-words.json and data/rock-words.json, as scripts/old-hits-words.ts and
 * scripts/rock-words.ts write them: numbers only. The same in, the same files out. Nothing is asked of anybody.
 */
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { readAnnotation, type Annotation } from '../server/oldHits/annotation';
import { makersOf, readSheet, titleCase } from '../server/oldHits/anthology';
import { buildHit } from '../server/oldHits/build';
import { readIndex, sameSong, type IndexRow } from '../server/oldHits/names';
import { trackIdFor } from '../server/trackId';
import type { EarWords } from '../src/lib/ear';
import type { HitRow, OldHit } from '../src/lib/oldHits';
import { wordsOf } from '../src/lib/spelling';
import { rockSongs } from './rock-set';

const [folder, indexFile, rockFolder, rockList, sheets] = process.argv.slice(2).filter((a) => !a.startsWith('-'));
if (!sheets) throw new Error('say where the three collections are');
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

/** Other names a song goes by, which its own doesn't have in it. */
const ALSO: Record<string, string> = {
  Satisfaction: "I Can't Get No",
  'Londonderry Air': 'Danny Boy',
  'Cradle Song (Wiegenlied)': "Brahms' Lullaby",
};
const read = (name: string): Record<string, EarWords> => {
  const file = resolve(import.meta.dirname, `../data/${name}.json`);
  return existsSync(file) ? JSON.parse(readFileSync(file, 'utf8')) : {};
};
const words = { ...read('rock-words'), ...read('old-hits-words') };
rmSync(OUT, { recursive: true, force: true });
mkdirSync(OUT, { recursive: true });
const rows: HitRow[] = [];
const count = () => ({ songs: 0, entries: 0, capo: 0, words: 0, bars: 0, seconds: 0, plainer: 0, held: 0, cut: 0, rung: 0, pauses: 0, uneven: 0 });
const sums = { mcgill: count(), rock: count(), sheet: count() };
function write(a: Annotation, of: { title: string; artist: string; year: number | null; from?: OldHit['from'] }, also: string[], entries = 1) {
  const sum = sums[of.from ?? 'mcgill'];
  const { hit, odd, renamed } = buildHit(a, of);
  const id = trackIdFor(of.artist, of.title);
  if (rows.some((r) => r[0] === id)) throw new Error(`two songs are called ${id}`);
  // (A lead sheet has no times of anybody's singing.)
  hit.words = of.from === 'sheet' ? null : (words[id] ?? null);
  writeFileSync(join(OUT, `${id}.json`), JSON.stringify(hit));
  const known = new Set(wordsOf(`${of.title} ${of.artist}`));
  const more = [...new Set(also.flatMap((x) => wordsOf(x.replace(/&/g, ' '))))].filter((w) => !known.has(w) && w !== 'and' && w !== 'the');
  rows.push([id, of.title, of.artist, of.year, ...(more.length ? [more.join(' ')] : [])] as HitRow);
  sum.songs++;
  sum.entries += entries;
  sum.capo += hit.capo ? 1 : 0;
  sum.words += hit.words ? 1 : 0;
  sum.bars += hit.lines.reduce((n, l) => n + l[2].split('|').length, 0);
  for (const r of renamed.values()) (sum.seconds += r.seconds), (sum.plainer += r.less ? r.seconds : 0);
  for (const k of ['held', 'cut', 'rung', 'pauses', 'uneven'] as const) sum[k] += odd[k];
}

// (What the annotators call it, where that is another name.)
for (const { row, text, entries } of songs.values()) {
  const a = readAnnotation(text);
  write(a, { title: row.title, artist: row.artist, year: row.year }, [a.title, a.artist], entries);
}

/** The same title, and a word of the artist's name: then it is the song that is here already, and McGill's stays. */
const titled = (s: string) => sameSong({ title: s, artist: '' });
const here = [...songs.values()].map(({ row }) => ({ title: titled(row.title), artist: wordsOf(row.artist) }));
const twice: string[] = [];
const out: string[] = [];
for (const r of rockSongs(rockFolder, rockList)) {
  const by = wordsOf(r.artist).filter((w) => w.length > 2 && w !== 'the' && w !== 'and');
  if (here.some((h) => h.title === titled(r.title) && (r.artist === 'U2' ? h.artist.includes('u2') : by.some((w) => h.artist.includes(w))))) twice.push(r.title);
  else if (!r.song) out.push(`${r.title}: ${r.why}`);
  else write(r.song, { title: r.title, artist: r.artist, year: r.year, from: 'rock' }, [ALSO[r.title] ?? '']);
}

for (const f of readdirSync(sheets).filter((x) => x.endsWith('.xml')).sort()) {
  const a = readSheet(readFileSync(join(sheets, f), 'utf8'));
  const title = titleCase(a.title);
  if (!a.phrases.some((p) => p.bars.some((b) => b.chords.some((c) => c !== 'N')))) out.push(`${title}: no chords`);
  else write(a, { title, artist: makersOf(a.by), year: null, from: 'sheet' }, [ALSO[title] ?? '']);
}

rows.sort((a, b) => (a[0] < b[0] ? -1 : 1));
writeFileSync(join(OUT, 'index.json'), `[\n${rows.map((r) => JSON.stringify(r)).join(',\n')}\n]\n`);
writeFileSync(
  join(OUT, 'LICENCES.txt'),
  `Where the chords in this folder are from. A file says so in "from".

(none)  The McGill Billboard set 2.0, McGill University. CC0.
        https://ddmal.ca/research/The_McGill_Billboard_Project_(Chord_Analysis_Dataset)/
rock    The Rock Corpus 2.1, Trevor de Clercq and David Temperley. CC BY 4.0, https://creativecommons.org/licenses/by/4.0/
        http://rockcorpus.midside.com/  Changed: Roman numerals are chord names, each beat has one chord, parts have plainer names.
sheet   The Public Domain Song Anthology, David Berger and Chuck Israels. CC0 1.0.
        https://doi.org/10.18130/V3/C4RD06
`,
);
for (const [name, sum] of Object.entries(sums)) console.log(name, { ...sum, seconds: Math.round(sum.seconds), plainer: `${((100 * sum.plainer) / sum.seconds).toFixed(1)}%` });
console.log(`in McGill's too, left to it: ${twice.length} (${twice.join(', ')})`);
console.log(`left out: ${out.join('; ') || 'none'}`);
