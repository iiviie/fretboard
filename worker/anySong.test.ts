/** A song asked for by its names alone: asked, made by a runner that can, put online with its chords by ear and nothing else, taken away. */
import { readFileSync } from 'node:fs';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { useMemoryCache, useSites } from '../server/sources';
import { trackIdFor } from '../server/trackId';
import { earFrom } from '../src/lib/ear';
import { heardSong } from '../src/lib/earMade';
import { sweep } from './cron';
import type { Env } from './env';
import worker from './index';
import { REQUESTS_PER_DAY } from './songs';
import { call, testEnv, type TestEnv } from './testkit';

const [artist, title] = ['The Hollow Pines', 'Paper Lanterns'];
const id = trackIdFor(artist, title);
const FLAT = 'https://flat.io/score/0123456789abcdef01234567';
const SOUND = 'https://soundcloud.com/the-hollow-pines/paper-lanterns';
const key = (sha16: string) => `audio/${id}.${sha16}.m4a`;
const [ONE, TWO] = [key('0123456789abcdef'), key('fedcba9876543210')];
const earOf = (audio = ONE) => earFrom(heardSong(), audio, 'made up 1');

const shut = { READ_ULTIMATE_GUITAR: 'off', READ_SONGSTERR: 'off' };
let site: TestEnv;
const on = (over: Partial<Env> = {}) => (site = testEnv({ ...shut, ANY_SONG: 'on', ...over }));
const get = (path: string, sid = 's') => call(site, 'GET', path, { sid });
const ask = (body: object = { artist, title }, sid = 's') => call(site, 'POST', '/api/songs', { sid, body });
const runner = (method: string, path: string, body?: unknown) => call(site, method, `/api/runner/${path}`, { runner: true, body });
const claim = (more = '&ear=1') => runner('POST', `claim?sites=1${more}`);
const jobs = () => site.DB.raw.prepare('SELECT * FROM jobs ORDER BY created_at').all() as { id: string; target: string; request: string; state: string }[];

const entry = { id, artist, title, views: [], verdicts: { chords: 'none', tab: 'none', recording: 'ok', stems: 'ok' }, note: null, addedAt: '2027-01-01T00:00:00.000Z' };
const detail = { ...entry, builtAt: '2027-01-01T00:00:00.000Z', chosen: { recording: null, chords: null, tab: null }, provenance: { kind: 'label', uploader: 'Pines Records', file: false }, offPitch: false };
const songOf = (audioKey = ONE, more: object = {}) => ({ entry, detail, trackId: id, track: { info: { id, duration: 30 }, audioKey, multiKey: null }, plays: {}, ear: earOf(audioKey), ...more });
async function online(audioKey = ONE, more: object = {}) {
  await site.MEDIA.put(audioKey, 'x');
  return runner('PUT', `songs/${id}`, songOf(audioKey, more));
}

beforeEach(() => {
  on();
  let t = Date.parse('2027-01-01T12:00:00Z');
  vi.spyOn(Date, 'now').mockImplementation(() => (t += 7));
});
afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  useMemoryCache(true);
  useSites({});
});

describe('the switch', () => {
  it('is off unless it says on: a name alone is refused as ever, and nothing tells of it', async () => {
    for (const ANY_SONG of [undefined, 'off', 'yes']) {
      on({ ANY_SONG });
      expect((await get('/api/me')).body.anySong).toBe(false);
      expect(await ask()).toMatchObject({ status: 400, body: { field: 'tabUrl', error: expect.stringMatching(/^a flat\.io link is needed/) } });
      expect((await get('/api/guess?q=paper')).status).toBe(404);
      expect(jobs()).toEqual([]);
    }
  });
  it('is said to the page when it is on, where no site can be searched', async () => {
    expect((await get('/api/me')).body.anySong).toBe(true);
    on({ READ_SONGSTERR: 'on' });
    expect((await get('/api/me')).body.anySong).toBe(false);
    // There a name alone is enough to look for a tab, and the song is lined up as ever.
    await ask();
    expect(JSON.parse(jobs()[0].request)).not.toHaveProperty('ear');
  });
});

