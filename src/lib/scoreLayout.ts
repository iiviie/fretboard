import { soundingMidi, type Score, type ScoreEvent, type ScoreMeasure, type ScoreNote } from './flat';

export interface PlacedEvent {
  e: ScoreEvent;
  x: number;
}

export interface PlacedMeasure {
  m: ScoreMeasure;
  x: number;
  w: number;
  events: PlacedEvent[];
}

export interface Row {
  measures: PlacedMeasure[];
  from: number;
  to: number;
}

/**
 * Bar `i`'s name, the same one printed over it on the tab (tape and page) and said by the
 * player: the score's own number, so a pickup is bar 0 and the first full bar is bar 1.
 */
export const barName = (score: Pick<Score, 'measures'>, i: number) => score.measures[i]?.number ?? String(i + 1);

/** How many bars "bar n / total" counts: the last bar's number (a pickup isn't counted), else every bar. */
export function barTotal(score: Pick<Score, 'measures'>) {
  const n = Number(score.measures[score.measures.length - 1]?.number);
  return Number.isInteger(n) && n > 0 ? n : score.measures.length;
}

/** The bar (index) holding `beat`: the first bar before the tab starts, the last one after it ends. */
export function barAt(score: Pick<Score, 'measures'>, beat: number) {
  const ms = score.measures;
  let i = 0;
  while (i < ms.length - 1 && beat >= ms[i + 1].start) i++;
  return i;
}

/** Where each bar starts in the recording: on the same beat ⇄ second map as the playhead and the notes. */
export const barTimes = (score: Pick<Score, 'measures'>, toTime: (beat: number) => number) => score.measures.map((m) => toTime(m.start));

/** What's written on the string: the fret, or x for a muted note. */
export const fretText = (n: Pick<ScoreNote, 'fret' | 'dead'>) => (n.dead ? 'x' : String(n.fret));

/** How far a bend goes, as tab writes it: "full", "½", "1½". */
export function bendText(steps: number): string {
  const q = Math.max(1, Math.round(steps * 4));
  const whole = Math.floor(q / 4);
  const part = ['', '¼', '½', '¾'][q % 4];
  return q === 4 ? 'full' : `${whole || ''}${part}`;
}

/** Natural width of each event: proportional to its length, but never so tight that frets collide. */
function eventWidth(e: ScoreEvent, d: Density) {
  const digits = Math.max(1, ...e.notes.map((n) => fretText(n).length + (n.tied ? 2 : 0) + (n.bend ? 1.5 : 0)));
  return Math.max(d.gap + digits * d.char, e.dur * d.beat);
}

interface Density {
  beat: number; // px per quarter note
  gap: number;
  char: number;
  pad: number; // space after a bar line
}

// Roomy on a desktop; on a phone tight enough that two bars share a line.
const WIDE: Density = { beat: 46, gap: 14, char: 7, pad: 14 };
const NARROW: Density = { beat: 22, gap: 8, char: 6.2, pad: 8 };

/** Break the score into rows that fit `width`, then stretch each full row to the edge. */
export function layoutScore(score: Score, width: number, left: number): Row[] {
  const avail = Math.max(200, width - left - 2);
  const d = width < 600 ? NARROW : WIDE;
  const natural = score.measures.map((m) => d.pad + m.events.reduce((s, e) => s + eventWidth(e, d), 0) + 6);
  const rows: Row[] = [];
  let cur: number[] = [];
  let used = 0;
  const flush = (last: boolean) => {
    if (!cur.length) return;
    const nat = cur.reduce((s, i) => s + natural[i], 0);
    const k = last && nat < avail * 0.7 ? 1 : avail / nat;
    let x = left;
    const measures = cur.map((i) => {
      const m = score.measures[i];
      const w = natural[i] * k;
      let ex = x + d.pad * k;
      const events = m.events.map((e) => {
        const p = { e, x: ex + 6 };
        ex += eventWidth(e, d) * k;
        return p;
      });
      const pm = { m, x, w, events };
      x += w;
      return pm;
    });
    rows.push({ measures, from: measures[0].m.start, to: measures[measures.length - 1].m.start + measures[measures.length - 1].m.beats });
    cur = [];
    used = 0;
  };
  natural.forEach((w, i) => {
    if (cur.length && used + w > avail) flush(false);
    cur.push(i);
    used += w;
  });
  flush(true);
  return rows;
}

