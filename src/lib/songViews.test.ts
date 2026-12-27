import { describe, expect, it } from 'vitest';
import { hrefFor } from './routes';
import { insteadOf, otherLabel, songViews, viewWord } from './songViews';

const UG = (s: string) => `https://tabs.ultimate-guitar.com/tab/eagles/${s}`;
const ug = [
  { label: 'chords', url: UG('hotel-california-chords-46190') },
  { label: 'tab', url: UG('hotel-california-tabs-14288') },
  { label: 'ukulele', url: UG('hotel-california-ukulele-1') },
];
const songsterr = { id: 447, title: 'Hotel California', others: [{ id: 18, title: 'Hotel California (Acoustic)' }] };
const words = (s: { main: { label: string }[]; more: { label: string }[] }) => [s.main.map((v) => v.label), s.more.map((v) => v.label)];

describe('a song’s set of views', () => {
  it('is the same from the search row, the chords page, the tab page and the full tab', () => {
    const row = songViews({ title: 'Hotel California', ug, songsterr });
    expect(words(row)).toEqual([['chords', 'tab', 'full tab'], ['ukulele', 'acoustic']]);
    const pages = [
      { href: hrefFor.ug(ug[0].url), label: 'chords' },
      { href: hrefFor.ug(ug[1].url), label: 'tab' },
      { href: hrefFor.songsterr(447, 6), label: 'full tab' },
    ].map((current) => songViews({ title: 'Hotel California', ug, songsterr, current }));
    for (const p of pages) expect(words(p)).toEqual(words(row));
    // Each page's own word points at itself (and is lit there).
    expect(pages[2].main[2].href).toBe('#/songsterr/447?part=6');
    expect(row.main[2].href).toBe('#/songsterr/447');
  });
  it('another version of a kind points that kind here', () => {
    const s = songViews({ title: 'Hotel California', ug, songsterr, current: { href: hrefFor.ug(UG('hotel-california-tabs-101548')), label: 'tab' } });
    expect(s.main[1].href).toBe(hrefFor.ug(UG('hotel-california-tabs-101548')));
  });
  it('a folded view, when it’s the page, shows in the row', () => {
    const s = songViews({ title: 'Hotel California', ug, songsterr, current: { href: hrefFor.ug(ug[2].url), label: 'ukulele' } });
    expect(words(s)).toEqual([['chords', 'tab', 'full tab', 'ukulele'], ['acoustic']]);
    const other = songViews({ title: 'Hotel California', ug, songsterr, current: { href: hrefFor.songsterr(18), label: 'acoustic' } });
    expect(words(other)).toEqual([['chords', 'tab', 'full tab', 'acoustic'], ['ukulele']]);
  });
  it('a catalog song keeps its checked chords and transcription', () => {
    const entry = { views: [{ label: 'chords', href: '#/tab?url=checked', from: 'ultimate guitar' }, { label: 'tab', href: '#/songsterr/2?part=3', from: 'songsterr' }] };
    const s = songViews({ title: 'Wonderwall', entry, ug: [{ label: 'chords', url: 'x' }, { label: 'tab', url: UG('wonderwall-tabs-20809') }, { label: 'bass', url: 'b' }], songsterr: { id: 2, title: 'Wonderwall', others: [] } });
    expect(s.main.map((v) => [v.label, v.href])).toEqual([
      ['chords', '#/tab?url=checked'],
      ['tab', hrefFor.ug(UG('wonderwall-tabs-20809'))],
      ['full tab', '#/songsterr/2?part=3'],
    ]);
    expect(s.more.map((v) => v.label)).toEqual(['bass']);
  });
  it('shows what there is when there’s nothing guitar-first', () => {
    const s = songViews({ title: 'Break Free', ug: [{ label: 'ukulele', url: 'u' }], songsterr: null });
    expect(words(s)).toEqual([['ukulele'], []]);
  });
  it('says when a transcription is a machine’s', () => {
    const s = songViews({ title: 'X', ug: [], songsterr: { id: 1, title: 'X', others: [], machine: true } });
    expect(s.main[0].hint).toMatch(/machine transcription.*rough/);
  });
  it('names other transcriptions by what they add, and a catalog transcription "full tab"', () => {
    expect(otherLabel('Hotel California (Live 1977)', 'Hotel California')).toBe('live 1977');
    expect(otherLabel('Wonderwall (Guitar & Bass)', 'Wonderwall')).toBe('guitar & bass');
    expect(viewWord({ label: 'tab', href: '#/songsterr/2?part=3' })).toBe('full tab');
    expect(viewWord({ label: 'tab', href: '#/score/abc' })).toBe('full tab');
    expect(viewWord({ label: 'chords', href: '#/tab?url=x' })).toBe('chords');
  });
});

describe('what to read when a page can’t be had', () => {
  const page = (o: Partial<Parameters<typeof songViews>[0]>, current: { href: string; label: string }) => songViews({ title: 'Wonderwall', ug: [{ label: 'chords', url: UG('w-chords-1') }, { label: 'tab', url: UG('w-tabs-2') }], songsterr: null, current, ...o });
  const chords = hrefFor.ug(UG('w-chords-1'));
  const tab = hrefFor.ug(UG('w-tabs-2'));
  const full = { songsterr: { id: 2, title: 'Wonderwall', others: [] } };
  it('the chords for a tab that’s gone, the full tab for chords', () => {
    expect(insteadOf(page(full, { href: tab, label: 'tab' }), tab, false)?.href).toBe(chords);
    expect(insteadOf(page(full, { href: chords, label: 'chords' }), chords, false)?.label).toBe('full tab');
    expect(insteadOf(page(full, { href: '#/songsterr/2', label: 'full tab' }), '#/songsterr/2', true)?.href).toBe(chords);
  });
  it('while its site doesn’t answer, only what another one keeps', () => {
    expect(insteadOf(page(full, { href: tab, label: 'tab' }), tab, true)?.label).toBe('full tab');
    expect(insteadOf(page({}, { href: chords, label: 'chords' }), chords, true)).toBeNull();
    expect(insteadOf(page({}, { href: chords, label: 'chords' }), chords, false)?.href).toBe(tab);
  });
});
