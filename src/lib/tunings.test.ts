import { describe, expect, it } from 'vitest';
import {
  clampOffset,
  DEFAULT_FROM,
  DEFAULT_TO,
  fileWord,
  midi,
  noteName,
  noteOf,
  offsetsAfterFromChange,
  offsetsBetween,
  presetFor,
  readOffsets,
  shiftBetween,
  shiftedStrings,
  shiftOf,
  shiftWords,
  targetWord,
  TUNING_GROUPS,
  tuningSaid,
  TUNINGS,
  tuningById,
  type Tuning,
} from './tunings';

const by = (name: string): Tuning => {
  const x = TUNINGS.find((t) => t.name === name);
  if (!x) throw new Error(name);
  return x;
};

describe('tunings', () => {
  it('reads notes as MIDI numbers', () => {
    expect(midi('E2')).toBe(40);
    expect(midi('C4')).toBe(60);
    expect(midi('C#2')).toBe(37);
    expect(midi('Db2')).toBe(37);
    expect(midi('B1')).toBe(35);
    expect(() => midi('H2')).toThrow();
  });

  it('every preset has six strings, rising, with unique ids', () => {
    expect(new Set(TUNINGS.map((t) => t.id)).size).toBe(TUNINGS.length);
    for (const t of TUNINGS) {
      expect(t.strings).toHaveLength(6);
      const m = t.strings.map(midi);
      for (let i = 1; i < m.length; i++) expect(m[i]).toBeGreaterThan(m[i - 1]);
    }
  });

  it('standard and drop tunings keep their intervals', () => {
    const intervals = (t: Tuning) => t.strings.map(midi).slice(1).map((m, i) => m - midi(t.strings[i]));
    for (const t of TUNINGS) {
      if (t.name.endsWith('standard')) expect(intervals(t), t.name).toEqual([5, 5, 5, 4, 5]);
      if (t.name.startsWith('drop')) expect(intervals(t), t.name).toEqual([7, 5, 5, 4, 5]);
    }
  });

  it('the defaults are drop C# → drop B, −2', () => {
    expect(tuningById(DEFAULT_FROM)?.name).toBe('drop C#');
    expect(tuningById(DEFAULT_TO)?.name).toBe('drop B');
    expect(shiftBetween(tuningById(DEFAULT_FROM)!, tuningById(DEFAULT_TO)!)).toEqual({ uniform: true, semitones: -2 });
  });

  it('drop to drop and standard to standard are uniform', () => {
    expect(shiftBetween(by('drop C#'), by('drop A'))).toEqual({ uniform: true, semitones: -4 });
    expect(shiftBetween(by('drop C#'), by('drop D'))).toEqual({ uniform: true, semitones: 1 });
    expect(shiftBetween(by('drop D'), by('drop F#'))).toEqual({ uniform: true, semitones: -8 });
    expect(shiftBetween(by('E standard'), by('B standard'))).toEqual({ uniform: true, semitones: -5 });
    expect(shiftBetween(by('E♭ standard'), by('E standard'))).toEqual({ uniform: true, semitones: 1 });
    expect(shiftBetween(by('drop B'), by('drop B'))).toEqual({ uniform: true, semitones: 0 });
    // DADGAD a whole step down is still DADGAD's shape.
    expect(shiftBetween(by('DADGAD'), by('DADGAD'))).toEqual({ uniform: true, semitones: 0 });
  });

  it('pairs with different intervals are not uniform, string by string', () => {
    expect(shiftBetween(by('drop C#'), by('C standard'))).toEqual({ uniform: false, perString: [-1, -3, -3, -3, -3, -3] });
    expect(shiftBetween(by('E standard'), by('drop D'))).toEqual({ uniform: false, perString: [-2, 0, 0, 0, 0, 0] });
    expect(shiftBetween(by('E standard'), by('open G'))).toEqual({ uniform: false, perString: [-2, -2, 0, 0, 0, -2] });
  });

  it('refuses different string counts', () => {
    const seven: Tuning = { id: 'x', name: 'seven', strings: ['B1', 'E2', 'A2', 'D3', 'G3', 'B3', 'E4'] };
    expect(() => shiftBetween(seven, by('E standard'))).toThrow();
  });

  it('a preset fills each string’s move, and moves that land on a preset show it', () => {
    expect(offsetsBetween(by('E standard'), by('drop D'))).toEqual([-2, 0, 0, 0, 0, 0]);
    expect(presetFor(by('E standard'), [-2, 0, 0, 0, 0, 0])?.name).toBe('drop D');
    expect(presetFor(by('drop C#'), [-2, -2, -2, -2, -2, -2])?.name).toBe('drop B');
    expect(presetFor(by('E standard'), [0, 0, 0, 0, 0, 0])?.name).toBe('E standard');
    // Standard +2 on every string is F# standard: not a preset, so "custom".
    expect(presetFor(by('E standard'), [2, 2, 2, 2, 2, 2])).toBeUndefined();
    expect(presetFor(by('E standard'), [1, 0, 0, 0, 0, 0])).toBeUndefined();
    for (const a of TUNINGS) for (const b of TUNINGS) expect(presetFor(a, offsetsBetween(a, b))!.strings.map(midi)).toEqual(b.strings.map(midi));
  });

  it('says each string’s note after its move', () => {
    expect(shiftedStrings(by('E standard'), [2, 2, 2, 2, 2, 2])).toEqual(['F#2', 'B2', 'E3', 'A3', 'C#4', 'F#4']);
    // Landing on a preset: spelled as the preset spells it.
    expect(shiftedStrings(by('E standard'), [-1, -1, -1, -1, -1, -1])).toEqual(['Eb2', 'Ab2', 'Db3', 'Gb3', 'Bb3', 'Eb4']);
    // Flats stay flats.
    expect(shiftedStrings(by('E♭ standard'), [0, 0, 0, 0, 0, -2])).toEqual(['Eb2', 'Ab2', 'Db3', 'Gb3', 'Bb3', 'Db4']);
    expect(noteOf(37)).toBe('C#2');
    expect(noteOf(37, true)).toBe('Db2');
    expect(noteOf(35)).toBe('B1');
  });

  it('per-string moves are one shift only when they’re all the same', () => {
    expect(shiftOf([2, 2, 2, 2, 2, 2])).toEqual({ uniform: true, semitones: 2 });
    expect(shiftOf([-2, 0, 0, 0, 0, 0])).toEqual({ uniform: false, perString: [-2, 0, 0, 0, 0, 0] });
    expect(clampOffset(15)).toBe(12);
    expect(clampOffset(-13)).toBe(-12);
  });

  it('changing the tuning you’re in keeps the target preset, or the custom moves', () => {
    // drop C# → drop B (−2 each); now in E standard, drop B is still the target.
    expect(offsetsAfterFromChange(by('drop C#'), by('E standard'), [-2, -2, -2, -2, -2, -2])).toEqual(offsetsBetween(by('E standard'), by('drop B')));
    // +2 everywhere is custom: kept.
    expect(offsetsAfterFromChange(by('E standard'), by('drop D'), [2, 2, 2, 2, 2, 2])).toEqual([2, 2, 2, 2, 2, 2]);
  });

  it('reads stored moves only when they’re six whole semitones within ±12', () => {
    expect(readOffsets([-2, 0, 0, 0, 0, 0])).toEqual([-2, 0, 0, 0, 0, 0]);
    for (const bad of [null, '1,2', [1, 2], [0, 0, 0, 0, 0, 13], [0, 0, 0, 0, 0, 0.5], [0, 0, 0, 0, 0, '1']]) expect(readOffsets(bad)).toBeNull();
  });

  it('names the target for files', () => {
    expect(targetWord(by('drop C#'), [-2, -2, -2, -2, -2, -2])).toBe('drop-B');
    expect(targetWord(by('E standard'), [2, 2, 2, 2, 2, 2])).toBe('E-standard-up2');
    expect(targetWord(by('E standard'), [-3, 0, 0, 0, 0, 1])).toBe('E-standard-strings-down3-0-0-0-0-up1');
  });

  it('groups the presets for the dropdowns, every preset once', () => {
    expect(TUNING_GROUPS.map((g) => g.label)).toEqual(['Standard', 'Drop', 'Open & other']);
    expect(TUNING_GROUPS.flatMap((g) => g.tunings).length).toBe(TUNINGS.length);
    expect(TUNING_GROUPS[2].tunings.map((x) => x.name)).toEqual(['DADGAD', 'open D', 'open G']);
  });

  it('says shifts and names plainly', () => {
    expect(shiftWords(-2)).toBe('−2 semitones');
    expect(shiftWords(1)).toBe('+1 semitone');
    expect(shiftWords(0)).toBe('no shift');
    expect(noteName('Bb3')).toBe('B♭');
    expect(noteName('C#2')).toBe('C#');
    expect(fileWord('drop C#')).toBe('drop-Csharp');
    expect(fileWord('E♭ standard')).toBe('Eflat-standard');
  });
});

describe('a tuning as players say it', () => {
  it('by its name, however its strings are spelled', () => {
    expect(['Eb Ab Db Gb Bb Eb', 'D# G# C# F# A# D#', 'D A D G B E', 'D A D G B e', 'D A D G A D', 'D G D G B D'].map(tuningSaid)).toEqual(['Eb tuning', 'Eb tuning', 'drop D tuning', 'drop D tuning', 'DADGAD tuning', 'open G tuning']);
  });
  it('by its strings when it has none', () => {
    expect(tuningSaid('E A D G  B D')).toBe('tuning E A D G B D');
    expect(tuningSaid('G C E A')).toBe('tuning G C E A');
    expect(tuningSaid('half a step down')).toBe('tuning half a step down');
  });
});