/** x of a beat inside a row: between the event it falls in and the next one. */
export function xOfBeat(row: Row, beat: number): number | null {
  if (beat < row.from || beat >= row.to) return null;
  const pm = row.measures.find((p) => beat >= p.m.start && beat < p.m.start + p.m.beats);
  if (!pm) return null;
  const evs = pm.events;
  let i = evs.length - 1;
  while (i > 0 && evs[i].e.t > beat) i--;
  const a = evs[i];
  if (!a || a.e.t > beat) {
    const end = evs[0]?.x ?? pm.x + pm.w;
    return pm.x + ((beat - pm.m.start) / Math.max(1e-6, (evs[0]?.e.t ?? pm.m.start + pm.m.beats) - pm.m.start)) * (end - pm.x);
  }
  const nextX = evs[i + 1]?.x ?? pm.x + pm.w;
  const nextT = evs[i + 1]?.e.t ?? pm.m.start + pm.m.beats;
  return a.x + ((beat - a.e.t) / Math.max(1e-6, nextT - a.e.t)) * (nextX - a.x);
}

/* ---------- the tape ---------- */

/** Pixels a second of the tape takes where there's room for it. */
export const TAPE_PX = 118;
/** Between two strings where nothing presses. */
export const TAPE_ROW = 28;

/**
 * How fast the tape runs, in pixels a second. A wide window keeps TAPE_PX. A narrow one slows down
 * until the next two bars are in sight (five seconds of a slow song is enough), but not so far that
 * the numbers of a quick part run into each other: `tight` is the speed that keeps them apart.
 */
export function tapeSpeed({ ahead, bar, tight }: { ahead: number; bar: number; tight: number }): number {
  const two = ahead / Math.min(5, Math.max(1, 2 * bar));
  return Math.round(Math.min(TAPE_PX, Math.max(54, two, Math.min(96, tight))));
}

/** The middle one (a song's usual bar length, whatever its first and last bars are). */
export function median(xs: number[]): number {
  if (!xs.length) return 0;
  const s = [...xs].sort((a, b) => a - b);
  return s[s.length >> 1];
}

/**
 * The speed at which nine in ten numbers clear the next one on their string: `char` is how wide a
 * digit is. Chords and arpeggios need little; a run up one string needs much.
 */
export function tightSpeed(events: ScoreEvent[], times: number[], char: number): number {
  const last = new Map<number, { t: number; w: number }>();
  const need: number[] = [];
  events.forEach((e, i) => {
    if (e.rest) return;
    for (const n of e.notes) {
      if (n.tied) continue;
      const w = fretText(n).length * char;
      const p = last.get(n.string);
      if (p && times[i] > p.t) need.push(((p.w + w) / 2 + 3) / (times[i] - p.t));
      last.set(n.string, { t: times[i], w });
    }
  });
  need.sort((a, b) => a - b);
  return need.length ? need[Math.floor((need.length - 1) * 0.9)] : 0;
}

export interface TapeShape {
  /** Between two strings. */
  row: number;
  /** The chord names' band at the top. */
  chords: number;
  /** The sung line's band under it (0: not drawn). */
  voice: number;
  /** The top string's y. */
  top: number;
  /** The words lane's baseline, or null when there's no lane. */
  words: number | null;
  height: number;
  /** The size of the frets' numbers. */
  font: number;
  /** The section's name stands beside the bar number instead of over it. */
  oneLine: boolean;
}

/**
 * The tape's shape in the `room` there is above the player. Strings come first: the voice's band
 * gives way, then the words lane, then the strings close up; they are never cut or covered. On a
 * `phone` what's left over goes to the words under the tape (`panel` of them), then to the strings.
 */
