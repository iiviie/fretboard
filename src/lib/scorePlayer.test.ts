import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const heard: { midi: number; at: number; gain: number; ring: number }[] = [];
let clock = 0;
vi.mock('./audio', () => ({
  audio: () => ({ get currentTime() { return clock; } }),
  pluck: (midi: number, at: number, gain: number, ring: number) => void heard.push({ midi, at, gain, ring }),
  click: () => {},
}));
const { ScorePlayer } = await import('./practice');
const { beatClock, tempoPoints } = await import('./track');

/** A note on every beat; its pitch says which. */
const events = Array.from({ length: 40 }, (_, t) => ({ t, dur: 1, rest: false, notes: [{ string: 0, fret: t, tied: false }] }));
const make = (o: Partial<ConstructorParameters<typeof ScorePlayer>[4]> = {}, end = () => {}) => new ScorePlayer(events, [0], 40, 4, { bpm: 60, click: false, loop: null, ...o }, end);
const run = (s: number) => {
  for (let k = 0; k < s * 40; k++) {
    clock += 0.025;
    vi.advanceTimersByTime(25);
  }
};
beforeEach(() => {
  (globalThis as { window?: unknown }).window = globalThis;
  vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval'] });
  heard.length = 0;
  clock = 100;
});
afterEach(() => void vi.useRealTimers());

describe('the notation’s own time', () => {
  const score = { totalBeats: 12, bpm: 60, tempoMap: [{ beat: 0, bpm: 60 }, { beat: 4, bpm: 120 }] };
  it('follows every tempo change', () => {
    expect(tempoPoints(score)).toEqual([{ beat: 0, time: 0 }, { beat: 4, time: 4 }, { beat: 12, time: 8 }]);
    const c = beatClock(tempoPoints(score));
    expect(c.toTime(6)).toBe(5);
    expect(c.toBeat(5)).toBe(6);
  });
  it('one tempo is a straight line', () => expect(tempoPoints({ totalBeats: 8, bpm: 120 })).toEqual([{ beat: 0, time: 0 }, { beat: 8, time: 4 }]));
  it('a first change later on: the score’s tempo holds until then', () =>
    expect(tempoPoints({ totalBeats: 8, bpm: 120, tempoMap: [{ beat: 4, bpm: 60 }] })).toEqual([{ beat: 0, time: 0 }, { beat: 4, time: 2 }, { beat: 8, time: 6 }]));
});

describe('the synth plays a tab', () => {
  it('at every tempo it is written in; a tempo set by hand scales them all', () => {
    const map = [{ beat: 0, bpm: 60 }, { beat: 4, bpm: 120 }];
    const p = make({ tempoMap: map });
    p.start(0, false);
    run(6.5);
    const at = (fret: number) => heard.find((h) => h.midi === fret)!.at - heard[0].at;
    expect(at(4)).toBeCloseTo(4, 5);
    expect(at(8)).toBeCloseTo(6, 5);
    p.stop();
    heard.length = 0;
    const half = make({ bpm: 30, written: 60, tempoMap: map });
    half.start(0, false);
    run(13);
    expect(at(4)).toBeCloseTo(8, 5);
    expect(at(8)).toBeCloseTo(12, 5);
    half.stop();
  });

  it('a loop switched on around where it is playing repeats those bars', () => {
    const p = make();
    p.start(0, false);
    run(9);
    p.setLoop({ from: 8, to: 12 });
    run(8.5);
    expect(heard.map((h) => h.midi)).toEqual([0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 8, 9, 10, 11, 8, 9]);
    expect(p.position()!).toBeGreaterThanOrEqual(8);
    p.stop();
  });

  it('a loop somewhere else: it goes there, without playing everything it missed at once', () => {
    const p = make();
    p.start(0, false);
    run(9);
    heard.length = 0;
    p.setLoop({ from: 0, to: 4 });
    run(0.5);
    expect(heard.map((h) => h.midi)).toEqual([0]);
    run(5);
    expect(heard.map((h) => h.midi)).toEqual([0, 1, 2, 3, 0, 1]);
    p.stop();
  });

  it('a new tempo carries on from the same beat', () => {
    const p = make();
    p.start(0, false);
    run(4.1);
    const at = p.position()!;
    p.setBpm(120);
    expect(p.position()!).toBeCloseTo(at, 5);
    run(1);
    expect(p.position()!).toBeCloseTo(at + 2, 1);
    p.stop();
  });

  it('ends at the end, once', () => {
    const end = vi.fn();
    const p = make({}, end);
    p.start(37, false);
    run(5);
    expect(end).toHaveBeenCalledTimes(1);
    expect(p.playing).toBe(false);
  });
});
