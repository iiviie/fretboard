import { describe, expect, it } from 'vitest';
import { storedTab } from './videoTab';

const stored = (raw: unknown) => JSON.parse(storedTab(raw).text);

const note = (over: object = {}) => ({ t: 1.234, off: 1.61, string: 0, fret: 7, midi: 47, how: 'pick', conf: 0.93, g: 0, ...over });
const tab = (over: object = {}) => ({
  version: 1,
  seconds: 37.2,
  tuning: [40, 45, 50, 55, 59, 64],
  tuningName: 'standard',
  frets: 'sure',
  fretsWords: 'the frets were read from the picture',
  expect: 0.86,
  bpm: null,
  beats: [],
  guitars: [''],
  notes: [note()],
  ...over,
});

describe('a reader’s tab', () => {
  it('is kept as the contract has it', () => {
    expect(stored(tab())).toEqual(tab());
    expect(stored(tab({ notes: [note({ how: 'bend', peak: 49.5 })], bpm: 92.5, beats: [0, 0.65] }))).toMatchObject({ bpm: 92.5, beats: [0, 0.65], notes: [{ how: 'bend', peak: 49.5 }] });
  });
  it('keeps vibrato beside however the note began, and leaves out anything but a plain yes', () => {
    const t = stored(tab({ notes: [note({ how: 'bend', peak: 49.5, vibrato: true })] }));
    expect(t.notes[0]).toEqual(note({ how: 'bend', peak: 49.5, vibrato: true }));
    for (const v of [false, 1, 'true', null, undefined]) expect(stored(tab({ notes: [note({ vibrato: v })] })).notes[0]).not.toHaveProperty('vibrato');
  });
  it('keeps the capo somebody said, and none when there is none', () => {
    expect(stored(tab({ capo: 2 }))).toEqual(tab({ capo: 2 }));
    for (const none of [0, null, undefined]) expect(stored(tab({ capo: none }))).not.toHaveProperty('capo');
  });
  it('takes all the reader may have to say of the frets at once', () => {
    // The longest of each of its four sentences or two: the neck, what can't be played, what else sounds, what is missing.
    const words = [166, 117, 114, 200].map((n) => 'x'.repeat(n)).join(' ');
    expect(stored(tab({ fretsWords: words })).fretsWords).toBe(words);
  });
  it('says how long the video is and how many notes it has', () => {
    expect(storedTab(tab())).toMatchObject({ seconds: 37.2, notes: 1 });
    expect(storedTab(tab({ notes: [] })).notes).toBe(0);
  });
  it('may leave out what may be missing', () => {
    const t = stored(tab({ expect: undefined, bpm: undefined, beats: undefined, notes: [note({ conf: undefined, g: undefined })] }));
    expect(t).not.toHaveProperty('expect');
    expect(t).toMatchObject({ bpm: null, beats: [] });
    expect(t.notes[0]).toMatchObject({ g: 0 });
    expect(t.notes[0]).not.toHaveProperty('conf');
    expect(stored(tab({ notes: [] })).notes).toEqual([]);
  });
  it('is stored without anything the contract doesn’t name, by time', () => {
    const t = stored(tab({ path: '/work/x.mp4', notes: [note({ t: 3, off: 4, junk: 1 }), note({ t: 2, off: 5 })] }));
    expect(t).not.toHaveProperty('path');
    expect(t.notes[1]).not.toHaveProperty('junk');
    expect(t.notes.map((n: { t: number }) => n.t)).toEqual([2, 3]);
  });
  it('is refused in plain words when something is wrong', () => {
    const bad: [object, RegExp][] = [
      [{ version: 2 }, /version/],
      [{ seconds: 0 }, /seconds/],
      [{ seconds: NaN }, /seconds/],
      [{ tuning: [40] }, /tuning must be a list/],
      [{ tuning: [40, 45, 50, 'x', 59, 64] }, /tuning\[3\]/],
      [{ tuningName: 7 }, /tuningName/],
      [{ frets: 'maybe' }, /frets is one of/],
      [{ fretsWords: 'x'.repeat(1001) }, /fretsWords/],
      [{ capo: 12 }, /capo/],
      [{ capo: 2.5 }, /capo must be a whole number/],
      [{ capo: 'two' }, /capo/],
      [{ expect: 1.2 }, /expect/],
      [{ bpm: 0 }, /bpm/],
      [{ beats: 'no' }, /beats/],
      [{ guitars: [] }, /guitars/],
      [{ notes: null }, /notes must be a list/],
      [{ notes: [note(), null] }, /notes\[1\] must be an object/],
      [{ notes: [note({ string: 6 })] }, /notes\[0\]\.string/],
      [{ notes: [note({ fret: 1.5 })] }, /fret must be a whole number/],
      [{ notes: [note({ off: 1 })] }, /off/],
      [{ notes: [note({ t: 90, off: 91 })] }, /notes\[0\]\.t/],
      [{ notes: [note({ how: 'strum' })] }, /how/],
      [{ notes: [note({ g: 1 })] }, /g must be/],
    ];
    for (const [over, why] of bad) expect(() => storedTab(tab(over)), JSON.stringify(over)).toThrow(why);
    expect(() => storedTab(null)).toThrow(/object/);
    expect(() => storedTab([])).toThrow(/object/);
  });
  it('has an end: too many notes are refused', () => {
    expect(() => storedTab(tab({ notes: Array.from({ length: 20_001 }, () => note()) }))).toThrow(/20000/);
    expect(() => storedTab(tab({ notes: Array.from({ length: 20_000 }, (_, i) => note({ t: 1 + i / 1e4 + 1e-12, off: 5.123456789012345, conf: 0.123456789012345 })) }))).toThrow(/2 MB/);
  });
});
