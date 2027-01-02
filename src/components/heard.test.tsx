/** Songs heard in the browser from files of one's own, on the pages: the ways in where it is offered, the page that takes the files, and the songs in the lists. */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { CatalogEntry } from '../lib/songs';
import { hrefFor, parseRoute } from '../lib/routes';
import { drawnRoot } from './drawnRoot';

vi.mock('./SongPage', () => ({ ScreenSkeleton: () => '(waiting)' }));
vi.mock('./EarPage', () => ({ default: (p: { entry: CatalogEntry; href: string; mine?: { src: string | null; loose: object | null } }) => `(${p.entry.title} by ${p.entry.artist} at ${p.href}, ${p.mine?.src ? 'with its file' : 'no file'}${p.mine?.loose ? ', words below' : ''})` }));

const ID = 'mine-0123456789abcdef';
const NETS = 'https://media.example/ear/';
let page: Awaited<ReturnType<typeof drawnRoot>>;
let me: object;
let asked: string[];
const ear = { v: 1, by: 'ear', listener: 'x', audio: `audio/${ID}.${ID.slice(5)}.m4a`, seconds: 20, key: 'C', capo: null, bpm: 120, beats: [0.5, 1], bar: null, bars: [], chords: [{ t: 0.5, end: 9, chord: 'C', sure: 0.9 }], sections: [], words: null };

beforeEach(async () => {
  vi.resetModules();
  vi.stubGlobal('location', { hash: '', replace: (to: string) => void (location.hash = to) });
  vi.stubGlobal('addEventListener', () => {});
  vi.stubGlobal('removeEventListener', () => {});
  vi.stubGlobal('matchMedia', () => ({ matches: false, addEventListener() {}, removeEventListener() {} }));
  vi.stubGlobal('document', { title: '', hidden: false, addEventListener() {}, removeEventListener() {} });
  const kept = new Map<string, string>();
  vi.stubGlobal('localStorage', { getItem: (k: string) => kept.get(k) ?? null, setItem: (k: string, v: string) => void kept.set(k, v), removeItem: (k: string) => void kept.delete(k) });
  asked = [];
  me = { human: true, hear: NETS, refused: ['ug', 'songsterr'] };
  vi.stubGlobal('fetch', async (url: string) => {
    asked.push(url);
    return Response.json(url.startsWith('/api/me') ? me : url.startsWith('/old-hits') ? [] : { songs: [], jobs: [] });
  });
  page = await drawnRoot();
});
afterEach(async () => {
  await page.close();
  vi.unstubAllGlobals();
});
const say = async () => void (await (await import('../lib/session')).loadMe());

describe('the ways in', () => {
  const file = (name: string, type: string) => new File(['x'], name, { type });
  it('are there only where it is offered', async () => {
    for (const is of [true, false]) {
      vi.resetModules();
      me = is ? { human: true, hear: NETS } : { human: true };
      await say();
      const { default: SearchPage } = await import('./SearchPage');
      await page.show(<SearchPage q="nothing like it" />);
      expect(page.text().includes('have it as a file?')).toBe(is);
      const { hearFiles } = await import('./fileDrop');
      expect(hearFiles([file('a.mp3', 'audio/mpeg')], { title: 'T', artist: '' })).toBe(is);
    }
    expect(location.hash).toBe('#/hear?title=T');
  });
  it('a tab dropped is still a tab, and a sound a sound', async () => {
    await say();
    const { addDropped } = await import('./fileDrop');
    addDropped(file('a.txt', 'text/plain'));
    expect(location.hash).toMatch(/^#\/add/);
    addDropped(file('a.mp3', 'audio/mpeg'), { title: 'T' });
    expect(location.hash).toBe('#/hear?title=T');
  });
  it('have addresses of their own', () => {
    expect(parseRoute('#/hear?title=T')).toEqual({ name: 'hear', params: { title: 'T' } });
    expect(parseRoute(hrefFor.hear())).toEqual({ name: 'hear', params: {} });
    expect(parseRoute(hrefFor.ear(ID))).toMatchObject({ name: 'ear', id: ID });
  });
});

describe('the page that takes them', () => {
  it('says that programs hear it here, may be wrong, and that the file stays; and the size before anything is fetched', async () => {
    await say();
    const { default: HearPage } = await import('./HearPage');
    const { line } = await import('../lib/hear/line');
    vi.spyOn(line, 'all').mockReturnValue([{ key: 1, file: 'a.mp3', title: 'T', artist: '', seconds: 65, stage: 'ready', part: 0 }]);
    await page.show(<HearPage params={{}} />);
    await vi.waitFor(() => expect(page.text()).toMatch(/21 MB, kept in this browser/));
    expect(page.text()).toMatch(/Programs listen to the song here, in your browser[\s\S]*may be wrong in places[\s\S]*stays in this browser and is sent nowhere/);
    expect(page.text()).toMatch(/a\.mp3 · 1:05[\s\S]*hear its chords/);
    expect(asked.filter((u) => u.startsWith('http'))).toEqual([]);
  });
  it('where it isn’t offered takes nothing', async () => {
    me = { human: true };
    await say();
    const { default: HearPage } = await import('./HearPage');
    await page.show(<HearPage params={{}} />);
    expect(page.text()).toMatch(/can’t be heard here just now/);
    expect(page.text()).not.toMatch(/choose a sound file/);
  });
});

describe('a song of one’s own', () => {
  const put = async (words: object | undefined) => {
    const { shelf } = await import('../lib/hear/shelf');
    await shelf.put({ id: ID, title: 'Paper Lanterns', artist: 'The Hollow Pines', seconds: 20, bytes: 1, at: 1, ear: ear as never, words: words as never }, new Blob(['x']));
  };
  it('opens from the browser, and asks the server for nothing of it', async () => {
    await put({ words: null, loose: { id: 7, lines: 3 }, as: 'The Hollow Pines|Paper Lanterns' });
    const { default: HeardSong } = await import('./HeardSong');
    await page.show(<HeardSong id={ID} tab={false} />);
    await vi.waitFor(() => expect(page.text()).toBe(`(Paper Lanterns by The Hollow Pines at #/chords/${ID}, with its file, words below)`));
    expect(asked).toEqual([]);
  });
  it('that isn’t in this browser says so', async () => {
    const { default: HeardSong } = await import('./HeardSong');
    await page.show(<HeardSong id={ID} tab />);
    await vi.waitFor(() => expect(page.text()).toMatch(/isn’t in this browser/));
  });
  it('is found by the search, as the visitor’s own', async () => {
    await put({ words: null, loose: null, as: '' });
    await say();
    const { default: SearchPage } = await import('./SearchPage');
    await page.show(<SearchPage q="paper lanterns" />);
    await vi.waitFor(() => expect(page.text()).toMatch(/^Paper Lanterns The Hollow Pines chords/));
  });
  it('is in the add page’s list, to rename and remove', async () => {
    await put({ words: null, loose: null, as: '' });
    await say();
    const { default: AddTab } = await import('./AddTab');
    await page.show(<AddTab params={{}} />);
    expect(page.text()).toMatch(/Paper Lanterns[\s\S]*rename[\s\S]*remove/);
  });
});
