import { describe, expect, it } from 'vitest';
import { wordsOf } from '../../src/lib/earSheet';
import { versesOf } from '../../src/lib/words';
import { again, ByNotes, learnWeights, likely, pairs, steps, stretches, wordsAt, type Sung } from './likely';
import { looseWords, playedOnly, playedThere, type Plain } from './loose';
import type { Annotation } from './annotation';

/** Lines of made-up words, each of so many syllables, sung a note a syllable. */
const line = (start: number, n: number, of = 'la'): Sung => ({ start, end: start + n * 0.3, text: Array.from({ length: n }, () => of).join(' ') });
const SIZES = [5, 8, 6, 11, 4, 9, 7, 12, 5, 10, 6, 8, 13, 4, 7, 9];
const song = (seed: number) => {
  let t = 12 + seed;
  return SIZES.map((_, i) => {
    const l = line(t, SIZES[(i * 5 + seed) % SIZES.length]);
    t = l.end + 1.1 + ((i * 7 + seed * 3) % 5) * 0.37;
    return l;
  });
};
const notesOf = (lines: Sung[]) => lines.flatMap((l) => l.text.split(' ').map((_, i) => l.start + i * 0.3 * 0.9));
const usual = new ByNotes();
for (let i = 0; i < 12; i++) usual.learn(notesOf(song(i)), song(i), 0);
const moved = (lines: Sung[], by: (i: number) => number) => lines.map((l, i) => ({ ...l, start: l.start + by(i), end: l.end + by(i) }));

describe('how far lines are to be moved', () => {
  const right = song(20);
  it('is nothing where they are right, and surely so', () => {
    const w = usual.ways(notesOf(right), right);
    expect(Math.max(...w.map((x) => Math.abs(x.by)))).toBeLessThan(0.3);
    expect(Math.min(...w.map((x) => x.p))).toBeGreaterThan(0.9);
  });
  it('is told where all are off, and where the second half is', () => {
    const all = usual.ways(notesOf(right), moved(right, () => 2));
    for (const x of all) expect(x.by).toBeCloseTo(-2, 0);
    const half = usual.ways(notesOf(right), moved(right, (i) => (i < 8 ? 0 : 3)));
    expect(half[2].by).toBeCloseTo(0, 0);
    expect(half[13].by).toBeCloseTo(-3, 0);
  });
  it('isn’t sure of another song’s words', () => {
    const w = usual.ways(notesOf(right), song(3));
    expect(w.reduce((s, x) => s + x.p, 0) / w.length).toBeLessThan(0.95);
  });
  it('is one distance where they hardly differ', () => {
    expect(steps([0.1, 0.2, 0.1, 0, 0.1])).toEqual([0.1, 0.1, 0.1, 0.1, 0.1]);
    expect(steps([0, 0, 3, 3.1, 3])).toEqual([0, 0, 3, 3, 3]);
  });
});

describe('words at their times', () => {
  const lines = song(1);
  const raw = lines.map(({ start, end, text }) => ({ start, end, text }));
  it('are moved by one distance, or line by line, and are what the page takes', () => {
    expect(wordsAt(7, lines, lines.map(() => 0.1), 300)).toEqual({ lines: 16, first: lines[0].start, shift: 0, id: 7 });
    expect(wordsAt(7, lines, lines.map(() => -1.5), 300)!.shift).toBe(-1.5);
    const by = lines.map((_, i) => (i < 8 ? 0 : 2));
    const is = wordsAt(7, lines, by, 300)!;
    expect(wordsOf(raw, { words: is, seconds: 300 })!.map((l) => l.start)).toEqual(lines.map((l, i) => Math.round((l.start + by[i]) * 1000) / 1000));
  });
  it('are without a line that is no part of it, and none is stretched through a pause', () => {
    const is = wordsAt(7, lines, lines.map(() => 0), 300, [0])!;
    expect(is.at!.map(([n]) => n)).toEqual(lines.slice(1).map((_, i) => i + 1));
    const late = lines.map((l, i) => (i === 7 ? { ...l, end: l.start + 9 } : i > 7 ? { ...l, start: l.start + 20, end: l.end + 20 } : l));
    expect(wordsAt(7, late, late.map(() => 0), 300, [0])!.at!.find(([n]) => n === 7)![2]).toBeLessThan(late[7].start + 9);
  });
  it('have no place when two lines would be sung at once', () => {
    expect(wordsAt(7, lines, lines.map((_, i) => (i < 8 ? 6 : 0)), 300)).toBeNull();
  });
});

