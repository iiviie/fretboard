import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { OwnData } from './ownFile';
import { ownAt, ownHref, ownPlace, ownTabs, ownViews, unnamed, whereKept, type Own, type Shelf } from './ownTabs';
import { hrefFor, parseRoute, samePage, siteOf, sourceHref } from './routes';
import { handWords, matchPage, shownFor, type CatalogEntry, type Play } from './songs';
import { ownRows } from './recent';
import { insteadOf, songViews } from './songViews';
import { getRecent, pushRecent, saveSongPrefs, songPrefs } from './storage';

/** A browser's storage, as far as this needs one. */
function storage() {
  const kept = new Map<string, string>();
  return new Proxy(
    { getItem: (k: string) => kept.get(k) ?? null, setItem: (k: string, v: string) => void kept.set(k, v), removeItem: (k: string) => void kept.delete(k) },
    { ownKeys: () => [...kept.keys()], getOwnPropertyDescriptor: () => ({ enumerable: true, configurable: true }) },
  );
}
function shelf(full = false): Shelf & { tabs: Map<string, Own>; texts: Map<string, OwnData> } {
  const tabs = new Map<string, Own>();
  const texts = new Map<string, OwnData>();
  return {
    tabs,
    texts,
    list: async () => [...tabs.values()],
    data: async (id) => texts.get(id),
    put: async (own, data) => {
      if (full) throw new DOMException('full', 'QuotaExceededError');
      tabs.set(own.id, own);
      texts.set(own.id, data);
    },
    change: async (own) => tabs.has(own.id) && !!tabs.set(own.id, own),
    remove: async (id) => void (tabs.delete(id), texts.delete(id)),
  };
}
const SHEET = { title: 'Paper Boats', artist: 'The Made Up Band', song: null, view: 'chords', kind: 'text', name: '' } as const;

beforeEach(() => vi.stubGlobal('localStorage', storage()));
afterEach(() => vi.unstubAllGlobals());

