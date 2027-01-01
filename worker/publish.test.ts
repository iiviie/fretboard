/**
 * What runners put online, through the site's own code: two of them on one queue, one of which slept
 * past its lease; and a song that is online already.
 */
import { createHash } from 'node:crypto';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type { ClaimedJob, RunnerClient } from '../server/cloud/client';
import { earFrom } from '../src/lib/ear';
import { heardSong } from '../src/lib/earMade';
import { STEMS_VERSION } from '../src/lib/stems';
import worker from './index';
import { call, ctx, RUNNER, testEnv, type TestEnv } from './testkit';

const dir = mkdtempSync(join(tmpdir(), 'online-'));
const ENV = { FRETBOARD_SONGS: join(dir, 'songs'), FRETBOARD_CACHE: join(dir, 'cache'), FRETBOARD_JOBS: join(dir, 'jobs'), FRETBOARD_DEMUCS_LOCK: join(dir, 'split.lock') };
const id = 'oasis-wonderwall';
const stem = (s: string) => join(dir, 'cache/stems/htdemucs_6s', id, s);
let C: typeof import('../server/cloud/client');
let R: typeof import('../server/cloud/runner');
let P: typeof import('../server/cloud/publish');
let J: typeof import('../server/songs/jobs');
beforeAll(async () => {
  Object.assign(process.env, ENV);
  [C, R, P, J] = await Promise.all([import('../server/cloud/client'), import('../server/cloud/runner'), import('../server/cloud/publish'), import('../server/songs/jobs')]);
});
afterAll(() => {
  for (const k of Object.keys(ENV)) delete process.env[k];
  rmSync(dir, { recursive: true, force: true });
});

const sha = (s: string) => createHash('sha256').update(s).digest('hex');
const audio = (recording: string) => `audio/${id}.${sha(recording).slice(0, 16)}.m4a`;
const split = (recording: string) => `multi/${id}.${sha(`${recording}, split`).slice(0, 16)}.webm`;
const committed = (k: string) => JSON.parse(readFileSync(resolve(`data/songs/${id}.${k}.json`), 'utf8'));

/** This machine has the song, built then, from that recording (its views don't follow it: nothing has to be measured). */
function here(builtAt: string, recording: string) {
  for (const d of [ENV.FRETBOARD_SONGS, join(ENV.FRETBOARD_CACHE, 'audio'), stem('')]) (rmSync(d, { recursive: true, force: true }), mkdirSync(d, { recursive: true }));
  const { recording: rec, ...recipe } = committed('recipe');
  const report = committed('report');
  writeFileSync(join(ENV.FRETBOARD_SONGS, `${id}.recipe.json`), JSON.stringify({ ...recipe, recording: { ...rec, sha256: sha(recording) } }));
  writeFileSync(join(ENV.FRETBOARD_SONGS, `${id}.report.json`), JSON.stringify({ ...report, builtAt, overall: { ...report.overall, chords: 'unsynced', tab: 'unsynced' } }));
  writeFileSync(join(ENV.FRETBOARD_CACHE, `audio/${id}.m4a`), recording);
  writeFileSync(join(ENV.FRETBOARD_CACHE, `audio/${id}.json`), JSON.stringify({ duration: 258, source: { title: 't', uploader: 'u', url: rec.url } }));
  splitOf(recording);
}
/** As if it had been split. */
function splitOf(recording: string) {
  mkdirSync(stem(''), { recursive: true });
  for (const s of ['vocals', 'drums', 'bass', 'guitar', 'piano', 'other', 'harmonic']) writeFileSync(stem(`${s}.flac`), '');
  writeFileSync(stem('separated.json'), '{}');
  writeFileSync(stem(`multi.v${STEMS_VERSION}.webm`), `${recording}, split`);
}
/** The splits this process has under way (server/audio.ts). */
const jobs = () => (globalThis as unknown as { __fretboardStemJobs: Map<string, { state: string; progress: number; error?: string }> }).__fretboardStemJobs;

let site: TestEnv;
let calls: string[];
/** Told of every call before it reaches the site; may answer in its place. */
let meanwhile: (what: string) => unknown;
let client: RunnerClient;
beforeEach(() => {
  site = testEnv();
  calls = [];
  meanwhile = () => {};
  client = new C.RunnerClient({
    base: 'https://app.example',
    token: RUNNER,
    sleep: async () => {},
    fetch: (async (url: string, init: RequestInit) => {
      const what = `${init.method} ${url.replace('https://app.example/api/runner', '')}`;
      calls.push(what);
      const instead = await meanwhile(what);
      if (instead instanceof Response) return instead;
      const headers = new Headers(init.headers);
      if (typeof init.body === 'string') headers.set('content-length', String(new TextEncoder().encode(init.body).length));
      return worker.fetch(new Request(url, { ...init, headers }), site, ctx);
    }) as unknown as typeof fetch,
  });
});
const online = () => {
  const s = site.DB.raw.prepare(`SELECT json_extract(detail, '$.builtAt') AS builtAt, audio_key AS audio, multi_key AS multi FROM songs s JOIN tracks t ON t.id = s.track_id WHERE s.id = ?`).get(id);
  return s ? { ...s } : null;
};
const files = () => [...site.MEDIA.objects.keys()].sort();
const quiet = () => {};

