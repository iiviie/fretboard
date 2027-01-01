import { describe, expect, it } from 'vitest';
import { alike, apart, latin, respelt, sameName, sound, wordsOf } from './spelling';

const same = (a: string, b: string) => sameName(wordsOf(a), wordsOf(b));

describe('a name typed by ear', () => {
  it('is the same word when it sounds alike and hardly a letter differs', () => {
    for (const [a, b] of [['zehar', 'zeher'], ['albama', 'alabama'], ['kesariya', 'kesaria'], ['nasha', 'nashaa']]) expect(alike(a, b), `${a} ${b}`).toBe(true);
    // Other words, however close: a short one has to be the same.
    for (const [a, b] of [['love', 'live'], ['one', 'on'], ['hero', 'zero'], ['sound', 'bound'], ['hello', 'hell']]) expect(alike(a, b), `${a} ${b}`).toBe(false);
  });
  it('is the same title only word for word', () => {
    expect(same('lag ja gale', 'Lag Jaa Gale')).toBe(true);
    expect(same('sweet home albama', 'Sweet Home Alabama')).toBe(true);
    expect(same('sweet home', 'Sweet Home Alabama')).toBe(false);
    expect(same('one', 'on')).toBe(false);
  });
  it('counts letters, a swapped pair as one', () => {
    expect(apart('wonderwall', 'wondrewall', 2)).toBe(1);
    expect(apart('abc', 'abc', 2)).toBe(0);
    expect(apart('abc', 'xyz', 2)).toBe(3);
    expect(apart('a', 'abcdef', 2)).toBe(3);
  });
  it('sounds as its consonants do, in Latin letters', () => {
    expect(['zeher', 'zehar', 'aaye', 'quick', 'phoenix', 'तुम'].map(sound)).toEqual(['sr', 'sr', 'a', 'k', 'fnx', 'तुम']);
  });
  it('is written in Latin letters when it was typed in Devanagari', () => {
    expect(['केसरिया', 'तुम ही हो', 'ज़हर'].map(latin)).toEqual(['kesariya', 'tum hi ho', 'zahar']);
    expect(latin('zeher')).toBeNull();
  });
  it('has another spelling or two, never the one typed', () => {
    expect(respelt('zehar')).toEqual(['zeher']);
    expect(respelt('wonderwall')).toEqual([]);
    expect(respelt('pehla nashaa aaye teer', 2)).toHaveLength(2);
  });
});
