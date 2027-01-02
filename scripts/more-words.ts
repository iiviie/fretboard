/**
 * Words for the old hits that old-hits-words.ts and rock-words.ts leave without (server/oldHits/likely.ts, loose.ts; docs/song-pipeline.md, "More words"), for scripts/old-hits.ts:
 *
 *   npx vite-node -c scripts/song.config.ts scripts/more-words.ts <McGill-Billboard> <billboard-2.0-index.csv> <rock_corpus_v2-1> <rs200.txt> <McGill's kept answers> <the corpus's> <a third folder for more> [--ask]
 *
 * The first two folders of answers are those the other two scripts keep. With --ask LRCLIB is asked again for the songs without words, by name and length, one question at a time with a pause; the
 * answers stay outside the repo. Written are data/more-words.json (versions whose lines have a time) and data/loose-words.json (words without times, and songs nobody sings in): numbers only.
 * Printed is how often lines come to the wrong place in songs whose words are proved, each judged by what was learned from others.
 */
import { existsSync, readdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { readAnnotation, type Annotation } from '../server/oldHits/annotation';
import { again, ByNotes, ByParts, learnWeights, likely, pairs, steps, stretches, wordsAt, type Sung, type Weights } from '../server/oldHits/likely';
import { looseWords, linesOf, playedOnly, playedThere, shared, type Plain } from '../server/oldHits/loose';
import { readIndex, sameArtist, sameSong } from '../server/oldHits/names';
import { against, placeByNotes, placeWords } from '../server/oldHits/words';
import { parseLrc } from '../server/sources';
import { trackIdFor } from '../server/trackId';
import type { EarWords } from '../src/lib/ear';
import { rockSongs } from './rock-set';

const [folder, indexFile, rockFolder, rockList, kept, rockKept, moreKept] = process.argv.slice(2).filter((a) => !a.startsWith('-'));
if (!moreKept) throw new Error('say where the collections and the kept answers are');
/** A version is taken when it is so likely that nine of ten of its lines are right (McGill); when its lines are so sure of their places (the corpus). */
const LIKELY = 0.7;
const SURE = 0.95;
const FOLDS = 5;
/** Seen by eye in what came out. A version to take for the words without times: most of the others end with a word of thanks from a concert, or with talk from a rehearsal. Null: none, as all it has under this name are another song's. */
const RATHER: Record<string, number | null> = { 'freddy-fender-secret-love': null, 'stevie-wonder-higher-ground': 9424812, 'the-beatles-while-my-guitar-gently-weeps': 8181873 };
/** …and lines no version has in its place: here the first stands twice, once in the fifteen seconds before anybody sings. */
const LEAVE: Record<string, number[]> = { 'dinah-washington-unforgettable': [0] };

interface Version {
  v: Plain;
  lines: Sung[];
}
interface Song {
  id: string;
  title: string;
  artist: string;
  seconds: number;
  a: Annotation;
  notes: number[] | null;
  /** How long a version of the same recording may be, s. */
  long: [from: number, to: number];
  all: Plain[];
  versions: Version[];
  /** Its words by the plain rules, where they go: what the others are held against. */
  proved: { id: number; lines: Sung[]; shift: number } | null;
}
const mean = (a: number[]) => a.reduce((x, y) => x + y, 0) / Math.max(1, a.length);
const answers = (path: string): Plain[] => (existsSync(path) ? JSON.parse(readFileSync(path, 'utf8')) : []);

function song(of: Pick<Song, 'title' | 'artist' | 'a' | 'notes' | 'long'>, all: Plain[], words: EarWords | null): Song {
  const id = trackIdFor(of.artist, of.title);
  const seconds = of.a.seconds;
  const same = new Set<string>();
  const asLong = (v: Plain) => Number(!!v.duration && v.duration >= of.long[0] && v.duration <= of.long[1]);
  // (Of those with the same times the one that is as long as the song stands for them.)
  const versions = [...all]
    .sort((x, y) => asLong(y) - asLong(x) || x.id - y.id)
    .filter((v) => v.syncedLyrics && v.duration)
    // (As the page will read it: lasting as long as its song.)
    .map((v) => ({ v, lines: parseLrc(v.syncedLyrics!, Math.round(seconds)) }))
    .filter(({ v, lines }) => {
      const key = lines.map((l) => l.start.toFixed(1)).join();
      if (lines.length < 6 || (same.has(key) && v.id !== words?.id)) return false;
      same.add(key);
      return true;
    });
  const its = words && versions.find((x) => x.v.id === words.id);
  return { ...of, id, seconds, all, versions, proved: its ? { id: its.v.id, lines: its.lines, shift: words!.shift } : null };
}

const songs: Song[] = [];
const names = readIndex(readFileSync(indexFile, 'utf8'));
const seen = new Set<string>();
for (const d of readdirSync(folder).filter((d) => /^\d+$/.test(d)).sort()) {
  const row = names.get(String(Number(d)))!;
  if (seen.has(sameSong(row))) continue;
  seen.add(sameSong(row));
  const a = readAnnotation(readFileSync(join(folder, d, 'salami_chords.txt'), 'utf8'));
  const all = answers(join(kept, `${row.id}.json`));
  songs.push(song({ title: row.title, artist: row.artist, a, notes: null, long: [a.seconds - 3, a.seconds + 3] }, all, placeWords(a, a.seconds, all).words));
}
const titled = (s: string) => sameSong({ title: s, artist: '' });
const mcgill = [...songs];
const twins = new Set<Song>();
for (const r of rockSongs(rockFolder, rockList)) {
  if (!r.song) continue;
  const all = answers(join(rockKept, `${r.file}.json`));
  const s = song({ title: r.title, artist: r.artist, a: r.song, notes: r.song.notes ?? null, long: [r.song.seconds - 3, r.song.seconds + 25] }, all, r.song.notes ? placeByNotes(r.song.notes, r.song.seconds, all).words : null);
  // (A song McGill has too: its page is McGill's, but what is usual can be learned from it.)
  if (mcgill.some((m) => titled(m.title) === titled(r.title) && sameArtist(m.artist, r.artist))) twins.add(s);
  songs.push(s);
}
const without = songs.filter((s) => !s.proved && !twins.has(s));

/* ---------------- asking LRCLIB for more ---------------- */

const wait = (s: number) => new Promise((ok) => setTimeout(ok, s * 1000));
async function ask(path: 'get' | 'search', q: Record<string, string>): Promise<Plain[]> {
  for (let n = 1; ; n++) {
    try {
      const res = await fetch(`https://lrclib.net/api/${path}?${new URLSearchParams(q)}`, { headers: { 'user-agent': 'Fretboard/1.0', accept: 'application/json' }, signal: AbortSignal.timeout(60_000) });
      if (!res.ok && res.status !== 404) throw new Error(`LRCLIB answered ${res.status}`);
      const got = res.ok ? ((await res.json()) as Plain | Plain[]) : [];
      await wait(1.3);
      return Array.isArray(got) ? got : [got];
    } catch (e) {
      if (n === 4) throw e;
      await wait(20 * n);
    }
  }
}
/** Its search gives twenty at most, so a version of the right length may be missing: that is asked for by length; then the song by its other names. */
async function askMore(s: Song) {
  const got = new Map<number, Plain>();
  const add = async (path: 'get' | 'search', q: Record<string, string>) => (await ask(path, q)).forEach((v) => got.set(v.id, v));
  const title = s.title.replace(/\([^)]*\)|"/g, '').replace(/\s+/g, ' ').trim() || s.title;
  const artist = s.artist.replace(/\([^)]*\)|"/g, '').trim();
  const [first, second] = artist.split(/ & | and |, /);
  const lengths = (s.notes ? [3, 7, 12] : [0]).map((x) => String(Math.round(s.seconds + x)));
  for (const duration of lengths) await add('get', { track_name: title, artist_name: artist, duration });
  const has = () => [...s.all, ...got.values()].some((v) => v.syncedLyrics && v.duration && v.duration >= s.long[0] && v.duration <= s.long[1]);
  if (!has() && first !== artist) await add('get', { track_name: title, artist_name: first, duration: lengths[0] });
  const bare = first.replace(/^The /i, '');
  const inside = /\(([^)]{5,})\)/.exec(s.title)?.[1];
  for (const q of [
    s.title !== title && { q: `${bare} ${s.title.replace(/[()"]/g, ' ')}` },
    inside && { q: `${bare} ${inside}` },
    { q: `${bare} ${title.replace(/\s*[-/].*$/, '').replace(/[^\p{L}\p{N} ']/gu, ' ')}` },
    second && { q: `${second} ${title}` },
    { track_name: title },
  ])
    if (q && !has()) await add('search', q as Record<string, string>);
  return [...got.values()];
}
for (const [i, s] of without.entries()) {
  const file = join(moreKept, `${s.id}.json`);
  if (!existsSync(file)) {
    if (!process.argv.includes('--ask')) continue;
    writeFileSync(`${file}.part`, JSON.stringify(await askMore(s)));
    renameSync(`${file}.part`, file);
  }
  // (Asked for by its title alone, LRCLIB names other people's songs too.)
  const more = answers(file).filter((v) => sameArtist(v.artistName ?? '', s.artist) && !s.all.some((x) => x.id === v.id));
  without[i] = songs[songs.indexOf(s)] = song(s, [...s.all, ...more], null);
}

