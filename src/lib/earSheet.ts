/**
 * A page of the chords by ear (src/lib/ear.ts): the same Song and times a chord sheet that was lined up has,
 * so everything a chords page does, it does with these too. With the song's words (the app's own lyrics
 * route), each chord stands over the word sung then, and a break stands in bars between them; without words
 * the whole song stands in bars, a round that comes back at once written once, "×3".
 */
import { EAR_FIRM, EAR_SURE, type Ear } from './ear';
import { lrcToLyricLines, type LyricLine, type RawSyncedLine } from './lyrics';
import { onlySung } from './onlySung';
import { normalizeSymbol, parseChord, parseKey, parseTuning, prefersFlats, transposeChord, transposeKey } from './music';
import { REST, type ChordAt, type Line, type Section } from './sheet';
import type { Song } from './song';
import type { ChordTimes } from './track';

interface Told {
  t: number;
  name: string;
  unsure?: true;
}

/** Whether most of what is told of the song is power chords: a root and its fifth, with nothing to tell major from minor by. */
export function restsOnFifths({ chords }: Pick<Ear, 'chords'>): boolean {
  let told = 0;
  let fifths = 0;
  for (const { t, end, chord, sure } of chords) {
    if (chord === 'N' || sure < EAR_SURE) continue;
    told += end - t;
    if (parseChord(chord)?.quality === '5') fifths += end - t;
  }
  return fifths > told / 2;
}
/** What the pages say of it: how the chords are told, not what the song is (some songs told so have major and minor chords). */
export const FIFTHS = {
  /** In the first words of a phone's line. */
  brief: 'by ear, as power chords',
  said: 'told as power chords',
  why: 'C5 is a power chord: C and its fifth. Most of this song is told that way, because major or minor wasn’t heard clearly. Some of its chords may be major or minor all the same.',
};
/** What both pages say of a song made from a recording somebody gave, when none of its words were found in it. */
export const UNPROVED = {
  said: 'nobody checked that it is this song',
  /** In the first words of a phone's line, which ends after them. */
  brief: 'maybe another song',
  why: 'It was made from a recording a visitor gave, and the song’s words weren’t found in it. So it is called what they called it.',
};

/** A chord as it is played behind a capo at that fret: its easy shape where one was chosen, else the chord that many frets lower. */
export function behindCapo(ear: Pick<Ear, 'key' | 'capo'>, fret: number): (chord: string) => string {
  if (!fret) return (c) => c;
  const key = parseKey(ear.key);
  const flats = prefersFlats(key && transposeKey(key, -fret));
  const shapes = fret === ear.capo?.fret ? ear.capo.shapes : {};
  return (c) => shapes[c] ?? normalizeSymbol(transposeChord(c, -fret, flats));
}

/**
 * What is told, moment by moment, from the first chord on: each chord as it is played with the capo, and REST
 * where none sounds or the listener was less than half sure.
 */
export function told(ear: Ear): Told[] {
  const written = behindCapo(ear, ear.capo?.fret ?? 0);
  const out: Told[] = [];
  const say = (t: number, name: string, sure = 1) => {
    const last = out[out.length - 1];
    if (last ? last.name !== name : name !== REST) out.push({ t, name, ...(name !== REST && sure < EAR_FIRM ? { unsure: true } : {}) });
  };
  let end = 0;
  for (const c of ear.chords) {
    if (c.t - end > 0.05) say(end, REST);
    say(c.t, c.chord === 'N' || c.sure < EAR_SURE ? REST : written(c.chord), c.sure);
    end = c.end;
  }
  return out;
}