/** Another runner's finished song, put there. */
async function another(builtAt: string, recording: string, more: object = {}) {
  const keys = { audioKey: audio(recording), multiKey: split(recording) };
  for (const k of Object.values(keys)) await site.MEDIA.put(k, 'x');
  const put = async (path: string, body: object) => expect((await call(site, 'PUT', `/api/runner/${path}/${id}`, { runner: true, body: { ...body, ...more } })).status).toBe(200);
  await put('tracks', { info: { id }, ...keys });
  await put('songs', { entry: { id }, detail: { id, builtAt }, trackId: id, plays: {}, recipe: {}, report: { builtAt } });
}
/** A job for the song, claimed by this machine; its own part of the work is done. */
async function mine(kind: 'request' | 'stems' = 'request'): Promise<ClaimedJob> {
  const job = J.newJob('request', { id, artist: 'Oasis', title: 'Wonderwall' }, { refresh: [] }, 1, '0123456789abcdef');
  site.DB.raw.prepare(`INSERT INTO jobs (id, kind, target, state, view, created_at, attempts) VALUES (?, ?, ?, 'queued', ?, 1, 0)`).run(job.id, kind, id, JSON.stringify(job));
  P.localJobs().write({ ...job, state: 'done', endedAt: 2 });
  return (await client.claim())!;
}
/** The lease has run out, and another runner takes the job and finishes it. */
async function takenOver(builtAt: string, recording: string) {
  site.DB.raw.prepare('UPDATE jobs SET lease_until = 1').run();
  const j = (await call(site, 'POST', '/api/runner/claim?sites=1', { runner: true })).body.job;
  await another(builtAt, recording, { claim: { id: j.id, attempts: j.attempts } });
  expect((await call(site, 'POST', `/api/runner/jobs/${j.id}/finish`, { runner: true, body: { state: 'done', view: {}, attempts: j.attempts } })).status).toBe(200);
}

describe('a runner that comes back after its job was given to another', () => {
  it.each(['POST /jobs/0123456789abcdef/progress', 'GET /songs/', 'PUT /media/audio/', 'PUT /media/multi/', 'PUT /songs/'])('at %s: nothing of its song goes online, and the other’s stays whole', async (when) => {
    here('2026-12-20T10:00:00.000Z', 'the first recording');
    const job = await mine();
    let taken = false;
    meanwhile = async (what) => {
      if (taken || !what.startsWith(when)) return;
      taken = true;
      await takenOver('2026-12-20T11:00:00.000Z', 'the other recording');
    };
    expect(await R.processJob(client, job, quiet)).toBe('lost');
    expect(taken).toBe(true);
    expect(online()).toEqual({ builtAt: '2026-12-20T11:00:00.000Z', audio: audio('the other recording'), multi: split('the other recording') });
    expect(files()).toEqual(expect.arrayContaining([audio('the other recording'), split('the other recording')]));
    if (when.includes('progress')) expect(calls.filter((c) => c.startsWith('PUT'))).toEqual([]);
  });

  it('nor its split', async () => {
    here('2026-12-20T10:00:00.000Z', 'the first recording');
    await another('2026-12-20T10:00:00.000Z', 'the first recording');
    site.DB.raw.prepare('UPDATE tracks SET multi_key = NULL').run();
    const job = await mine('stems');
    meanwhile = async (what) => {
      if (what.startsWith('PUT /tracks/') && calls.filter((c) => c === what).length === 1) await takenOver('2026-12-20T11:00:00.000Z', 'the other recording');
    };
    expect(await R.processJob(client, job, quiet)).toBe('lost');
    expect(online()).toMatchObject({ audio: audio('the other recording'), multi: split('the other recording') });
  });
});

