/**
 * Old hits: songs whose chords people wrote down and gave away (docs/sources.md, "Old hits"): 739 of the charts from 1958 to 1991 by McGill University (the Billboard set, CC0), more of the
 * best-known rock songs by two scholars (the Rock Corpus, CC BY 4.0), and old songs everybody may sing, from lead sheets (the Public Domain Song Anthology, CC0).
 * They come with the site as plain files, public/old-hits/<song>.json and index.json (made by scripts/old-hits.ts), so no server has a part in them.
 * A file is made into what the page of a song by ear has (./ear.ts) here, in the page. Of a record's words nothing is in them, only which of LRCLIB's versions go with the song, and when; the old songs' own words, free as their sheets are, are.
 */
import { readEar, type Ear, type EarWords } from './ear';
import { apart, alike, sound, wordsOf } from './spelling';
import type { LyricLine } from './lyrics';
import type { CatalogEntry } from './songs';
import { hrefFor } from './routes';

/** One song as its file has it. */
export interface OldHit {
  v: 1;
  title: string;
  artist: string;
  /** Null where nobody says. */
  year: number | null;
  /** Whose work it is, where it isn't McGill's. A sheet was written from no recording: its times are a plain tempo's. */
  from?: 'rock' | 'sheet';
  /** As long as the recording that was written down. */
  seconds: number;
  key: string | null;
  metre: string;
  /** Beats of an ordinary bar. */
  beats: number;
  bpm: number;
  capo: { fret: number; shapes: Record<string, string> } | null;
  /**
   * Line by line: when it begins and ends, its bars ("Am7|G . . D7|(2)C": one chord for the bar, or one a beat, "." the same again; a bar of other than `beats` beats says how many),
   * and where a part of the song begins, its letter and its name.
   */
  lines: [t: number, end: number, bars: string, kind?: string, name?: string][];
  words: EarWords | null;
  /** Which of LRCLIB's versions has its words, and how many lines they are, where nobody can say when each is sung: the page shows them after the chords. */
  loose?: { id: number; lines: number };
  /** Nobody sings in it. */
  played?: true;
  /**
   * A lead sheet's own words, which are everybody's (CC0; docs/sources.md): line by line, when it begins and ends, its words with "·" between the syllables of one, and when each
   * syllable begins. No song has these and `words`.
   */
  sung?: [t: number, end: number, text: string, at: number[]][];
  /** A lead sheet's tune is here too, in a file of its own (./tune.ts). */
  tune?: true;
}

/** As slow as this, an even strum goes in eighths: one a beat would leave holes. */
const SLOW = 84;
/** The plain rhythm of a metre: each beat, or its halves too where the song is slow. (Of a beat of three eighths only the beat.) */
export function plainRhythm(metre: string, beats: number, bpm: number) {
  const threes = /\/8$/.test(metre);
  const each = !threes && bpm <= SLOW ? 1 : 2;
  return threes
    ? { kind: null, grid: 3 as const, hits: Array.from({ length: beats }, (_, i) => i * 3), way: 'strum' as const }
    : { kind: null, grid: 2 as const, hits: Array.from({ length: (beats * 2) / each }, (_, i) => i * each), way: 'strum' as const };
}

/** One bar as it is written: how many of the song's beats it lasts, and its chords. */
export function barOf(text: string, beats: number): { long: number; count: number; chords: string[] } {
  const own = /^\(([\d.]+)\)/.exec(text);
  const long = own ? Number(own[1]) : beats;
  // (A bar of 3/8 among quarter notes lasts a beat and a half: it is as long as it is, and its beats are two shorter ones.)
  return { long, count: Math.max(1, Math.round(long)), chords: text.slice(own?.[0].length ?? 0).split(' ') };
}

const ms = (t: number) => Math.round(t * 1000) / 1000;

