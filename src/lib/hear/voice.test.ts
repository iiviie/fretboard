/** Whether words go with a recording of one piece: a made voice in the middle, between two guitars at the sides. */
import { describe, expect, it } from 'vitest';
import { LINES_ENOUGH, measurable, middleOf, movedTo, packed, surely, unpacked } from './voice';

const SR = 8000;
const LONG = 150;
/** When each line is sung, s: uneven, as songs are. */
const SUNG = Array.from({ length: 24 }, (_, i) => 6 + i * 5.7 + ((i * 7) % 5) * 0.31);
function song(stereo = true) {
  const [mid, side] = [new Float32Array(LONG * SR), new Float32Array(LONG * SR)];
  for (let i = 0; i < mid.length; i++) {
    const t = i / SR;
    const sung = SUNG.some((s) => t >= s && t < s + 2.6);
    mid[i] = (sung ? 0.3 * Math.sin(2 * Math.PI * 440 * t) : 0) + 0.02 * Math.sin(2 * Math.PI * 700 * t);
    side[i] = 0.02 * Math.sin(2 * Math.PI * 900 * t);
  }
  return middleOf(mid, stereo ? side : null, SR);
}
const middle = song();

describe('words against the middle of a recording', () => {
  it('finds how far all of them are off', () => {
    for (const off of [0, 1.4, -2.5, 7.5]) {
      const shift = surely(movedTo(middle, SUNG.map((s) => s - off)), SUNG.length);
      expect(shift).not.toBeNull();
      expect(Math.abs(shift! - off)).toBeLessThan(0.3);
    }
  });
  it('says nothing for other words, for words of another cut, and for a few', () => {
    expect(surely(movedTo(middle, SUNG.map((_, i) => 4 + i * 5.1 + ((i * 3) % 7) * 0.9)), SUNG.length)).toBeNull();
    expect(surely(movedTo(middle, SUNG.map((s, i) => (i < 12 ? s : s + 4))), SUNG.length)).toBeNull();
    const few = SUNG.slice(0, LINES_ENOUGH - 1);
    expect(surely(movedTo(middle, few), few.length)).toBeNull();
  });
  it('says nothing of a sound that is the same all through', () => {
    expect(surely(movedTo(middleOf(new Float32Array(LONG * SR), null, SR), SUNG), SUNG.length)).toBeNull();
  });
  it('is kept in a byte a look', () => {
    const back = unpacked(packed(middle));
    expect(back.length).toBe(middle.length);
    expect(Math.max(...back.map((x, i) => Math.abs(x - middle[i])))).toBeLessThanOrEqual(0.13);
  });
  it('leaves out lines without words and those after the end', () => {
    expect(measurable([{ start: 1, text: 'One' }, { start: 2, text: '♪' }, { start: 99, text: 'late' }], 90)).toEqual([1]);
  });
});