export function tapeShape(o: { room: number; strings: number; chords: boolean; voice: boolean; words: boolean; phone: boolean; compact: boolean; panel: boolean }): TapeShape {
  const gaps = Math.max(1, o.strings - 1);
  const make = (row: number, voice: number, words: boolean, tight: boolean): TapeShape => {
    // Without a sung line its band is only air over the bar numbers.
    const chords = o.chords ? (tight ? 24 : 26) + (voice ? 10 : 0) : 0;
    const top = chords + (tight ? voice + 22 : (voice || 24) + 26);
    const bottom = top + gaps * row;
    return {
      row,
      chords,
      voice,
      top,
      words: words ? bottom + (tight ? 30 : 40) : null,
      height: bottom + (words ? (tight ? 39 : 62) : tight ? Math.max(8, Math.round(row / 2)) : 26),
      font: Math.round(Math.min(14.5, Math.max(10, row * 0.4464)) * 10) / 10,
      oneLine: tight,
    };
  };
  const usual = make(TAPE_ROW, o.voice ? (o.compact ? 64 : 110) : 0, o.words, false);
  if (!o.phone && (!o.room || usual.height <= o.room)) return usual;

  // Short of room (or a phone): what the strings need first, then what else fits.
  const least = (row: number, voice: number, words: boolean) => make(row, voice, words, true).height;
  let row = TAPE_ROW;
  while (row > 12 && least(row, 0, false) > o.room) row--;
  if (row < TAPE_ROW) return make(row, 0, false, true);
  const words = o.words && least(row, 0, true) <= o.room;
  const fits = (r: number, v: number, under: number) => least(r, v, words) + under <= o.room;
  // Held upright, a phone keeps room for two lines of the words under the tape, then for all of them.
  const upright = o.phone && o.room > 300;
  const [two, all] = upright && o.panel ? [54, 164] : [0, 0];
  let voice = o.voice && (upright || !o.phone) && fits(row, 48, two) ? 48 : 0;
  const grow = (to: number, under: number) => {
    while (o.phone && row < to && fits(row + 1, voice, under)) row++;
  };
  if (voice) while (voice < 64 && fits(row, voice + 1, two)) voice++;
  grow(upright ? 32 : 36, two);
  if (voice) while (voice < 110 && fits(row, voice + 1, all)) voice++;
  grow(36, all);
  return make(row, voice, words, true);
}

export interface TapeNote {
  string: number;
  text: string;
  /** Its number's size, smaller where the next one on the string is close. */
  font: number;
  /** The box behind it. */
  w: number;
  tied: boolean;
  bend?: { text: string; back: boolean };
  /** Slides to the next note on its string: pixels to it, and which way. */
  slide?: { dx: number; up: boolean };
  midi: number;
}

export interface TapeEvent {
  /** Its place in the part's events. */
  i: number;
  t: number;
  /** It stops ringing here. */
  end: number;
  notes: TapeNote[];
  /** Tied notes in it: where each was struck (that number is the one being held). */
  holds: { i: number; string: number }[];
}

/** Every sounding event of a part as the tape draws it: when it rings, its numbers, what is held through it. */
export function tapeEvents(score: Pick<Score, 'tuning' | 'capo'>, events: ScoreEvent[], times: number[], px: number, font: number, phone: boolean): TapeEvent[] {
  const out: TapeEvent[] = [];
  // How far each number is from its nearest neighbour on the string, and the note that follows it there.
  const gaps = new Map<ScoreNote, number>();
  const after = new Map<ScoreNote, { dx: number; fret: number }>();
  const last = new Map<number, { t: number; n: ScoreNote }>();
  events.forEach((e, i) => {
    for (const n of e.rest ? [] : e.notes) {
      if (n.tied) continue;
      const p = last.get(n.string);
      if (p) {
        const dx = (times[i] - p.t) * px;
        gaps.set(n, dx);
        gaps.set(p.n, Math.min(gaps.get(p.n) ?? Infinity, dx));
        after.set(p.n, { dx, fret: n.fret });
      }
      last.set(n.string, { t: times[i], n });
    }
  });
  // Backwards: a ring ends where the next note starts.
  let nextT: number | null = null;
  for (let i = events.length - 1; i >= 0; i--) {
    const e = events[i];
    if (e.rest) continue;
    const t = times[i];
    const ring = Math.max(0.12, Math.min(nextT ?? t + 1, t + e.dur * 1.6) - t);
    const notes = e.notes.map((n): TapeNote => {
      const text = fretText(n);
      const gap = gaps.get(n) ?? Infinity;
      const next = after.get(n);
      // Close to its neighbour (a phone's slower tape): a narrower box, then a smaller number.
      const size = phone ? Math.min(font, Math.max(9.5, (gap - 1) / (text.length * 0.608))) : font;
      const wide = text.length * (phone ? size * 0.608 : 7.6);
      return {
        string: n.string,
        text,
        font: Math.round(size * 10) / 10,
        w: phone ? Math.max(wide, Math.min(wide + 8, gap - 2)) : wide + 8,
        tied: n.tied,
        midi: soundingMidi(score, n),
        ...(n.bend && !n.tied ? { bend: { text: bendText(n.bend), back: !!n.bendBack } } : {}),
        ...(n.slide && next && next.fret !== n.fret ? { slide: { dx: next.dx, up: next.fret > n.fret } } : {}),
      };
    });
    out.push({ i, t, end: t + ring, notes, holds: [] });
    nextT = t;
  }
  out.reverse();
  // What a tie holds: where that note was struck.
  const struck = new Map<number, number>();
  for (const e of out)
    for (const n of e.notes) {
      if (!n.tied) struck.set(n.string, e.i);
      else if (struck.has(n.string)) e.holds.push({ i: struck.get(n.string)!, string: n.string });
    }
  return out;
}

