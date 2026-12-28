/**
 * What a person says of the guitar in a video: how it is tuned, and where a capo sits
 * (docs/video-tabs.md). The page and the Worker both ask here before anything is sent or stored.
 * The reader reads the same texts by the same rules (video2tab's strung.py); fixtures/tuningsSaid.json
 * is what it makes of them, so the two can't drift apart unnoticed. Pure.
 */

/** What was said; a part nobody said isn't there, and the reader then looks for itself. */
export interface Said {
  /** A name from KNOWN, or six notes, the lowest string first: "C G D G A D". */
  tuning?: string;
  /** The fret it sits on; 0: there is none. */
  capo?: number;
}

/** The strings in standard tuning (MIDI), the lowest first. */
const OPEN = [40, 45, 50, 55, 59, 64];

/** The tunings that have a name, as the reader calls them, and how far each string is off standard, the lowest first. */
const KNOWN: Readonly<Record<string, readonly number[]>> = {
  standard: [0, 0, 0, 0, 0, 0],
  'half a step down': [-1, -1, -1, -1, -1, -1],
  'a whole step down': [-2, -2, -2, -2, -2, -2],
  'drop D': [-2, 0, 0, 0, 0, 0],
  'drop C sharp': [-3, -1, -1, -1, -1, -1],
  'drop C': [-4, -2, -2, -2, -2, -2],
  'open G': [-2, -2, 0, 0, 0, -2],
  'open D': [-2, 0, 0, -1, -2, -2],
  DADGAD: [-2, 0, 0, 0, -2, -2],
};
export const TUNING_NAMES: readonly string[] = Object.keys(KNOWN);

/** No tuning is said in more characters than this. */
export const SAID_MAX = 60;
export const CAPO_MAX = 11;
/** Semitones: further from standard a string hangs loose, or breaks. */
const LOWEST = -7;
const HIGHEST = 4;

// (Its spaces don't break: the six stay on one line.)
const HOW = 'say its six strings, the lowest first, like D\u00a0A\u00a0D\u00a0G\u00a0B\u00a0E';

/** What was said is no tuning, or no place for a capo; the message says so to the person. */
export class Unclear extends Error {}

const LETTERS: Readonly<Record<string, number>> = { C: 0, D: 2, E: 4, F: 5, G: 7, A: 9, B: 11 };
const mod = (n: number, by: number) => ((n % by) + by) % by;

/** The six notes in the order they were said, spelled plainly: "E", "F#", "Bb". */
function notes(said: string): string[] {
  let words = said.trim().split(/[\s,;/-]+/);
  if (words.length === 1) {
    // DADGBE, EbAbDbGbBbEb; written small throughout, a b can only be the note.
    const [w] = words;
    const small = w === w.toLowerCase() && w !== w.toUpperCase();
    words = (small ? w.toUpperCase() : w).match(/[A-G][#b♯♭]?|e$|./gu) ?? [];
  }
  const found = words.map((w) => /^([A-Ga-g])([#b♯♭]?)$/.exec(w));
  if (found.length !== 6 || !found.every((m) => m)) throw new Unclear(`that tuning isn’t clear · ${HOW}`);
  return found.map((m) => m![1].toUpperCase() + m![2].replace('♯', '#').replace('♭', 'b'));
}

const nameOf = (off: readonly number[]) => TUNING_NAMES.find((n) => KNOWN[n].every((by, i) => by === off[i]));

function read(said: string): { off: readonly number[]; words: string } {
  if (said.length > SAID_MAX) throw new Unclear('that tuning is too long · six strings are enough');
  const name = said.toLowerCase().replaceAll('#', ' sharp').trim().split(/\s+/).join(' ');
  const known = TUNING_NAMES.find((n) => n.toLowerCase() === name);
  if (known) return { off: KNOWN[known], words: known };
  const six = notes(said);
  // Each string is turned the shortest way to its note; six semitones go down.
  const off = six.map((n, i) => mod(LETTERS[n[0]] + (n[1] === '#' ? 1 : n[1] === 'b' ? -1 : 0) - OPEN[i] + 6, 12) - 6);
  const midi = off.map((by, i) => OPEN[i] + by);
  if (!off.every((by) => by >= LOWEST && by <= HIGHEST) || midi.some((m, i) => i > 0 && m < midi[i - 1])) throw new Unclear('no guitar is tuned like that, or its strings are in another order · the lowest comes first');
  return { off, words: nameOf(off) ?? six.join(' ') };
}

/** A tuning as it is sent and stored: by its name when it has one, else its six notes. Unclear when it is none. */
export const tuningSaid = (said: string): string => read(said).words;

/** Why this is no tuning, in plain words; null when it is one, or nothing was said. */
export function tuningProblem(said: string): string | null {
  if (!said.trim()) return null;
  try {
    return read(said) && null;
  } catch (e) {
    if (e instanceof Unclear) return e.message;
    throw e;
  }
}

/** The strings of a tuning (MIDI), the lowest first. Unclear when it is none. */
export const stringsOf = (said: string): number[] => read(said).off.map((by, i) => OPEN[i] + by);

/** The fret a capo sits on, from its text in an address. Unclear when none can sit there. */
export function capoSaid(said: string): number {
  if (/^\d{1,2}$/.test(said) && Number(said) <= CAPO_MAX) return Number(said);
  throw new Unclear(`a capo sits on a fret from 1 to ${CAPO_MAX} · 0 says that there is none`);
}

/** "drop D, capo 2": what was said, or what a tab goes by, in a few words. A capo of 0 isn't worth a word. */
export const saidWords = ({ tuning, capo }: Said): string => [tuning === 'standard' ? 'standard tuning' : tuning, capo ? `capo ${capo}` : ''].filter(Boolean).join(', ');