/** The song as its page takes it, checked like any other. */
export function hitEar(hit: OldHit): Ear {
  const beats: number[] = [];
  const bars: number[] = [];
  const chords: Ear['chords'] = [];
  const sections: Ear['sections'] = [];
  const play = (t: number, end: number, chord: string) => {
    const last = chords[chords.length - 1];
    if (last && last.chord === chord && t - last.end < 0.002) last.end = end;
    else chords.push({ t, end, chord, sure: 1 });
  };
  /** A bar from `t` on, its beats evenly in it. */
  const bar = (t: number, end: number, count: number, names: string[]) => {
    bars.push(ms(t));
    const at = (i: number) => ms(t + ((end - t) * i) / count);
    for (let i = 0; i < count; i++) beats.push(at(i));
    let before = 'N';
    for (let i = 0; i < count; i++) {
      // (As many names as beats; or one for all of it.)
      const name = names.length === 1 ? names[0] : (names[i] ?? '.');
      if (name !== '.') before = name;
      play(at(i), at(i + 1), before);
    }
  };
  hit.lines.forEach(([t, end, text, kind, name], k) => {
    const list = text.split('|').map((b) => barOf(b, hit.beats));
    const beat = (end - t) / list.reduce((n, b) => n + b.long, 0);
    if (kind) sections.push({ kind, t, end, size: 4, times: 1, lines: [], ...(name ? { name } : {}) });
    const part = sections[sections.length - 1];
    part.lines!.push(t);
    let from = t;
    for (const b of list) {
      bar(from, from + b.long * beat, b.count, b.chords);
      from += b.long * beat;
    }
    part.end = end;
    part.size = Math.max(part.size, list.length);
    // Until the next line nothing was written down: talk, noise, silence. It is counted on, in bars of rest.
    const next = hit.lines[k + 1]?.[0];
    const rest = next === undefined ? 0 : (next - end) / beat;
    if (rest < 1) return;
    const n = Math.max(1, Math.round(rest / hit.beats));
    for (let i = 0; i < n; i++) bar(end + ((next! - end) * i) / n, end + ((next! - end) * (i + 1)) / n, rest < hit.beats / 2 ? Math.round(rest) : hit.beats, ['N']);
  });
  // (A last bar that is shorter or longer than the others says so by the one after it.)
  const last = hit.lines[hit.lines.length - 1];
  if (barOf(last[2].split('|').pop()!, hit.beats).count !== hit.beats) {
    const beat = 60 / hit.bpm;
    bar(last[1], last[1] + beat * hit.beats, hit.beats, ['N']);
  }
  beats.push(ms(Math.max(beats[beats.length - 1] + 60 / hit.bpm, chords[chords.length - 1].end)));
  const seconds = Math.max(hit.seconds, beats[beats.length - 1]);
  const ear = readEar(
    {
      v: 1,
      by: 'ear',
      listener: { mcgill: 'McGill Billboard 2.0', rock: 'Rock Corpus 2.1', sheet: 'Public Domain Song Anthology' }[hit.from ?? 'mcgill'],
      audio: '',
      seconds,
      key: hit.key,
      capo: hit.capo,
      bpm: hit.bpm,
      beats,
      bar: { beats: hit.beats, sure: 1 },
      bars,
      chords,
      sections,
      words: hit.words,
      tab: { v: 1, by: 'plain rhythm', capo: hit.capo?.fret ?? 0, from: 'band', heard: [], rhythm: [plainRhythm(hit.metre, hit.beats, hit.bpm)] },
    },
    { metre: hit.metre },
  );
  return ear;
}

/** A lead sheet's own words as the pages take a song's words; null where it has none. */
export function hitWords(hit: OldHit): LyricLine[] | null {
  if (!hit.sung?.length) return null;
  return hit.sung.map(([start, end, text, at]) => {
    let n = 0;
    const words = text.split(' ').map((w) => {
      let letter = 0;
      const parts = w.split('·').map((s): [number, number] => {
        const part: [number, number] = [letter, at[n++]];
        letter += s.length;
        return part;
      });
      return { text: w.replace(/·/g, ''), t: parts[0][1], parts };
    });
    return { section: '', start, end, words };
  });
}

/** The same song on a recording that starts `by` seconds later, and is `seconds` long. */
export function moved(ear: Ear, by: number, seconds: number): Ear {
  const at = (t: number) => ms(t + by);
  return {
    ...ear,
    seconds,
    beats: ear.beats.map(at),
    bars: ear.bars.map(at),
    chords: ear.chords.map((c) => ({ ...c, t: at(c.t), end: at(c.end) })),
    sections: ear.sections.map((s) => ({ ...s, t: at(s.t), end: at(s.end), ...(s.lines ? { lines: s.lines.map(at) } : {}) })),
    words: ear.words && { ...ear.words, shift: ms(ear.words.shift + by) },
  };
}

/* ---------------- finding one ---------------- */

/** A line of public/old-hits/index.json: `also`, other names it goes by. */
export type HitRow = [id: string, title: string, artist: string, year: number | null, also?: string];

