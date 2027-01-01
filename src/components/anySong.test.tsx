/** A song by its names alone, on the pages: which one is meant, the form, and its own page while it is made, when it can't be, and after. */
import { drawnRoot } from './drawnRoot';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { CatalogEntry, JobView } from '../lib/songs';

vi.mock('./SongPage', () => ({ ScreenSkeleton: () => '(waiting)' }));
vi.mock('./EarPage', () => ({ default: (p: { entry: CatalogEntry; href: string }) => `(the chords of ${p.entry.title} at ${p.href})` }));

const ID = 'the-hollow-pines-paper-lanterns';
const song = (o: object = {}) => ({ id: ID, artist: 'The Hollow Pines', title: 'Paper Lanterns', views: [], ear: true, note: null, job: null, addedAt: '2027-01-01', verdicts: { chords: 'none', tab: 'none', recording: 'ok', stems: 'ok' }, ...o });
const wait = { state: 'waiting', line: '' };
const job = (o: object = {}): JobView => ({ id: '0123456789abcdef', kind: 'request', songId: ID, artist: 'The Hollow Pines', title: 'Paper Lanterns', state: 'queued', createdAt: 1, ear: true, stages: { reference: wait, recording: wait, stems: wait, chords: wait, tab: { state: 'skipped', line: '' }, words: wait }, text: 'waiting to start', position: 0, song: null, ...o }) as unknown as JobView;

let page: Awaited<ReturnType<typeof drawnRoot>>;
/** What the server says; what it was sent. */
let site: { me: object; songs: object[]; jobs: object[]; job: object | null; guesses: object[] | null; post: (b: object) => [number, object] };
let sent: object[];
let asked: string[];
const on = { human: true, anySong: true, refused: ['ug', 'songsterr'], uploads: false };

beforeEach(async () => {
  vi.resetModules();
  vi.stubGlobal('location', { hash: '', replace: (to: string) => void (location.hash = to) });
  vi.stubGlobal('addEventListener', () => {});
  vi.stubGlobal('removeEventListener', () => {});
  vi.stubGlobal('matchMedia', () => ({ matches: false, addEventListener() {}, removeEventListener() {} }));
  vi.stubGlobal('document', { title: '', hidden: false, addEventListener() {}, removeEventListener() {} });
  localStorage.removeItem('fretboard.catalog');
  [sent, asked] = [[], []];
  site = { me: on, songs: [], jobs: [], job: null, guesses: [], post: () => [202, { job: job() }] };
  vi.stubGlobal('fetch', async (url: string, init?: RequestInit) => {
    asked.push(url);
    if (url.startsWith('/api/me')) return Response.json(site.me);
    if (url.startsWith('/api/guess')) return site.guesses ? Response.json({ songs: site.guesses }) : Response.json({ error: 'no' }, { status: 502 });
    if (url.startsWith('/api/songs/jobs/')) return site.job ? Response.json(site.job) : Response.json({ error: 'no such request' }, { status: 404 });
    if (init?.method === 'POST') {
      sent.push(JSON.parse(String(init.body)));
      const [status, body] = site.post(sent.at(-1)!);
      return Response.json(body, { status });
    }
    return Response.json({ songs: site.songs, jobs: site.jobs });
  });
  page = await drawnRoot();
});
afterEach(async () => {
  await page.close();
  vi.unstubAllGlobals();
});

/** Opens a page the way the app does, once the server has said who this is. */
async function open(what: 'search' | 'request' | 'song', p: string | Record<string, string> = ID) {
  await (await import('../lib/session')).loadMe();
  if (what === 'search') {
    const { default: SearchPage } = await import('./SearchPage');
    await page.show(<SearchPage q={p as string} />);
  } else if (what === 'request') {
    const { default: RequestPage } = await import('./RequestPage');
    await page.show(<RequestPage params={p as Record<string, string>} />);
  } else {
    const { default: EarSong } = await import('./EarSong');
    await page.show(<EarSong id={p as string} />);
  }
  await page.settle();
  await page.settle();
}