/* ---------------- what is usual, and what is likely ---------------- */

/** One way to take a version: as it is, or moved. */
interface Way {
  x: Version;
  by: number[];
  starts: number[];
  says: number[];
  sure: number;
}
const long = (s: Song) => s.versions.filter(({ v }) => v.duration! >= s.long[0] && v.duration! <= s.long[1]);
function waysOf(s: Song, parts: ByParts): Way[] {
  const cut = stretches(s.a);
  const marks = s.a.phrases.filter((p) => p.bars.length).map((p) => p.t);
  const found = long(s).map((x) => ({ x, ways: parts.ways(cut, x.lines) }));
  return found.flatMap(({ x, ways }) =>
    [false, true].map((moved): Way => {
      const by = moved ? steps(ways.map((w) => w.by)) : ways.map(() => 0);
      const starts = x.lines.map((l, i) => l.start + by[i]);
      const p = ways.map((w) => (moved ? w.p : w.as));
      const few = Math.max(4, Math.floor(p.length / 4));
      const worst = Math.min(...p.slice(0, p.length - few + 1).map((_, i) => mean(p.slice(i, i + few))));
      // How many of the others say the same, in words and times.
      const others = found.filter((o) => o.x !== x).map((o) => ({ o, q: pairs(x.lines, o.x.lines) })).filter(({ q }) => q.length >= 0.6 * x.lines.length);
      const agree = others.reduce((n, { o, q }) => n + mean(q.map(([i, j]) => Number(Math.abs(starts[i] - o.x.lines[j].start) < 0.7))), 0);
      const rep = again(cut, starts, x.lines.map((l) => l.text));
      const to = against(starts, marks);
      const far = by.map(Math.abs);
      return {
        x,
        by,
        starts,
        sure: mean(p),
        says: [Math.log((mean(p) + 0.02) / (1.02 - mean(p))), worst, (agree + 0.75) / (others.length + 1.5), Math.log(1 + others.length), (rep.same + 1.8) / (rep.of + 3), Math.log(1 + rep.of), to.steady, to.off, Number(moved), Math.min(3, mean(far)), Math.min(3, Math.max(...by) - Math.min(...by))],
      };
    }),
  );
}
/** The share of its lines that are over a second from where the proved words have them; null where the two aren't the same words. */
function wrong(starts: number[], lines: Sung[], s: Song): number | null {
  const at = s.proved!.lines.map((l) => ({ ...l, start: l.start + s.proved!.shift }));
  const q = pairs(lines, at);
  return q.length < 0.6 * Math.min(lines.length, at.length) ? null : mean(q.map(([i, j]) => Number(Math.abs(starts[i] - at[j].start) > 1)));
}
const fold = (s: Song) => [...s.id].reduce((n, c) => (n * 31 + c.charCodeAt(0)) % 9973, 7) % FOLDS;
const best = (ways: Way[], w: Weights) => ways.map((x) => ({ ...x, is: likely(w, x.says) })).sort((x, y) => y.is - x.is)[0] as (Way & { is: number }) | undefined;
/** What the corpus's notes say of a version: how sure its lines are of their places, and where. */
function byNotes(s: Song, usual: ByNotes): Way[] {
  const found = long(s).map((x) => ({ x, ways: usual.ways(s.notes!, x.lines) }));
  return found.map(({ x, ways }) => {
    const by = steps(ways.map((w) => w.by));
    return { x, by, starts: x.lines.map((l, i) => l.start + by[i]), says: [], sure: mean(ways.map((w) => w.p)) };
  }).sort((a, b) => b.sure - a.sure);
}