describe('asking', () => {
  it('takes the names alone, and a recording if there is one', async () => {
    const r = await ask({ artist: ' The  Hollow Pines ', title: 'Paper Lanterns - Remastered 2014' });
    expect(r).toMatchObject({ status: 202, body: { job: { songId: id, artist, title, state: 'queued', ear: true, song: null } } });
    expect(r.body.job.stages).toMatchObject({ tab: { state: 'waiting' }, words: { state: 'waiting' } });
    await ask({ artist, title: 'Another', audioUrl: SOUND });
    expect(jobs().map((j) => JSON.parse(j.request))).toEqual([{ refresh: [], ear: true }, { audioUrl: SOUND, refresh: [], ear: true }]);
  });
  it('is by ear only when no sheet and no tab is given, and that isn’t the visitor’s to say', async () => {
    await ask({ artist, title, tabUrl: FLAT });
    expect(JSON.parse(jobs()[0].request)).toEqual({ tabUrl: FLAT, refresh: [] });
    expect(await ask({ artist, title: 'Another', ear: true })).toMatchObject({ status: 400, body: { error: 'unknown field "ear"' } });
  });
  it('makes one job of one song, however often and in whichever spelling it is asked for', async () => {
    const first = (await ask({ artist, title, audioUrl: SOUND })).body.job.id;
    for (const body of [{ artist, title }, { artist: 'the hollow pines', title: 'paper lanterns (Official Video)' }, { artist: 'The Hollow Pines - Topic', title }])
      expect(await ask(body, 'other')).toMatchObject({ status: 202, body: { joined: true, job: { id: first } } });
    // Another recording isn't dropped silently.
    expect((await ask({ artist, title, audioUrl: `${SOUND}-2` }, 'other')).status).toBe(409);
    expect(jobs()).toHaveLength(1);
    const both = await Promise.all(['a', 'b', 'c'].map((sid) => ask({ artist, title: 'Another' }, sid)));
    expect(new Set(both.map((r) => r.body.job.id)).size).toBe(1);
  });
  it('holds to the day’s five and the queue’s eight', async () => {
    for (let i = 0; i < REQUESTS_PER_DAY; i++) expect((await ask({ artist, title: `Song ${i}` })).status).toBe(202);
    expect((await ask({ artist, title: 'One more' })).status).toBe(429);
    for (let i = 5; i < 8; i++) expect((await ask({ artist, title: `Song ${i}` }, 'other')).status).toBe(202);
    expect(await ask({ artist, title: 'One more' }, 'third')).toMatchObject({ status: 429, body: { error: expect.stringMatching(/already waiting/) } });
  });
  it('has the names cleaned and checked', async () => {
    for (const body of [{ artist, title: '' }, { artist, title: 'a\u0000b' }, { artist: 'x'.repeat(121), title }]) expect((await ask(body)).status).toBe(400);
  });
});

describe('the runner', () => {
  it('gets one only if it says that it can make them', async () => {
    await ask();
    await ask({ artist, title: 'Another', tabUrl: FLAT });
    // An older one goes on with what it can do.
    expect((await claim('')).body.job.request).toMatchObject({ tabUrl: FLAT });
    expect((await claim('')).status).toBe(204);
    expect((await claim()).body.job).toMatchObject({ target: id, artist, title, request: { ear: true, refresh: [] }, view: { ear: true } });
    expect((await claim()).status).toBe(204);
  });
  it('tells how far it is, gives it back, and fails it, and the page is told it is by ear all along', async () => {
    const { job } = (await ask()).body;
    const attempts = (await claim()).body.job.attempts;
    const stages = { ...job.stages, recording: { state: 'done', line: '4:18' }, chords: { state: 'active', line: '' } };
    expect((await runner('POST', `jobs/${job.id}/progress`, { attempts, view: { stages, text: 'hearing the chords' } })).status).toBe(200);
    expect((await get(`/api/songs/jobs/${job.id}`, 'anyone')).body).toMatchObject({ state: 'running', ear: true, text: 'hearing the chords', position: 0 });
    await runner('POST', `jobs/${job.id}/release`, { attempts });
    expect((await get(`/api/songs/jobs/${job.id}`)).body).toMatchObject({ state: 'queued', ear: true, stages: { recording: { state: 'waiting' }, tab: { state: 'waiting' }, words: { state: 'waiting' } } });
    const again = (await claim()).body.job;
    await runner('POST', `jobs/${job.id}/finish`, { attempts: again.attempts, state: 'failed', view: { stages, text: 'x', error: 'no recording of it was found' } });
    expect((await get('/api/songs')).body.jobs).toMatchObject([{ songId: id, state: 'failed', ear: true, error: 'no recording of it was found' }]);
    expect((await get('/api/songs', 'another')).body.jobs).toEqual([]);
  });
});

