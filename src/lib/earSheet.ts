/**
 * A page of the chords by ear (src/lib/ear.ts): the same Song and times a chord sheet that was lined up has,
 * so everything a chords page does, it does with these too. With the song's words (the app's own lyrics
 * route), each chord stands over the word sung then, and a break stands in bars between them; without words
 * the whole song stands in bars, a round that comes back at once written once, "×3".
 */
import { EAR_SURE, type Ear } from './ear';
import { lrcToLyricLines, type LyricLine, type RawSyncedLine } from './lyrics';
import { normalizeSymbol, parseKey, parseTuning, prefersFlats, transposeChord, transposeKey } from './music';
import { REST, type ChordAt, type Line, type Section } from './sheet';
import type { Song } from './song';
import type { ChordTimes } from './track';

interface Told {
  t: number;
  name: string;
}

/**
 * What is told, moment by moment, from the first chord on: each chord as it is played with the capo, and REST
 * where none sounds or the listener was less than half sure.
 */
export function told(ear: Ear): Told[] {
  const fret = ear.capo?.fret ?? 0;
  const key = parseKey(ear.key);
  const flats = prefersFlats(key && transposeKey(key, -fret));
  const written = (c: string) => (!fret ? c : (ear.capo!.shapes[c] ?? normalizeSymbol(transposeChord(c, -fret, flats))));
  const out: Told[] = [];
  const say = (t: number, name: string) => {
    const last = out[out.length - 1];
    if (last ? last.name !== name : name !== REST) out.push({ t, name });
  };
  let end = 0;
  for (const c of ear.chords) {
    if (c.t - end > 0.05) say(end, REST);
    say(c.t, c.chord === 'N' || c.sure < EAR_SURE ? REST : written(c.chord));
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
    return on && (on.t >= t - this.early ? on : { t, name: on.name });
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
}

/**
 * The song's parts. Those that come back later carry a name, "part 1", where such parts make up half of the
 * song or more; in one that hardly comes back to anything, names would say nothing.
 */
function partsOf(ear: Ear, bars: Bars): Part[] {
  const nearest = (t: number) => bars.at.reduce((best, x, i) => (i < bars.count && Math.abs(x - t) < Math.abs(bars.at[best] - t) ? i : best), 0);
  const found = bars.known ? ear.sections : [];
  const again = (kind: string) => found.filter((s) => s.kind === kind).length > 1;
  const share = found.reduce((sum, s) => sum + (again(s.kind) ? s.size * s.times : 0), 0) / Math.max(1, bars.count);
  const names = new Map<string, string>();
  const out: Part[] = found.map((s) => {
    if (share >= 0.5 && again(s.kind) && !names.has(s.kind)) names.set(s.kind, `part ${names.size + 1}`);
    return { label: names.get(s.kind) ?? null, from: nearest(s.t), size: s.size > 16 ? 4 : s.size };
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
    return { chord: c.name, col, id: this.id++ };
  }
  /** Bars `from` to `to` of one part, a round a line; a round played again at once is the same line, "×2". */
  rows(bars: Bars, part: Part, from: number, to: number): Line[] {
    const out: Line[] = [];
    let was = '';
    for (let a = from; a < to; ) {
      const b = Math.min(to, part.from + (Math.floor((a - part.from) / part.size) + 1) * part.size);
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
  /** A line of words with the chords that belong to it: before its first word, over the words, after the last. */
  words(line: LyricLine, chords: Told[], snap: number): Line {
    const early = chords.filter((c) => c.t < line.start - snap);
    let text = '    '.repeat(early.length);
    const at = line.words.map((w) => {
      const col = text.length;
      text += `${w.text} `;
      return col;
    });
    text = text.trimEnd();
    if (!chords.length) return { kind: 'lyric', text, t: line.start, sung: [line.start, line.end] };
    let last = -1;
    const placed = chords.map((c, i) => {
      let col: number;
      if (i < early.length) col = i * 4;
      else if (c.t > line.end + 0.15) {
        col = Math.max(text.length, last + 1) + 2;
        text = text.padEnd(col + 2);
      } else {
        col = this.over(line, at, c.t);
        // Two over one word: the second goes on to the next word, or stands a letter on.
        if (col <= last) col = at.find((x) => x > last) ?? last + 1;
      }
      last = col;
      return this.chord(c, col);
    });
    return { kind: 'pair', chords: placed, lyric: text, sung: [line.start, line.end] };
  }
  /** The letter being sung at a moment: the beginning of the word nearest to it, or a place inside one that is held long. */
  private over(line: LyricLine, at: number[], t: number): number {
    let k = 0;
    while (k + 1 < line.words.length && line.words[k + 1].t <= t) k++;
    const [from, to] = [line.words[k].t, line.words[k + 1]?.t ?? line.end];
    const next = k + 1 < line.words.length;
    if (t - from <= 0.6 && (t - from <= to - t || !next)) return at[k];
    if (next && to - t <= 0.6) return at[k + 1];
    const size = line.words[k].text.length;
    return at[k] + (size < 2 ? size : Math.min(size - 1, Math.max(1, Math.round((size * (t - from)) / Math.max(0.01, to - from)))));
  }
}

/**
 * Lines of words, each as long as it is likely sung. A line's end is known only as the next one's beginning, so one
 * before a pause would be stretched all through it: it is cut to a little over the song's usual pace.
 */
function sung(lines: RawSyncedLine[]): RawSyncedLine[] {
  const real = lines.filter((l) => /[\p{L}\p{N}]/u.test(l.text)).sort((a, b) => a.start - b.start);
  const letters = (l: RawSyncedLine) => l.text.split(/\s+/).reduce((n, w) => n + Math.max(2, w.length), 0);
  const paces = real.map((l) => (l.end - l.start) / letters(l)).sort((a, b) => a - b);
  const usual = paces[Math.floor(paces.length / 2)] ?? 0;
  return real.map((l) => ((l.end - l.start) / letters(l) > 1.6 * usual ? { ...l, end: l.start + 1.3 * usual * letters(l) } : l));
}

/** The song's words on this recording's clock; null when there are none, or they aren't the ones that were found to go with it. */
export function wordsOf(lines: RawSyncedLine[] | null, ear: Pick<Ear, 'words' | 'seconds'>): LyricLine[] | null {
  const w = ear.words;
  if (!lines || !w || lines.length !== w.lines || Math.abs(lines[0].start - w.first) > 0.05) return null;
  // Placed one by one, each line has its own beginning and end; else all are moved alike.
  const out = (w.at ? lrcToLyricLines(w.at.map(([n, start, end]) => ({ start, end, text: lines[n].text }))) : lrcToLyricLines(sung(lines), { offsetSec: w.shift, scale: 1 })).filter((l) => l.start < ear.seconds);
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
      keyFromSource: false,
      capo,
      instrument: 'guitar',
      tuningName: 'E A D G B E',
      tuning: parseTuning(undefined),
      bpm: Math.round(ear.bpm),
      beatsPerBar: ear.bar?.beats ?? 4,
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
