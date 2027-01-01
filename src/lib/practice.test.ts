/** The synth's run through a song's chords: looped, it starts again from the top, as its switch says. */
import { expect, it, vi } from 'vitest';

const ticks = vi.hoisted(() => ({ tick: (_step: number, _time: number): boolean | void => undefined }));
vi.mock('./audio', () => ({
  Clock: class {
    running = true;
    constructor(_every: () => number, tick: (step: number, time: number) => boolean | void) {
      ticks.tick = tick;
    }
    start() {}
    stop() {}
    at(_t: number, then: () => void) {
      then();
    }
  },
  ...Object.fromEntries(['audio', 'chuck', 'click', 'hat', 'kick', 'pluck', 'snare', 'strum'].map((n) => [n, () => {}])),
}));
import { PlayAlong } from './practice';

it('a loop begun in the middle goes on from the top; without one it ends', () => {
  const run = (loop: boolean) => {
    const got: (number | string)[] = [];
    const play = new PlayAlong(
      () => [1, 2, 3, 4].map((n) => ({ notes: [n] })),
      { bpm: 120, beatsPerBar: 4, beatsPerChord: 1, strokes: ['D'], division: 4 as never, strum: false, drums: false, click: false, countIn: false, loop },
      { onChord: (i) => got.push(i), onSlot: () => {}, onEnd: () => got.push('end') },
    );
    play.start(2);
    for (let step = 0; step < 7; step++) if (ticks.tick(step, 0) === false) break;
    return got;
  };
  expect(run(true)).toEqual([2, 3, 0, 1, 2, 3, 0]);
  expect(run(false)).toEqual([2, 3, 'end']);
});