/* ---------- the page layout ---------- */

export interface PageShape {
  /** Between two strings. */
  row: number;
  /** Air over the staff, for the bar numbers (the chord names come above it). */
  head: number;
  chords: number;
  /** From the lowest string to its rhythm, and the rhythm's height. */
  drop: number;
  stem: number;
  foot: number;
  /** One row of tab, whole. */
  height: number;
}

/** A row of tab as it's drawn with room, then two tighter ones: the strings give a little, the air gives most. */
const PAGE_ROWS = [
  { row: 14, head: 28, chords: 26, drop: 12, stem: 20, foot: 12 },
  { row: 13, head: 19, chords: 23, drop: 9, stem: 15, foot: 6 },
  { row: 12, head: 17, chords: 22, drop: 7, stem: 12, foot: 4 },
];

/** Between two rows. */
export const PAGE_GAP = 6;
/** The words over the page: their gap, and a line's height; the whole panel has three lines and the section's name. */
export const PAGE_WORDS = { gap: 14, line: 25, section: 20, lines: 3 };

/** The page's own gap under the settings. */
export const pageGap = (room: number) => (room < 300 ? 4 : 18);

/**
 * How the page layout fills its `room` (the height between the settings and the player): two rows of
 * tab, so you can read across the turn. For them the words give up lines (they're `words` when the
 * song has any), then the rows close up; where two can't fit, one row stands with what's left.
 */
export function pageShape(o: { room: number; strings: number; chords: boolean; words: boolean }): { shape: PageShape; lines: number } {
  const shapes = PAGE_ROWS.map((r): PageShape => {
    const chords = o.chords ? r.chords : 0;
    return { ...r, chords, height: r.head + chords + (o.strings - 1) * r.row + r.drop + r.stem + r.foot };
  });
  const words = (n: number) => (n ? PAGE_WORDS.gap + n * PAGE_WORDS.line + (n === PAGE_WORDS.lines ? PAGE_WORDS.section : 0) : 0);
  const fits = (s: PageShape, n: number, rows: number) => rows * s.height + (rows - 1) * PAGE_GAP + words(n) + pageGap(o.room) <= o.room;
  const [roomy, tight, tiny] = shapes;
  const lines = o.words ? [3, 2, 1, 0] : [0];
  const tries: [PageShape, number][] = [
    ...lines.filter((n) => n >= 2 || !o.words).map((n): [PageShape, number] => [roomy, n]),
    ...lines.filter((n) => n < 3).map((n): [PageShape, number] => [tight, n]),
    ...lines.filter((n) => n < 2).map((n): [PageShape, number] => [tiny, n]),
  ];
  const two = tries.find(([s, n]) => fits(s, n, 2));
  const [shape, n] = two ?? shapes.flatMap((s) => lines.map((k): [PageShape, number] => [s, k])).find(([s, k]) => fits(s, k, 1)) ?? [tiny, 0];
  return { shape, lines: n };
}

/** How far a thumb's tap may be from the number it was meant for, in px. */
const THUMB = 26;

/**
 * The event of the number a tap was nearest to, across and between the strings: at the time `t`, at the
 * height of string `at` (0 the lowest, 1.5 halfway from the second to the third). Null when nothing was near.
 */
export function nearestNote(notes: Pick<TapeEvent, 'i' | 't' | 'notes'>[], t: number, at: number, px: number, row: number): number | null {
  let best: number | null = null;
  let least = Infinity;
  for (const e of notes) {
    const dx = (e.t - t) * px;
    if (Math.abs(dx) > THUMB) continue;
    for (const n of e.notes) {
      const d = Math.hypot(dx, (n.string - at) * row);
      if (!n.tied && d < least) [best, least] = [e.i, d];
    }
  }
  return best;
}
