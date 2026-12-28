/**
 * The tab a reader hands in (docs/video-tabs.md, "The result"), checked before it is stored: every
 * field of the right kind and within what a guitar can be, anything else left out. The reader opens
 * strangers' files, so what it sends is read like a stranger's too. Pure.
 */
import { CAPO_MAX } from '../src/lib/strung';
import { ApiError } from './http';

/** The most a stored tab may take, as text. */
export const TAB_MAX = 2 * 1024 * 1024;

const HOWS = ['pick', 'hammer', 'pull', 'slide', 'bend', 'tap'];
const FRETS = ['sure', 'partly', 'unsure', 'sound'];
const MAX_NOTES = 20_000;
const MAX_BEATS = 5_000;
const MAX_GUITARS = 8;

type Fields = Record<string, unknown>;

const no = (what: string): never => {
  throw new ApiError(400, `tab: ${what}`);
};

function fields(v: unknown, what: string): Fields {
  return v && typeof v === 'object' && !Array.isArray(v) ? (v as Fields) : no(`${what} must be an object`);
}

function num(v: unknown, what: string, min: number, max: number, whole = false): number {
  if (typeof v !== 'number' || !Number.isFinite(v) || v < min || v > max || (whole && !Number.isInteger(v))) return no(`${what} must be a ${whole ? 'whole ' : ''}number from ${min} to ${max}`);
  return v;
}

function text(v: unknown, what: string, max: number): string {
  // eslint-disable-next-line no-control-regex
  return typeof v === 'string' && v.length <= max ? v.replace(/[\u0000-\u001f\u007f]/g, ' ') : no(`${what} must be text of at most ${max} characters`);
}

function list(v: unknown, what: string, min: number, max: number): unknown[] {
  return Array.isArray(v) && v.length >= min && v.length <= max ? v : no(`${what} must be a list of ${min} to ${max}`);
}

const one = (v: unknown, what: string, of: string[]): string => (of.includes(v as string) ? (v as string) : no(`${what} is one of ${of.join(', ')}`));

/** A number that may be missing. */
const maybe = (v: unknown, what: string, min: number, max: number): number | null => (v === undefined || v === null ? null : num(v, what, min, max));

function note(v: unknown, at: string, seconds: number, strings: number, guitars: number) {
  const n = fields(v, at);
  // A last note may ring a little past the end of the video.
  const t = num(n.t, `${at}.t`, 0, seconds + 1);
  const peak = maybe(n.peak, `${at}.peak`, 0, 140);
  const conf = maybe(n.conf, `${at}.conf`, 0, 1);
  return {
    t,
    off: num(n.off, `${at}.off`, t, seconds + 30),
    string: num(n.string, `${at}.string`, 0, strings - 1, true),
    fret: num(n.fret, `${at}.fret`, 0, 36, true),
    midi: num(n.midi, `${at}.midi`, 0, 127),
    how: one(n.how, `${at}.how`, HOWS),
    ...(peak === null ? {} : { peak }),
    ...(conf === null ? {} : { conf }),
    ...(n.vibrato === true ? { vibrato: true } : {}),
    g: num(n.g ?? 0, `${at}.g`, 0, guitars - 1, true),
  };
}

/** A reader's tab, checked: the text that is stored, and what the Worker itself needs of it. */
export interface StoredTab {
  text: string;
  /** How long the video really is: the reader measured the file. */
  seconds: number;
  notes: number;
}

/** The tab as it is stored: JSON text of only the fields the contract names, its notes by time. 400 in plain words otherwise. */
export function storedTab(raw: unknown): StoredTab {
  const b = fields(raw, 'it');
  if (b.version !== 1) no('version must be 1');
  const seconds = num(b.seconds, 'seconds', 0.1, 3600);
  const tuning = list(b.tuning, 'tuning', 4, 12).map((m, i) => num(m, `tuning[${i}]`, 0, 127, true));
  const guitars = list(b.guitars, 'guitars', 1, MAX_GUITARS).map((g, i) => text(g, `guitars[${i}]`, 60));
  const expect = maybe(b.expect, 'expect', 0, 1);
  // Only when somebody said that one sits there, or a tab printed in the picture shows it.
  const capo = maybe(b.capo, 'capo', 0, CAPO_MAX);
  const out = {
    version: 1,
    seconds,
    tuning,
    tuningName: text(b.tuningName, 'tuningName', 60),
    ...(capo ? { capo: num(capo, 'capo', 1, CAPO_MAX, true) } : {}),
    frets: one(b.frets, 'frets', FRETS),
    // Up to four sentences: how far the neck was read, what can't be played in the tuning that was said, what else sounds, what is missing.
    fretsWords: text(b.fretsWords ?? '', 'fretsWords', 1000),
    ...(expect === null ? {} : { expect }),
    bpm: maybe(b.bpm, 'bpm', 20, 400),
    beats: list(b.beats ?? [], 'beats', 0, MAX_BEATS).map((s, i) => num(s, `beats[${i}]`, 0, seconds + 1)),
    guitars,
    notes: list(b.notes, 'notes', 0, MAX_NOTES)
      .map((n, i) => note(n, `notes[${i}]`, seconds, tuning.length, guitars.length))
      .sort((x, y) => x.t - y.t),
  };
  const json = JSON.stringify(out);
  // Characters, not bytes, would let names in other scripts through at three times the size.
  if (new TextEncoder().encode(json).length > TAB_MAX) no('it is over 2 MB');
  return { text: json, seconds, notes: out.notes.length };
}
