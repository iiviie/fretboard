import { describe, expect, it, vi } from 'vitest';
import { handText, isPastedTab, onHanded, pasteTab, takeText } from './pasted';

const paste = (text: string) => ({ clipboardData: { getData: () => text } as unknown as DataTransfer, preventDefault: vi.fn() });

describe('a tab pasted into a search field', () => {
  it('is several lines, or two with music in them; a name or a link is still searched for', () => {
    expect(isPastedTab('G       D\nPaper boats')).toBe(true);
    expect(isPastedTab('e|--0--3--|\r\nB|--1--0--|')).toBe(true);
    expect(isPastedTab('one\ntwo\nthree\nfour')).toBe(true);
    for (const name of ['', 'Paper Boats', 'Paper Boats\n', 'Paper Boats\nThe Made Up Band', 'https://flat.io/score/0123456789abcdef01234567', 'Am']) expect(isPastedTab(name)).toBe(false);
  });

  it('is handed to the page that adds it, once', () => {
    const heard = vi.fn();
    const stop = onHanded(heard);
    const e = paste('G D\nPaper boats\nC\ngo down');
    expect(pasteTab(e)).toBe(true);
    expect(e.preventDefault).toHaveBeenCalled();
    expect(heard).toHaveBeenCalledTimes(1);
    expect(takeText()).toBe('G D\nPaper boats\nC\ngo down');
    expect(takeText()).toBeNull();
    stop();
    handText('x');
    expect(heard).toHaveBeenCalledTimes(1);
    takeText();
    const name = paste('Paper Boats');
    expect(pasteTab(name)).toBe(false);
    expect(name.preventDefault).not.toHaveBeenCalled();
  });
});
