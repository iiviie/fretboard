import { describe, expect, it } from 'vitest';
import type { Own } from './ownTabs';
import { knownPages, openedIds, ownRows, recentSongs, withOwn } from './recent';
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

describe('the visitor’s own tabs among the songs', () => {
  const mine = (id: string, more: Partial<Own>): Own => ({ id, title: 'Paper Boats', artist: 'The Made Up Band', song: null, view: 'chords', kind: 'text', name: '', addedAt: 1, ...more });

  it('are a row each song, with its chords and its tab', () => {
    const all = [mine('a3', { title: 'Tin Kettles', addedAt: 3, kind: 'musicxml', view: 'tab' }), mine('a2', { artist: 'the made up band', view: 'tab', addedAt: 2 }), mine('a1', {})];
    expect(ownRows(all, songs)).toMatchObject([
      { title: 'Tin Kettles', note: 'yours', views: [{ label: 'full tab', href: '#/own/a3' }] },
      { title: 'Paper Boats', note: 'yours', views: [{ label: 'tab', href: '#/own/a2' }, { label: 'chords', href: '#/own/a1' }] },
    ]);
    expect(ownRows(null, songs)).toEqual([]);
  });

  it('share a row with a page opened of the same song, and are there though no longer among the recent ones', () => {
    const own = ownRows([mine('a1', { title: 'Creep', artist: 'Radiohead', view: 'tab' }), mine('a2', {})], songs);
    const rows = recentSongs(songs, [...recents, { href: '#/own/a9', title: 'Removed', artist: '', type: 'tab' }], own);
    expect(rows.map((r) => [r.title, r.views.map((v) => v.label)])).toEqual([
      ['Creep', ['tab', 'chords', 'full tab']],
      ['Paper Boats', ['chords']],
    ]);
  });

  it('added to a song in the catalog stand in its row where its own addresses don’t show them', () => {
    const all = [mine('a1', { song: 'ilahi', view: 'chords' })];
    expect(ownRows(all, songs)).toEqual([]);
    // Its site can be read: the visitor's stands beside it. It can't: the visitor's stands at its address.
    const ilahi = { ...songs[0], views: [{ label: 'chords', href: '#/tab?url=' + encodeURIComponent('https://tabs.ultimate-guitar.com/tab/x/y-chords-1') }] };
    expect(withOwn([ilahi], all, [])[0].views).toEqual([...ilahi.views, { label: 'yours', href: '#/own/a1' }]);
    expect(withOwn([ilahi], all, ['ug'])[0].views).toEqual(ilahi.views);
    expect(withOwn([ilahi], null, [])[0]).toBe(ilahi);
  });
});