describe('the visitor’s tabs', () => {
  it('are kept as given, newest first, each under an address of its own', async () => {
    const s = shelf();
    let at = 1;
    const own = ownTabs(s, () => at++);
    expect(own.list()).toBeNull();
    const a = await own.add(SHEET, 'G D');
    const b = await own.add({ ...SHEET, title: 'Kettles', view: 'tab', kind: 'musicxml', name: 'k.mxl' }, new Uint8Array([1, 2]));
    expect(own.list()!.map((o) => o.title)).toEqual(['Kettles', 'Paper Boats']);
    expect(a.id).toMatch(/^[abef][0-9a-f]{15}$/);
    expect(parseRoute(ownHref(b.id))).toEqual({ name: 'own', id: b.id, part: undefined });
    expect(await own.data(a.id)).toEqual({ own: a, data: 'G D' });
    expect((await own.data(b.id))!.data).toEqual(new Uint8Array([1, 2]));
    expect(own.kept(a.id)).toBe(true);
    // Another visit finds them again.
    expect(await ownTabs(s).load()).toHaveLength(2);
    expect(await own.data('ffffffffffffffff')).toBeNull();
  });

  it('one kept under a name of millions of letters is listed by the first of them', async () => {
    const s = shelf();
    s.tabs.set('a1', { ...SHEET, id: 'a1', addedAt: 1, title: 'boat '.repeat(400_000), artist: 'x'.repeat(1_000_000) });
    const [o] = await ownTabs(s).load();
    expect([o.title.length, o.artist.length]).toEqual([119, 120]);
  });

  it('show one just added, though the shelf was being looked at', async () => {
    const s = shelf();
    const list = s.list;
    let answer = () => {};
    // A look that saw the shelf before the tab was put there, and answers after.
    s.list = async () => {
      const seen = await list();
      await new Promise<void>((ok) => (answer = ok));
      return seen;
    };
    const own = ownTabs(s);
    void own.load();
    await Promise.resolve();
    s.list = list;
    const adding = own.add(SHEET, 'G D');
    setTimeout(() => answer());
    await adding;
    expect(own.list()!.map((o) => o.title)).toEqual(['Paper Boats']);
  });

  it('are renamed and removed everywhere they are remembered', async () => {
    const own = ownTabs(shelf());
    const a = await own.add({ ...SHEET, kind: 'musicxml', view: 'tab' }, new Uint8Array([1]));
    const b = await own.add(SHEET, 'G');
    let told = 0;
    own.subscribe(() => told++);
    for (const href of [ownHref(a.id), ownHref(a.id, 2), ownHref(b.id), '#/song/demo-x']) pushRecent({ href, title: 'x', artist: 'y', type: 'tab' });
    for (const id of [`own-${a.id}`, `flat:own-${a.id}-0`, `flat:own-${a.id}-12`, `own-${b.id}`]) saveSongPrefs(id, { bpm: 70 });
    await own.rename(a.id, ' Kettles ', 'Me');
    expect(own.list()!.find((o) => o.id === a.id)).toMatchObject({ title: 'Kettles', artist: 'Me' });
    expect(getRecent().filter((r) => r.href.startsWith(ownHref(a.id))).map((r) => r.title)).toEqual(['Kettles', 'Kettles']);
    await own.rename(a.id, '  ', 'Me');
    expect(own.list()!.find((o) => o.id === a.id)!.title).toBe('Kettles');
    await own.remove(a.id);
    expect(own.list()!.map((o) => o.id)).toEqual([b.id]);
    expect(await own.data(a.id)).toBeNull();
    expect(getRecent().map((r) => r.href)).toEqual(['#/song/demo-x', ownHref(b.id)]);
    expect([`own-${a.id}`, `flat:own-${a.id}-0`, `flat:own-${a.id}-12`, `own-${b.id}`].map((id) => songPrefs(id, { bpm: 1 }).bpm)).toEqual([1, 1, 1, 70]);
    expect(told).toBeGreaterThanOrEqual(2);
  });

  it('that a browser won’t keep are there until the page closes, and say so', async () => {
    const own = ownTabs(shelf(true));
    const a = await own.add(SHEET, 'G D');
    expect(own.kept(a.id)).toBe(false);
    expect(own.list()).toEqual([a]);
    expect((await own.data(a.id))!.data).toBe('G D');
    await own.rename(a.id, 'Kettles', '');
    expect((await own.data(a.id))!.own.title).toBe('Kettles');
    await own.remove(a.id);
    expect(own.list()).toEqual([]);
  });

  it('say where they are: never "kept" of one the browser wouldn’t keep', () => {
    expect(whereKept(true)).toBe('It is kept in this browser and nowhere else.');
    expect(whereKept(false)).toBe('This browser wouldn’t keep it, so it is here until you close the page.');
  });

  it('without a name are told apart, so none hides another in the lists by names', async () => {
    const own = ownTabs(shelf());
    for (const text of ['G D', 'Em C', 'Am F']) await own.add({ ...SHEET, title: unnamed(own.list() ?? []), artist: '' }, text);
    expect(own.list()!.map((o) => o.title).sort()).toEqual(['Untitled', 'Untitled 2', 'Untitled 3']);
    expect(ownRows(own.list(), [])).toHaveLength(3);
  });

  it('removed in another window stay gone, though this one had one’s name open to change', async () => {
    const s = shelf();
    const [here, there] = [ownTabs(s), ownTabs(s)];
    const a = await here.add(SHEET, 'G D');
    await there.load();
    await there.remove(a.id);
    await here.rename(a.id, 'Ghost', '');
    expect(s.tabs.size).toBe(0);
    expect(here.list()).toEqual([]);
  });

  describe('where the browser’s database never answers', () => {
    const never = () => new Promise<never>(() => {});
    const silent = (): Shelf => ({ list: never, data: never, put: never, change: never, remove: never });

    it('are none after a moment, and one added is there until the page closes', async () => {
      const own = ownTabs(silent(), Date.now, 30);
      const before = performance.now();
      expect(await own.load()).toEqual([]);
      const a = await own.add(SHEET, 'G D');
      expect(performance.now() - before).toBeLessThan(500);
      expect([own.kept(a.id), own.list()]).toEqual([false, [a]]);
      expect((await own.data(a.id))!.data).toBe('G D');
      await own.remove(a.id);
      expect(own.list()).toEqual([]);
    });

    it('but for a while: what it says then is shown, and one added meanwhile is kept', async () => {
      const s = shelf();
      const old = await ownTabs(s, () => 1).add({ ...SHEET, title: 'Kettles' }, 'C');
      let wake = () => {};
      const awake = new Promise<void>((ok) => (wake = ok));
      const slow: Shelf = { ...s, list: () => awake.then(s.list), put: (o, d) => awake.then(() => s.put(o, d)) };
      const own = ownTabs(slow, () => 2, 20);
      expect(await own.load()).toEqual([]);
      const a = await own.add(SHEET, 'G D');
      expect(own.kept(a.id)).toBe(false);
      wake();
      await vi.waitFor(() => expect(own.kept(a.id)).toBe(true));
      await vi.waitFor(() => expect(own.list()!.map((o) => o.id)).toEqual([a.id, old.id]));
      expect(s.texts.get(a.id)).toBe('G D');
    });
  });

  it('are none where there is no storage at all', async () => {
    const own = ownTabs({ ...shelf(), list: async () => Promise.reject(new Error('no IndexedDB')) });
    expect(await own.load()).toEqual([]);
  });
});