/** The song's bars with what is played in each. Where they aren't known, four beats stand for one, and no bar is drawn. */
class Bars {
  readonly known: boolean;
  /** Where each begins, and the end of the last. */
  readonly at: number[];
  /** A chord this much before a bar's beginning is that bar's (half a beat early is often played). */
  readonly early: number;
  constructor(
    ear: Ear,
    readonly chords: Told[],
  ) {
    this.known = !!ear.bar && ear.bars.length > 1;
    this.early = (0.6 * 60) / ear.bpm;
    const at = this.known ? ear.bars : ear.beats.filter((_, i) => i % 4 === 0);
    this.at = [...(at.length && at[0] <= this.early ? [] : [0]), ...at, Math.max(ear.seconds, (at[at.length - 1] ?? 0) + 0.01)];
  }
  get count() {
    return this.at.length - 1;
  }
  /** The bars there is something to say of: not the silence a recording ends with, but for the bar it begins in. */
  get told() {
    const last = this.chords[this.chords.length - 1];
    return last?.name === REST ? Math.min(this.count, this.of(last.t + this.early) + 1) : this.count;
  }
  /** The bar a moment is in. */
  of(t: number): number {
    let i = 0;
    while (i + 1 < this.count && this.at[i + 1] <= t) i++;
    return i;
  }
  /** The chord sounding at a bar's beginning: held from before (its time is the bar's then), or changing there. */
  first(i: number): Told | null {
    const t = this.at[i];
    let on: Told | null = null;
    for (const c of this.chords) if (c.t <= t + this.early) on = c;
    return on && (on.t >= t - this.early ? on : { ...on, t });
  }
  /** What is played in a bar: the chord at its beginning, said again when it is held, and the changes after it. */
  in(i: number): Told[] {
    const [from, to] = [this.at[i] - this.early, i + 1 < this.count ? this.at[i + 1] - this.early : Infinity];
    const changes = this.chords.filter((c) => c.t >= from && c.t < to);
    const first = this.first(i);
    return this.known && first && !changes.includes(first) ? [first, ...changes] : changes;
  }
}

interface Part {
  label: string | null;
  /** Its first bar, and how many bars a round has. */
  from: number;
  size: number;
  /** The bars its lines begin with, where somebody wrote it down in lines. */
  lines?: number[];
}

/**
 * The song's parts. Those that come back later carry a name, "part 1", where such parts make up half of the
 * song or more; in one that hardly comes back to anything, names would say nothing. None where nobody looked them over (`unnamed`).
 */
function partsOf(ear: Ear, bars: Bars): Part[] {
  const nearest = (t: number) => bars.at.reduce((best, x, i) => (i < bars.count && Math.abs(x - t) < Math.abs(bars.at[best] - t) ? i : best), 0);
  const found = bars.known ? ear.sections : [];
  const again = (kind: string) => found.filter((s) => s.kind === kind).length > 1;
  const share = found.reduce((sum, s) => sum + (again(s.kind) ? s.size * s.times : 0), 0) / Math.max(1, bars.count);
  const names = new Map<string, string>();
  const out: Part[] = found.map((s) => {
    if (!ear.unnamed && share >= 0.5 && again(s.kind) && !names.has(s.kind)) names.set(s.kind, `part ${names.size + 1}`);
    return { label: s.name ?? names.get(s.kind) ?? null, from: nearest(s.t), size: s.size > 16 ? 4 : s.size, ...(s.lines ? { lines: s.lines.map(nearest) } : {}) };
  });
  // What comes before the first part, from the bar the first chord is in: silence isn't counted.
  const begins = Math.max(0, Array.from({ length: bars.count }, (_, i) => i).findIndex((i) => bars.in(i).length));
  return out.length && out[0].from <= begins ? out : [{ label: null, from: begins, size: 4 }, ...out];
}

