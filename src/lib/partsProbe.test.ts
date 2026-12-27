import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { tryParts, type ProbeElement } from './partsProbe';

/** A browser that plays stereo after `two` ms and the ten channels after `ten` ms (null: never, in silence). */
const browser = (two: number | null, ten: number | null, error = false) => {
  let n = 0;
  return (): ProbeElement => {
    const ms = n++ === 0 ? ten : two;
    const bad = n === 1 && error;
    const on = new Map<string, () => void>();
    return {
      src: '',
      load: () => void (ms !== null && setTimeout(() => on.get(bad ? 'error' : 'canplay')?.(), ms)),
      addEventListener: (type, f) => void on.set(type, f),
    };
  };
};

describe('can this browser play the parts', () => {
  beforeEach(() => void vi.useFakeTimers());
  afterEach(() => void vi.useRealTimers());
  const ask = async (make: () => ProbeElement) => {
    const v = tryParts(make);
    await vi.runAllTimersAsync();
    return v;
  };
  it('Chrome: both play', async () => expect(await ask(browser(30, 40))).toBe('yes'));
  it('Safari: the stereo plays, the ten channels stall without a word', async () => expect(await ask(browser(33, null))).toBe('no'));
  it('an error is a no', async () => expect(await ask(browser(33, 20, true))).toBe('no'));
  it('a slow machine is late at both', async () => expect(await ask(browser(3000, 4200))).toBe('yes'));
  it('neither came: nothing is known', async () => expect(await ask(browser(null, null))).toBe('unknown'));
});
