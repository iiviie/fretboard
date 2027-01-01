/**
 * Chords by ear: worked out from a song's own recording by a program (lab/ear-chords), with no sheet and
 * no words in them. This is what is kept of them for a song (docs/deploy.md, the play `ear`), and how it is
 * checked: field by field, so nothing else can come along. src/lib/earSheet.ts makes a page of it.
 */
import { mod12, parseChord, parseKey } from './music';

export interface EarChord {
  /** Seconds of the recording. */
  t: number;
  end: number;
  /** As it sounds, with no capo taken off; "N" where none sounds. */
  chord: string;
  /** How sure the listener is of it, 0 to 1: under EAR_SURE it isn't shown, under EAR_FIRM it is shown fainter. */
  sure: number;
}

export interface Ear {
  v: 1;
  by: 'ear';
  /** Which listener heard it, and its version. */
  listener: string;
  /** The recording it was heard on, by its key online: it goes with no other one. */
  audio: string;
  seconds: number;
  key: string | null;
  /** The fret that leaves the most open shapes, and the shape for each chord there. */
  capo: { fret: number; shapes: Record<string, string> } | null;
  bpm: number;
  beats: number[];
  /** Beats a bar, and how well that goes with the bar beginnings heard; null where bars can't be told. */
  bar: { beats: number; sure: number } | null;
  /** When each bar begins. */
  bars: number[];
  chords: EarChord[];
  /** The parts of the song, those of one kind alike: `size` bars, played `times` times from `t` on. */
  sections: { kind: string; t: number; end: number; size: number; times: number }[];
  /**
   * Which words with times go with this recording (LRCLIB's: not kept here, only how many lines they have and when
   * the first begins), and the seconds they have to be moved by, measured on its voice part
   * (scripts/words_shift.py). Null when none do for certain: the chords then stand in bars.
   */
  words: EarWords | null;
  /** How many cents the recording is above normal tuning (440), where that is enough to be heard: a guitar has to be tuned to it. */
  cents?: number;
  /** The recording has little or no guitar: the chords are what one could play to it. */
  noGuitar?: true;
  /** Nobody looked over which parts of it are alike: the page doesn't name them. */
  unnamed?: true;
}

export interface EarWords {
  lines: number;
  first: number;
  shift: number;
  /** Which of LRCLIB's versions of the song they are, by its number there; without it, the one the app's lyrics route picks. */
  id?: number;
  /**
   * Where each line is sung, when they were placed one by one (scripts/words_place.py): [its number among the version's
   * lines, when it begins, when it ends], in the order they are sung. A line that isn't sung on this recording isn't
   * here, one sung again is here again. The shift then says nothing (but for where most of them went). Last, where it
   * was worked out, when each of the line's words begins.
   */
  at?: [line: number, t: number, end: number, words?: number[]][];
}

/** A chord the listener is less sure of than this is a gap on the page, not a guess. */
export const EAR_SURE = 0.5;
/** …and one less sure than this is fainter than the others. */
export const EAR_FIRM = 0.6;
/** Nobody hears a recording that is less than this off from a guitar in tune. */
const CENTS = 15;

/** The key of a recording online: audio/<track>.<sha256-16>.m4a */
const AUDIO = /^audio\/[a-z0-9-]{1,100}\.[0-9a-f]{16}\.m4a$/;
const LISTENER = /^[\w .,+!@()-]{1,100}$/;

const bad = (what: string): never => {
  throw new Error(`these aren’t chords by ear: ${what}`);
};
type Obj = Record<string, unknown>;
const obj = (v: unknown, what: string): Obj => (v && typeof v === 'object' && !Array.isArray(v) ? (v as Obj) : bad(`${what} is missing`));
const num = (v: unknown, what: string, min: number, max: number): number => (typeof v === 'number' && v >= min && v <= max ? v : bad(`${what} is not a number from ${min} to ${max}`));
const list = (v: unknown, what: string, max: number): unknown[] => (Array.isArray(v) && v.length <= max ? v : bad(`${what} is not a list of ${max} at most`));
const rising = (v: unknown, what: string, to: number): number[] => {
  const out = list(v, what, 20_000).map((x) => num(x, what, 0, to));
  return out.every((x, i) => !i || x > out[i - 1]) ? out : bad(`${what} don’t go forward`);
};
const name = (v: unknown): string => (typeof v === 'string' && v.length <= 16 && parseChord(v) ? v : bad(`${JSON.stringify(v)?.slice(0, 30)} is no chord`));

/** Does this shape, with a capo on this fret, sound this chord? */
function sounds(shape: string, fret: number, chord: string): boolean {
  const [s, c] = [parseChord(shape)!, parseChord(chord)!];
  const same = (a: number, b: number) => mod12(a + fret) === mod12(b);
  return same(s.root, c.root) && same(s.bass ?? s.root, c.bass ?? c.root) && s.intervals.join() === c.intervals.join();
}

const whole = (v: unknown, what: string, min: number, max: number): number => (Number.isInteger(v) ? num(v, what, min, max) : bad(`${what} is not a whole number`));