describe('the song', () => {
  it('comes with its chords in one piece, is in the list without views, and plays at its own address', async () => {
    await ask();
    const job = (await claim()).body.job;
    expect((await online(ONE, { claim: { id: job.id, attempts: job.attempts } })).status).toBe(200);
    expect((await get('/api/songs')).body.songs).toEqual([{ ...entry, job: job.id, ear: true }]);
    const play = await get(`/api/songs/${id}/play?view=ear`);
    expect(play).toEqual({ status: 200, body: { recording: 'ok', provenance: detail.provenance, sync: null, follow: 'none', why: null, track: { id, duration: 30, stemsReady: false, audioSrc: `https://media.example/${ONE}`, multiSrc: null }, ear: earOf() } });
    expect((await get(`/api/songs/${id}/play?view=chords`)).status).toBe(404);
    expect((await get(`/api/songs/none/play?view=ear`)).status).toBe(404);
    // Asked for by name again: it is here.
    expect((await ask(undefined, 'other')).body).toEqual({ song: id, existing: true });
  });
  it('has a tab in the list when one came with its chords, field by field as they do', async () => {
    const tab = { v: 1, by: 'made up 1', capo: 2, from: 'guitar', heard: [], rhythm: [{ kind: null, grid: 2, hits: [0, 3], way: 'strum' }] };
    await site.MEDIA.put(ONE, 'x');
    expect((await runner('PUT', `songs/${id}`, songOf(ONE, { ear: { ...earOf(), tab: { ...tab, rhythm: 'la la' } } }))).status).toBe(400);
    expect((await runner('PUT', `songs/${id}`, songOf(ONE, { ear: { ...earOf(), tab: { ...tab, lyrics: 'la la' } } }))).status).toBe(200);
    expect((await get('/api/songs')).body.songs).toEqual([{ ...entry, job: null, ear: true, earTab: true }]);
    expect((await get(`/api/songs/${id}/play?view=ear`)).body.ear.tab).toEqual(tab);
  });
  it('is stored whole or not at all', async () => {
    await site.MEDIA.put(ONE, 'x');
    const put = (body: object) => runner('PUT', `songs/${id}`, body);
    expect((await put(songOf(ONE, { ear: earOf(TWO) }))).status).toBe(412);
    expect((await put(songOf(ONE, { ear: { v: 1 } }))).status).toBe(400);
    expect((await put(songOf(ONE, { track: undefined }))).status).toBe(400);
    expect((await put(songOf(ONE, { claim: { id: '0'.repeat(16), attempts: 1 } }))).status).toBe(412);
    for (const t of ['songs', 'plays', 'tracks']) expect(site.DB.raw.prepare(`SELECT * FROM ${t}`).all()).toEqual([]);
    expect((await put(songOf())).status).toBe(200);
    // Chords put there on their own go to it too; and made again on another recording, it has the new ones.
    expect((await runner('PUT', `songs/${id}/ear`, { ...earOf(), listener: 'made up 2' })).status).toBe(200);
    expect((await online(TWO)).status).toBe(200);
    expect((await get(`/api/songs/${id}/play?view=ear`)).body.ear).toEqual(earOf(TWO));
  });
  it('is made again for who asked for it, for an admin, and for nobody else', async () => {
    await ask();
    const job = (await claim()).body.job;
    await online();
    await runner('POST', `jobs/${job.id}/finish`, { attempts: job.attempts, state: 'done', view: { stages: job.view.stages, text: 'done' } });
    expect(await ask({ artist, title, audioUrl: SOUND }, 'other')).toMatchObject({ status: 400, body: { field: 'audioUrl' } });
    expect((await ask({ artist, title, refresh: ['recording'] })).body.job).toMatchObject({ ear: true, song: id });
    const again = (await claim()).body.job;
    expect(again.request).toEqual({ refresh: ['recording'], ear: true });
    await runner('POST', `jobs/${again.id}/finish`, { attempts: again.attempts, state: 'failed', view: { stages: again.view.stages, error: 'no' } });
    site.ADMIN_EMAILS = 'keeper@example.com';
    site.DB.raw.exec(`INSERT INTO users (id, google_sub, email, created_at) VALUES ('u', 'g', 'keeper@example.com', 0)`);
    expect((await call(site, 'POST', '/api/songs', { sid: 'k', uid: 'u', body: { artist, title, audioUrl: SOUND } })).status).toBe(202);
    // A tab for it is another matter: that is lined up, and is anybody's to give.
    on();
    await online();
    await ask({ artist, title, tabUrl: FLAT }, 'other');
    expect(JSON.parse(jobs()[0].request)).not.toHaveProperty('ear');
    // Switched off again, it stays, and isn't made anew.
    site.ANY_SONG = 'off';
    expect((await get(`/api/songs/${id}/play?view=ear`)).status).toBe(200);
  });
  it('keeps its recording whatever else a stranger’s request brings, and whatever became of an earlier one', async () => {
    const end = async (state: 'done' | 'failed') => {
      const job = (await claim()).body.job;
      await runner('POST', `jobs/${job.id}/finish`, { attempts: job.attempts, state, view: { stages: job.view.stages, text: 'x', ...(state === 'failed' ? { error: 'no' } : {}) } });
    };
    // It was asked for twice before it could be made: by somebody in vain, then by who had it made.
    await ask(undefined, 'early');
    await end('failed');
    await ask(undefined, 'maker');
    await end('done');
    await online();
    const taken = { status: 400, body: { error: 'this song is here already, with a recording of its own' } };
    for (const sid of ['stranger', 'early']) {
      for (const more of [{ audioUrl: SOUND }, { refresh: ['recording'] }, { tabUrl: FLAT, audioUrl: SOUND }, { tabUrl: FLAT, refresh: ['recording'] }]) expect(await ask({ artist, title, ...more }, sid)).toMatchObject(taken);
      // A tab alone may come from anybody, and gives no say in the recording afterwards, however it ends.
      for (const state of ['failed', 'done'] as const) {
        expect((await ask({ artist, title, tabUrl: FLAT }, sid)).status).toBe(202);
        await end(state);
        expect(await ask({ artist, title, audioUrl: SOUND }, sid)).toMatchObject(taken);
      }
    }
    expect((await ask({ artist, title, audioUrl: SOUND }, 'maker')).status).toBe(202);
  });
  it('is gone with its recording when it is taken away, and isn’t made again for a visitor', async () => {
    const multi = `multi/${id}.0123456789abcdef.webm`;
    await site.MEDIA.put(multi, 'x');
    await online(ONE, { track: { info: { id, duration: 30 }, audioKey: ONE, multiKey: multi } });
    expect((await runner('DELETE', `songs/${id}`)).status).toBe(200);
    expect([...site.MEDIA.objects.keys()]).toEqual([]);
    expect(site.DB.raw.prepare('SELECT * FROM tracks').all()).toEqual([]);
    for (const body of [{ artist, title }, { artist, title, audioUrl: SOUND }, { artist, title: `${title} (Official Video)` }]) expect(await ask(body)).toMatchObject({ status: 400, body: { field: 'title', error: expect.stringMatching(/taken away/) } });
    site.ADMIN_EMAILS = 'keeper@example.com';
    site.DB.raw.exec(`INSERT INTO users (id, google_sub, email, created_at) VALUES ('u', 'g', 'keeper@example.com', 0)`);
    expect((await call(site, 'POST', '/api/songs', { sid: 'k', uid: 'u', body: { artist, title } })).status).toBe(202);
  });
  it('stays away whichever of its people it is asked for by, and isn’t offered by the search', async () => {
    const two = 'The Hollow Pines & Mara Quill';
    const put = async (by: string) => {
      const at = trackIdFor(by, title);
      const k = `audio/${at}.0123456789abcdef.m4a`;
      await site.MEDIA.put(k, 'x');
      return runner('PUT', `songs/${at}`, { ...songOf(k), entry: { ...entry, id: at, artist: by }, detail: { ...detail, id: at, artist: by }, trackId: at, track: { info: { id: at, duration: 30 }, audioKey: k, multiKey: null }, ear: earOf(k) }).then((r) => (expect(r.status).toBe(200), at));
    };
    const away = { status: 400, body: { error: expect.stringMatching(/taken away/) } };
    await runner('DELETE', `songs/${await put(two)}`);
    for (const by of [two, 'Mara Quill', 'Hollow Pines']) expect(await ask({ artist: by, title }), by).toMatchObject(away);
    expect((await ask({ artist: 'Mara Quill', title: 'Another' })).status).toBe(202);
    on();
    await runner('DELETE', `songs/${await put(artist)}`);
    expect(await ask({ artist: two, title })).toMatchObject(away);
    useMemoryCache(false);
    vi.stubGlobal('caches', { default: { match: async () => undefined, put: async () => {} } });
    vi.stubGlobal('fetch', async () => Response.json([{ artistName: two, trackName: title, duration: 200 }, { artistName: 'Somebody Else', trackName: title, duration: 180 }]));
    expect((await get('/api/guess?q=paper%20lanterns')).body.songs).toMatchObject([{ artist: 'Somebody Else' }]);
  });
  it('is taken away as ever when it has a chord sheet: its recording stays, and it may be asked for again', async () => {
    await online(ONE, { detail: { ...detail, chosen: { ...detail.chosen, chords: { url: 'https://example.com' } } } });
    await runner('DELETE', `songs/${id}`);
    expect([...site.MEDIA.objects.keys()]).toEqual([ONE]);
    expect((await ask()).status).toBe(202);
  });
  it('is taken away whole by an admin', async () => {
    await online();
    site.ADMIN_EMAILS = 'keeper@example.com';
    site.DB.raw.exec(`INSERT INTO users (id, google_sub, email, created_at) VALUES ('u', 'g', 'keeper@example.com', 0)`);
    expect((await call(site, 'DELETE', `/api/songs/${id}`, { sid: 's' })).status).toBe(403);
    expect((await call(site, 'DELETE', `/api/songs/${id}`, { sid: 's', uid: 'u' })).status).toBe(200);
    for (const t of ['songs', 'plays', 'recipes']) expect(site.DB.raw.prepare(`SELECT * FROM ${t}`).all()).toEqual([]);
    expect((await get(`/api/songs/${id}/play?view=ear`)).status).toBe(404);
  });
});