/** Writes the lines down, and the time of every chord in the order it is played. */
class Writer {
  readonly changes: number[] = [];
  private id = 0;
  private time = (t: number) => this.changes.push(Math.round(Math.max(t, (this.changes[this.changes.length - 1] ?? -1) + 0.01) * 1000) / 1000);
  chord(c: Told, col: number): ChordAt {
    this.time(c.t);
    return { chord: c.name, col, id: this.id++, ...(c.unsure && { unsure: c.unsure }) };
  }
  /** Bars `from` to `to` of one part, a round a line; a round played again at once is the same line, "×2". */
  rows(bars: Bars, part: Part, from: number, to: number): Line[] {
    const out: Line[] = [];
    let was = '';
    for (let a = from; a < to; ) {
      const own = part.lines?.find((l) => l > a);
      const b = Math.min(to, own ?? (part.lines ? to : part.from + (Math.floor((a - part.from) / part.size) + 1) * part.size));
      const round = Array.from({ length: b - a }, (_, i) => bars.in(a + i)).filter((x) => x.length);
      a = b;
      if (!round.length) continue;
      const names = JSON.stringify(round.map((x) => x.map((c) => c.name)));
      const last = out[out.length - 1];
      if (names === was && last?.kind === 'chords') {
        last.repeat++;
        round.flat().forEach((c) => this.time(c.t));
        continue;
      }
      was = names;
      let col = 0;
      const starts: number[] = [];
      const chords: ChordAt[] = [];
      for (const bar of round) {
        starts.push(chords.length);
        for (const c of bar) {
          chords.push(this.chord(c, col));
          col += c.name.length + 2;
        }
      }
      out.push({ kind: 'chords', chords, repeat: 1, note: '', ...(bars.known ? { bars: starts } : {}) });
    }
    return out;
  }
  /**
   * A line of words with the chords that belong to it: before its first word, over the words, after the last. One that
   * comes while a word is held stands over the syllable sung then, or in a space after the word: no word is pulled apart
   * into letters.
   */
  words(line: LyricLine, chords: Told[], snap: number): Line {
    const sung: [number, number] = [line.start, line.end];
    const early = chords.filter((c) => c.t < line.start - snap);
    // Where each of the others stands: over a letter of a word, or after the word (-1: after it, and after any other there).
    const spots: { k: number; letter: number }[] = [];
    for (const c of chords.slice(early.length)) {
      const was = spots[spots.length - 1];
      let spot = c.t > line.end + 0.15 ? { k: line.words.length, letter: -1 } : this.over(line, c.t);
      // No two in one place, and none before the one it follows: the next syllable, or after the word.
      if (was && (spot.k < was.k || (spot.k === was.k && spot.letter >= 0 && spot.letter <= was.letter) || (spot.k === was.k && was.letter < 0)))
        spot = { k: was.k, letter: (was.letter >= 0 && syllables(line.words[was.k].text).find((x) => x > was.letter)) || -1 };
      spots.push(spot);
    }
    let text = '    '.repeat(early.length);
    const cols = early.map((_, i) => i * 4);
    /** Room for a chord where no word is. */
    const room = () => {
      cols.push(text.length + 1);
      text += '    ';
    };
    line.words.forEach((w, k) => {
      const at = text.length;
      text += `${w.text} `;
      for (const s of spots) if (s.k === k && s.letter >= 0) cols.push(at + s.letter);
      for (const s of spots) if (s.k === k && s.letter < 0) room();
    });
    for (const s of spots) if (s.k === line.words.length) room();
    if (!chords.length) return { kind: 'lyric', text: text.trimEnd(), t: line.start, sung };
    const last = spots[spots.length - 1];
    return { kind: 'pair', chords: chords.map((c, i) => this.chord(c, cols[i])), lyric: last && last.letter < 0 && last.k >= line.words.length - 1 ? text : text.trimEnd(), sung };
  }
  /** The letter being sung at a moment: the beginning of the word nearest to it, or of a syllable inside one that is held long; -1 after that word. */
  private over(line: LyricLine, t: number): { k: number; letter: number } {
    if (line.words.every((w) => w.parts)) return onSyllable(line, t);
    let k = 0;
    while (k + 1 < line.words.length && line.words[k + 1].t <= t) k++;
    const [from, to] = [line.words[k].t, line.words[k + 1]?.t ?? line.end];
    const next = k + 1 < line.words.length;
    if (t - from <= 0.6 && (t - from <= to - t || !next)) return { k, letter: 0 };
    if (next && to - t <= 0.6) return { k: k + 1, letter: 0 };
    const parts = syllables(line.words[k].text);
    const i = Math.min(parts.length - 1, Math.max(1, Math.floor((parts.length * (t - from)) / Math.max(0.01, to - from))));
    return { k, letter: parts[i] || -1 };
  }
}

/** Of words whose syllables have their moments: the one that begins with the chord, or so soon before or after it, s, that it is sung to it; else inside the one being held, or after its word. */
const WITH = 0.4;
function onSyllable(line: LyricLine, t: number): { k: number; letter: number } {
  const all = line.words.flatMap((w, k) => w.parts!.map(([letter, at]) => ({ k, letter, at })));
  const i = Math.max(0, all.filter((s) => s.at <= t + 0.01).length - 1);
  const [on, next] = [all[i], all[i + 1]];
  if (next && next.at - t < Math.min(WITH, t - on.at)) return next;
  if (t - on.at < WITH) return on;
  return next?.k === on.k ? { k: on.k, letter: Math.min(on.letter + 1, next.letter - 1) } : { k: on.k, letter: -1 };
}