describe('a search that finds nothing here', () => {
  it('offers the song that is meant, and one press asks for it', async () => {
    site.guesses = [{ artist: 'The Hollow Pines', title: 'Paper Lanterns', seconds: 200, words: true }];
    await open('search', 'hollow pines paper lanterns');
    expect(page.text()).toContain('Is it this one? Paper Lanterns The Hollow Pines');
    await page.click('Paper Lanterns');
    expect(sent).toEqual([{ artist: 'The Hollow Pines', title: 'Paper Lanterns' }]);
    expect(location.hash).toBe(`#/chords/${ID}`);
  });
  it('shows both readings of two bare words when nobody knows the song, or nobody can be asked', async () => {
    for (const guesses of [[], null]) {
      site.guesses = guesses;
      await open('search', 'pines lanterns');
      expect(page.text()).toContain('Which is the artist? lanterns pines get its chords pines lanterns get its chords');
      await page.close();
      page = await drawnRoot();
    }
  });
  it('says why it can’t be asked for, and can be pressed again', async () => {
    site.guesses = [{ artist: 'A', title: 'B', seconds: null, words: false }];
    site.post = () => [429, { error: 'that’s 5 songs asked for from here today · ask again tomorrow' }];
    await open('search', 'a b');
    expect(page.text()).toContain('its words aren’t known');
    await page.click('B');
    expect(page.text()).toContain('that’s 5 songs asked for from here today');
    await page.click('B');
    expect(sent).toHaveLength(2);
    expect(location.hash).toBe('');
  });
  it('is as it was while the switch is off: nobody is asked, and the song needs a link', async () => {
    site.me = { ...on, anySong: undefined };
    await open('search', 'hollow pines paper lanterns');
    expect(asked.some((u) => u.startsWith('/api/guess'))).toBe(false);
    expect(page.text()).not.toMatch(/by ear/);
    expect(await page.click('request this song')).toBe('#/request?title=hollow+pines+paper+lanterns');
  });
  it('a song that is here is opened, not asked for', async () => {
    site.songs = [song()];
    await open('search', 'paper lanterns');
    expect(page.links()).toContainEqual(['Paper LanternsThe Hollow Pines', `#/chords/${ID}`]);
    expect(asked.some((u) => u.startsWith('/api/guess'))).toBe(false);
  });
});

describe('the form', () => {
  it('takes the names alone', async () => {
    await open('request', {});
    await page.write('artist', 'The Hollow Pines');
    await page.write('title', 'Paper Lanterns');
    expect(page.text()).toContain('without one, the chords are worked out by ear from the recording');
    await page.click('request');
    expect(sent).toEqual([{ artist: 'The Hollow Pines', title: 'Paper Lanterns' }]);
    expect(location.hash).toBe(`#/chords/${ID}`);
  });
  it('fills in both names from one of the songs meant', async () => {
    site.guesses = [{ artist: 'The Hollow Pines', title: 'Paper Lanterns', seconds: 200, words: true }];
    await open('request', { title: 'hollow pines paper lanterns' });
    await page.settle(520);
    await page.settle();
    await page.click('Paper Lanterns');
    expect([page.field('artist'), page.field('title'), sent]).toEqual(['The Hollow Pines', 'Paper Lanterns', []]);
  });
  it('needs the link as ever while the switch is off', async () => {
    site.me = { ...on, anySong: false };
    await open('request', { artist: 'A', title: 'B' });
    expect(page.text()).toContain('so a new song needs a flat.io one');
    await expect(page.click('request')).rejects.toThrow(/can’t be pressed/);
  });
  it('after a song that couldn’t be made: its names can be put right, and another recording given', async () => {
    site.job = job({ state: 'failed', error: 'no recording of it was found', request: { refresh: [] } });
    await open('request', { job: '0123456789abcdef' });
    await page.write('title', 'Paper Lantern');
    await page.write('recording', 'https://soundcloud.com/a/b');
    await page.click('try again');
    expect(sent).toEqual([{ artist: 'The Hollow Pines', title: 'Paper Lantern', audioUrl: 'https://soundcloud.com/a/b', refresh: ['recording'] }]);
  });
  it('after a search that found no recording: blames none that was given, and a file can be chosen', async () => {
    site.me = { ...on, uploads: true };
    site.job = job({ state: 'failed', error: 'no recording that is surely this song was found · add a link to one or an audio file', stages: { ...job().stages, recording: { state: 'failed', line: '' } }, request: { refresh: [] } });
    await open('request', { job: '0123456789abcdef' });
    expect(page.text()).toContain('recording couldn’t be done');
    expect(page.text()).not.toContain('this one couldn’t be used');
    expect(page.text()).toContain('choose a file');
    await page.close();
    page = await drawnRoot();
    // One that was given and wouldn't do is said to be so, and the file can still be chosen.
    site.job = { ...(site.job as object), request: { refresh: [], audioUrl: 'https://soundcloud.com/a/b' } } as never;
    await open('request', { job: '0123456789abcdef' });
    expect(page.text()).toMatch(/this one couldn’t be used · see above · or choose a file/);
  });
});