const proved = mcgill.filter((s) => s.proved);
const noted = songs.filter((s) => s.notes && s.proved);
const unheld = [...Array(FOLDS).keys(), -1];
const usual = unheld.map((f) => {
  const m = new ByParts();
  for (const s of proved) if (fold(s) !== f) m.learn(stretches(s.a), s.proved!.lines);
  return m;
});
const ofNotes = unheld.map((f) => {
  const m = new ByNotes();
  for (const s of noted) if (fold(s) !== f) m.learn(s.notes!, s.proved!.lines, s.proved!.shift);
  return m;
});
const tried = proved.map((s) => ({ s, ways: waysOf(s, usual[fold(s)]).map((w) => ({ ...w, off: wrong(w.starts, w.x.lines, s) })) }));
const weights = unheld.map((f) => {
  const from = tried.filter(({ s }) => fold(s) !== f).flatMap(({ ways }) => ways.filter((w) => w.off !== null));
  return learnWeights(from.map((w) => w.says), from.map((w) => w.off! <= 0.1));
});

/* ---------------- how often that is wrong ---------------- */

const pc = (x: number) => `${(100 * x).toFixed(1)}%`;
/** `off`: null where none was taken, NaN where one was whose words can't be held against the proved ones (often the same, in other lines): said, but in no rate. */
const tell = (what: string, off: (number | null)[], of: number) => {
  const is = off.filter((x): x is number => x !== null && !Number.isNaN(x));
  const not = off.filter((x) => Number.isNaN(x)).length;
  console.log(`${what}: ${is.length} of ${of} taken, ${pc(mean(is))} of their lines over 1 s off; over a fifth of the lines off in ${is.filter((x) => x > 0.2).length} songs${not ? `; ${not} more taken that can’t be compared` : ''}`);
};
console.log('\nheld out (each song judged by what was learned from others):');
tell('McGill’s proved songs, by parts', tried.map(({ s, ways }) => { const b = best(ways, weights[fold(s)]); return b && b.is >= LIKELY ? (wrong(b.starts, b.x.lines, s) ?? NaN) : null; }), tried.length);
tell('  with every version hidden that has the right times', tried.map(({ s, ways }) => {
  const bad = ways.filter((w) => { const as = ways.find((x) => x.x === w.x && x.says[8] === 0)!.off; return as !== null && as > 0.2; });
  const b = best(bad, weights[fold(s)]);
  return b && b.is >= LIKELY ? b.off : null;
}), tried.length);
tell('  the same by the rule before', tried.map(({ s, ways }) => {
  const bad = ways.filter((w) => w.says[8] === 0 && w.off !== null && w.off > 0.2);
  const w = placeWords(s.a, s.seconds, bad.map((x) => x.x.v)).words;
  return w ? bad.find((x) => x.x.v.id === w.id)!.off : null;
}), tried.length);
const other = noted.map((s) => ({ s, b: best(waysOf(s, usual[FOLDS]), weights[FOLDS]) }));
tell('the corpus’s proved songs, by McGill’s parts (the notes say what is right)', other.map(({ s, b }) => (b && b.is >= LIKELY ? (wrong(b.starts, b.x.lines, s) ?? NaN) : null)), noted.length);
for (const more of [0, 4, 8])
  tell(`  the same by the rule before, a recording ${more} s longer than its bars`, noted.map((s) => {
    const w = placeWords(s.a, s.seconds + more, s.versions.map((x) => x.v)).words;
    const x = w && s.versions.find((x) => x.v.id === w.id);
    return x ? wrong(x.lines.map((l) => l.start), x.lines, s) : null;
  }), noted.length);