/** A file of the site. (A name that isn't there answers with the app's own page, which is no JSON.) */
const file = async <T>(name: string): Promise<T> => {
  const res = await fetch(`/old-hits/${name}.json`);
  if (!res.ok) throw Object.assign(new Error('couldn’t be fetched just now'), { status: res.status });
  return (await res.json()) as T;
};
let index: Promise<HitRow[]> | null = null;
/** All of them by name, asked for once a visit and only when something is looked for. An error while they can't be had: who asks again may get them. */
export const hitIndex = (): Promise<HitRow[]> =>
  (index ??= file<HitRow[]>('index')
    .then((all) => (Array.isArray(all) ? all : Promise.reject(new Error('no list of songs'))))
    .catch((e) => {
      index = null;
      throw e;
    }));
export const loadHit = (id: string) => file<OldHit>(id);

/** Said beside a song's name, and nothing of it. */
const ASIDE = new Set(['the', 'a', 'an', 'and', 'by', 'of', 'chords', 'chord', 'tab', 'tabs', 'guitar', 'song', 'lyrics']);
/** How well a typed word is this one: whole, its beginning, or a slip of it; 0 when it isn't. */
function goes(typed: string, word: string, last: boolean): number {
  if (typed === word) return 3;
  if ((last || typed.length > 3) && word.startsWith(typed)) return 2;
  // (No slip is longer than two letters: most words are done with here.)
  if (Math.abs(typed.length - word.length) > 2 || Math.min(typed.length, word.length) < 4) return 0;
  return alike(typed, word) || (Math.min(typed.length, word.length) > 3 && typed.length + word.length > 8 && apart(typed, word, 1) <= 1) || (typed.length > 3 && word.length > 3 && sound(typed) === sound(word) && apart(typed, word, 1) <= 1) ? 1 : 0;
}

/** The words, and each two or three side by side as one: "gogo" is Go-Go. */
const joined = (words: string[]) => [...words, ...words.slice(1).map((w, i) => words[i] + w), ...words.slice(2).map((w, i) => words[i] + words[i + 1] + w)];

const read = new WeakMap<HitRow, { title: string[]; artist: string[]; names: string[][] }>();
function wordsIn(row: HitRow) {
  const had = read.get(row);
  if (had) return had;
  const title = wordsOf(row[1]);
  const artist = wordsOf(row[2]);
  const is = { title, artist, names: [joined(title), [...joined(artist), ...wordsOf(row[4] ?? '')]] };
  read.set(row, is);
  return is;
}

/** The songs these words may mean, the likeliest first: every word is in a title or a name, in any order, spelt so or nearly. */
export function searchHits(rows: HitRow[], q: string, most = 8): HitRow[] {
  const all = wordsOf(q.replace(/&/g, ' '));
  const words = all.length > 1 ? all.filter((w) => !ASIDE.has(w)) : all;
  if (!words.length || words.join('').length < 2) return [];
  const found: { row: HitRow; score: number }[] = [];
  // (Most words are in many names: each is compared once a search.)
  const known = words.map(() => new Map<string, number>());
  const fit = (i: number, x: string) => {
    let n = known[i].get(x);
    if (n === undefined) known[i].set(x, (n = goes(words[i], x, i === words.length - 1)));
    return n;
  };
  for (const row of rows) {
    const { title, artist, names } = wordsIn(row);
    let score = 0;
    const fits = words.every((_, i) => {
      const [inTitle, beside] = names.map((list) => list.reduce((best, x) => Math.max(best, fit(i, x)), 0));
      score += Math.max(inTitle * 1.1, beside);
      return inTitle + beside > 0;
    });
    // (Of titles and artists with the word in them, the one that is nothing else comes first.)
    const whole = (name: string[]) => words.filter((w) => name.includes(w)).length / Math.max(name.filter((w) => words.includes(w) || !ASIDE.has(w)).length, words.length);
    if (fits) found.push({ row, score: score / words.length + Math.max(whole(title), whole(artist)) });
  }
  return found.sort((a, b) => b.score - a.score || a.row[1].localeCompare(b.row[1])).slice(0, most).map((f) => f.row);
}

/** One as the lists and pages take a song: its chords and its tab, at the addresses songs by ear have. `tune`: its tab is the written tune, and the strum is another (known once its file is here). */
export const entryOf = ([id, title, artist]: HitRow, tune = false): CatalogEntry => ({
  id,
  title,
  artist,
  views: [
    { label: 'chords', href: hrefFor.ear(id), from: 'people' },
    { label: 'tab', href: hrefFor.earTab(id), from: 'people' },
    ...(tune ? [{ label: 'strum' as const, href: hrefFor.earTab(id, 'strum'), from: 'people' }] : []),
  ],
  ear: true,
  earTab: true,
  verdicts: { chords: 'synced', tab: 'synced', recording: 'none', stems: 'none' },
  note: null,
  addedAt: '',
  job: null,
});