it('the same words are found in two versions, in order', () => {
  const a = ['One more time', 'two', 'three little birds', 'One more time'].map((text, i) => ({ start: i * 5, text }));
  const b = ['Something else', 'one more time!', 'Three little birds', 'one more time'].map((text, i) => ({ start: i * 5, text }));
  expect(pairs(a, b)).toEqual([[0, 1], [2, 2], [3, 3]]);
});

it('a line that comes again is held against where it was in its part', () => {
  const bars = [{ beats: 4, chords: ['C'] }];
  const a = { phrases: [0, 10, 20, 30].map((t, i) => ({ t, end: t + 10, kind: 'AB'[i % 2], name: ['verse', 'chorus'][i % 2], bars, voice: null })) } as unknown as Annotation;
  const text = ['this is the verse', 'this is the chorus', 'this is the verse', 'this is the chorus'];
  expect(again(stretches(a), [1, 11, 21, 31], text)).toEqual({ same: 2, of: 2 });
  expect(again(stretches(a), [1, 11, 21, 35], text)).toEqual({ same: 1, of: 2 });
});

it('what spoke for it before speaks for it again', () => {
  const said = Array.from({ length: 40 }, (_, i) => [i / 40, (i * 7) % 5]);
  const w = learnWeights(said, said.map(([x]) => x > 0.5));
  expect(likely(w, [0.9, 2])).toBeGreaterThan(0.8);
  expect(likely(w, [0.1, 2])).toBeLessThan(0.2);
});

describe('words without times', () => {
  const verse = (w: string) => Array.from({ length: 8 }, (_, i) => `${w} line ${i} of the ${w} song goes here`).join('\n');
  const v = (id: number, plainLyrics: string | null, more: Partial<Plain> = {}): Plain => ({ id, trackName: 'Song', artistName: 'The Band', duration: 200, plainLyrics, ...more });
  const of = { title: 'Song', artist: 'Band', seconds: 200 };
  it('are those most people gave, for a recording as long', () => {
    expect(looseWords([v(1, verse('right'), { duration: 300 }), v(2, verse('right')), v(3, verse('wrong'))], of)).toEqual({ id: 2, lines: 8 });
  });
  it('are none where nobody agrees, or they are another artist’s, another song’s or a translation', () => {
    expect(looseWords([v(1, verse('a')), v(2, verse('b')), v(3, verse('c'))], of)).toBeNull();
    expect(looseWords([v(1, verse('a'), { artistName: 'Somebody' }), v(2, verse('a'), { trackName: 'Other' }), v(3, verse('a'), { trackName: 'Song (translation)' })], of)).toBeNull();
  });
  it('are none where most say that nobody sings', () => {
    expect(playedOnly([v(1, null, { instrumental: true }), v(2, null, { instrumental: true }), v(3, verse('a'))], of)).toBe(true);
    expect(playedOnly([v(1, null, { instrumental: true }), v(2, verse('a'))], of)).toBe(false);
  });
  it('are none of a tune that is on records of instrumentals, whatever words it was given', () => {
    const on = (albumName: string) => v(1, verse('a'), { albumName });
    expect(playedThere([on('Instrumental Gold'), on('Top 100 Instrumentals'), on('Hits')], of)).toBe(true);
    expect(playedThere([on('Instrumental Gold'), on('Hits'), on('Hits')], of)).toBe(false);
  });
  it('are rather those with no credits in them', () => {
    expect(looseWords([v(1, `${verse('right')}\nTranscribed by Somebody`), v(2, verse('right'))], of)!.id).toBe(2);
  });
  it('are shown verse by verse, if they are as many lines as were looked at', () => {
    expect(versesOf('[Verse 1]\none\ntwo\n\n\n[Chorus]\nthree\n', 3)).toEqual([['one', 'two'], ['three']]);
    expect(versesOf('one\ntwo', 3)).toBeNull();
    expect(versesOf(undefined, 3)).toBeNull();
  });
});
