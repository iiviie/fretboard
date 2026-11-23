/**
 * Guitar tunings for Retune: named presets with each string's note, low to high, and what moving
 * a recording from one to another takes. Drop tunings share their intervals, so drop C# → drop B is
 * every string −2 semitones: one uniform shift of the whole recording. Pairs whose intervals differ
 * (drop C# → C standard) can't be done by one shift and are reported string by string.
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

/** A string's note as shown (no octave, a flat as ♭): "Bb3" → "B♭". */
export const noteName = (note: string) => note.replace(/\d+$/, '').replace(/^([A-G])b$/, '$1♭');

export type Shift =
  | { uniform: true; semitones: number }
  /** The strings move by different amounts (low to high): one shift of the recording can't do it. */
  | { uniform: false; perString: number[] };

/** What moving a recording in `from` to `to` takes: one shift for every string, or not. */
export function shiftBetween(from: Tuning, to: Tuning): Shift {
  if (from.strings.length !== to.strings.length) throw new Error(`${from.name} and ${to.name} have different string counts`);
  const d = from.strings.map((s, i) => midi(to.strings[i]) - midi(s));
  return d.every((x) => x === d[0]) ? { uniform: true, semitones: d[0] } : { uniform: false, perString: d };
}

/** "−2 semitones", "+1 semitone", "no shift" (a real minus sign). */
export function shiftWords(semitones: number): string {
  if (semitones === 0) return 'no shift';
  const n = Math.abs(semitones);
  return `${semitones < 0 ? '−' : '+'}${n} semitone${n === 1 ? '' : 's'}`;
}

/** A signed amount as written in a row of them: "−2", "+1", "0". */
export const signed = (n: number) => (n < 0 ? `−${-n}` : n > 0 ? `+${n}` : '0');
