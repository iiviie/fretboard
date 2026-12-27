/**
 * Guitar tunings for Retune: named presets with each string's note, low to high, and what moving
 * a recording from one to another takes. Drop tunings share their intervals, so drop C# → drop B is
 * every string −2 semitones: one uniform shift of the whole recording. Pairs whose intervals differ
 * (drop C# → C standard) can't be done by one shift and are reported string by string.
 *
 * The page's real state is the tuning you're in plus each string's move (`offsets`, low to high,
 * whole semitones within ±12); a "to" preset is just a way of filling them in.
 */

export interface Tuning {
  /** Stable id, used in storage and file names ("drop-Csharp"). */
  id: string;
  /** As said on the page: "drop C#", "E♭ standard". */
  name: string;
  /** Each string's note with its octave, low to high: "C#2", "Bb3". */
  strings: readonly string[];
}

const t = (name: string, strings: string): Tuning => ({ id: fileWord(name), name, strings: strings.split(' ') });

/** Standard tunings, then drop tunings (each falling), then a few open ones. */
export const TUNINGS: readonly Tuning[] = [
  t('E standard', 'E2 A2 D3 G3 B3 E4'),
  t('E♭ standard', 'Eb2 Ab2 Db3 Gb3 Bb3 Eb4'),
  t('D standard', 'D2 G2 C3 F3 A3 D4'),
  t('C# standard', 'C#2 F#2 B2 E3 G#3 C#4'),
  t('C standard', 'C2 F2 Bb2 Eb3 G3 C4'),
  t('B standard', 'B1 E2 A2 D3 F#3 B3'),
  t('drop D', 'D2 A2 D3 G3 B3 E4'),
  t('drop C#', 'C#2 G#2 C#3 F#3 A#3 D#4'),
  t('drop C', 'C2 G2 C3 F3 A3 D4'),
  t('drop B', 'B1 F#2 B2 E3 G#3 C#4'),
  t('drop A#', 'A#1 F2 A#2 D#3 G3 C4'),
  t('drop A', 'A1 E2 A2 D3 F#3 B3'),
  t('drop G#', 'G#1 D#2 G#2 C#3 F3 A#3'),
  t('drop G', 'G1 D2 G2 C3 E3 A3'),
  t('drop F#', 'F#1 C#2 F#2 B2 D#3 G#3'),
  t('DADGAD', 'D2 A2 D3 G3 A3 D4'),
  t('open D', 'D2 A2 D3 F#3 A3 D4'),
  t('open G', 'D2 G2 D3 G3 B3 D4'),
];

export const DEFAULT_FROM = 'drop-Csharp';
export const DEFAULT_TO = 'drop-B';

export const tuningById = (id: string): Tuning | undefined => TUNINGS.find((x) => x.id === id);

