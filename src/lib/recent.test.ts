import { describe, expect, it } from 'vitest';
import { knownPages, openedIds, recentSongs } from './recent';
import { filterSongs, orderSongs } from './songs';

const song = (id: string, artist: string, title: string, addedAt: string) => ({ id, artist, title, addedAt, note: null, job: null, views: [{ label: 'chords', href: `#/tab?url=${id}` }, { label: 'tab', href: `#/songsterr/${id.length}` }] });
const songs = [song('ilahi', 'Arijit Singh', 'Ilahi', '2026-01-02'), song('aerials', 'System of a Down', 'Aerials', '2026-01-03')];
const recents = [
  { href: '#/tab?url=creep', title: 'Creep', artist: 'Radiohead', type: 'chords' },
  { href: '#/tab?url=ilahi-2', title: 'Ilahi', artist: 'Arijit  Singh', type: 'chords' },
  { href: '#/songsterr/99', title: 'Creep', artist: 'Radiohead', type: 'tab' },
  { href: '#/tab?url=creep-2', title: 'Creep', artist: 'Radiohead', type: 'Chords' },
];

describe('songs found by searching', () => {
  it('are one row each, with the views that were opened, the latest version of each', () => {
    expect(recentSongs(songs, recents)).toMatchObject([{ title: 'Creep', note: 'recent', views: [{ label: 'chords', href: '#/tab?url=creep' }, { label: 'full tab', href: '#/songsterr/99' }] }]);
  });

  it('stand among the others by when they were opened, and are found by name', () => {
    const all = orderSongs([...songs, ...recentSongs(songs, recents)], openedIds(songs, recents));
    expect(all.map((s) => s.title)).toEqual(['Creep', 'Ilahi', 'Aerials']);
    expect(filterSongs(all, 'creep').map((s) => s.artist)).toEqual(['Radiohead']);
  });
});

describe('the search box', () => {
  it('offers what was opened last first, each page once', () => {
    const pages = knownPages(songs, recents);
    expect(pages.map((p) => `${p.title} · ${p.sub}`)).toEqual([
      'Creep · Radiohead · chords',
      'Ilahi · Arijit  Singh · chords',
      'Creep · Radiohead · full tab',
      'Ilahi · Arijit Singh · chords',
      'Ilahi · Arijit Singh · full tab',
      'Aerials · System of a Down · chords',
      'Aerials · System of a Down · full tab',
    ]);
  });

  it('uses the catalog’s own link for a page saved under an older one', () => {
    const pages = knownPages(songs, [{ href: '#/tab?url=old', title: 'Ilahi', artist: 'Arijit Singh', type: 'chords' }]);
    expect(pages).toHaveLength(4);
    expect(pages[0].href).toBe('#/tab?url=ilahi');
  });
});
