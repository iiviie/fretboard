/** Chords by ear: what is kept of them, on a song that doesn't exist. */
import { describe, expect, it } from 'vitest';
import { earFrom, readEar } from './ear';
import { heardSong } from './earMade';

const AUDIO = 'audio/the-hollow-pines-paper-lanterns.0123456789abcdef.m4a';

describe('chords by ear, as they are kept', () => {
  it('are what the listener wrote, field by field, and nothing that came along', () => {
    const heard = { ...heardSong(), lyrics: ['no words'], sheet: 'https://sheet.example' };
    (heard.chords[0] as object as { from: string }).from = 'a sheet';
    const ear = earFrom(heard, AUDIO, 'made up 1');
    expect(ear).toMatchObject({ v: 1, by: 'ear', listener: 'made up 1', audio: AUDIO, key: 'A', capo: { fret: 2, shapes: { A: 'G', D: 'C' } }, bar: { beats: 4, sure: 0.9 } });
    expect(ear.bars.slice(0, 3)).toEqual([1, 3, 5]);
    expect(Object.keys(ear.chords[0])).toEqual(['t', 'end', 'chord', 'sure']);
    expect(JSON.stringify(ear)).not.toMatch(/sheet|no words|lyrics/);
    // Of the words only how many lines, when the first begins and how far to move them.
    expect(earFrom(heard, AUDIO, 'made up 1', { lines: 9, first: 4.2, shift: -0.4, text: 'la' } as never).words).toEqual({ lines: 9, first: 4.2, shift: -0.4 });
    // Kept and read again: the same.
    expect(readEar(JSON.parse(JSON.stringify(ear)))).toEqual(ear);
  });

  it('are refused in words when something is off', () => {
    const ear = earFrom(heardSong(), AUDIO, 'made up 1');
    const but = (more: object) => () => readEar({ ...ear, ...more });
    expect(but({ by: 'sheet' })).toThrow('they don’t say so');
    expect(but({ audio: 'audio/x.m4a' })).toThrow('the recording isn’t named');
    expect(but({ listener: '<b>me</b>' })).toThrow('the listener isn’t named');
    expect(but({ chords: [{ t: 0, end: 1, chord: 'la la', sure: 1 }] })).toThrow('"la la" is no chord');
    expect(but({ chords: [{ t: 0, end: 5, chord: 'A', sure: 1 }, { t: 2, end: 6, chord: 'D', sure: 1 }] })).toThrow('overlap');
    expect(but({ chords: [{ t: 0, end: 5, chord: 'A', sure: 0.4 }] })).toThrow('sure of none');
    expect(but({ beats: [1, 3, 2] })).toThrow('beats don’t go forward');
    expect(but({ capo: { fret: 2, shapes: { A: 'C' } } })).toThrow('C with a capo on 2 isn’t A');
    expect(() => earFrom({ ...heardSong(), version: 2 }, AUDIO, 'x')).toThrow('version 2');
    expect(but({ words: ['la la la'] })).toThrow('which words go with them is missing');
    expect(() => readEar(undefined)).toThrow('the song is missing');
  });

  it('keep where each line of words is sung, as numbers: a version, and the lines in the order they are sung', () => {
    const words = { lines: 9, first: 4.2, shift: 31, id: 1234567, at: [[0, 4, 6.5], [2, 7, 9], [0, 12, 14]] as [number, number, number][] };
    const ear = earFrom(heardSong(), AUDIO, 'made up 1', { ...words, heard: 'la la la' } as never);
    expect(ear.words).toEqual(words);
    expect(readEar(JSON.parse(JSON.stringify(ear)))).toEqual(ear);
    const but = (more: object) => () => readEar({ ...ear, words: { ...words, ...more } });
    expect(but({ at: [[0, 4, 6], ['la', 7, 9]] })).toThrow('a line’s number is not a whole number');
    expect(but({ at: [[0, 4, 6], [1, 7, 9, 'la la']] })).toThrow('a line’s words is not a list of 200');
    expect(but({ at: [[0, 4, 6, [4, 5.5]], [1, 7, 9]] })().words!.at).toEqual([[0, 4, 6, [4, 5.5]], [1, 7, 9]]);
    for (const times of [[5, 4.5], [4, 6.5], [], ['la']]) expect(but({ at: [[0, 4, 6, times], [1, 7, 9]] })).toThrow(/a word’s time|a line’s words/);
    expect(but({ at: [[0, 4, 6], [9, 7, 9]] })).toThrow('a line’s number');
    expect(but({ at: [[0, 4, 6], [1, 5, 9]] })).toThrow('don’t go forward');
    expect(but({ at: [[0, 4, 3], [1, 5, 9]] })).toThrow('a line’s end');
    expect(but({ at: [[0, 4, 6]] })).toThrow('hardly a line');
    expect(but({ id: 1.5 })).toThrow('the version');
    // One shift for all is believed only so far.
    expect(but({ at: undefined })).toThrow('the words’ shift');
  });

  it('keep what a tab is made from, as numbers, and nothing that came along', () => {
    const tab = { v: 1, by: 'made up 1', capo: 2, from: 'guitar', heard: [{ t: 1, end: 5, sure: 0.9, notes: [[1, 1.5, 5, 3, 0.8]] }], rhythm: [{ kind: 'A', grid: 4, hits: [0, 6, 8], way: 'pick', strings: [0, 2, 1] }, { kind: null, grid: 2, hits: [0], way: 'strum' }] };
    const ear = earFrom(heardSong(), AUDIO, 'made up 1');
    expect(ear.tab).toBeUndefined();
    expect(readEar({ ...ear, tab: { ...tab, title: 'la la', rhythm: tab.rhythm.map((r) => ({ ...r, from: 'a site' })) } }).tab).toEqual(tab);
    const but = (more: object) => () => readEar({ ...ear, tab: { ...tab, ...more } });
    for (const bad of [{ by: '<b>' }, { capo: 2.5 }, { heard: [{ t: 1, end: 5, sure: 1, notes: [[1, 2, 6, 0, 1]] }] }, { rhythm: [{ kind: 'A', grid: 5, hits: [0], way: 'strum' }] }, { rhythm: [{ kind: 'la', grid: 4, hits: [0], way: 'strum' }] }, { rhythm: [{ kind: 'A', grid: 4, hits: [0], way: 'la' }] }])
      expect(but(bad), JSON.stringify(bad)).toThrow();
    expect(() => readEar({ ...ear, tab: 'la la' })).toThrow();
  });

  it('keep how far the recording is from normal tuning, where that can be heard, and that it has no guitar', () => {
    const kept = (more: object) => earFrom({ ...heardSong(), ...more }, AUDIO, 'made up 1');
    expect(kept({ centsOff: 49, noGuitar: true })).toMatchObject({ cents: 49, noGuitar: true });
    expect(readEar(JSON.parse(JSON.stringify(kept({ centsOff: 49 }))))).toEqual(kept({ centsOff: 49 }));
    for (const more of [{}, { centsOff: -1 }]) expect(Object.keys(kept(more))).not.toContain('cents');
    expect(() => kept({ centsOff: 80 })).toThrow('normal tuning');
    expect(() => kept({ noGuitar: 'la la' })).toThrow('a guitar');
  });

  it('keep no parts where bars can’t be told', () => {
    const ear = earFrom({ ...heardSong(), bar: null }, AUDIO, 'made up 1');
    expect([ear.bar, ear.bars, ear.sections]).toEqual([null, [], []]);
  });
});