describe('a request nothing comes of', () => {
  it('is no song when its title is signs alone: all of those would be one', async () => {
    for (const t of ['???', '💀']) expect(await ask({ artist: '!!!', title: t })).toMatchObject({ status: 400, body: { field: 'title', error: expect.stringMatching(/letter or a number/) } });
    expect((await ask({ artist: '!!!', title: '99' })).status).toBe(202);
  });
  it('ends by itself after three days, or an hour after such songs aren’t taken any more', async () => {
    const H = 3600_000;
    await ask();
    await ask({ artist, title: 'With a tab', tabUrl: FLAT });
    const asked = Date.now();
    await sweep(site, asked + 71 * H);
    expect(jobs().map((j) => j.state)).toEqual(['queued', 'queued']);
    site.ANY_SONG = 'off';
    await sweep(site, asked + 30 * 60_000);
    expect(jobs()[0].state).toBe('queued');
    await sweep(site, asked + 2 * H);
    expect(jobs().map((j) => j.state)).toEqual(['failed', 'queued']);
    expect((await get(`/api/songs/jobs/${jobs()[0].id}`)).body).toMatchObject({ state: 'failed', error: expect.stringMatching(/ask for it again later/) });
  });
});

describe('a visitor’s own file, heard in their browser', () => {
  it('is offered only with the switch on and an address of the networks', async () => {
    const hear = async (over: Partial<Env>) => (on(over), ((await get('/api/me')).body as { hear: unknown }).hear);
    const at = 'https://media.example/ear/';
    expect(await hear({ HEAR_FILES: 'on', EAR_NETS: at })).toBe(at);
    for (const over of [{}, { EAR_NETS: at }, { HEAR_FILES: 'on' }, { HEAR_FILES: 'on', EAR_NETS: '' }, { HEAR_FILES: 'off', EAR_NETS: at }, { HEAR_FILES: 'yes', EAR_NETS: at }, { HEAR_FILES: 'on', EAR_NETS: 'http://media.example/ear/' }]) expect(await hear(over)).toBeNull();
  });
});

