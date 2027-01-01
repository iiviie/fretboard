/** Where a song's chords by ear stand, and how the page is told apart from any other. The song is made up. */
import { describe, expect, it } from 'vitest';
import { hrefFor } from './routes';
import { songViews, insteadOf } from './songViews';
import { earPage, matchPage, rowNote, type CatalogEntry } from './songs';
import { pulseInBars } from './track';

const url = 'https://tabs.ultimate-guitar.com/tab/the-hollow-pines/paper-lanterns-chords-1';
const chords = hrefFor.ug(url);
const tab = '#/songsterr/1?part=0';
const entry = { id: 'the-hollow-pines-paper-lanterns', artist: 'The Hollow Pines', title: 'Paper Lanterns', views: [{ label: 'chords', href: chords }, { label: 'tab', href: tab }], ear: true } as unknown as CatalogEntry;

describe('chords by ear stand at the address of the chord sheet', () => {
  it('while its site can’t be read, and only for a song that has them', () => {
    expect(earPage(entry, ['ug', 'songsterr'])).toBe(chords);
    expect(earPage(entry, ['songsterr'])).toBeNull();
    expect(earPage({ ...entry, ear: undefined }, ['ug'])).toBeNull();
    expect(earPage({ ...entry, views: entry.views.slice(1) }, ['ug'])).toBeNull();
    expect(earPage(null, ['ug'])).toBeNull();
  });

  it('follow the recording, so a row doesn’t say that the sheet isn’t lined up', () => {
    expect(rowNote({ ...entry, note: 'not lined up' }, ['ug', 'songsterr'])).toBeNull();
    expect(rowNote({ ...entry, note: 'tab not lined up' }, [])).toBe('tab not lined up');
    expect(rowNote({ ...entry, note: 'recording looks wrong' }, ['ug'])).toBe('recording looks wrong');
    expect(rowNote({ ...entry, ear: undefined, note: 'not lined up' }, ['ug'])).toBe('not lined up');
  });

  it('are the song’s whatever it is called', () => {
    expect(matchPage([entry], { kind: 'ear', song: entry.id }, 'x', 'y')).toEqual({ entry, pinned: true });
    expect(matchPage([entry], { kind: 'ear', song: 'another' }, entry.artist, entry.title)).toBeNull();
  });

  it('the song’s other pages say where they come from, and lead there', () => {
    const set = (byEar: boolean) => songViews({ title: entry.title, entry, ug: [], songsterr: null, byEar, current: { href: tab, label: 'tab' } });
    expect(set(true).main.find((v) => v.label === 'chords')).toMatchObject({ href: chords, hint: 'Chords a program worked out from the recording.' });
    expect(set(false).main.find((v) => v.label === 'chords')!.hint).toBe('The chord sheet, checked against the recording.');
    const ways = (ear: CatalogEntry) => insteadOf(set(true), tab, false, ['ug', 'songsterr'], (h) => h === earPage(ear, ['ug', 'songsterr']));
    expect(ways(entry)?.href).toBe(chords);
    expect(ways({ ...entry, ear: undefined })).toBeNull();
  });
});

describe('pulseInBars', () => {
  const beats = Array.from({ length: 16 }, (_, i) => i / 2);
  it('counts from each bar’s own beginning, a short bar too', () => {
    // Four beats, three beats, then four again.
    const bars = [0, 2, 3.5];
    expect([0, 0.5, 1.5, 2, 3, 3.5, 4].map((t) => pulseInBars(beats, bars, 4, t).beat)).toEqual([0, 1, 3, 0, 2, 0, 1]);
  });
  it('before the first bar, counts back from it', () => {
    expect([0, 0.5, 1].map((t) => pulseInBars(beats, [1, 3], 4, t).beat)).toEqual([2, 3, 0]);
  });
});
