import { describe, expect, it } from 'vitest';
import { DEFAULT_FROM, DEFAULT_TO, fileWord, midi, noteName, shiftBetween, shiftWords, TUNINGS, tuningById, type Tuning } from './tunings';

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
