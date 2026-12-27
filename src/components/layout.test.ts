import { beforeAll, describe, expect, it, vi } from 'vitest';
import { pageKey } from './layout';

/** Is a window (search, the keys list) open over the page? */
let windowOpen = false;
beforeAll(() => void vi.stubGlobal('document', { querySelector: () => (windowOpen ? {} : null) }));

/** An element as pageKey asks about it: which selectors it (or what it's in) matches, and whether Tab reached it. */
const el = (inside: string[], focused: boolean) => ({
  matches: (s: string) => s === ':focus-visible' && focused,
  closest: (s: string) => (s.split(',').some((x) => inside.includes(x.trim())) ? {} : null),
});
const key = (code: string, k: string, target: unknown, o: object = {}) => ({ code, key: k, target, defaultPrevented: false, metaKey: false, ctrlKey: false, altKey: false, ...o }) as unknown as KeyboardEvent;
const press = (inside: string[], focused: boolean, o?: object) => [pageKey(key('Space', ' ', el(inside, focused), o)), pageKey(key('ArrowRight', 'ArrowRight', el(inside, focused), o))];

describe('whose key is it', () => {
  it('the page’s when nothing has the keyboard, or a control was only clicked', () => {
    expect(press([], false)).toEqual([true, true]);
    expect(press(['button', '[role="switch"]'], false)).toEqual([true, true]);
  });
  it('Space presses a button or switch reached with Tab; the arrows still move the song', () => {
    expect(press(['button'], true)).toEqual([false, true]);
    expect(press(['[role="switch"]', 'button'], true)).toEqual([false, true]);
  });
  it('on a chord in the words Space plays, as everywhere in the song', () => {
    expect(press(['button', '.sheet .ch'], true)).toEqual([true, true]);
  });
  it('the arrows go through a choice or move a slider', () => {
    expect(press(['button', '[role="radiogroup"]'], true)).toEqual([false, false]);
    expect(press(['[role="slider"]'], true)[1]).toBe(false);
  });
  it('never while typing, with a shortcut’s keys, or once used', () => {
    expect(press(['input'], true)).toEqual([false, false]);
    expect(press([], false, { metaKey: true })).toEqual([false, false]);
    expect(press([], false, { defaultPrevented: true })).toEqual([false, false]);
  });
  it('nor behind an open window', () => {
    windowOpen = true;
    expect(press([], false)).toEqual([false, false]);
    windowOpen = false;
  });
});
