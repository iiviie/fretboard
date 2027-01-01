/** The address of a tab whose site can't be read: the song's chords come in its place. The song is made up. */
import { bareRoot } from './bareRoot';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type { CatalogEntry } from '../lib/songs';
import { ClosedPage } from './OwnPage';

const chords = '#/tab?url=' + encodeURIComponent('https://tabs.ultimate-guitar.com/tab/the-hollow-pines/paper-lanterns-chords-1');
const song = (ear?: boolean) => ({ id: 'a', artist: 'The Hollow Pines', title: 'Paper Lanterns', ear, views: [{ label: 'chords', href: chords }, { label: 'tab', href: '#/songsterr/1?part=0' }] }) as unknown as CatalogEntry;
let [on, songs]: [string, CatalogEntry[]] = ['', []];
vi.mock('./useSongs', () => ({ useSongs: () => songs }));
vi.mock('../lib/session', async (real) => ({ ...(await real<object>()), useRefused: () => ['ug', 'songsterr'] }));
vi.mock('../lib/ownTabs', async (real) => ({ ...(await real<object>()), useOwn: () => [] }));
vi.mock('./Missing', () => ({ Closed: () => ((on = 'closed'), null), nameOfPage: () => null }));
vi.mock('./EarPage', () => ({ default: () => ((on = 'chords'), null) }));
vi.mock('./SongPage', () => ({ ScreenSkeleton: () => ((on = 'waiting'), null), LoadingBar: () => null, SongView: () => null }));
vi.mock('./ScorePage', () => ({ ScoreView: () => null }));

const went = vi.fn();
let page: Awaited<ReturnType<typeof bareRoot>>;
beforeEach(async () => {
  went.mockReset();
  vi.stubGlobal('location', { hash: '', replace: went });
  page = await bareRoot();
});
afterEach(async () => {
  await page.close();
  vi.unstubAllGlobals();
});
const tab = (id: number) => page.show(<ClosedPage route={{ name: 'songsterr', id, part: 0 }} />);

it('goes on to the chords, in its own place in the history', async () => {
  songs = [song(true)];
  await tab(1);
  expect(went.mock.calls).toEqual([[chords]]);
  expect(on).toBe('waiting');
});

it('goes on to the tab made from the chords, where there is one', async () => {
  const s = song(true);
  songs = [{ ...s, views: [...s.views, { label: 'tab', href: '#/tab/a', from: 'ear' }] }];
  await tab(1);
  expect(went.mock.calls).toEqual([['#/tab/a']]);
});

it('stays where there are no chords to read, or the song isn’t known', async () => {
  songs = [song()];
  await tab(1);
  songs = [song(true)];
  await tab(2);
  expect(went).not.toHaveBeenCalled();
  expect(on).toBe('closed');
});
