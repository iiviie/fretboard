import { readFileSync } from 'node:fs';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { related, relatedKey, relatedQuery } from './related';
import { useMemoryCache, useSites } from './sources';

// Upstream answers: real search results and a real part's tempo block (trimmed fixtures, no
// lyrics), and made-up UG pages (their text is invented here, never a real sheet).
const fixture = (name: string) => readFileSync(new URL(`../src/lib/fixtures/${name}`, import.meta.url), 'utf8');
const escape = (s: string) => s.replace(/&/g, '&amp;').replace(/"/g, '&quot;');
const ugPage = (data: unknown) => `<html><div class="js-store" data-content="${escape(JSON.stringify({ store: { page: { data } } }))}"></div></html>`;
const sheet = (content: string, strummings: unknown[] = [], votes = 0) =>
  ugPage({ tab: { song_name: 'x', artist_name: 'y', type: 'Chords', votes }, tab_view: { wiki_tab: { content }, strummings, meta: {} } });

interface World {
  ugSearch: string | number;
  /** The search's second page, when it has one. */
  ugSearch2?: string;
  ssSearch: string | number;
  part?: string | number;
  ai?: boolean;
  pages?: Record<string, string>;
}

let asked: string[] = [];
function serve(w: World) {
  asked = [];
  vi.stubGlobal('fetch', async (input: string) => {
    const url = String(input);
    asked.push(url);
    const reply = (body: string | number) => (typeof body === 'number' ? new Response('no', { status: body }) : new Response(body));
    if (url.startsWith('https://www.ultimate-guitar.com/search.php')) {
      const total = w.ugSearch2 ? 2 : 1;
      if (url.endsWith('&page=2')) return reply(w.ugSearch2 ? ugPage({ results: JSON.parse(w.ugSearch2).results, pagination: { total } }) : 404);
      return reply(typeof w.ugSearch === 'number' ? w.ugSearch : ugPage({ results: JSON.parse(w.ugSearch).results, pagination: { total } }));
    }
    if (url.startsWith('https://www.songsterr.com/api/songs')) return reply(typeof w.ssSearch === 'number' ? w.ssSearch : JSON.stringify(JSON.parse(w.ssSearch).hits));
    const meta = /songsterr\.com\/api\/meta\/(\d+)$/.exec(url);
    if (meta) return reply(JSON.stringify({ revisionId: 9, image: 'img', aiGenerated: !!w.ai, popularTrackGuitar: 3, tracks: Array.from({ length: 13 }, () => ({})) }));
    if (url.includes('cloudfront.net/')) return reply(w.part ?? 404);
    const page = w.pages?.[url];
    return reply(page ?? 404);
  });
}

const HC = { ugSearch: fixture('ug-search-eagles-hotel-california.json'), ssSearch: fixture('songsterr-search-eagles-hotel-california.json') };
const FIREFLY = { ugSearch: fixture('ug-search-when-chai-met-toast-firefly.json'), ssSearch: fixture('songsterr-search-when-chai-met-toast-firefly.json') };
const FF1 = 'https://tabs.ultimate-guitar.com/tab/when-chai-met-toast/firefly-chords-2319095';
const FF2 = 'https://tabs.ultimate-guitar.com/tab/when-chai-met-toast/firefly-chords-5380299';
const HC_CHORDS = 'https://tabs.ultimate-guitar.com/tab/eagles/hotel-california-chords-46190';
const HC_TAB = 'https://tabs.ultimate-guitar.com/tab/eagles/hotel-california-tabs-14288';

beforeEach(() => {
  useMemoryCache(false);
  useSites({ READ_ULTIMATE_GUITAR: 'on', READ_SONGSTERR: 'on' });
});
afterEach(() => {
  vi.unstubAllGlobals();
  useMemoryCache(true);
  useSites({});
});

describe('a song’s related views', () => {
  it('Hotel California: chords, tab, the Songsterr transcription, its tempo', async () => {
    serve({ ...HC, part: fixture('songsterr-part-447-3.json'), pages: { [HC_CHORDS]: sheet('made up', [{ bpm: 80, measures: [] }]) } });
    const r = await related('Eagles', 'Hotel California');
    expect(r.views.map((v) => v.label)).toEqual(['chords', 'tab']);
    expect(r.songsterr).toMatchObject({ id: 447, defaultPart: 3, machine: false });
    // Songsterr's tempo before the sheet's strumming.
    expect(r.tempo).toEqual({ bpm: 73, from: 'songsterr', guess: false, url: 'https://www.songsterr.com/a/wsa/song-tab-s447' });
    expect(r.partial).toBeUndefined();
    // Two searches, Songsterr's song and one part; Songsterr's tempo wins, so no sheet is read.
    expect(asked).toHaveLength(4);
    expect(asked.filter((u) => u.includes('ultimate-guitar.com/tab/'))).toEqual([]);
  });

  it('says when Songsterr’s meta calls the transcription a machine’s', async () => {
    serve({ ...HC, ai: true, part: fixture('songsterr-part-447-3.json'), pages: {} });
    // Its guitar parts are opened by many: offered, marked.
    expect((await related('Eagles', 'Hotel California')).songsterr).toMatchObject({ id: 447, machine: true });
  });

  it('reads the search’s second page, where bass and ukulele versions often are', async () => {
    const uke = { results: [{ id: 1, song_name: 'Hotel California', artist_name: 'Eagles', type: 'Ukulele Chords', version: 1, votes: 30, rating: 4.8, tab_url: 'https://tabs.ultimate-guitar.com/tab/eagles/hotel-california-ukulele-1', part: '', recording: { performance: null } }] };
    serve({ ...HC, ugSearch2: JSON.stringify(uke), part: fixture('songsterr-part-447-3.json'), pages: {} });
    const r = await related('Eagles', 'Hotel California');
    expect(r.views.map((v) => v.label)).toEqual(['chords', 'tab', 'ukulele']);
    expect(asked.filter((u) => u.includes('search.php'))).toHaveLength(2);
  });

  it('reads the second page only when the first lacks the song’s bass or ukulele', async () => {
    const page1 = JSON.parse(HC.ugSearch);
    const extra = (type: string, n: number) => ({ id: n, song_name: 'Hotel California', artist_name: 'Eagles', type, version: 1, votes: 5, rating: 4, tab_url: `https://tabs.ultimate-guitar.com/tab/eagles/hotel-california-${n}`, part: '', recording: { performance: null } });
    const full = JSON.stringify({ results: [...page1.results, extra('Bass Tabs', 1), extra('Ukulele Chords', 2)] });
    serve({ ...HC, ugSearch: full, ugSearch2: JSON.stringify({ results: [] }), part: fixture('songsterr-part-447-3.json'), pages: {} });
    await related('Eagles', 'Hotel California');
    expect(asked.filter((u) => u.includes('search.php'))).toHaveLength(1);
  });

  it('reads at most three UG pages: with two search pages, only the most voted sheet', async () => {
    const second = 'https://tabs.ultimate-guitar.com/tab/eagles/hotel-california-chords-688698';
    serve({ ugSearch: HC.ugSearch, ugSearch2: JSON.stringify({ results: [] }), ssSearch: '{"hits":[]}', pages: { [HC_CHORDS]: sheet('nothing', [], 40981), [second]: sheet('nothing', [], 7633), [HC_TAB]: sheet('Tempo: 74') } });
    const r = await related('Eagles', 'Hotel California');
    expect(asked.filter((u) => u.includes('ultimate-guitar.com'))).toHaveLength(3);
    expect(asked).toContain(HC_CHORDS);
    expect(asked).not.toContain(second);
    expect(asked).not.toContain(HC_TAB);
    expect(r.tempo).toMatchObject({ from: 'guess', bpm: 90 });
  });

  it('no Songsterr: a sheet nobody voted on gives only a guess', async () => {
    serve({ ...FIREFLY, pages: { [FF1]: sheet('made up, no tempo'), [FF2]: sheet('made up', [{ bpm: 140, measures: [] }]) } });
    const r = await related('When Chai Met Toast', 'Firefly');
    expect(r.songsterr).toBeNull();
    expect(r.views.map((v) => v.label)).toEqual(['chords']);
    expect(r.tempo).toEqual({ bpm: 140, from: 'strumming', guess: true, url: FF2, votes: 0 });
    expect(asked.some((u) => u.includes('songsterr.com/api/meta'))).toBe(false);
  });

  it('no strumming anywhere: a tempo written in a sheet', async () => {
    serve({ ...FIREFLY, pages: { [FF1]: sheet('Capo 2\nTempo: 76\n'), [FF2]: sheet('nothing') } });
    expect((await related('When Chai Met Toast', 'Firefly')).tempo).toEqual({ bpm: 76, from: 'text', guess: false, url: FF1 });
  });

  it('nothing known: the guess, marked as one', async () => {
    serve({ ...FIREFLY, pages: { [FF1]: sheet('nothing'), [FF2]: sheet('nothing') } });
    const r = await related('When Chai Met Toast', 'Firefly');
    expect(r.tempo).toEqual({ bpm: 90, from: 'guess', guess: true });
    expect(r.partial).toBeUndefined();
  });

  it('a source that fails: what the others know, marked partial (kept only briefly)', async () => {
    serve({ ...HC, part: 500, pages: { [HC_CHORDS]: sheet('made up', [{ bpm: 73, measures: [] }], 40981), [HC_TAB]: sheet('made up') } });
    const r = await related('Eagles', 'Hotel California');
    expect(r.songsterr?.id).toBe(447);
    expect(r.tempo).toMatchObject({ bpm: 73, from: 'strumming', guess: false, url: HC_CHORDS });
    expect(r.partial).toBe(true);
  });

  it('a search that finds nothing isn’t a failure', async () => {
    serve({ ugSearch: 404, ssSearch: '{"hits":[]}' });
    const r = await related('Nobody', 'Nothing');
    expect(r).toMatchObject({ views: [], songsterr: null, tempo: { bpm: 90, from: 'guess', guess: true } });
    expect(r.partial).toBeUndefined();
  });

  it('checks what it is asked, and keys one entry per song', () => {
    expect(() => relatedQuery('Eagles', '')).toThrow(/Missing/);
    expect(() => relatedQuery(null, 'x')).toThrow(/Missing/);
    expect(() => relatedQuery('a'.repeat(201), 'x')).toThrow(/too long/);
    expect(relatedQuery(' Eagles ', 'Hotel California ')).toEqual({ artist: 'Eagles', song: 'Hotel California' });
    expect(relatedKey('Eagles', 'Hotel  California')).toBe(relatedKey('eagles', 'hotel california'));
    expect(relatedKey('Eagles', 'Hotel California')).not.toBe(relatedKey('Eagles', 'Hotel California (Live)'));
  });
});