/** Where a word's syllables begin, near enough to put a chord over one: each vowel with the consonant before it. A word in another writing is one. */
export function syllables(word: string): number[] {
  const low = word.toLowerCase();
  const sounds = [...low.matchAll(/[aeiouyà-æè-ïò-öù-ÿ]+/g)].map((m) => ({ at: m.index, end: m.index + m[0].length }));
  // "home", "lives", "called": the last e isn't sung.
  const [, before, more] = /([^aeiouy]{1,2})e([sd]?)[^a-z]*$/.exec(low) ?? [];
  const said = /^[^l]l$/.test(before) || (more === 's' && /([szcgx]|[sc]h)$/.test(before)) || (more === 'd' && /[td]$/.test(before));
  if (sounds.length > 1 && before && !said) sounds.pop();
  return sounds.map((v, i) => {
    if (!i) return 0;
    const between = word.slice(sounds[i - 1].end, v.at);
    return v.at - (/(?:[tscpgw]h|[bcdfgkpt][lr]|qu)$/i.test(between) ? 2 : Math.min(1, between.length));
  }).concat(sounds.length ? [] : [0]);
}

/**
 * Lines of words, each as long as it is likely sung. A line's end is known only as the next one's beginning, so one
 * before a pause would be stretched all through it: it is cut to a little over the song's usual pace.
 */
export function sung(lines: RawSyncedLine[]): RawSyncedLine[] {
  const real = lines.filter((l) => /[\p{L}\p{N}]/u.test(l.text)).sort((a, b) => a.start - b.start);
  const letters = (l: RawSyncedLine) => l.text.split(/\s+/).reduce((n, w) => n + Math.max(2, w.length), 0);
  const paces = real.map((l) => (l.end - l.start) / letters(l)).sort((a, b) => a - b);
  const usual = paces[Math.floor(paces.length / 2)] ?? 0;
  return real.map((l) => ((l.end - l.start) / letters(l) > 1.6 * usual ? { ...l, end: l.start + 1.3 * usual * letters(l) } : l));
}

/** The song's words on this recording's clock; null when there are none, or they aren't the ones that were found to go with it. */
export function wordsOf(lines: RawSyncedLine[] | null, ear: Pick<Ear, 'words' | 'seconds'>, of?: { title: string; artist: string }): LyricLine[] | null {
  const w = ear.words;
  if (!lines || !w || lines.length !== w.lines || Math.abs(lines[0].start - w.first) > 0.05) return null;
  // (Counted as they came; shown is only what is sung.)
  const text = onlySung(lines.map((l) => l.text), of);
  // Placed one by one, each line has its own beginning and end, and its words theirs; else all are moved alike.
  const placed = w.at?.flatMap(([n, start, end, words]) =>
    lrcToLyricLines([{ start, end, text: text[n] }]).map((l) => (words?.length === l.words.length ? { ...l, words: l.words.map((x, i) => ({ ...x, t: words[i] })) } : l)),
  );
  const out = (placed ?? lrcToLyricLines(sung(lines.map((l, i) => ({ ...l, text: text[i] }))), { offsetSec: w.shift, scale: 1 })).filter((l) => l.start < ear.seconds);
  return out.length > 1 ? out : null;
}

/** Bars with no words that stand as bars of their own; fewer go with the lines around them. */
const BREAK = 2;

