import { describe, expect, it, vi } from 'vitest';
import { dropDoes, hand, isPastedTab, onHanded, pasteTab, takeHanded } from './pasted';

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
    expect(takeHanded()).toBe('G D\nPaper boats\nC\ngo down');
    expect(takeHanded()).toBeNull();
    stop();
    hand('x');
    expect(heard).toHaveBeenCalledTimes(1);
    takeHanded();
    const name = paste('Paper Boats');
    expect(pasteTab(name)).toBe(false);
    expect(name.preventDefault).not.toHaveBeenCalled();
  });
});

describe('a file dropped on a song’s page', () => {
  const tab = new File(['G D'], 'my-private-tab.txt', { type: 'text/plain' });
  const song = new File(['x'], 'take.m4a', { type: 'audio/mp4' });

  it('is never sent from the page of a tab the visitor added, whatever it is', () => {
    for (const catalog of [true, false]) for (const f of [tab, song]) expect(dropDoes(f, { own: true, catalog })).toBe('tab');
  });
  it('is a song’s recording only where it is sound: a tab is read here, not sent', () => {
    expect(dropDoes(song, { own: false, catalog: true })).toBe('recording');
    expect(dropDoes({ name: 'take.FLAC', type: '' }, { own: false, catalog: true })).toBe('recording');
    for (const f of [tab, { name: 'boats.mxl', type: '' }, { name: 'boats.musicxml', type: '' }, { name: 'boats', type: '' }]) expect(dropDoes(f, { own: false, catalog: true })).toBe('tab');
    expect(dropDoes(song, { own: false, catalog: false })).toBe('tab');
  });
  it('is handed to the page that reads it', () => {
    hand(tab);
    expect(takeHanded()).toBe(tab);
    expect(takeHanded()).toBeNull();
  });
});
