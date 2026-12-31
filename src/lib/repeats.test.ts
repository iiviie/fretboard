import { describe, expect, it } from 'vitest';
import { playedBars, type RepeatBar } from './repeats';

/** A song's signs, a word for each bar: "|:" a repeat starts, "[1,3]" an ending, ":|2" a repeat played twice in all ends, "." none. */
const bars = (signs: string): RepeatBar[] =>
  signs.split(' ').map((s) => ({ start: s.startsWith('|:'), end: Number(/:\|(\d+)$/.exec(s)?.[1] ?? 0), endings: /\[(.*)\]/.exec(s)?.[1].split(',').map(Number) }));
const order = (signs: string, max = 500) => playedBars(bars(signs), max)?.join(' ');

describe('repeats, in the order they are played', () => {
  // What alphaTab's playback test says of the same signs (github.com/CoderLine/alphaTab, MidiPlaybackController.test.ts), the
  // ones of endings as Guitar Pro 8 plays them. Bars are numbered from 0.
  it.each([
    ['|: :|2 .', '0 1 0 1 2'],
    ['|: :|4 .', '0 1 0 1 0 1 0 1 2'],
    ['. :|2', '0 1 0 1'],
    [':|2 .', '0 0 1'],
    ['|: . .', '0 1 2'],
    ['|: . :|2 |::|3', '0 1 2 0 1 2 3 3 3'],
    ['|: . |: :|2 .', '0 1 2 3 2 3 4'],
    // One inside another, and a sign that has no start of its own.
    ['|: |: :|2 . :|2 . |: |: :|2 . :|2', '0 1 2 1 2 3 4 0 1 2 1 2 3 4 5 6 7 8 7 8 9 10 6 7 8 7 8 9 10'],
    ['. |: :|2 . . :|2 . |: :|2 . .', '0 1 2 1 2 3 4 5 1 2 1 2 3 4 5 6 7 8 7 8 9 10'],
    ['|: :|2 . [1]:|2 [2] .', '0 1 0 1 2 3 0 1 0 1 2 4 5'],
    // A sign under every ending, or under all but the last, whatever it counts.
    ['|: [1]:|2 [2]:|2 .', '0 1 0 2 3'],
    ['|: [1]:|3 [2]:|3 [3]:|3 .', '0 1 0 2 0 3 4'],
    ['|: [1]:|3 [2]:|3 [3] .', '0 1 0 2 0 3 4'],
    ['|: [1,2,3]:|2 [4]:|2 [5] .', '0 1 0 1 0 1 0 2 0 3 4'],
    ['|: [1]:|4 [2] .', '0 1 0 2 3'],
    ['|: [1]:|2 [2]:|2 [3]:|2 [4] .', '0 1 0 2 0 3 0 4 5'],
    ['|: [1,2]:|3 [3]:|2 [4] .', '0 1 0 1 0 2 0 3 4'],
    ['|: [1]:|2 [2,3]:|3 [4] .', '0 1 0 2 0 2 0 3 4'],
    ['. [1]:|2 [2]:|2 [3] .', '0 1 0 2 0 3 4'],
    ['|: [1]:|2 [2]:|4 .', '0 1 0 2 0 3'],
    ['|: [1,3]:|2 [2]:|2 .', '0 1 0 2 0 1 3'],
    ['|: [1,2]:|3 [3] .', '0 1 0 1 0 2 3'],
    ['|: [1]:|2 [2]', '0 1 0 2'],
    ['. [1]:|2 [2] .', '0 1 0 2 3'],
    ['|: [1]:|2 .', '0 1 0 2'],
    ['|: [1]:|3 .', '0 1 0 2'],
    ['|: [1] [2] .', '0 1 2 3'],
    // An ending of several bars.
    ['|: [1]:|2 [2] :|2 [3] .', '0 1 0 2 3 0 4 5'],
    ['|: [1] :|2 [2] :|2 [3] .', '0 1 2 0 3 4 0 5 6'],
    ['|: [1] [1]:|2 [2] .', '0 1 2 0 3 4'],
    ['|: [1]:|2 [2] [2]:|2 .', '0 1 0 2 3 4'],
    ['|: [1,2,3] :|4 .', '0 1 2 0 1 2 0 1 2 0 3'],
    ['|: [1,3] [2] :|4 .', '0 1 0 2 3 0 1 0 4'],
    // One sign for all of them, under the last.
    ['|: [1] [2] [3]:|3 .', '0 1 0 2 0 3 4'],
    ['|: [1] [2]:|2 |: [1] [2,3,4]:|4 .', '0 1 0 2 3 4 3 5 3 5 3 5 6'],
    ['|:[1] [2] [3] . [1] [2] [3] . [1,3] [2]:|3', '0 4 8 1 5 9 2 3 6 7 8'],
  ])('%s', (signs, played) => expect(order(signs)).toBe(played));

  it.each([
    ['a sign without a start goes back to the top when no repeat has a start', '. :|2 . :|2 .', '0 1 0 1 2 3 0 1 0 1 2 3 4'],
    ['after its last ending a repeat is over, and the next needs no start', '. [1]:|2 [2] . [1]:|2 [2]', '0 1 0 2 3 4 3 5'],
    ['endings with a bar for every time between them', '|: [1,3]:|2 . [2,4]:|2 .', '0 1 0 2 3 0 1 0 2 3 4'],
    ['a repeat between endings is played in full', '|: [1]:|2 [2] |: :|3 .', '0 1 0 2 3 4 3 4 3 4 5'],
    ['an ending Guitar Pro doesn’t have is none', '|: [1]:|2 [2,32]:|2 [40] .', '0 1 0 2 3 4'],
    ['one that would leave a bar out is as written; the others are still played', '|: :|2 |: [1]:|2 . [2] [3] |: :|2', '0 1 0 1 2 3 4 5 6 7 8 7 8'],
    ['an ending no repeat goes with is a bar like any other', '. [2] .', '0 1 2'],
  ])('%s', (_, signs, played) => expect(order(signs)).toBe(played));

  it('too many bars are refused, at once', () => {
    expect(order('|::|999999', 4000)).toBeUndefined();
    expect(order(Array(4000).fill(':|2').join(' '), 4000)).toBeUndefined();
  });

  it('whatever the signs, every bar is played, and it ends', () => {
    let seed = 7;
    const pick = (n: number) => (seed = (seed * 48271) % 2147483647) % n;
    for (let k = 0; k < 20_000; k++) {
      const song = Array.from({ length: 1 + pick(9) }, (): RepeatBar => ({ start: !pick(4), end: pick(3) ? 0 : pick(5), endings: pick(3) ? [] : Array.from({ length: 1 + pick(3) }, () => 1 + pick(5)) }));
      const out = playedBars(song, 4000);
      if (out && new Set(out).size !== song.length) throw new Error(JSON.stringify(song));
    }
  });
});
