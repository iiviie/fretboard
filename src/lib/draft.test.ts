import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { draftFor, keepDraft } from './draft';

const kept = new Map<string, string>();
beforeEach(() => {
  kept.clear();
  vi.stubGlobal('sessionStorage', { getItem: (k: string) => kept.get(k) ?? null, setItem: (k: string, v: string) => void kept.set(k, v), removeItem: (k: string) => void kept.delete(k) });
});
afterEach(() => vi.unstubAllGlobals());

const BOATS = { text: 'G D\nPaper boats', title: 'Paper Boats', artist: '' };

describe('a tab pasted and not opened yet', () => {
  it('is there after a reload, on the page it was pasted on', () => {
    keepDraft('{}', BOATS);
    expect(draftFor('{}')).toEqual(BOATS);
    expect(draftFor('{"song":"tin-boats"}')).toBeNull();
  });
  it('is let go once it is added, or when the box is emptied', () => {
    keepDraft('{}', BOATS);
    keepDraft('{}', null);
    expect(kept.size).toBe(0);
    keepDraft('{}', BOATS);
    keepDraft('{}', { ...BOATS, text: ' ' });
    expect(draftFor('{}')).toBeNull();
  });
  it('is no error without storage, or with something else in it', () => {
    kept.set('fretboard:draft', '{"page":"{}","text":5}');
    expect(draftFor('{}')).toBeNull();
    vi.stubGlobal('sessionStorage', { getItem: () => { throw new Error('off'); }, setItem: () => { throw new Error('full'); }, removeItem: () => {} });
    expect(draftFor('{}')).toBeNull();
    expect(() => keepDraft('{}', BOATS)).not.toThrow();
  });
});