const same = (s: string) => wordsOf(s.replace(/\([^)]*\)/g, ' ')).filter((w) => w !== 'the' && w !== 'and').join('');
type Named = Pick<CatalogEntry, 'id' | 'title' | 'artist'>;
type Listed = Named & { ear?: boolean; views: { label: string; href: string; from?: string }[] };
const means = ([id, title, artist]: HitRow, s: Named) => s.id === id || (same(s.title) === same(title) && same(s.artist) === same(artist));
/** All it has was heard by a program (src/lib/songs.ts, withEar): nobody's sheet or tab was lined up for it. */
export const onlyHeard = (s: Pick<Listed, 'ear' | 'views'>): boolean => !!s.ear && s.views.every((v) => v.from === 'ear');
/**
 * The catalog's song of the same name, where its page is the better one and the only one shown: one that was built, with somebody's sheet or tab lined up with its recording. A song
 * with nothing but what a program heard isn't: what people wrote down stands before that.
 */
export const inCatalog = <T extends Listed>(row: HitRow, songs: T[]): T | undefined => songs.find((s) => means(row, s) && !onlyHeard(s));
export const notIn = (rows: HitRow[], songs: Listed[]): HitRow[] => rows.filter((r) => !inCatalog(r, songs));
/** The old hit that stands before a song of the catalog, where that one was only heard. */
export const writtenDown = (s: Listed, rows: HitRow[]): HitRow | undefined => (onlyHeard(s) ? rows.find((r) => means(r, s)) : undefined);
/** The catalog's songs without those that one of these old hits stands before. */
export const notHeard = <T extends Listed>(songs: T[], hits: CatalogEntry[] | null): T[] => songs.filter((s) => !writtenDown(s, (hits ?? []).map((h): HitRow => [h.id, h.title, h.artist, null])));

/** What the pages say of where the chords are from: who, in full and on a phone; their own page; the licence where it asks to be named; how they were made. */
export interface Source {
  who: string;
  short: string;
  /** What is said before the name, where it isn't "people at". */
  by: string;
  href: string;
  licence?: { name: string; short: string; href: string };
  why: string;
  /** Said as well where the words are theirs. */
  sung?: string;
}
export const PEOPLE: Record<'mcgill' | 'rock' | 'sheet', Source> = {
  mcgill: {
    who: 'McGill University',
    short: 'McGill University',
    by: 'people at ',
    href: 'https://ddmal.ca/research/The_McGill_Billboard_Project_(Chord_Analysis_Dataset)/',
    why: 'People at McGill University listened to the record and wrote down its chords, bars and parts, for the Billboard set (Burgoyne, Wild and Fujinaga, ISMIR 2011; free for any use). The bars of a line share its time evenly, and a few rare chords have plainer names here.',
  },
  rock: {
    who: 'de Clercq and Temperley',
    short: 'de Clercq & Temperley',
    by: '',
    href: 'http://rockcorpus.midside.com/',
    licence: { name: 'CC BY 4.0', short: 'CC BY', href: 'https://creativecommons.org/licenses/by/4.0/' },
    why: 'Trevor de Clercq and David Temperley listened to the record and wrote down its chords and when each bar begins, for their Rock Corpus. Changed here: their Roman numerals are chord names, each beat has one chord, the parts have plainer names, and three songs are moved down a half step, to where the record sounds.',
  },
  sheet: {
    who: 'Berger and Israels',
    short: 'Berger & Israels',
    by: '',
    href: 'https://doi.org/10.18130/V3/C4RD06',
    why: 'David Berger and Chuck Israels wrote down the song’s usual chords as a lead sheet, for the Public Domain Song Anthology (free for any use). It is the song once through, from no record: the tempo is a plain one chosen here, and a record of it may be in another key.',
    sung: 'The words are the sheet’s too, with each chord over the syllable it stands over there; slips of the pen are put right.',
  },
};
export const TUNE = 'Every note is the sheet’s: the written tune, its rhythm, rests and repeats. A program chose the string and fret of each, close together and low on the neck, and the octave.';
export const ARRANGED = 'A program struck the shape of each chord they wrote down, in a plain strum. It is a way to play the song, not what a guitarist on a record plays.';