/** Which words go with a recording that lasts until `to`, and where: numbers, and nothing else. */
function wordsIn(w: Obj, to: number): EarWords {
  const lines = num(w.lines, 'lines of words', 2, 2000);
  const placed = w.at !== undefined;
  // (Lines placed one by one may have gone further than one shift for all of them is believed.)
  const reach = placed ? 7200 : 15;
  const out: EarWords = { lines, first: num(w.first, 'the first line’s time', 0, 7200), shift: num(w.shift, 'the words’ shift', -reach, reach) };
  if (w.id !== undefined) out.id = whole(w.id, 'the version of the words', 1, Number.MAX_SAFE_INTEGER);
  if (!placed) return out;
  out.at = list(w.at, 'the lines’ places', 4000).map((x) => {
    const a = list(x, 'a line’s place', 4);
    const t = num(a[1], 'a line’s time', 0, to);
    const end = num(a[2], 'a line’s end', t, to);
    const line = whole(a[0], 'a line’s number', 0, lines - 1);
    if (a[3] === undefined) return [line, t, end];
    const words = list(a[3], 'a line’s words', 200).map((w) => num(w, 'a word’s time', t, end));
    if (!words.length || !words.every((w, i) => !i || w >= words[i - 1])) bad('a line’s words don’t go forward');
    return [line, t, end, words];
  });
  if (out.at.length < 2) bad('hardly a line of words has a place');
  if (!out.at.every((a, i) => !i || (a[1] > out.at![i - 1][1] && a[1] >= out.at![i - 1][2] - 0.01))) bad('the lines of words don’t go forward');
  return out;
}

/** Chords by ear as they are kept: what is known of them and nothing else, or an error in words. */
export function readEar(v: unknown): Ear {
  const o = obj(v, 'the song');
  if (o.v !== 1 || o.by !== 'ear') bad('they don’t say so');
  const listener = typeof o.listener === 'string' && LISTENER.test(o.listener) ? o.listener : bad('the listener isn’t named');
  const audio = typeof o.audio === 'string' && AUDIO.test(o.audio) ? o.audio : bad('the recording isn’t named');
  const seconds = num(o.seconds, 'seconds', 1, 7200);
  const to = seconds + 1;
  const key = o.key === null ? null : typeof o.key === 'string' && parseKey(o.key) ? o.key : bad('the key');
  const chords = list(o.chords, 'chords', 5000).map((x) => {
    const c = obj(x, 'a chord');
    const t = num(c.t, 'a chord’s time', 0, to);
    return { t, end: num(c.end, 'a chord’s end', t, to), chord: c.chord === 'N' ? 'N' : name(c.chord), sure: num(c.sure, 'how sure', 0, 1) };
  });
  if (!chords.every((c, i) => !i || c.t >= chords[i - 1].end - 0.01)) bad('the chords overlap');
  if (!chords.some((c) => c.chord !== 'N' && c.sure >= EAR_SURE)) bad('it is sure of none');
  const b = o.bar === null ? null : obj(o.bar, 'bar');
  const bar = b && { beats: num(b.beats, 'beats a bar', 2, 12), sure: num(b.sure, 'how sure the bars are', 0, 1) };
  const c = o.capo === null ? null : obj(o.capo, 'capo');
  const fret = c ? num(c.fret, 'the capo’s fret', 0, 11) : 0;
  const shapes = c && Object.fromEntries(Object.entries(obj(c.shapes, 'the shapes')).map(([chord, shape]) => [name(chord), name(shape)]));
  for (const [chord, shape] of Object.entries(shapes ?? {})) if (!sounds(shape, fret, chord)) bad(`${shape} with a capo on ${fret} isn’t ${chord}`);
  const sections = list(o.sections, 'sections', 500).map((x) => {
    const s = obj(x, 'a section');
    const t = num(s.t, 'a section’s time', 0, to);
    return {
      kind: typeof s.kind === 'string' && /^[A-Z]$/.test(s.kind) ? s.kind : bad('a section’s kind'),
      t,
      end: num(s.end, 'a section’s end', t, to),
      size: num(s.size, 'a section’s bars', 1, 2000),
      times: num(s.times, 'a section’s rounds', 1, 2000),
    };
  });
  const w = o.words === null ? null : obj(o.words, 'which words go with them');
  const words = w && wordsIn(w, to);
  const more: Pick<Ear, 'cents' | 'noGuitar' | 'unnamed'> = {};
  if (o.cents !== undefined) more.cents = num(o.cents, 'how far off normal tuning', -50, 50);
  if (o.noGuitar !== undefined) more.noGuitar = o.noGuitar === true || bad('whether there is a guitar');
  if (o.unnamed !== undefined) more.unnamed = o.unnamed === true || bad('whether its parts have names');
  return { v: 1, by: 'ear', listener, audio, seconds, key, capo: shapes && { fret, shapes }, bpm: num(o.bpm, 'bpm', 20, 400), beats: rising(o.beats, 'beats', to), bar, bars: rising(o.bars, 'bars', to), chords, sections, words, ...more };
}

/** What the listener wrote (lab/ear-chords' JSON for one song), as it is kept: `audio`, the recording it heard, `listener`, who it is, and the words that go with it. */
export function earFrom(heard: unknown, audio: string, listener: string, words: Ear['words'] = null): Ear {
  const h = obj(heard, 'the song');
  if (h.version !== 1) bad(`version ${JSON.stringify(h.version)}`);
  const bars = h.bar ? list(h.bars, 'bars', 20_000).map((b) => obj(b, 'a bar').t) : [];
  // (A part's rounds begin at its `bar`; a bar left over before the song's first one is no part of it.)
  const sections = h.bar ? list(h.sections, 'sections', 500).map((x) => obj(x, 'a section')).map((s) => ({ ...s, t: bars[s.bar as number] ?? s.t })) : [];
  const cents = typeof h.centsOff === 'number' && Math.abs(h.centsOff) >= CENTS ? h.centsOff : undefined;
  return readEar({ ...h, cents, v: 1, by: 'ear', listener, audio, capo: h.capo ?? null, bars, sections, words });
}
