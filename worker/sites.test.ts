/** Sites that don't let Fretboard read their tabs: nothing is asked of them, and every page is told so at once. */
import type { IncomingMessage, ServerResponse } from 'node:http';
import { readFileSync } from 'node:fs';
import { Readable } from 'node:stream';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { flatScoreText, getTab, Refused, search, siteOn, songsterr, songsterrHits, songsterrSearch, songsterrText, songsterrVideoPoints, UA, useMemoryCache, useSites } from '../server/sources';
import { related, relatedKey } from '../server/related';
import { resolveChords, resolveTab } from '../server/pipeline/resolve';
import { apiMiddleware } from '../server/ug';
import { proxied, proxy } from './proxy';
import { call, testEnv } from './testkit';

const off = { READ_ULTIMATE_GUITAR: undefined, READ_SONGSTERR: undefined };
const SHEET = 'https://tabs.ultimate-guitar.com/tab/the-made-up-band/paper-boats-chords-1';
const FLAT = '0123456789abcdef01234567';
const UG_SAYS = 'Ultimate Guitar doesn’t let Fretboard read its tabs.';
const SS_SAYS = 'Songsterr doesn’t let Fretboard read its tabs.';

let asked: { url: string; ua: string | null }[] = [];
/** Every request is written down and answered with `reply` (by default: an error, so an ask can't go unseen). */
function answering(reply: (url: string) => Response | Promise<Response>) {
  asked = [];
  vi.stubGlobal('fetch', async (url: string, init?: RequestInit) => {
    asked.push({ url: String(url), ua: new Headers(init?.headers).get('user-agent') });
    return reply(String(url));
  });
}
const nobody = () => answering((url) => Promise.reject(new Error(`asked ${url}`)));

/** What Cloudflare's cache holds, by the proxy's keys. */
let kept: Map<string, string>;
beforeEach(() => {
  useSites({});
  useMemoryCache(false);
  kept = new Map();
  vi.stubGlobal('caches', {
    default: {
      match: async (r: Request) => (kept.has(r.url) ? new Response(kept.get(r.url)) : undefined),
      put: async (r: Request, res: Response) => void kept.set(r.url, await res.text()),
    },
  });
  nobody();
});
afterEach(() => {
  vi.unstubAllGlobals();
  useMemoryCache(true);
  useSites({});
});

/** The local server's answer. */
async function local(path: string) {
  const req = Object.assign(Readable.from([]), { method: 'GET', url: path, headers: { host: 'localhost' } }) as unknown as IncomingMessage;
  return new Promise<{ status: number; body: any }>((ok) => {
    const res = { headersSent: false, statusCode: 0, setHeader() {}, end: (text: string) => ok({ status: res.statusCode, body: JSON.parse(text) }) };
    void apiMiddleware(req, res as unknown as ServerResponse, () => ok({ status: 0, body: null }));
  });
}

const ROUTES: [path: string, body: object][] = [
  ['/api/search?q=paper%20boats', { error: UG_SAYS, refused: 'ug' }],
  [`/api/tab?url=${encodeURIComponent(SHEET)}`, { error: UG_SAYS, refused: 'ug' }],
  ['/api/songsterr?id=5', { error: SS_SAYS, refused: 'songsterr' }],
  ['/api/songsterr?id=5&part=2', { error: SS_SAYS, refused: 'songsterr' }],
  ['/api/songsterr/hits?q=paper%20boats', { error: SS_SAYS, refused: 'songsterr' }],
  ['/api/songsterr/search?q=paper%20boats', { error: SS_SAYS, refused: 'songsterr' }],
];