/** A tuning's name as a file-name word: "drop C#" → "drop-Csharp", "E♭ standard" → "Eflat-standard". */
export function fileWord(name: string): string {
  return name
    .replace(/#/g, 'sharp')
    .replace(/♭/g, 'flat')
    .trim()
    .replace(/\s+/g, '-')
    .replace(/[^A-Za-z0-9-]/g, '');
}

const PC: Record<string, number> = { C: 0, D: 2, E: 4, F: 5, G: 7, A: 9, B: 11 };

/** "C#2" → 37 (MIDI: C4 = 60). Throws on anything else. */
export function midi(note: string): number {
  const m = /^([A-G])(#|b)?(-?\d)$/.exec(note);
  if (!m) throw new Error(`not a note: ${note}`);
  return 12 * (Number(m[3]) + 1) + PC[m[1]] + (m[2] === '#' ? 1 : m[2] === 'b' ? -1 : 0);
}

/** A tuning by its strings, as players say it: "Eb Ab Db Gb Bb Eb" → "Eb tuning", "D A D G B E" → "drop D tuning"; one without a name, by its strings. */
export function tuningSaid(strings: string): string {
  const pitch = (n: string) => midi(`${n[0].toUpperCase()}${n.slice(1).replace('♭', 'b')}4`) % 12;
  const notes = strings.trim().split(/\s+/);
  const named = notes.every((n) => /^[A-Ga-g][#b♭]?$/.test(n)) && TUNINGS.find((t) => t.strings.length === notes.length && t.strings.every((s, i) => midi(s) % 12 === pitch(notes[i])));
  return named ? `${named.name.replace(/ standard$/, '').replace('♭', 'b')} tuning` : `tuning ${notes.join(' ')}`;
}

/** A string's note as shown (no octave, a flat as ♭): "Bb3" → "B♭". */
export const noteName = (note: string) => note.replace(/\d+$/, '').replace(/^([A-G])b$/, '$1♭');

export type Shift =
  | { uniform: true; semitones: number }
  /** The strings move by different amounts (low to high): one shift of the recording can't do it. */
  | { uniform: false; perString: number[] };

/** What moving a recording in `from` to `to` takes: one shift for every string, or not. */
export function shiftBetween(from: Tuning, to: Tuning): Shift {
  return shiftOf(offsetsBetween(from, to));
}

/** Each string's move from `from` to `to`, in semitones, low to high. */
export function offsetsBetween(from: Tuning, to: Tuning): number[] {
  if (from.strings.length !== to.strings.length) throw new Error(`${from.name} and ${to.name} have different string counts`);
  return from.strings.map((s, i) => midi(to.strings[i]) - midi(s));
}

/** Per-string moves as a shift: one amount when every string moves the same, else each its own. */
export function shiftOf(offsets: readonly number[]): Shift {
  return offsets.every((x) => x === offsets[0]) ? { uniform: true, semitones: offsets[0] ?? 0 } : { uniform: false, perString: [...offsets] };
}

/* ---------- per-string moves: the tuning you're in, and how far each string goes ---------- */

/** How far one string can be moved either way (the server's limit too). */
export const MAX_OFFSET = 12;

export const clampOffset = (n: number) => Math.max(-MAX_OFFSET, Math.min(MAX_OFFSET, Math.round(n)));

/** The presets in the dropdowns' groups, each in TUNINGS' order. */
export const TUNING_GROUPS: readonly { label: string; tunings: readonly Tuning[] }[] = [
  { label: 'Standard', tunings: TUNINGS.filter((x) => x.name.endsWith('standard')) },
  { label: 'Drop', tunings: TUNINGS.filter((x) => x.name.startsWith('drop')) },
  { label: 'Open & other', tunings: TUNINGS.filter((x) => !x.name.endsWith('standard') && !x.name.startsWith('drop')) },
];

const SHARPS = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'];
const FLATS = ['C', 'Db', 'D', 'Eb', 'E', 'F', 'Gb', 'G', 'Ab', 'A', 'Bb', 'B'];

/** 37 → "C#2" (or "Db2" with `flats`). */
export const noteOf = (m: number, flats = false) => `${(flats ? FLATS : SHARPS)[((m % 12) + 12) % 12]}${Math.floor(m / 12) - 1}`;

/** The preset `from` moved by `offsets` lands on, if any (the first in TUNINGS' order). */
export function presetFor(from: Tuning, offsets: readonly number[]): Tuning | undefined {
  if (offsets.length !== from.strings.length) return undefined;
  const want = from.strings.map((s, i) => midi(s) + offsets[i]);
  return TUNINGS.find((x) => x.strings.length === want.length && x.strings.every((s, i) => midi(s) === want[i]));
}

/** Each string's note after its move, low to high: spelled as the preset it lands on, else as `from` spells it. */
export function shiftedStrings(from: Tuning, offsets: readonly number[]): string[] {
  const preset = presetFor(from, offsets);
  if (preset) return [...preset.strings];
  return from.strings.map((s, i) => noteOf(midi(s) + (offsets[i] ?? 0), /^[A-G]b/.test(s)));
}

/**
 * The moves after the tuning you're in changes: a "to" preset that was shown stays the target (its
 * moves worked out again from the new tuning); custom moves are kept as they were.
 */
export function offsetsAfterFromChange(oldFrom: Tuning, newFrom: Tuning, offsets: readonly number[]): number[] {
  const to = presetFor(oldFrom, offsets);
  if (!to) return [...offsets];
  const next = offsetsBetween(newFrom, to);
  return next.every((x) => Math.abs(x) <= MAX_OFFSET) ? next : [...offsets];
}

/** Offsets read back from storage (or anything else): `strings` integers within ±12, or null. */
export function readOffsets(v: unknown, strings = 6): number[] | null {
  if (!Array.isArray(v) || v.length !== strings) return null;
  if (!v.every((x) => typeof x === 'number' && Number.isInteger(x) && Math.abs(x) <= MAX_OFFSET)) return null;
  return [...v];
}

/**
 * The "to" side as a file-name word: the preset's id when the moves land on one, else what was done
 * ("E-standard-up2", "E-standard-strings-down2-0-0-0-0-0").
 */
export function targetWord(from: Tuning, offsets: readonly number[]): string {
  const preset = presetFor(from, offsets);
  if (preset) return preset.id;
  const word = (n: number) => (n < 0 ? `down${-n}` : n > 0 ? `up${n}` : '0');
  const s = shiftOf(offsets);
  return s.uniform ? `${from.id}-${word(s.semitones)}` : `${from.id}-strings-${offsets.map(word).join('-')}`;
}

/** "−2 semitones", "+1 semitone", "no shift" (a real minus sign). */
export function shiftWords(semitones: number): string {
  if (semitones === 0) return 'no shift';
  const n = Math.abs(semitones);
  return `${semitones < 0 ? '−' : '+'}${n} semitone${n === 1 ? '' : 's'}`;
}

/** A signed amount as written in a row of them: "−2", "+1", "0". */
export const signed = (n: number) => (n < 0 ? `−${-n}` : n > 0 ? `+${n}` : '0');
