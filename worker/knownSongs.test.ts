import { describe, expect, it } from 'vitest';
import { sound, wordsOf } from '../src/lib/spelling';
import { knownSongs } from './knownSongs';
import { KNOWN } from './knownSongs.data';

const line = (title: string, by: string[], fame: number) => `${wordsOf(title).map(sound).join(' ')}\t${title}\t${by.join('|')}\t${fame}\n`;
const SONGS = `\n${line('Paper Lanterns', ['The Hollow Pines'], 30)}${line('Paper Lanterns', ['Cover Band'], 9)}${line('Zeher', ['Somebody', 'Another'], 1)}${line('Hello', ['Ann Other'], 20)}`;
const names = (q: string, text?: string) => knownSongs(q, text).map((k) => `${k.artist} – ${k.title}`);

describe('the songs many people know', () => {
  it('are found by their title, with or without who they are by, however it is spelt and whatever else is asked', () => {
    expect(names('paper lanterns', SONGS)).toEqual(['The Hollow Pines – Paper Lanterns', 'Cover Band – Paper Lanterns']);
    for (const q of ['hollow pines paper lanterns', 'paper lanterns by the hollow pines chords', 'papar lanterns hollow pines']) expect(names(q, SONGS), q).toEqual(['The Hollow Pines – Paper Lanterns']);
    expect(knownSongs('zehar', SONGS)).toEqual([{ artist: 'Somebody', title: 'Zeher', by: ['Somebody', 'Another'], fame: 1 }]);
    expect(names('zehar another', SONGS)).toHaveLength(1);
  });
  it('are none when a word belongs to neither name, or only part of the title was typed', () => {
    for (const q of ['paper', 'paper lanterns tomorrow', 'hill', '', '…', 'x '.repeat(40)]) expect(names(q, SONGS), q).toEqual([]);
  });
  it('come as a list whose sounds are the ones looked for, one song a line', () => {
    const all = KNOWN.trim().split('\n').map((l) => l.split('\t'));
    expect(all.length).toBeGreaterThan(10_000);
    expect(all.filter((l) => l.length !== 4 || !l[1] || !l[2] || !(Number(l[3]) > 0))).toEqual([]);
    // (Made by a Python script, which has to say it as the page does.)
    expect(all.filter((l) => wordsOf(l[1]).map(sound).join(' ') !== l[0]).map((l) => l[1])).toEqual([]);
    expect(names('oasis wonderwal')).toEqual(['Oasis – Wonderwall']);
  });
});
