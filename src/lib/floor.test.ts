import { beforeEach, describe, expect, it, vi } from 'vitest';

const session = { type: 'auto' };
const locks: { released: boolean }[] = [];
const wakeLock = {
  request: async () => {
    const l = { released: false, release: async () => void (l.released = true), addEventListener: () => {} };
    locks.push(l);
    return l;
  },
};
const page = { visibilityState: 'visible', addEventListener: () => {} };
const settle = () => new Promise((r) => setTimeout(r, 0));

/** A fresh page each time: who has the floor is the module's own state. */
async function open() {
  vi.resetModules();
  vi.stubGlobal('navigator', { audioSession: session, wakeLock });
  vi.stubGlobal('document', page);
  return import('./floor');
}
beforeEach(() => {
  session.type = 'auto';
  locks.length = 0;
});

describe('one thing sounds at a time', () => {
  it('whatever starts stops the one before; the same one again stops nothing', async () => {
    const f = await open();
    const [a, b] = [vi.fn(), vi.fn()];
    f.takeFloor(a);
    f.takeFloor(a);
    expect(a).not.toHaveBeenCalled();
    f.takeFloor(b);
    expect(a).toHaveBeenCalledTimes(1);
    // The one that was stopped leaves late: the floor stays with the other.
    f.leaveFloor(a);
    expect(f.floorTaken()).toBe(true);
    f.leaveFloor(b);
    expect(f.floorTaken()).toBe(false);
  });

  it('a call silences the synth, not a recording (that says so itself)', async () => {
    const f = await open();
    const [rec, synth] = [vi.fn(), vi.fn()];
    f.takeFloor(rec);
    f.synthSilenced();
    expect(rec).not.toHaveBeenCalled();
    f.leaveFloor(rec);
    f.takeFloor(synth, true);
    f.synthSilenced();
    expect(synth).toHaveBeenCalledTimes(1);
  });
});

describe('the phone', () => {
  it('keeps its screen awake while something sounds, from one thing to the next, and no longer', async () => {
    const f = await open();
    const [a, b] = [() => {}, () => {}];
    f.takeFloor(a);
    await settle();
    f.takeFloor(b);
    await settle();
    expect(locks.map((l) => l.released)).toEqual([false]);
    f.leaveFloor(b);
    await settle();
    expect(locks.map((l) => l.released)).toEqual([true]);
  });

  it('plays with the ring switch off, and records while the microphone is open, whatever plays then', async () => {
    const f = await open();
    f.takeFloor(() => {});
    expect(session.type).toBe('playback');
    f.microphone(true);
    f.playbackSession();
    expect(session.type).toBe('play-and-record');
    f.microphone(false);
    expect(session.type).toBe('playback');
  });
});