describe('a song made by ear alone', () => {
  /** As here(), but with neither sheet nor tab: its chords were heard in `heardOn`. */
  function heard(recording: string, heardOn = recording) {
    here('2027-01-01T10:00:00.000Z', recording);
    const { chords: _c, tab: _t, alsoTabs: _a, ...recipe } = JSON.parse(readFileSync(join(ENV.FRETBOARD_SONGS, `${id}.recipe.json`), 'utf8'));
    writeFileSync(join(ENV.FRETBOARD_SONGS, `${id}.recipe.json`), JSON.stringify({ ...recipe, chords: null, tab: null }));
    mkdirSync(join(ENV.FRETBOARD_CACHE, 'ear'), { recursive: true });
    writeFileSync(join(ENV.FRETBOARD_CACHE, 'ear', `${id}.json`), JSON.stringify(earFrom(heardSong(), audio(heardOn), 'made up 1')));
  }
  afterEach(() => rmSync(join(ENV.FRETBOARD_CACHE, 'ear'), { recursive: true, force: true }));

  it('goes online with its chords, its recording and its split in one step', async () => {
    heard('the recording');
    expect(await R.processJob(client, await mine(), quiet)).toBe('done');
    expect(online()).toEqual({ builtAt: '2027-01-01T10:00:00.000Z', audio: audio('the recording'), multi: split('the recording') });
    const play = await call(site, 'GET', `/api/songs/${id}/play?view=ear`, { sid: 's' });
    expect(play).toMatchObject({ status: 200, body: { ear: { audio: audio('the recording'), listener: 'made up 1' }, track: { stemsReady: true } } });
    const detail = JSON.parse((site.DB.raw.prepare('SELECT detail FROM songs').get() as { detail: string }).detail);
    expect(detail).toMatchObject({ views: [], fixes: [] });
  });
  it('doesn’t with chords that were heard in another recording', async () => {
    heard('the recording', 'another one');
    expect(await R.processJob(client, await mine(), quiet)).toBe('failed');
    // (A song with nothing on its page would be worse than none.)
    expect(online()).toBeNull();
  });
  it('and one with a sheet or a tab is put there as ever, whatever was heard here', async () => {
    heard('the recording');
    const ear = readFileSync(join(ENV.FRETBOARD_CACHE, 'ear', `${id}.json`));
    here('2027-01-01T10:00:00.000Z', 'the recording');
    writeFileSync(join(ENV.FRETBOARD_CACHE, 'ear', `${id}.json`), ear);
    expect((await P.computeSong(id, quiet)).song).not.toHaveProperty('ear');
  });
  it('isn’t taken by a runner where such songs are off', async () => {
    const job = J.newJob('request', { id, artist: 'Oasis', title: 'Wonderwall' }, { refresh: [], ear: true }, 1, '0123456789abcde0');
    site.DB.raw.prepare(`INSERT INTO jobs (id, kind, target, state, view, request, created_at, attempts) VALUES (?, 'request', ?, 'queued', ?, ?, 1, 0)`).run(job.id, id, JSON.stringify(job), JSON.stringify(job.request));
    expect(await client.claim()).toBeNull();
    const given = (await client.claim(undefined, true))!;
    expect(given.request).toMatchObject({ ear: true });
    expect(R.localJobFor(given)).toMatchObject({ ear: true, request: { ear: true }, stages: { tab: { state: 'waiting' } } });
    // Given to one all the same, it ends in words rather than as a song without chords.
    expect(await R.processJob(client, given, quiet)).toBe('failed');
  });
});

