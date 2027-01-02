/**
 * Makes the old hits' files (src/lib/oldHits.ts; docs/song-pipeline.md, "Old hits") from three collections:
 *
 *   npx vite-node -c scripts/song.config.ts scripts/old-hits.ts <McGill-Billboard folder> <billboard-2.0-index.csv> <rock_corpus_v2-1 folder> <rs200.txt> <folder of the anthology's .xml files>
 *
 * - McGill's Billboard set: https://ddmal.ca/research/The_McGill_Billboard_Project_(Chord_Analysis_Dataset)/ (CC0)
 * - the Rock Corpus, version 2.1, and its list of songs: http://rockcorpus.midside.com/ (CC BY 4.0)
 * - the Public Domain Song Anthology's MusicXML files: https://doi.org/10.18130/V3/C4RD06 (CC0)
 *
 * Which of LRCLIB's versions goes with each song is read from data/old-hits-words.json, data/rock-words.json, data/more-words.json and data/loose-words.json, as
 * scripts/old-hits-words.ts, scripts/rock-words.ts and scripts/more-words.ts write them: numbers only. What is wrong in the sources is put right by data/rock-corrections.json and data/sheet-words.json. The same in, the same files out. Nothing is asked of anybody.
 */
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { readAnnotation, type Annotation } from '../server/oldHits/annotation';
import { makersOf, readSheet, titleCase } from '../server/oldHits/anthology';
import { readTune } from '../server/oldHits/tune';
import { putRight, smallIn, type Right } from '../server/oldHits/sheetWords';
import { buildHit } from '../server/oldHits/build';
import { readIndex, sameArtist, sameSong, type IndexRow } from '../server/oldHits/names';
import { trackIdFor } from '../server/trackId';
import type { EarWords } from '../src/lib/ear';
import type { HitRow, OldHit } from '../src/lib/oldHits';
import { wordsOf } from '../src/lib/spelling';
import type { Tune } from '../src/lib/tune';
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
/** Each collection's words are its own: they were held against that one's times, and say nothing of another's. (A lead sheet has its own, in its file.) */
const words: Record<'mcgill' | 'rock', Record<string, EarWords>> = { mcgill: read('old-hits-words'), rock: read('rock-words') };
/** …and what was found for the songs these leave without (scripts/more-words.ts). */
const further = JSON.parse(readFileSync(resolve(import.meta.dirname, '../data/more-words.json'), 'utf8')) as Record<string, EarWords>;
const loose = JSON.parse(readFileSync(resolve(import.meta.dirname, '../data/loose-words.json'), 'utf8')) as Record<string, NonNullable<OldHit['loose']> | 'played'>;
rmSync(OUT, { recursive: true, force: true });
mkdirSync(join(OUT, 'tune'), { recursive: true });
const rows: HitRow[] = [];
const count = () => ({ songs: 0, entries: 0, capo: 0, words: 0, loose: 0, played: 0, bars: 0, seconds: 0, plainer: 0, held: 0, cut: 0, rung: 0, pauses: 0, uneven: 0 });
const sums = { mcgill: count(), rock: count(), sheet: count() };
function write(a: Annotation, of: { title: string; artist: string; year: number | null; from?: OldHit['from'] }, also: string[], entries = 1, sung: OldHit['sung'] = [], tune: Tune | null = null) {
  const sum = sums[of.from ?? 'mcgill'];
  const { hit, odd, renamed } = buildHit(a, of);
  const id = trackIdFor(of.artist, of.title);
  if (rows.some((r) => r[0] === id)) throw new Error(`two songs are called ${id}`);
  hit.words = of.from === 'sheet' ? null : (words[of.from ?? 'mcgill'][id] ?? further[id] ?? null);
  const other = of.from === 'sheet' || hit.words ? undefined : loose[id];
  if (other === 'played') hit.played = true;
  else if (other) hit.loose = other;
  if (sung.length) hit.sung = sung;
  if (tune) {
    hit.tune = true;
    writeFileSync(join(OUT, 'tune', `${id}.json`), JSON.stringify(tune));
  }
  writeFileSync(join(OUT, `${id}.json`), JSON.stringify(hit));
  const known = new Set(wordsOf(`${of.title} ${of.artist}`));
  const more = [...new Set(also.flatMap((x) => wordsOf(x.replace(/&/g, ' '))))].filter((w) => !known.has(w) && w !== 'and' && w !== 'the');
  rows.push([id, of.title, of.artist, of.year, ...(more.length ? [more.join(' ')] : [])] as HitRow);
  sum.songs++;
  sum.entries += entries;
  sum.capo += hit.capo ? 1 : 0;
  sum.words += hit.words || hit.sung ? 1 : 0;
  sum.loose += hit.loose ? 1 : 0;
  sum.played += hit.played ? 1 : 0;
  sum.bars += hit.lines.reduce((n, l) => n + l[2].split('|').length, 0);
  for (const r of renamed.values()) (sum.seconds += r.seconds), (sum.plainer += r.less ? r.seconds : 0);
  for (const k of ['held', 'cut', 'rung', 'pauses', 'uneven'] as const) sum[k] += odd[k];
}

