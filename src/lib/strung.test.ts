import { describe, expect, it } from 'vitest';
import reader from './fixtures/tuningsSaid.json';
import { capoSaid, saidWords, SAID_MAX, stringsOf, TUNING_NAMES, tuningSaid, Unclear } from './strung';

const strings = (said: string) => {
  try {
    return stringsOf(said);
  } catch (e) {
    if (e instanceof Unclear) return null;
    throw e;
  }
};

describe('a tuning somebody says', () => {
  it('is read as the reader reads it, and refused where the reader refuses it', () => {
    for (const [said, want] of reader as [string, number[] | null][]) expect(strings(said), JSON.stringify(said)).toEqual(want);
  });
  it('is kept by its name when it has one, else by its six notes, and means the same then', () => {
    expect(['D A D G B E', 'dadgbe', 'DROP d', 'drop c#', 'Eb Ab Db Gb Bb Eb', 'eadgbe'].map(tuningSaid)).toEqual(['drop D', 'drop D', 'drop D', 'drop C sharp', 'half a step down', 'standard']);
    expect(['cgdgad', 'B F♯ B E G♯ C♯', 'B♭,F,B♭,E♭,G,C'].map(tuningSaid)).toEqual(['C G D G A D', 'B F# B E G# C#', 'Bb F Bb Eb G C']);
    for (const [said, want] of reader as [string, number[] | null][]) if (want) expect(stringsOf(tuningSaid(said))).toEqual(want);
    expect(TUNING_NAMES.map(tuningSaid)).toEqual(TUNING_NAMES);
  });
  it('is refused in words that say how to say it', () => {
    expect(() => tuningSaid('low')).toThrow(/isn’t clear · say its six strings, the lowest first/);
    expect(() => tuningSaid('E B G D A E')).toThrow(/another order/);
    expect(() => tuningSaid('E '.repeat(SAID_MAX))).toThrow(/too long/);
  });
});

describe('a capo', () => {
  it('sits on a fret from 1 to 11, or nowhere', () => {
    expect(['0', '2', '11'].map(capoSaid)).toEqual([0, 2, 11]);
    for (const bad of ['12', '-1', '2.5', 'two', '1e1', '0x2', '002', '']) expect(() => capoSaid(bad), bad).toThrow(Unclear);
  });
});

it('in a few words', () => {
  expect(saidWords({ tuning: 'drop D', capo: 2 })).toBe('drop D, capo 2');
  expect(saidWords({ tuning: 'standard', capo: 0 })).toBe('standard tuning');
  expect(saidWords({ capo: 3 })).toBe('capo 3');
  expect(saidWords({})).toBe('');
});
