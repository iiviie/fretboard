/** A song with nothing but its chords by ear, in the lists: where its row leads, what was opened of it, and what is left when it is taken away. */
import { describe, expect, it } from 'vitest';
import { knownPages, recentSongs } from './recent';
import { hrefFor, parseRoute, samePage, siteOf } from './routes';
import { earPage, jobHref, matchPage, rowNote, withEar, type CatalogEntry } from './songs';
import { songViews } from './songViews';
import type { SongRef } from './storage';

const entry = (o: Partial<CatalogEntry> = {}): CatalogEntry => ({ id: 'a-b', artist: 'A', title: 'B', views: [], ear: true, verdicts: { chords: 'none', tab: 'none', recording: 'ok', stems: 'ok' }, note: null, addedAt: '2027-01-01', job: null, ...o });
const sheet = { label: 'chords' as const, href: hrefFor.ug('https://tabs.ultimate-guitar.com/tab/a/b-chords-1'), from: 'ultimate guitar' };
const OFF = ['ug', 'songsterr'] as const;

describe('a song with nothing but chords by ear', () => {
  const e = withEar(entry());
  it('has one view, at its own address, whichever sites are read', () => {
    expect(e.views).toEqual([{ label: 'chords', href: '#/chords/a-b', from: 'ear' }]);
    for (const refused of [[], OFF]) expect(earPage(e, refused)).toBe('#/chords/a-b');
    expect(matchPage([e], { kind: 'ear', song: 'a-b' }, '', '')).toEqual({ entry: e, pinned: true });
    expect(songViews({ title: 'B', entry: e, ug: [], songsterr: null, byEar: true }).main).toEqual([{ label: 'chords', href: '#/chords/a-b', hint: 'Chords a program worked out from the recording.' }]);
    expect(rowNote({ ...e, note: 'not lined up' }, OFF)).toBeNull();
    // As kept from an earlier visit: the same again.
    expect(withEar(e)).toBe(e);
  });
  it('is not a song with a sheet, nor one without anything', () => {
    for (const x of [entry({ views: [sheet] }), entry({ ear: undefined })]) expect(withEar(x)).toBe(x);
    expect(earPage(entry({ views: [sheet] }), OFF)).toBe(sheet.href);
    expect(earPage(entry({ views: [sheet] }), [])).toBeNull();
  });
  it('keeps its chords beside a tab that somebody added later', () => {
    const tab = { label: 'tab' as const, href: '#/score/0123456789abcdef01234567', from: 'flat.io' };
    const both = withEar(entry({ views: [tab] }));
    expect(both.views.map((v) => v.href)).toEqual(['#/chords/a-b', tab.href]);
    expect(earPage(both, OFF)).toBe('#/chords/a-b');
    expect(withEar(both)).toBe(both);
  });
  it('its address is a song’s id and nothing else, and no site’s', () => {
    expect(parseRoute('#/chords/a-b')).toEqual({ name: 'ear', id: 'a-b' });
    for (const bad of ['#/chords/', '#/chords/A', '#/chords/a/b', '#/chords/%2e']) expect(parseRoute(bad)).toEqual({ name: 'home' });
    expect([samePage('#/chords/a', '#/chords/a'), samePage('#/chords/a', '#/chords/b'), siteOf('#/chords/a')]).toEqual([true, false, null]);
  });
  it('opened lately, it is the catalog’s row; taken away, nothing of it is left', () => {
    const opened = [{ href: '#/chords/a-b', title: 'B', artist: 'A', type: 'Chords' }] as SongRef[];
    expect(recentSongs([e], opened)).toEqual([]);
    expect(recentSongs([], opened)).toEqual([]);
    expect(knownPages([e], opened)).toEqual([{ title: 'B', sub: 'A · chords', href: '#/chords/a-b' }]);
    expect(knownPages([], opened)).toEqual([]);
  });
  it('a request for it is looked at on its own page, one that changes it on the request’s', () => {
    expect(jobHref({ id: '1', ear: true, song: null, songId: 'a-b' })).toBe('#/chords/a-b');
    expect(jobHref({ id: '1', ear: true, song: 'a-b', songId: 'a-b' })).toBe('#/request?job=1');
    expect(jobHref({ id: '1', song: null, songId: 'a-b' })).toBe('#/request?job=1');
  });
});