describe('a song that is online already', () => {
  it('changes together with its recording: cut off just before, both are the old ones', async () => {
    await another('2026-12-01T10:00:00.000Z', 'the old recording');
    here('2026-12-20T10:00:00.000Z', 'the new recording');
    const job = await mine();
    const was = online();
    meanwhile = (what) => {
      if (what.startsWith('PUT /songs/')) throw new Error('the site is gone');
    };
    expect(await R.processJob(client, job, quiet)).toBe('outage');
    expect(online()).toEqual(was);
    expect(files()).toEqual(expect.arrayContaining([audio('the old recording'), split('the old recording')]));
  });

  it('and then the media it no longer names are gone', async () => {
    await another('2026-12-01T10:00:00.000Z', 'the old recording');
    here('2026-12-20T10:00:00.000Z', 'the new recording');
    expect(await R.processJob(client, await mine(), quiet)).toBe('done');
    expect(online()).toEqual({ builtAt: '2026-12-20T10:00:00.000Z', audio: audio('the new recording'), multi: split('the new recording') });
    expect(files()).toEqual([audio('the new recording'), split('the new recording')].sort());
  });

  it('built later than the one here, and online without its recipe: publish leaves it alone; --force doesn’t', async () => {
    await another('2026-12-20T10:00:00.000Z', 'the later recording', { recipe: null, report: null });
    here('2026-11-22T10:00:00.000Z', 'the first recording');
    expect((await client.song(id))!.builtAt).toBe('2026-12-20T10:00:00.000Z');
    expect((await P.publish(id, { client, log: quiet })).skipped).toMatch(/built later \(2026-12-20/);
    expect(online()).toMatchObject({ audio: audio('the later recording') });
    expect((await P.publish(id, { client, log: quiet, force: true })).skipped).toBeUndefined();
    expect(online()).toMatchObject({ builtAt: '2026-11-22T10:00:00.000Z', audio: audio('the first recording') });
  });

  it('built later while the one here goes up: refused by the site', async () => {
    here('2026-11-22T10:00:00.000Z', 'the first recording');
    meanwhile = async (what) => {
      if (what.startsWith('PUT /media/multi/')) await another('2026-12-20T10:00:00.000Z', 'the later recording');
    };
    const e = await P.publish(id, { client, log: quiet }).catch((x) => x);
    expect(e).toMatchObject({ status: 412, message: expect.stringMatching(/the one online was built later/) });
    expect(online()).toMatchObject({ audio: audio('the later recording') });
    // The same result again is no trouble.
    here('2026-12-20T10:00:00.000Z', 'the later recording');
    await P.publish(id, { client, log: quiet });
  });

  it('keeps its split when this time none could be made of the same recording', async () => {
    await another('2026-12-01T10:00:00.000Z', 'one recording');
    here('2026-12-20T10:00:00.000Z', 'one recording');
    rmSync(stem(`multi.v${STEMS_VERSION}.webm`));
    // A split under way that ends badly (none is started here).
    jobs().set(id, { state: 'running', progress: 0 });
    setTimeout(() => jobs().set(id, { state: 'error', progress: 0, error: 'no' }), 200);
    expect(await R.processJob(client, await mine(), quiet)).toBe('done');
    jobs().delete(id);
    expect(online()).toEqual({ builtAt: '2026-12-20T10:00:00.000Z', audio: audio('one recording'), multi: split('one recording') });
    expect(files()).toEqual([audio('one recording'), split('one recording')].sort());
  });

  it('is split from the recording it has online also by a machine with an older copy of it', async () => {
    here('2026-12-20T10:00:00.000Z', 'the later recording');
    await P.publish(id, { client, log: quiet });
    site.DB.raw.prepare('UPDATE tracks SET multi_key = NULL').run();
    here('2026-12-01T10:00:00.000Z', 'the first recording');
    jobs().set(id, { state: 'running', progress: 0 });
    // Its split is made (none is started here) once the recording is.
    meanwhile = (what) => {
      if (what.startsWith('GET /media/')) setTimeout(() => splitOf('the later recording'), 200);
    };
    expect(await R.processJob(client, await mine('stems'), quiet)).toBe('done');
    jobs().delete(id);
    expect(online()).toEqual({ builtAt: '2026-12-20T10:00:00.000Z', audio: audio('the later recording'), multi: split('the later recording') });
  });

  it('goes up although the site had enough of calls when it was told how far it is', async () => {
    here('2026-12-20T10:00:00.000Z', 'the first recording');
    const job = await mine();
    meanwhile = (what) => (what.endsWith('/progress') ? new Response('error code: 1027', { status: 429 }) : null);
    expect(await R.processJob(client, job, quiet)).toBe('done');
  });

  it('refused by the site: the visitor reads plain words, and the log the site’s own', async () => {
    here('2026-12-20T10:00:00.000Z', 'the first recording');
    const job = await mine();
    meanwhile = (what) => (what.startsWith('PUT /songs/') ? new Response('error code: 1027', { status: 429 }) : null);
    const log: string[] = [];
    expect(await R.processJob(client, job, (l) => log.push(l))).toBe('failed');
    expect(JSON.parse((site.DB.raw.prepare('SELECT view FROM jobs').get() as { view: string }).view).error).toBe('couldn’t put the song online · the site wouldn’t take it · ask for it again');
    expect(log.join()).toMatch(/PUT \/api\/runner\/songs\/oasis-wonderwall: 429 error code: 1027/);
  });

  it('hands the next job a recipe only when it is of the result that is online', async () => {
    await another('2026-12-01T10:00:00.000Z', 'the old recording');
    expect((await client.song(id))!.report).toEqual({ builtAt: '2026-12-01T10:00:00.000Z' });
    // The site was put back for a while: the older one stores a song and doesn't know of recipes.
    site.DB.raw.prepare(`UPDATE songs SET updated_at = updated_at + 1, detail = json_set(detail, '$.builtAt', '2026-12-20T10:00:00.000Z')`).run();
    expect(await client.song(id)).toMatchObject({ builtAt: '2026-12-20T10:00:00.000Z', recipe: null, report: null });
  });
});