describe('with nothing set', () => {
  it('Ultimate Guitar and Songsterr are off, and flat.io on', () => {
    expect([siteOn('ug'), siteOn('songsterr'), siteOn('flat')]).toEqual([false, false, true]);
    // Only the one word switches a site on.
    useSites({ READ_ULTIMATE_GUITAR: 'yes', READ_SONGSTERR: 'ON', READ_FLAT: 'off' });
    expect([siteOn('ug'), siteOn('songsterr'), siteOn('flat')]).toEqual([false, false, false]);
  });

  it('every route answers in one sentence, on the site and on the local server, and nothing is asked', async () => {
    const env = testEnv(off);
    for (const [path, body] of ROUTES) {
      expect(await call(env, 'GET', path, { sid: 's' }), path).toEqual({ status: 403, body });
      expect(await local(path), path).toEqual({ status: 403, body });
    }
    expect((await call(env, 'GET', '/api/me', { sid: 's' })).body.refused).toEqual(['ug', 'songsterr']);
    expect((await local('/api/me')).body.refused).toEqual(['ug', 'songsterr']);
    expect(asked).toEqual([]);
  });

  it('a song’s other views: none, and a guessed tempo, at once and not as something missing', async () => {
    const guess = { views: [], songsterr: null, tempo: { bpm: 90, from: 'guess', guess: true } };
    const got = (await call(testEnv(off), 'GET', '/api/related?artist=The%20Made%20Up%20Band&song=Paper%20Boats', { sid: 's' })).body;
    expect(got).toMatchObject(guess);
    expect(got).not.toHaveProperty('partial');
    expect(await related('The Made Up Band', 'Paper Boats')).toMatchObject(guess);
    expect(asked).toEqual([]);
  });

  it('nothing read under it asks either: no reader, no part file, no song being made', async () => {
    for (const read of [() => search('x'), () => getTab(SHEET), () => songsterr(5), () => songsterrText(5, 1), () => songsterrHits('x'), () => songsterrSearch('x')]) await expect(read()).rejects.toBeInstanceOf(Refused);
    expect(await songsterrVideoPoints(5, 9)).toBeNull();
    expect(await resolveChords('The Made Up Band', 'Paper Boats', undefined)).toBeNull();
    expect(await resolveChords('The Made Up Band', 'Paper Boats', SHEET)).toBeNull();
    expect(await resolveTab('The Made Up Band', 'Paper Boats', undefined)).toBeNull();
    expect(await resolveTab('The Made Up Band', 'Paper Boats', 'https://www.songsterr.com/a/wsa/the-made-up-band-paper-boats-tab-s5')).toBeNull();
    expect(asked).toEqual([]);
  });

  it('a copy kept from when the site was read isn’t served', async () => {
    const env = testEnv({ READ_ULTIMATE_GUITAR: 'on' });
    answering(() => new Response(page({ tab: { song_name: 'Paper Boats', artist_name: 'The Made Up Band' }, tab_view: { wiki_tab: { content: 'made up' } } })));
    const path = `/api/tab?url=${encodeURIComponent(SHEET)}`;
    const u = new URL(`https://app.example${path}`);
    useSites(env);
    const fresh = proxied(u);
    if (!fresh || fresh instanceof Response) throw new Error('not proxied');
    const waits: Promise<unknown>[] = [];
    await proxy(fresh, { waitUntil: (p: Promise<unknown>) => waits.push(p) } as unknown as ExecutionContext);
    await Promise.all(waits);
    expect(kept.size).toBe(1);
    expect((await call(env, 'GET', path, { sid: 's' })).body.song).toBe('Paper Boats');
    expect(asked).toHaveLength(1);
    expect(await call(testEnv(off), 'GET', path, { sid: 's' })).toEqual({ status: 403, body: { error: UG_SAYS, refused: 'ug' } });
    // Nor what the local server has in memory.
    useSites({ READ_ULTIMATE_GUITAR: 'on' });
    useMemoryCache(true);
    await getTab(SHEET);
    useSites({});
    await expect(getTab(SHEET)).rejects.toBeInstanceOf(Refused);
  });

  it('a song’s other views are kept apart by the sites they were gathered from', () => {
    const none = relatedKey('a', 'b');
    useSites({ READ_ULTIMATE_GUITAR: 'on' });
    const ug = relatedKey('a', 'b');
    useSites({ READ_ULTIMATE_GUITAR: 'on', READ_SONGSTERR: 'on' });
    expect(new Set([none, ug, relatedKey('a', 'b')]).size).toBe(3);
  });

  it('a runner is told, and one from before this gets the splits but no songs', async () => {
    const env = testEnv(off);
    expect((await call(env, 'GET', '/api/runner/version', { runner: true })).body.sites).toEqual({ ug: false, songsterr: false, flat: true });
    const put = (id: string, kind: string) => env.DB.raw.prepare(`INSERT INTO jobs (id, kind, target, state, view, created_at, attempts) VALUES (?, ?, ?, 'queued', '{}', 1, 0)`).run(id, kind, id);
    put('0000000000000001', 'request');
    put('0000000000000002', 'stems');
    expect((await call(env, 'POST', '/api/runner/claim?kinds=request', { runner: true })).status).toBe(204);
    expect((await call(env, 'POST', '/api/runner/claim', { runner: true })).body.job.kind).toBe('stems');
    expect((await call(env, 'POST', '/api/runner/claim', { runner: true })).status).toBe(204);
    const got = (await call(env, 'POST', '/api/runner/claim?sites=1', { runner: true })).body;
    expect(got).toMatchObject({ job: { kind: 'request' }, sites: { ug: false, songsterr: false, flat: true } });
  });

  it('a request that needs one of them is refused in words, and none is queued', async () => {
    const env = testEnv(off);
    const ask = (body: object) => call(env, 'POST', '/api/songs', { sid: 's', body: { artist: 'The Made Up Band', title: 'Paper Boats', ...body } });
    expect(await ask({ chordsUrl: SHEET })).toMatchObject({ status: 400, body: { field: 'chordsUrl', error: UG_SAYS } });
    expect(await ask({})).toMatchObject({ status: 400, body: { field: 'tabUrl', error: expect.stringMatching(/flat\.io link/) } });
    // Here already, its sheet on Ultimate Guitar: opened as ever, and not lined up again.
    env.DB.raw.prepare('INSERT INTO songs (id, entry, detail, track_id, updated_at) VALUES (?, ?, ?, NULL, 1)').run('the-made-up-band-paper-boats', '{}', JSON.stringify({ artist: 'The Made Up Band', title: 'Paper Boats', chosen: { chords: { url: SHEET }, tab: null } }));
    expect(await ask({})).toMatchObject({ status: 200, body: { existing: true } });
    expect(await ask({ audioUrl: 'https://soundcloud.com/someone/a-track' })).toMatchObject({ status: 400, body: { field: 'audioUrl', error: expect.stringMatching(/^Ultimate Guitar doesn’t let/) } });
    expect(env.DB.raw.prepare('SELECT count(*) AS n FROM jobs').get()).toEqual({ n: 0 });
    expect(await call(testEnv(off), 'POST', '/api/songs', { sid: 's', body: { artist: 'The Made Up Band', title: 'Paper Boats', tabUrl: `https://flat.io/score/${FLAT}` } })).toMatchObject({ status: 202 });
  });
});

