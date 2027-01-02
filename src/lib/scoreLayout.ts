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

/** Natural width of each event: proportional to its length, but never so tight that frets collide, nor the syllables under them (`under`: how wide the one of an event is). */
function eventWidth(e: ScoreEvent, d: Density, under?: Map<ScoreEvent, number>) {
  const digits = Math.max(1, ...e.notes.map((n) => fretText(n).length + (n.tied ? 2 : 0) + (n.bend ? 1.5 : 0)));
  return Math.max(d.gap + digits * d.char, e.dur * d.beat, under?.get(e) ?? 0);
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
export function layoutScore(score: Score, width: number, left: number, under?: Map<ScoreEvent, number>): Row[] {
  const avail = Math.max(200, width - left - 2);
  const d = width < 600 ? NARROW : WIDE;
  const natural = score.measures.map((m) => d.pad + m.events.reduce((s, e) => s + eventWidth(e, d, under), 0) + 6);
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
        ex += eventWidth(e, d, under) * k;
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

/** Three in the time of two: where each such group's "3" stands, between its first note and its last. */
export function threes(row: Row): number[] {
  return row.measures.flatMap(({ events }) => {
    const out: number[] = [];
    let from = -1;
    events.forEach(({ e, x }, i) => {
      if (!e.three) return void (from = -1);
      if (from < 0) from = i;
      // (A group is over where it has filled halves of a beat again.)
      const halves = (e.t + e.dur - events[from].e.t) * 2;
      if (Math.abs(halves - Math.round(halves)) > 1e-3) return;
      out.push((events[from].x + x) / 2);
      from = -1;
    });
    return out;
  });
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
 * until the next two bars are in sight (five seconds of a slow song is enough); what's too quick to
 * read at that is drawn wider where it stands (tapeScale).
 */
export function tapeSpeed({ ahead, bar }: { ahead: number; bar: number }): number {
  return Math.round(Math.min(TAPE_PX, Math.max(54, ahead / Math.min(5, Math.max(1, 2 * bar)))));
}

/** The middle one (a song's usual bar length, whatever its first and last bars are). */
export function median(xs: number[]): number {
  if (!xs.length) return 0;
  const s = [...xs].sort((a, b) => a - b);
  return s[s.length >> 1];
}

/** A mono digit's width, by its size. */
const DIGIT = 0.608;
/** Between two numbers on a string, at least; and the smallest they get in a run. */
const APART = 3;
const RUN_FONT = 12;

/** Where each moment stands on the tape, in pixels, and back. */
export interface TapeScale {
  x: (t: number) => number;
  t: (x: number) => number;
}

/** A tape that runs `px` a second all along. */
export const evenScale = (px: number): TapeScale => ({ x: (t) => t * px, t: (x) => x / px });

/** A stretch of the tape, between two moments, that has to be at least `px` long. */
export interface Stretch {
  from: number;
  to: number;
  px: number;
}

/** A tape that runs at `px` a second, and wider only through the `needs` that are longer than that. */
export function stretched(px: number, needs: Stretch[]): TapeScale {
  const tight = needs.filter((n) => n.to > n.from && n.px > (n.to - n.from) * px);
  if (!tight.length) return evenScale(px);
  // Where the speed may change, and how fast the tape runs from each of those to the next.
  const at = [...new Set(tight.flatMap((n) => [n.from, n.to]))].sort((a, b) => a - b);
  const speed = at.map(() => px);
  const place = new Map(at.map((t, k) => [t, k]));
  for (const n of tight) for (let k = place.get(n.from)!; k < place.get(n.to)!; k++) speed[k] = Math.max(speed[k], n.px / (n.to - n.from));
  const xs = [at[0] * px];
  for (let k = 1; k < at.length; k++) xs.push(xs[k - 1] + (at[k] - at[k - 1]) * speed[k - 1]);
  /** The last of `list` at or before `v` (-1: none is). */
  const find = (list: number[], v: number) => {
    let lo = -1;
    let hi = list.length - 1;
    while (lo < hi) {
      const mid = (lo + hi + 1) >> 1;
      if (list[mid] <= v) lo = mid;
      else hi = mid - 1;
    }
    return lo;
  };
  return {
    x(t) {
      const k = find(at, t);
      return k < 0 ? t * px : xs[k] + (t - at[k]) * speed[k];
    },
    t(x) {
      const k = find(xs, x);
      return k < 0 ? x / px : at[k] + (x - xs[k]) / speed[k];
    },
  };
}

/**
 * What couldn't be read at a phone's speed: where two numbers follow each other on a string so soon that they'd touch, the stretch between them is drawn as
 * long as they need. (A tape wide enough for a song's fastest run would show half a bar of the rest.)
 */
export function numberStretches(events: ScoreEvent[], times: number[], font: number): Stretch[] {
  const out: Stretch[] = [];
  const last = new Map<number, { t: number; w: number }>();
  const size = Math.min(font, RUN_FONT);
  events.forEach((e, i) => {
    for (const n of e.rest ? [] : e.notes) {
      if (n.tied) continue;
      const w = fretText(n).length * size * DIGIT;
      const p = last.get(n.string);
      if (p) out.push({ from: p.t, to: times[i], px: (p.w + w) / 2 + APART });
      last.set(n.string, { t: times[i], w });
    }
  });
  return out;
}

/** A phone's tape: `px` a second, and wider where the numbers need it. */
export const tapeScale = (events: ScoreEvent[], times: number[], px: number, font: number): TapeScale => stretched(px, numberStretches(events, times, font));

/** Words that each stand at their own moment: from one to the next, as long as it is wide and the gap after it. */
export const wordStretches = (words: { t: number; wide: number; gap: number }[]): Stretch[] => words.slice(1).map((w, i) => ({ from: words[i].t, to: w.t, px: words[i].wide + w.gap }));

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
  /** The box behind it, and whether it's only clear ground (no edge: its neighbour is too near). */
  w: number;
  bare: boolean;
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
  /** Drawn fainter (./flat.ts ScoreEvent). */
  faint?: true;
  /** Tied notes in it: where each was struck (that number is the one being held). */
  holds: { i: number; string: number }[];
}

/** Every sounding event of a part as the tape draws it: when it rings, its numbers, what is held through it. */
export function tapeEvents(score: Pick<Score, 'tuning' | 'capo'>, events: ScoreEvent[], times: number[], scale: TapeScale, font: number, phone: boolean): TapeEvent[] {
  const out: TapeEvent[] = [];
  // The number before and after each one on its string, and how far they are.
  const pairs: { a: ScoreNote; b: ScoreNote; dx: number }[] = [];
  const after = new Map<ScoreNote, { dx: number; fret: number }>();
  const last = new Map<number, { t: number; n: ScoreNote }>();
  events.forEach((e, i) => {
    for (const n of e.rest ? [] : e.notes) {
      if (n.tied) continue;
      const p = last.get(n.string);
      if (p) {
        const dx = scale.x(times[i]) - scale.x(p.t);
        pairs.push({ a: p.n, b: n, dx });
        after.set(p.n, { dx, fret: n.fret });
      }
      last.set(n.string, { t: times[i], n });
    }
  });
  // On a phone, close to its neighbour: a smaller number, then a narrower box, in the end none at all.
  const sizes = new Map<ScoreNote, number>();
  const sizeOf = (n: ScoreNote) => sizes.get(n) ?? font;
  const wide = (n: ScoreNote) => fretText(n).length * (phone ? sizeOf(n) * DIGIT : 7.6);
  /** The room beside each number to its nearest neighbour: half of what's between the two. */
  const air = new Map<ScoreNote, number>();
  const least = (m: Map<ScoreNote, number>, n: ScoreNote, v: number, most: number) => m.set(n, Math.min(m.get(n) ?? most, v));
  if (phone) {
    for (const { a, b, dx } of pairs) {
      const fits = Math.floor(((dx - APART) / (((fretText(a).length + fretText(b).length) / 2) * DIGIT)) * 10 + 0.01) / 10;
      for (const n of [a, b]) least(sizes, n, Math.max(9, fits), font);
    }
    for (const { a, b, dx } of pairs) for (const n of [a, b]) least(air, n, Math.max(0.5, (dx - (wide(a) + wide(b)) / 2) / 2), Infinity);
  }
  // Backwards: a ring ends where the next note starts.
  let nextT: number | null = null;
  for (let i = events.length - 1; i >= 0; i--) {
    const e = events[i];
    if (e.rest) continue;
    const t = times[i];
    const ring = Math.max(0.12, Math.min(nextT ?? t + 1, t + e.dur * 1.6) - t);
    const notes = e.notes.map((n): TapeNote => {
      const next = after.get(n);
      const room = air.get(n) ?? Infinity;
      // With an edge, two boxes keep a pixel between them; without, they meet (no crumb of a ring shows).
      const bare = room < 2.25;
      return {
        string: n.string,
        text: fretText(n),
        font: sizeOf(n),
        w: wide(n) + 2 * Math.min(4, bare ? room : room - 0.5),
        bare,
        tied: n.tied,
        midi: soundingMidi(score, n),
        ...(n.bend && !n.tied ? { bend: { text: bendText(n.bend), back: !!n.bendBack } } : {}),
        ...(n.slide && next && next.fret !== n.fret ? { slide: { dx: next.dx, up: next.fret > n.fret } } : {}),
      };
    });
    out.push({ i, t, end: t + ring, notes, holds: [], ...(e.faint && { faint: e.faint }) });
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
  /** Of the foot, what the words under the notes take. */
  under: number;
  /** One row of tab, whole. */
  height: number;
}

/** A row of tab as it's drawn with room, then two tighter ones: the strings give a little, the air gives most. */
const PAGE_ROWS = [
  { row: 14, head: 28, chords: 26, drop: 12, stem: 20, foot: 12 },
  { row: 13, head: 19, chords: 23, drop: 9, stem: 15, foot: 6 },
  { row: 12, head: 16, chords: 20, drop: 6, stem: 11, foot: 3 },
];

/** Between two rows. */
export const PAGE_GAP = 6;
/** The words over the page: their gap, and a line's height; the whole panel has three lines and the section's name. */
export const PAGE_WORDS = { gap: 14, line: 25, section: 20, lines: 3 };

/** A line of words under a row's notes. */
export const PAGE_UNDER = 18;

/** The page's own gap under the settings. */
export const pageGap = (room: number) => (room < 300 ? 4 : 18);

/**
 * How the page layout fills its `room` (the height between the settings and the player): two rows of
 * tab, so you can read across the turn. For them the words give up lines (they're `words` when the
 * song has any), then the rows close up; where two can't fit, one row stands with what's left.
 */
export function pageShape(o: { room: number; strings: number; chords: boolean; words: boolean; /** Words stand under the notes of each row, not over the page. */ under?: boolean }): { shape: PageShape; lines: number } {
  const shapes = PAGE_ROWS.map((r): PageShape => {
    const chords = o.chords ? r.chords : 0;
    const under = o.under ? PAGE_UNDER : 0;
    const foot = r.foot + under;
    return { ...r, chords, foot, under, height: r.head + chords + (o.strings - 1) * r.row + r.drop + r.stem + foot };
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
export function nearestNote(notes: Pick<TapeEvent, 'i' | 't' | 'notes'>[], t: number, at: number, scale: TapeScale, row: number): number | null {
  const here = scale.x(t);
  let best: number | null = null;
  let least = Infinity;
  for (const e of notes) {
    const dx = scale.x(e.t) - here;
    if (Math.abs(dx) > THUMB) continue;
    for (const n of e.notes) {
      const d = Math.hypot(dx, (n.string - at) * row);
      if (!n.tied && d < least) [best, least] = [e.i, d];
    }
  }
  return best;
}
