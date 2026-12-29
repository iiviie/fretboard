import { beforeAll, describe, expect, it } from 'vitest';
import { fits, notesAt } from './fits';
import { recordingOf } from './madeUp';

/** A song nobody wrote: a verse twice, a chorus, the verse, the chorus, an end. 34 chords. */
const VERSE = ['Em', 'C', 'G', 'D', 'Em', 'C', 'Am', 'B7'];
const CHORUS = ['C', 'D', 'G', 'Em', 'C'];
const SONG = [...VERSE, ...CHORUS, ...VERSE, ...CHORUS, 'Am', 'C', 'D', 'G', 'Em', 'Am', 'B7', 'Em'];
const at: (number | null)[] = SONG.map((_, i) => 1.4 + i * 1.7 + (i % 3) * 0.2);
at[9] = null;

describe('a sheet of as many chords as the one a recording was lined up with', () => {
  let heard: (number[] | null)[];
  beforeAll(async () => void (heard = await notesAt(recordingOf(SONG, at), at)));

  it('goes with it when its chords are what sounds, each at its time', () => {
    expect(fits(SONG, heard)).toMatchObject({ ok: true, shift: 0 });
    // The same chords by plainer names, and one of them left as something else.
    expect(fits(SONG.map((c) => (c === 'B7' ? 'B' : c)), heard).ok).toBe(true);
  });

  it('goes with it in other shapes too, and how far above them it sounds is known', async () => {
    const higher = await notesAt(recordingOf(SONG, at, 2.2), at);
    expect(fits(SONG, higher)).toMatchObject({ ok: true, shift: 2 });
  });

  it('doesn’t when it is another song in the same key, or this one’s chords in another order', () => {
    const other = [...CHORUS, 'G', 'D', 'Em', 'C', 'G', 'D', 'Em', 'C', ...CHORUS, 'Am', 'Em', 'Am', 'Em', 'D', 'C', 'G', 'D', 'G', 'D', 'Em', 'C', 'G', 'D', 'Am', 'C'];
    expect(other).toHaveLength(SONG.length);
    expect(fits(other, heard).ok).toBe(false);
    expect(fits([...SONG].reverse(), heard).ok).toBe(false);
    expect(fits([...CHORUS, ...VERSE, ...CHORUS, ...VERSE, ...SONG.slice(26)], heard).ok).toBe(false);
  });

  it('doesn’t when only a stretch of it is out: a chord too many here, one too few there', () => {
    const slipped = [...SONG.slice(0, 10), 'G', ...SONG.slice(10, 25), ...SONG.slice(26)];
    expect(slipped).toHaveLength(SONG.length);
    expect(fits(slipped, heard).ok).toBe(false);
    expect(fits(['Em', ...SONG.slice(0, -1)], heard).ok).toBe(false);
    // Four chords of 34, wherever they are.
    for (const from of [3, 13, 21, 27]) expect(fits([...SONG.slice(0, from), 'A', ...SONG.slice(from, from + 4), ...SONG.slice(from + 5)], heard).ok).toBe(false);
  });

  it('nor when there are not as many, too few to tell, or nothing to hear', async () => {
    expect(fits(SONG.slice(1), heard).ok).toBe(false);
    expect(fits(['G', 'D', 'G', 'D'], heard.slice(0, 4)).ok).toBe(false);
    expect(fits(Array(SONG.length).fill('G'), heard).ok).toBe(false);
    expect(fits(SONG, await notesAt(new Float32Array(60 * 11025), at)).ok).toBe(false);
    // Drums alone.
    const noise = Float32Array.from({ length: 60 * 11025 }, (_, i) => Math.sin(i * i * 0.37));
    expect(fits(SONG, await notesAt(noise, at)).ok).toBe(false);
  });
});