describe('the privacy page', () => {
  it('tells of songs by ear only where they can be asked for', async () => {
    const page = readFileSync('public/privacy.html', 'utf8');
    const read = async (over: Partial<Env>, path = '/privacy') => {
      on({ ...over, ASSETS: { fetch: async () => new Response(page, { headers: { 'Content-Type': 'text/html', ETag: 'x' } }) } as unknown as Env['ASSETS'] });
      return (await worker.fetch(new Request(`https://app.example${path}`), site, {} as never)).text();
    };
    const nets = { HEAR_FILES: 'on', EAR_NETS: 'https://media.example/ear/' };
    expect(await read(nets)).toBe(page);
    expect(await read({})).toMatch(/Songs by ear|by ear/);
    expect(await read({})).not.toMatch(/Songs from your own files|hear-files/);
    expect(await read({ ANY_SONG: 'off', ...nets })).toMatch(/Songs from your own files[\s\S]*Tabs from your videos/);
    for (const path of ['/privacy', '/privacy.html']) {
      const off = await read({ ANY_SONG: 'off' }, path);
      expect(off).not.toMatch(/microphone|LRCLIB|by ear|any-song/);
      expect(off).toMatch(/are stored so the song can be built[\s\S]*Removing your data[\s\S]*<\/html>/);
    }
  });
});