tell('the corpus’s proved songs, by notes', noted.map((s) => { const b = byNotes(s, ofNotes[fold(s)])[0]; return b && b.sure >= SURE ? (wrong(b.starts, b.x.lines, s) ?? NaN) : null; }), noted.length);
tell('  with every version hidden that has the right times', noted.map((s) => {
  const b = byNotes(s, ofNotes[fold(s)]).filter((w) => (wrong(w.x.lines.map((l) => l.start), w.x.lines, s) ?? 0) > 0.2)[0];
  return b && b.sure >= SURE ? (wrong(b.starts, b.x.lines, s) ?? NaN) : null;
}), noted.length);

/* ---------------- the songs without words ---------------- */

const words: Record<string, EarWords> = {};
const loose: Record<string, { id: number; lines: number } | 'played'> = {};
const sum: Record<string, number> = {};
const count = (k: string) => (sum[k] = (sum[k] ?? 0) + 1);
/** Songs the rule before found hard, where the notes say now what is right. */
const harder: (number | null)[] = [];
for (const s of without) {
  const from = s.a.barred ? 'rock' : 'McGill';
  let is: EarWords | null = null;
  if (s.notes) {
    const b = byNotes(s, ofNotes[FOLDS])[0];
    if (b && b.sure >= SURE) is = wordsAt(b.x.v.id, b.x.lines, b.by, s.seconds);
    // (Judged by the parts alone as well, to see how good that is.)
    if (is) {
      const p = best(waysOf(s, usual[FOLDS]), weights[FOLDS]);
      const right = { id: 0, shift: 0, lines: b.x.lines.map((l, i) => ({ ...l, start: b.starts[i] })) };
      harder.push(p && p.is >= LIKELY ? (wrong(p.starts, p.x.lines, { ...s, proved: right }) ?? NaN) : null);
    }
  } else if (from === 'McGill') {
    const b = best(waysOf(s, usual[FOLDS]), weights[FOLDS]);
    if (b && b.is >= LIKELY) is = wordsAt(b.x.v.id, b.x.lines, b.by, s.seconds, LEAVE[s.id]);
  }
  if (is) {
    words[s.id] = is;
    count(`${from}: placed${is.at ? ' line by line' : is.shift ? ', all moved by one distance' : ' as they are'}`);
    continue;
  }
  // (No voice is marked: then something else has to say that this record is sung.)
  const has = (part: string) => s.a.phrases.some((p) => p.name === part);
  const marked = s.a.phrases.some((p) => p.voice) || !!s.notes;
  const voiced = marked || (has('verse') && has('chorus'));
  const nobody = playedOnly(s.all, s) || (!marked && playedThere(s.all, s));
  const its = looseWords(s.id in RATHER ? s.all.filter((v) => v.id === RATHER[s.id]) : s.all, s);
  if (its && !nobody && (voiced || long(s).length)) (loose[s.id] = its), count(`${from}: words without times`), !marked && console.log('no voice marked, but words:', s.title, '/', s.artist);
  else if (!marked && nobody) (loose[s.id] = 'played'), count(`${from}: nobody sings`);
  else count(`${from}: none`), console.log('none:', s.title, '/', s.artist, '/', s.all.length, 'answers');
}
tell('the corpus’s songs that are harder, by McGill’s parts (the notes say what is right)', harder, harder.length);
const lasting = [...proved, ...noted.filter((s) => !twins.has(s))].map((s) => {
  const l = looseWords(s.all, s);
  const text = (id: number) => linesOf(s.all.find((v) => v.id === id)!.plainLyrics ?? s.proved!.lines.map((x) => x.text).join('\n'));
  return l && shared(text(l.id), s.proved!.lines.map((x) => x.text));
});
console.log(`words without times, tried on proved songs: ${lasting.filter((x) => x !== null).length} of ${lasting.length} have some, in ${lasting.filter((x) => x !== null && x < 0.7).length} less than 70% of them are the proved ones`);
console.log(sum);
const write = (name: string, all: Record<string, unknown>) =>
  writeFileSync(resolve(import.meta.dirname, `../data/${name}.json`), `{\n${Object.keys(all).sort().map((id) => `${JSON.stringify(id)}: ${JSON.stringify(all[id])}`).join(',\n')}\n}\n`);
write('more-words', words);
write('loose-words', loose);