// (What the annotators call it, where that is another name.)
for (const { row, text, entries } of songs.values()) {
  const a = readAnnotation(text);
  write(a, { title: row.title, artist: row.artist, year: row.year }, [a.title, a.artist], entries);
}

/** The same title by the same artist: then it is the song that is here already, and McGill's stays. */
const titled = (s: string) => sameSong({ title: s, artist: '' });
const here = [...songs.values()].map(({ row }) => ({ title: titled(row.title), artist: row.artist }));
const twice: string[] = [];
const out: string[] = [];
for (const r of rockSongs(rockFolder, rockList)) {
  if (here.some((h) => h.title === titled(r.title) && sameArtist(h.artist, r.artist))) twice.push(r.title);
  else if (!r.song) out.push(`${r.title}: ${r.why}`);
  else write(r.song, { title: r.title, artist: r.artist, year: r.year, from: 'rock' }, [ALSO[r.title] ?? '']);
}

/**
 * The lead sheets' own words (data/sheet-words.json): the slips of the pen in them, and the songs whose words are left out, each with the reason. Every other song with words has them in
 * its file: the whole collection is given away under CC0, its songs chosen as being in the public domain. No other lyrics come into this repository.
 * `tune`: why its tune is left out too.
 */
const put: Record<string, { slips?: Record<string, Right>; out?: string; tune?: string }> = JSON.parse(readFileSync(resolve(import.meta.dirname, '../data/sheet-words.json'), 'utf8'));
const xml = readdirSync(sheets).filter((x) => x.endsWith('.xml')).sort().map((f) => readFileSync(join(sheets, f), 'utf8'));
const common = new Set(xml.flatMap((x) => smallIn(readSheet(x).sung)));
const silent: string[] = [];
const tuneless: string[] = [];
let tunes = 0;
for (const x of xml) {
  const a = readSheet(x, common);
  const title = titleCase(a.title);
  const own = put[title];
  delete put[title];
  a.sung = putRight(a.sung, own?.slips ?? {});
  if (own?.out) silent.push(title), (a.sung = []);
  const tune = own?.tune ? null : readTune(x, a);
  if (tune) tunes++;
  else tuneless.push(title);
  if (!a.phrases.some((p) => p.bars.some((b) => b.chords.some((c) => c !== 'N')))) out.push(`${title}: no chords`);
  else write(a, { title, artist: makersOf(a.by), year: null, from: 'sheet' }, [ALSO[title] ?? ''], 1, a.sung, tune);
}
if (Object.keys(put).length) throw new Error(`words of no song: ${Object.keys(put).join(', ')}`);

rows.sort((a, b) => (a[0] < b[0] ? -1 : 1));
writeFileSync(join(OUT, 'index.json'), `[\n${rows.map((r) => JSON.stringify(r)).join(',\n')}\n]\n`);
writeFileSync(
  join(OUT, 'LICENCES.txt'),
  `Where the chords in this folder are from. A file says so in "from".

(none)  The McGill Billboard set 2.0, McGill University. CC0.
        https://ddmal.ca/research/The_McGill_Billboard_Project_(Chord_Analysis_Dataset)/
rock    The Rock Corpus 2.1, Trevor de Clercq and David Temperley. CC BY 4.0, https://creativecommons.org/licenses/by/4.0/
        http://rockcorpus.midside.com/  Changed: Roman numerals are chord names, each beat has one chord, parts have plainer names, three songs are moved down a half step, to where the record sounds.
sheet   The Public Domain Song Anthology, David Berger and Chuck Israels. CC0 1.0. (The tunes in tune/ are its too; the frets are a program's.)
        https://doi.org/10.18130/V3/C4RD06
`,
);
for (const [name, sum] of Object.entries(sums)) console.log(name, { ...sum, seconds: Math.round(sum.seconds), plainer: `${((100 * sum.plainer) / sum.seconds).toFixed(1)}%` });
console.log(`in McGill's too, left to it: ${twice.length} (${twice.join(', ')})`);
console.log(`without their words: ${silent.join(', ')}`);
console.log(`tunes: ${tunes}; without: ${tuneless.join(', ')}`);
console.log(`left out: ${out.join('; ') || 'none'}`);