describe('which song is meant', () => {
  const kept = new Map<string, string>();
  let asked: { q: string; ua: string | null }[] = [];
  const answers = (reply: (q: string) => unknown) => {
    useMemoryCache(false);
    kept.clear();
    asked = [];
    vi.stubGlobal('caches', { default: { match: async (r: Request) => (kept.has(r.url) ? new Response(kept.get(r.url)) : undefined), put: async (r: Request, res: Response) => void kept.set(r.url, await res.text()) } });
    vi.stubGlobal('fetch', async (url: string, init?: RequestInit) => {
      const u = new URL(url);
      expect(u.origin + u.pathname).toBe('https://lrclib.net/api/search');
      asked.push({ q: u.searchParams.get('q')!, ua: new Headers(init?.headers).get('user-agent') });
      const r = reply(u.searchParams.get('q')!);
      return r === null ? new Response('no', { status: 503 }) : Response.json(r);
    });
  };
  const row = { artistName: artist, trackName: title, duration: 200, syncedLyrics: '[00:01.00] la la la', plainLyrics: 'la la la' };

  it('is asked of LRCLIB by a plain name, once, and none of the words come along', async () => {
    answers(() => [row, row]);
    const r = await get('/api/guess?q=%20Hollow%20pines%20%20paper%20lanterns');
    expect(r.body).toEqual({ songs: [{ artist, title, seconds: 200, words: true }] });
    expect(asked).toEqual([{ q: 'hollow pines paper lanterns', ua: 'Fretboard/1.0' }]);
    await get('/api/guess?q=hollow%20pines%20paper%20lanterns');
    expect(asked).toHaveLength(1);
    expect([...kept.values()].join()).not.toMatch(/la la/);
  });
  it('is asked again without the words that name no song, and is nothing when nobody knows it', async () => {
    answers((q) => (q === 'paper lanterns hollow pines' ? [row] : []));
    expect((await get('/api/guess?q=paper%20lanterns%20by%20hollow%20pines%20chords')).body.songs).toHaveLength(1);
    expect((await get('/api/guess?q=asdf')).body).toEqual({ songs: [] });
  });
  it('says so when LRCLIB doesn’t answer, keeps nothing of that, and takes no endless text', async () => {
    answers(() => null);
    expect((await get('/api/guess?q=x')).status).toBe(502);
    expect(kept.size).toBe(0);
    expect((await get('/api/guess?q=')).status).toBe(400);
    expect((await get(`/api/guess?q=${'x'.repeat(201)}`)).status).toBe(400);
    expect((await call(site, 'GET', '/api/guess?q=x')).status).toBe(401);
  });
});