const UG = hrefFor.ug('https://tabs.ultimate-guitar.com/tab/the-made-up-band/paper-boats-chords-1');
const SS = hrefFor.songsterr(5, 1);
const FLAT = hrefFor.flat('0123456789abcdef01234567');
const entry = (id: string, views: [label: 'chords' | 'tab', href: string][]): CatalogEntry => ({
  id,
  artist: 'The Made Up Band',
  title: 'Paper Boats',
  views: views.map(([label, href]) => ({ label, href, from: '' })),
  verdicts: { chords: 'synced', tab: 'synced', recording: 'ok', stems: 'ok' },
  note: null,
  addedAt: '',
  job: null,
});
const o = (id: string, song: string | null, view: 'chords' | 'tab', more: Partial<Own> = {}): Own => ({ id: id.padEnd(16, '0'), title: 'Mine', artist: '', song, view, kind: 'text', name: '', addedAt: 1, ...more });
const OFF = ['ug', 'songsterr'] as const;

describe('a tab added to a song in the catalog', () => {
  const boats = entry('boats', [['chords', UG], ['tab', SS]]);
  const drain = entry('drain', [['tab', FLAT]]);
  const songs = [boats, drain];

  it('stands at the song’s own address while its site isn’t read, whichever part was asked for', () => {
    const all = [o('a2', 'boats', 'chords'), o('a1', 'boats', 'chords'), o('b1', 'boats', 'tab')];
    expect(ownAt(all, songs, UG, OFF)?.id).toMatch(/^a2/);
    expect(ownAt(all, songs, hrefFor.songsterr(5, 7), OFF)?.id).toMatch(/^b1/);
    expect(ownAt(all, songs, UG, ['songsterr'])).toBeNull();
    expect(ownAt(all, songs, FLAT, OFF)).toBeNull();
    expect(ownAt([o('a1', null, 'chords')], songs, UG, OFF)).toBeNull();
    expect(ownPlace(all, songs, all[0], OFF)).toBe(UG);
    // The one it took over from is still at its own.
    expect(ownPlace(all, songs, all[1], OFF)).toBe(ownHref(all[1].id));
    expect(ownPlace(all, songs, all[0], [])).toBe(ownHref(all[0].id));
    expect(ownPlace(all, songs, o('c1', null, 'chords'), OFF)).toBe(ownHref('c100000000000000'));
  });

  it('adds nothing to its links there; elsewhere it has a word of its own', () => {
    const all = [o('a1', 'boats', 'chords'), o('b1', 'drain', 'tab'), o('c1', 'drain', 'chords')];
    expect(ownViews(all, boats, OFF)).toEqual([]);
    expect(ownViews(all, boats, [])).toEqual([{ label: 'yours', href: ownHref(all[0].id) }]);
    expect(ownViews(all, drain, OFF)).toEqual([{ label: 'chords', href: ownHref(all[2].id) }, { label: 'yours', href: ownHref(all[1].id) }]);
    expect(ownViews([o('d1', 'chordless', 'tab', { kind: 'musicxml' })], entry('chordless', []), OFF)[0].label).toBe('full tab');
    const set = songViews({ title: 'Paper Boats', entry: drain, ug: [], songsterr: null, own: ownViews(all, drain, OFF), current: { href: ownHref(all[1].id), label: 'tab' } });
    expect(set.main.map((v) => v.label)).toEqual(['full tab', 'chords', 'yours']);
  });

  it('is found by the song it was added to, never by its name, and plays beside the recording without following it', () => {
    expect(matchPage(songs, { kind: 'own', song: 'drain' }, 'x', 'y')).toEqual({ entry: drain, pinned: false });
    expect(matchPage(songs, { kind: 'own', song: null }, 'The Made Up Band', 'Paper Boats')).toBeNull();
    const play = { track: { id: 't', duration: 9, source: { title: '', uploader: '', url: '' }, stems: [], stemsReady: true }, sync: { changes: [1] }, follow: 'synced', why: null, recording: 'ok' } as unknown as Play;
    const shown = shownFor('chords', { kind: 'own', entry: drain, play });
    expect(shown).toMatchObject({ plays: true, follows: false, beats: false, status: 'yours · scroll along by hand', offer: null });
    expect(handWords(shown, true)).toBe('yours');
    expect(shownFor('chords', { kind: 'own', entry: drain, play: null })).toMatchObject({ plays: false, status: null, offer: null });
  });
});