/** The page's sections, and when each of its chords begins, in playing order. */
export function earSheet(ear: Ear, words: LyricLine[] | null): { sections: Section[]; changes: number[] } {
  const chords = told(ear);
  const bars = new Bars(ear, chords);
  const parts = partsOf(ear, bars);
  const w = new Writer();
  const sections: Section[] = [];
  let open: Part | null = null;
  /** The section of the page a part's lines go to: its own when it has a name, or follows one that has. */
  const into = (p: Part): Line[] => {
    if (!sections.length || (p !== open && (p.label || open?.label))) sections.push({ label: p.label, lines: [] });
    open = p;
    return sections[sections.length - 1].lines;
  };
  const partAt = (bar: number) => parts.reduce((on, p) => (p.from <= bar ? p : on));
  /** Bars `from` to `to`, each part's in its own section. */
  const inBars = (from: number, to: number) => {
    for (const [i, p] of parts.entries()) {
      const [a, b] = [Math.max(from, p.from), Math.min(to, parts[i + 1]?.from ?? bars.count)];
      if (a >= b) continue;
      const rows = w.rows(bars, p, a, b);
      if (rows.length) into(p).push(...rows);
    }
  };
  if (!words) {
    inBars(0, bars.told);
    return { sections, changes: w.changes };
  }

  let next = 0;
  /** The chords told before this moment that no line has yet. */
  const upTo = (t: number) => {
    const from = next;
    while (next < chords.length && chords[next].t < t) next++;
    return chords.slice(from, next);
  };
  const gap = (lines: Line[]) => lines.length && lines[lines.length - 1].kind !== 'blank' && lines.push({ kind: 'blank' });
  const snap = Math.min(0.35, bars.early);
  let carried: Told[] = [];
  for (let i = 0; i <= words.length; i++) {
    const [before, line] = [words[i - 1], words[i]] as (LyricLine | undefined)[];
    // The whole bars nobody sings in, between the line before and this one.
    let [from, to] = [before ? bars.of(before.end - bars.early) : 0, line ? bars.of(line.start + bars.early) : bars.told];
    while (from < to && before && bars.at[from] < before.end - bars.early) from++;
    const stands = to - from >= BREAK;
    // Whose the chords in between are: a chord in the bar this line begins in is this line's.
    const cut = stands ? bars.at[from] - bars.early : !line ? Infinity : before ? Math.max(before.end, bars.at[bars.of(line.start)] - bars.early) : -1;
    if (before) {
      const lines = into(partAt(bars.of((before.start + before.end) / 2)));
      const since = words[i - 2];
      if (since && before.start - since.end >= 60 / ear.bpm * (ear.bar?.beats ?? 4)) gap(lines);
      lines.push(w.words(before, [...carried, ...upTo(cut)], snap));
    }
    carried = [];
    if (!stands) continue;
    if (before) gap(sections[sections.length - 1].lines);
    inBars(from, to);
    upTo(bars.at[to] - bars.early);
    if (!line) continue;
    if (sections.length) gap(sections[sections.length - 1].lines);
    // After bars of its own, what is played as the singing goes on is said again.
    const on = bars.first(to);
    if (on && on.name !== REST && !chords.includes(on)) carried = [on];
  }
  for (const s of sections) while (s.lines[s.lines.length - 1]?.kind === 'blank') s.lines.pop();
  return { sections: sections.filter((s) => s.lines.length), changes: w.changes };
}

/** What to do about a recording that isn't in normal tuning: for a phone's line, in a few words, and why. */
export function tuningTo(cents: number): { brief: string; said: string; why: string } {
  const [way, off, by] = [cents > 0 ? 'up' : 'down', cents > 0 ? 'above' : 'below', Math.abs(Math.round(cents))];
  return {
    brief: `tune ${way} ${by >= 40 ? '¼ tone' : `${by} cents`}`,
    said: `tune ${way} ${by >= 40 ? 'a quarter tone' : `${by} cents`} to match the recording`,
    why: `The recording is ${by} cents ${off} normal tuning. To play along, tune every string ${way} by that much (on a tuner: A = ${Math.round(440 * 2 ** (cents / 1200))} Hz instead of 440), then put the capo on. The chords are the same.`,
  };
}

/** The page's song, and the times it follows the recording by. `sheet`: the page of the sheet it stands in for. */
export function earSong(ear: Ear, song: { id: string; title: string; artist: string; sheet: string | null }, words: LyricLine[] | null): { song: Song; sync: ChordTimes } {
  const { sections, changes } = earSheet(ear, words);
  const key = parseKey(ear.key);
  const capo = ear.capo?.fret ?? 0;
  return {
    song: {
      id: `ear-${song.id}`,
      title: song.title,
      artist: song.artist,
      type: 'Chords',
      key: key && transposeKey(key, -capo),
      // (Of chords people wrote down, they wrote down the home note too.)
      keyFromSource: !!ear.written && !!key,
      capo,
      instrument: 'guitar',
      tuningName: 'E A D G B E',
      tuning: parseTuning(undefined),
      bpm: Math.round(ear.bpm),
      beatsPerBar: ear.bar?.beats ?? 4,
      ...(ear.written ? { metre: ear.written.metre } : {}),
      difficulty: '',
      rating: 0,
      votes: 0,
      sections,
      shapes: {},
      strumming: [],
      source: { kind: 'ear', sheet: song.sheet },
    },
    sync: { tempo: ear.bpm, beats: ear.beats, changes, ...(ear.bar ? { bars: ear.bars } : {}) },
  };
}