describe('its page', () => {
  it('says its place in the queue, then how far it is', async () => {
    site.jobs = [job({ position: 2 })];
    site.job = job({ position: 2 });
    await open('song');
    expect(page.text()).toBe('chords by ear, may be wrong in places Paper Lanterns The Hollow Pines song recording parts chords words waiting · 2 songs ahead · then about 20 min · you can leave and come back');
    await page.close();
    page = await drawnRoot();
    site.job = job({ state: 'running', stages: { ...job().stages, recording: { state: 'done', line: '4:18' }, stems: { state: 'active', line: '' } }, text: 'splitting · 42%' });
    await open('song');
    expect(page.text()).toContain('recording 4:18 parts splitting · 42% chords words about 20 min');
  });
  it('says why it couldn’t be made, and what to do', async () => {
    site.jobs = [job({ state: 'failed' })];
    site.job = job({ state: 'failed', error: 'no recording of it was found' });
    await open('song');
    expect(page.text()).toContain('couldn’t be finished · no recording of it was found');
    expect(await page.click('try again')).toBe('#/request?job=0123456789abcdef&focus=audio');
  });
  it('becomes the song’s chords when they are made', async () => {
    site.jobs = [job()];
    site.job = job({ state: 'done', song: ID });
    const made = globalThis.fetch;
    // (Done when it is asked about; from then on the song is in the list.)
    vi.stubGlobal('fetch', async (url: string, init?: RequestInit) => {
      const r = await made(url, init);
      if (url.startsWith('/api/songs/jobs/')) [site.songs, site.jobs] = [[song()], []];
      return r;
    });
    await open('song');
    await page.settle();
    expect(page.text()).toBe(`(the chords of Paper Lanterns at #/chords/${ID})`);
  });
  it('says nothing of a song that isn’t here while the list with it is still on its way', async () => {
    site.jobs = [job()];
    site.job = job({ state: 'done', song: ID });
    const answers = globalThis.fetch;
    let lists = 0;
    vi.stubGlobal('fetch', async (url: string, init?: RequestInit) => {
      if (url !== '/api/songs' || !lists++) return answers(url, init);
      [site.songs, site.jobs] = [[song()], []];
      await new Promise((ok) => setTimeout(ok, 80));
      return answers(url, init);
    });
    const said = new Set<string>();
    await open('song');
    for (let i = 0; i < 20; i++) {
      said.add(page.text());
      await page.settle(10);
    }
    expect([...said].filter((s) => /isn’t here/.test(s))).toEqual([]);
    expect(page.text()).toContain('the chords of Paper Lanterns');
  });
  it('goes to the song’s own page when it has a sheet, and stays beside a tab', async () => {
    const tab = { label: 'tab', href: '#/score/abc', from: 'flat.io' };
    site.songs = [song({ views: [tab] })];
    await open('song');
    expect([location.hash, page.text()]).toEqual(['', `(the chords of Paper Lanterns at #/chords/${ID})`]);
    await page.close();
    page = await drawnRoot();
    const sheet = '#/tab?url=https%3A%2F%2Ftabs.ultimate-guitar.com%2Ftab%2Fa%2Fb-chords-1';
    site.songs = [song({ views: [{ label: 'chords', href: sheet, from: 'ultimate guitar' }, tab] })];
    await open('song');
    expect(location.hash).toBe(sheet);
  });
  it('a song that isn’t there, or was taken away: says so, and where to look', async () => {
    await open('song');
    expect(page.text()).toMatch(/^That song isn’t here\./);
    expect(await page.click('look for')).toBe('#/search?q=the%20hollow%20pines%20paper%20lanterns');
  });
  it('without an answer doesn’t say that it is gone', async () => {
    const answers = globalThis.fetch;
    vi.stubGlobal('fetch', async (url: string, init?: RequestInit) => (url === '/api/songs' ? Promise.reject(new TypeError('Failed to fetch')) : answers(url, init)));
    await open('song');
    expect(page.text()).toMatch(/isn’t answering/);
    vi.stubGlobal('fetch', answers);
    site.songs = [song()];
    await page.click('try again');
    expect(page.text()).toContain('the chords of Paper Lanterns');
  });
});