describe('addresses', () => {
  it('of a visitor’s tab, its parts, and the page to add one', () => {
    const id = 'a123456789abcdef';
    expect(parseRoute(`#/own/${id}?part=2`)).toEqual({ name: 'own', id, part: 2 });
    expect(samePage(ownHref(id), ownHref(id, 3))).toBe(true);
    for (const bad of ['#/own/', '#/own/xyz', `#/own/${id}0`, '#/own/../x']) expect(parseRoute(bad)).toEqual({ name: 'home' });
    expect(parseRoute(hrefFor.add({ song: 'boats', title: 'A & B' }))).toEqual({ name: 'add', params: { song: 'boats', title: 'A & B' } });
  });
  it('say which site a page is read from, and where to open it there', () => {
    expect([UG, SS, FLAT, ownHref('a123456789abcdef'), '#/'].map(siteOf)).toEqual(['ug', 'songsterr', 'flat', null, null]);
    expect(sourceHref(UG)).toBe('https://tabs.ultimate-guitar.com/tab/the-made-up-band/paper-boats-chords-1');
    expect(sourceHref(SS)).toBe('https://www.songsterr.com/a/wsa/song-tab-s5t1');
    expect(sourceHref('#/tab?url=javascript:alert(1)')).toBeNull();
  });
  it('a view on a site that refuses is never offered instead, unless the visitor’s own stands there', () => {
    const set = songViews({ title: 'x', entry: entry('boats', [['chords', UG], ['tab', SS]]), ug: [], songsterr: null });
    expect(insteadOf(set, SS, false)?.label).toBe('chords');
    expect(insteadOf(set, SS, false, OFF)).toBeNull();
    expect(insteadOf(set, SS, false, OFF, (h) => h === UG)?.href).toBe(UG);
    const flat = songViews({ title: 'x', entry: entry('boats', [['chords', UG], ['tab', FLAT]]), ug: [], songsterr: null });
    expect(insteadOf(flat, UG, false, OFF)?.href).toBe(FLAT);
  });
});
