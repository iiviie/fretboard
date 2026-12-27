import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { VisitMap } from './visit';

/** The tab's storage: it outlives the page. */
const tab = () => {
  const m = new Map<string, string>();
  const store = { getItem: (k: string) => m.get(k) ?? null, setItem: vi.fn((k: string, v: string) => void m.set(k, v)) };
  return { m, store };
};

beforeEach(() => vi.useFakeTimers());
afterEach(() => vi.useRealTimers());

describe('what a visit remembers', () => {
  it('is there again after the page is loaded again', () => {
    const { store } = tab();
    const a = new VisitMap<{ beat: number }>('tab', store);
    a.set('wicked', { beat: 288 });
    a.set('gone', { beat: 1 });
    a.delete('gone');
    a.flush();
    const b = new VisitMap<{ beat: number }>('tab', store);
    expect(b.get('wicked')).toEqual({ beat: 288 });
    expect(b.has('gone')).toBe(false);
  });

  it('written as it changes, but not with every frame', () => {
    const { store } = tab();
    const a = new VisitMap<number>('place', store);
    for (let k = 1; k <= 300; k++) {
      a.set('a', k);
      vi.advanceTimersByTime(16);
    }
    expect(store.setItem.mock.calls.length).toBeLessThan(8);
    vi.advanceTimersByTime(1100);
    expect(new VisitMap<number>('place', store).get('a')).toBe(300);
  });

  it('a song left half a day ago opens at its start', () => {
    const { store } = tab();
    new VisitMap<number>('place', store).set('a', 97);
    vi.advanceTimersByTime(11 * 3600_000);
    expect(new VisitMap<number>('place', store).get('a')).toBe(97);
    vi.advanceTimersByTime(2 * 3600_000);
    expect(new VisitMap<number>('place', store).has('a')).toBe(false);
  });

  it('nonsense in the storage, or none at all, remembers nothing and breaks nothing', () => {
    const { m, store } = tab();
    m.set('fretboard:visit:place', '{"no":1');
    expect(new VisitMap<number>('place', store).has('a')).toBe(false);
    m.set('fretboard:visit:place', '7');
    expect(new VisitMap<number>('place', store).has('a')).toBe(false);
    const none = new VisitMap<number>('place', null);
    none.set('a', 3);
    expect(none.get('a')).toBe(3);
  });
});
