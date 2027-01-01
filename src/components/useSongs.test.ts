import './bareRoot';
import { describe, expect, it } from 'vitest';
import { keepSound } from '../lib/ownSound';
import type { CatalogEntry } from '../lib/songs';
import { listed } from './useSongs';

describe('the lists', () => {
  it('leave out a song nothing tells to be the one it is called, but for the browser that gave its sound', async () => {
    const songs = [{ id: 'a-b' }, { id: 'c-d', unproved: true }] as CatalogEntry[];
    expect(listed(songs).map((s) => s.id)).toEqual(['a-b']);
    await keepSound('c-d', new Blob(['x']), 'song.mp3', false);
    expect(listed(songs).map((s) => s.id)).toEqual(['a-b', 'c-d']);
  });
});