describe('a visitor’s own sound', () => {
  const [FILE, TAKE] = ['a'.repeat(64), 'b'.repeat(64)];
  const files = (over: Partial<Env> = {}) => {
    on({ ALLOW_UPLOADS: 'on', ...over });
    for (const t of [FILE, TAKE]) site.DB.raw.prepare('INSERT INTO uploads (token, sid, name, bytes, created_at) VALUES (?, ?, ?, ?, ?)').run(t, 's', 'my song.mp3', 9, Date.now());
  };
  const notKept = { of: FILE };
  const put = (more: object = {}, info: object = {}) => runner('PUT', `songs/${id}`, songOf(ONE, { track: { info: { id, duration: 30, notKept, ...info }, audioKey: ONE, multiKey: null }, ...more }));

  it('is given to a song that still waits, which keeps its place in the line', async () => {
    files();
    const first = (await ask()).body.job.id;
    await ask({ artist, title: 'Another' }, 'other');
    expect(await ask({ artist, title, audioUpload: TAKE, take: true })).toMatchObject({ status: 202, body: { joined: true, job: { id: first, position: 0, request: { audioUpload: true } } } });
    expect(jobs().map((j) => JSON.parse(j.request))).toEqual([{ audioUpload: TAKE, take: true, refresh: [], ear: true }, { refresh: [], ear: true }]);
    expect((await get(`/api/songs/jobs/${first}`)).body.yours).toBe(true);
    expect((await get(`/api/songs/jobs/${first}`, 'other')).body).not.toHaveProperty('yours');
    // Somebody else's song isn't theirs to change, nor one that is being made.
    expect((await ask({ artist, title: 'Another', audioUpload: FILE })).status).toBe(409);
    await claim();
    expect((await ask({ artist, title, audioUpload: FILE })).status).toBe(409);
    expect(jobs()).toHaveLength(2);
  });
  it('is a take only as a file, and goes nowhere while the switch or the uploads are off', async () => {
    files();
    for (const body of [{ take: true }, { take: true, audioUrl: SOUND }, { take: 'yes', audioUpload: FILE }]) expect(await ask({ artist, title, ...body })).toMatchObject({ status: 400, body: { field: 'take' } });
    for (const over of [{ ANY_SONG: 'off' }, { ALLOW_UPLOADS: 'off' }]) {
      files(over);
      expect((await ask({ artist, title, audioUpload: FILE, take: true })).status).toBe(400);
      expect(jobs()).toEqual([]);
    }
  });
  it('isn’t online: the song plays without it, and can’t be split', async () => {
    files();
    expect((await put()).status).toBe(200);
    expect((await get(`/api/songs/${id}/play?view=ear`)).body).toMatchObject({ track: { id, notKept, audioSrc: null, multiSrc: null, stemsReady: false }, ear: earOf() });
    expect((await get(`/api/audio/${id}`)).status).toBe(404);
    expect((await get(`/api/stems/${id}`)).body).toMatchObject({ never: true });
    expect((await call(site, 'POST', `/api/stems/${id}`, { sid: 's' })).status).toBe(409);
    expect((await put({ track: { info: { id, notKept }, audioKey: ONE, multiKey: `multi/${id}.0123456789abcdef.webm` } })).status).toBe(400);
    // Nothing can be lined up with a sound that is gone: a tab comes with a recording.
    expect(await ask({ artist, title, tabUrl: FLAT }, 'other')).toMatchObject({ status: 400, body: { field: 'audioUrl' } });
    expect((await ask({ artist, title, tabUrl: FLAT, audioUrl: SOUND }, 'other')).status).toBe(202);
  });
  it('that nothing tells to be the song keeps nobody else from having it made', async () => {
    files();
    await ask({ artist, title, audioUpload: FILE });
    const job = (await claim()).body.job;
    await put({ entry: { ...entry, unproved: true } });
    await runner('POST', `jobs/${job.id}/finish`, { attempts: job.attempts, state: 'done', view: { stages: job.view.stages, text: 'done' } });
    expect((await get('/api/songs')).body.songs).toMatchObject([{ id, unproved: true }]);
    expect((await ask()).body).toEqual({ song: id, existing: true });
    expect((await ask(undefined, 'other')).body.job).toMatchObject({ songId: id, ear: true });
    expect((await claim()).body.job.request).toEqual({ refresh: ['reference', 'recording'], ear: true });
  });
  it('is no reason to make a proved one again', async () => {
    files();
    await put();
    expect((await ask(undefined, 'other')).body).toEqual({ song: id, existing: true });
    expect((await ask({ artist, title, audioUpload: FILE }, 'other')).status).toBe(400);
  });
});