const page = (data: unknown) => `<div class="js-store" data-content="${JSON.stringify({ store: { page: { data } } }).replace(/&/g, '&amp;').replace(/"/g, '&quot;')}"></div>`;

describe('a site that is on', () => {
  it('is asked, by the app’s own name and no browser’s', async () => {
    useSites({ READ_ULTIMATE_GUITAR: 'on' });
    answering(() => new Response(page({ results: [] })));
    expect(await search('paper boats')).toEqual({ results: [], pages: 1 });
    expect(asked).toEqual([{ url: expect.stringMatching(/^https:\/\/www\.ultimate-guitar\.com\/search\.php/), ua: UA }]);
    expect(UA).toMatch(/^Fretboard\//);
    expect(UA).not.toMatch(/Mozilla|Chrome|Safari/);
  });

  it('that says no has refused: said as that, once, and not as a site that is down', async () => {
    const env = testEnv({ READ_SONGSTERR: 'on', READ_ULTIMATE_GUITAR: 'on' });
    for (const status of [401, 403, 451]) {
      answering(() => new Response('no', { status }));
      expect(await call(env, 'GET', '/api/songsterr?id=5', { sid: 's' })).toEqual({ status: 403, body: { error: SS_SAYS, refused: 'songsterr' } });
      expect(asked).toHaveLength(1);
      // Its refusal is an answer, not something missing that is asked for again in ten minutes.
      expect(await related('The Made Up Band', 'Paper Boats')).not.toHaveProperty('partial');
    }
  });

  it('that is down or busy may be asked again later', async () => {
    useSites({ READ_ULTIMATE_GUITAR: 'on' });
    for (const status of [429, 500, 503]) {
      answering(() => new Response('no', { status }));
      await expect(getTab(SHEET)).rejects.toMatchObject({ status: 502, message: expect.stringMatching(/isn’t answering/) });
    }
    nobody();
    await expect(getTab(SHEET)).rejects.toMatchObject({ status: 502, message: expect.stringMatching(/isn’t answering/) });
  });

  it('a score on flat.io that isn’t public is private, not refused', async () => {
    answering(() => new Response('no', { status: 403 }));
    await expect(flatScoreText(FLAT)).rejects.toMatchObject({ status: 403, message: 'that score is private' });
    expect(await call(testEnv(off), 'GET', `/api/flat?id=${FLAT}`, { sid: 's' })).toEqual({ status: 403, body: { error: 'that score is private' } });
    useSites({ READ_FLAT: 'off' });
    await expect(flatScoreText(FLAT)).rejects.toBeInstanceOf(Refused);
  });
});

it('no other module names the sites’ servers in a request', () => {
  // server/sources.ts is the one place that asks them, so the switch there is the whole switch.
  for (const f of ['server/related.ts', 'server/ug.ts', 'worker/proxy.ts', 'server/pipeline/build.ts', 'server/pipeline/repair.ts', 'server/pipeline/tabcheck.ts', 'server/audio.ts'])
    expect(readFileSync(f, 'utf8'), f).not.toMatch(/fetch\([^)]*(ultimate-guitar|songsterr|cloudfront)/);
});
