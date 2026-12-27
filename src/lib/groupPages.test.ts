import { describe, expect, it } from 'vitest';
import { groupHits, groupPages } from './ugSearch';

const hit = (artist: string, type: string, votes: number) => ({ artist, song: 'Wonderwall', type, rating: 4.8, votes });
const first = [hit('Oasis', 'Chords', 9000), hit('In April', 'Chords', 9)];
const second = [hit('Ryan Adams', 'Chords', 73), hit('Oasis', 'Bass Tabs', 900), hit('Cat Power', 'Tabs', 40)];

describe('search results arriving a page at a time', () => {
  it('leaves the rows already shown where they are, new songs after them, best first', () => {
    expect(groupPages([first]).map((g) => g.artist)).toEqual(['Oasis', 'In April']);
    expect(groupPages([first, second]).map((g) => g.artist)).toEqual(['Oasis', 'In April', 'Ryan Adams', 'Cat Power']);
    // Sorted all together, "In April" would have been pushed to the end.
    expect(groupHits([...first, ...second]).map((g) => g.artist).at(-1)).toBe('In April');
  });

  it('adds a later page’s views to the row of their song', () => {
    expect(groupPages([first, second])[0].views.map((v) => v.label)).toEqual(['chords', 'bass']);
  });

  it('has nothing to show for no pages', () => {
    expect(groupPages([])).toEqual([]);
  });
});
