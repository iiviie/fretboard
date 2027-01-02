import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { useSites } from '../server/sources';
import { KEEP_MS, newJob } from '../server/songs/jobState';
import { sweep } from './cron';
import { sign, verify } from './cookies';
import { fakeD1 } from './d1fake';
import type { Env } from './env';
import { isRunner, refuseOrigin, sameSecret } from './guard';
import { readJson, withFields } from './http';
import { catalogJobs, claim, GAVE_UP, LEASE_MS, MAX_ATTEMPTS, MAX_RELEASES, releaseJob, type JobRow } from './jobs';
import { stemStatusOf } from './media';
import { proxied } from './proxy';
import { keyTrack, MEDIA_KEY, RUNNER_API } from './runner';
import { idClaims, locationPath, safeReturn } from './session';
import { playKey } from './songs';
import { call, ctx, SECRET, testEnv } from './testkit';
import worker from './index';

describe('signed cookies', () => {
  it('round-trips a payload', async () => {
    const c = await sign({ sid: 'abc', exp: Date.now() + 60_000 }, SECRET);
    expect(await verify<{ sid: string; exp: number }>(c, SECRET)).toMatchObject({ sid: 'abc' });
  });
  it('refuses a changed payload, a changed signature, another secret and no secret', async () => {
    const c = await sign({ sid: 'abc', exp: Date.now() + 60_000 }, SECRET);
    const [body, mac] = c.split('.');
    const forged = btoa(JSON.stringify({ sid: 'evil', exp: Date.now() + 60_000 })).replace(/=+$/, '').replace(/\+/g, '-').replace(/\//g, '_');
    expect(await verify(`${forged}.${mac}`, SECRET)).toBeNull();
    expect(await verify(`${body}.${mac.slice(0, -2)}${mac.endsWith('AA') ? 'BB' : 'AA'}`, SECRET)).toBeNull();
    expect(await verify(c, 'another-secret')).toBeNull();
    expect(await verify(c, undefined)).toBeNull();
    expect(await verify('garbage', SECRET)).toBeNull();
    expect(await verify('', SECRET)).toBeNull();
  });
  it('refuses an expired cookie', async () => {
    const c = await sign({ sid: 'abc', exp: 1000 }, SECRET);
    expect(await verify(c, SECRET, 999)).not.toBeNull();
    expect(await verify(c, SECRET, 1000)).toBeNull();
  });
});

describe('request rules', () => {
  const env = { APP_ORIGIN: 'https://fretboard.iiviie.dev' };
  const req = (method: string, origin?: string, url = 'https://fretboard.iiviie.dev/api/songs') => new Request(url, { method, headers: origin ? { origin } : {} });
  it('lets reads through and writes only from the app', () => {
    expect(refuseOrigin(req('GET'), env)).toBeNull();
    expect(refuseOrigin(req('POST', 'https://fretboard.iiviie.dev'), env)).toBeNull();
    expect(refuseOrigin(req('POST'), env)).toMatch(/this app only/);
    expect(refuseOrigin(req('DELETE', 'https://evil.example'), env)).toMatch(/this app only/);
    expect(refuseOrigin(req('PUT', 'https://fretboard.iiviie.dev.evil.example'), env)).toMatch(/this app only/);
  });
  it('allows wrangler dev’s origin only on localhost', () => {
    expect(refuseOrigin(req('POST', 'http://localhost:8787', 'http://localhost:8787/api/songs'), env)).toBeNull();
    expect(refuseOrigin(req('POST', 'http://localhost:8787'), env)).toMatch(/this app only/);
  });
  it('knows the runner by its token, and nobody when none is set', () => {
    const r = (auth?: string) => new Request('https://x/api/runner/claim', { method: 'POST', headers: auth ? { authorization: auth } : {} });
    expect(isRunner(r('Bearer s3cret-token'), { RUNNER_TOKEN: 's3cret-token' })).toBe(true);
    expect(isRunner(r('Bearer s3cret-tokem'), { RUNNER_TOKEN: 's3cret-token' })).toBe(false);
    expect(isRunner(r('Bearer s3cret'), { RUNNER_TOKEN: 's3cret-token' })).toBe(false);
    expect(isRunner(r(), { RUNNER_TOKEN: 's3cret-token' })).toBe(false);
    expect(isRunner(r('Bearer '), { RUNNER_TOKEN: '' })).toBe(false);
    expect(isRunner(r('Bearer undefined'), {})).toBe(false);
    expect(sameSecret('a', 'a')).toBe(true);
    expect(sameSecret('a', 'ab')).toBe(false);
  });
  it('sends a login only back to a path on this site', () => {
    expect(safeReturn('/#/song/x')).toBe('/#/song/x');
    expect(safeReturn('/#/tab?x=1&y=%2F')).toBe('/#/tab?x=1&y=%2F');
    expect(safeReturn('//evil.example')).toBe('/');
    expect(safeReturn('https://evil.example')).toBe('/');
    expect(safeReturn('/\\evil.example')).toBe('/');
    expect(safeReturn(null)).toBe('/');
    // Into a Location header: non-ASCII encoded, the rest (escapes included) kept.
    expect(locationPath('/#/song/x?q=a%2Fb')).toBe('/#/song/x?q=a%2Fb');
    expect(locationPath('/#/search?q=Sigur Rós ☃')).toBe('/#/search?q=Sigur%20R%C3%B3s%20%E2%98%83');
    expect(() => new Headers({ Location: `https://x${locationPath('/#/q=日本')}` })).not.toThrow();
    expect(locationPath('/\ud800')).toBe('/');
  });
  it('answers 404 for a malformed escape under /__media', async () => {
    const env = { ...testEnv(), APP_ORIGIN: 'http://localhost:8787' };
    const res = await worker.fetch(new Request('http://localhost:8787/__media/audio/%E0%A4%A.m4a'), env, ctx);
    expect(res.status).toBe(404);
  });
  it('reads Google’s id_token claims only for this client and issuer', () => {
    const tok = (c: object) => `h.${btoa(JSON.stringify(c)).replace(/=+$/, '')}.s`;
    const good = { aud: 'cid', iss: 'https://accounts.google.com', sub: '42', email: 'a@b.c', email_verified: true, exp: 2e9 };
    expect(idClaims(tok(good), 'cid', 1e12)).toMatchObject({ sub: '42', email: 'a@b.c' });
    expect(idClaims(tok({ ...good, aud: 'other' }), 'cid', 1e12)).toBeNull();
    expect(idClaims(tok({ ...good, iss: 'https://evil.example' }), 'cid', 1e12)).toBeNull();
    expect(idClaims(tok({ ...good, exp: 1 }), 'cid', 1e12)).toBeNull();
    expect(idClaims(tok({ ...good, email_verified: false }), 'cid', 1e12)?.email).toBeNull();
  });
  it('names a play by view and part, in the local words', () => {
    expect(playKey('chords', null)).toEqual({ ok: true, key: 'chords', part: null });
    expect(playKey('tab', '3')).toEqual({ ok: true, key: 'tab:3', part: 3 });
    expect(playKey('tab', '')).toEqual({ ok: true, key: 'tab', part: null });
    expect(playKey('chords', '1')).toMatchObject({ ok: false, status: 400, error: 'part is for the tab' });
    expect(playKey('tab', '-1')).toMatchObject({ ok: false, status: 400 });
    expect(playKey('x', null)).toMatchObject({ ok: false, status: 400, error: 'view is chords or tab' });
    // Another tab the song keeps: its own stored plays; the song's own tab named that way is the plain one.
    expect(playKey('tab', null, 'flat:61e75489c065e90013fa1480', 'songsterr:608186')).toEqual({ ok: true, key: 'tab@flat:61e75489c065e90013fa1480', part: null });
    expect(playKey('tab', '2', 'songsterr:9', 'songsterr:608186')).toEqual({ ok: true, key: 'tab@songsterr:9:2', part: 2 });
    expect(playKey('tab', '4', 'songsterr:608186', 'songsterr:608186')).toEqual({ ok: true, key: 'tab:4', part: 4 });
    expect(playKey('chords', null, 'flat:x', null)).toEqual({ ok: true, key: 'chords', part: null });
    expect(playKey('tab', null, 'ftp:../x', null)).toMatchObject({ ok: false, status: 400 });
  });
  it('takes only content-hashed media keys of their own track', () => {
    expect(MEDIA_KEY.test('audio/chris-isaak-wicked-game.0123456789abcdef.m4a')).toBe(true);
    expect(MEDIA_KEY.test('multi/t-0123456789ab.0123456789abcdef.webm')).toBe(true);
    expect(MEDIA_KEY.test('audio/../uploads/x.0123456789abcdef.m4a')).toBe(false);
    expect(MEDIA_KEY.test('uploads/0123')).toBe(false);
    expect(MEDIA_KEY.test('audio/x.0123456789abcdef.webm')).toBe(false);
    expect(keyTrack('audio/chris-isaak-wicked-game.0123456789abcdef.m4a')).toBe('chris-isaak-wicked-game');
  });
});

describe('JSON bodies', () => {
  const post = (body: BodyInit | null, headers: Record<string, string>) => new Request('https://x/api/songs', { method: 'POST', body, headers, duplex: 'half' } as RequestInit);
  it('need a Content-Length, and are never read past their limit', async () => {
    await expect(readJson(post('{"a":1}', { 'content-length': '7' }))).resolves.toEqual({ a: 1 });
    await expect(readJson(post('{"a":1}', {}))).rejects.toMatchObject({ status: 411 });
    await expect(readJson(post('{"a":1}', { 'content-length': '99' }), 10)).rejects.toMatchObject({ status: 413 });
    // A body that says it is small but goes on: the read stops at the limit and the stream is cancelled.
    let pulled = 0;
    let cancelled = false;
    const endless = new ReadableStream<Uint8Array>({
      pull(c) {
        pulled++;
        c.enqueue(new Uint8Array(1000).fill(32));
      },
      cancel() {
        cancelled = true;
      },
    });
    await expect(readJson(post(endless, { 'content-length': '5' }), 4000)).rejects.toMatchObject({ status: 413 });
    expect(cancelled).toBe(true);
    expect(pulled).toBeLessThan(10);
  });
});

describe('upstream cache keys', () => {
  beforeAll(() => useSites({ READ_ULTIMATE_GUITAR: 'on', READ_SONGSTERR: 'on' }));
  const key = (path: string) => {
    const p = proxied(new URL(`https://app.example${path}`));
    return p && !(p instanceof Response) ? p.key : p instanceof Response ? p.status : null;
  };
  it('are the same for trivially different asks', () => {
    const tab = key('/api/tab?url=' + encodeURIComponent('https://tabs.ultimate-guitar.com/tab/a/b-chords-1'));
    expect(key('/api/tab?url=' + encodeURIComponent('http://www.ultimate-guitar.com/tab/a/b-chords-1?utm=x#top'))).toBe(tab);
    expect(key('/api/search?q=creep&page=1')).toBe(key('/api/search?q=creep'));
    expect(key('/api/search?q=creep&page=999')).toBe(key('/api/search?q=creep&page=50'));
    expect(key('/api/search?q=creep&page=-3')).toBe(key('/api/search?q=creep&page=1'));
    expect(key('/api/search?q=creep&page=2.7')).toBe(key('/api/search?q=creep&page=2'));
    expect(key('/api/songsterr?id=5&part=')).toBe(key('/api/songsterr?id=5'));
    expect(key('/api/songsterr?id=5&part=03')).toBe(key('/api/songsterr?id=5&part=3'));
    expect(key('/api/related?artist=Eagles&song=Hotel%20California')).toBe(key('/api/related?artist=eagles%20&song=hotel%20%20california'));
  });
  it('refuse a related ask without an artist and a song', () => {
    expect(key('/api/related?artist=Eagles')).toBe(400);
    // One version of a song's words by its number, whoever asks; what is no number is not one.
    expect(key('/api/lyrics?artist=A&song=B&duration=200.4&version=77')).toBe(key('/api/lyrics?artist=C&song=D&duration=200&version=77'));
    expect(key('/api/lyrics?artist=A&song=B&version=77&plain=1')).not.toBe(key('/api/lyrics?artist=A&song=B&version=77'));
    expect(key('/api/lyrics?artist=A&song=B&version=77')).not.toBe(key('/api/lyrics?artist=A&song=B'));
    expect(key('/api/lyrics?artist=A&song=B&version=x')).toBe(key('/api/lyrics?artist=A&song=B'));
    expect(key('/api/related?song=Hotel%20California')).toBe(400);
    expect(key(`/api/related?artist=a&song=${'x'.repeat(201)}`)).toBe(400);
  });
  it('refuse a songsterr part that isn’t 0–63', () => {
    expect(key('/api/songsterr?id=5&part=64')).toBe(400);
    expect(key('/api/songsterr?id=5&part=1e1')).toBe(400);
    expect(key('/api/songsterr?id=5&part=-1')).toBe(400);
    expect(typeof key('/api/songsterr?id=5&part=63')).toBe('string');
  });
});

describe('stored answers', () => {
  it('adds fields to JSON text, the added value winning', () => {
    expect(JSON.parse(withFields('{"a":1,"track":null}', { track: { id: 't' }, job: null }))).toEqual({ a: 1, track: { id: 't' }, job: null });
    expect(JSON.parse(withFields('{}', { job: 'x' }))).toEqual({ job: 'x' });
    expect(JSON.parse(withFields('{ "a": [1, {"b": 2}] }\n', { c: 3 }))).toEqual({ a: [1, { b: 2 }], c: 3 });
  });
  it('says how a split is going', () => {
    expect(stemStatusOf('multi/x.0123456789abcdef.webm', null, 'https://m/multi/x.0123456789abcdef.webm')).toMatchObject({ state: 'ready', multiSrc: 'https://m/multi/x.0123456789abcdef.webm' });
    expect(stemStatusOf(null, null).state).toBe('none');
    expect(stemStatusOf(null, { state: 'queued', view: '{"progress":0}' })).toMatchObject({ state: 'running', progress: 0 });
    expect(stemStatusOf(null, { state: 'running', view: '{"progress":0.5,"state":"running"}' })).toMatchObject({ state: 'running', progress: 0.5 });
    expect(stemStatusOf(null, { state: 'failed', view: '{"error":"out of memory"}' })).toMatchObject({ state: 'error', error: 'out of memory' });
  });
});

/* ---------------- the queue, against SQLite ---------------- */

function row(id: string, target: string, state: JobRow['state'], at: number, sid: string | null = null): JobRow {
  const v = newJob('request', { id: target, artist: 'A', title: target }, undefined, at, id);
  delete v.request;
  return { id, kind: 'request', target, state, sid, uid: null, request: JSON.stringify({ refresh: [] }), request_key: null, view: JSON.stringify(v), created_at: at, started_at: null, ended_at: null, lease_until: null, attempts: 0 };
}

function insert(db: D1Database & { raw: import('node:sqlite').DatabaseSync }, r: JobRow) {
  db.raw
    .prepare('INSERT INTO jobs (id, kind, target, state, sid, uid, request, request_key, view, created_at, attempts, lease_until) VALUES (?,?,?,?,?,?,?,?,?,?,?,?)')
    .run(r.id, r.kind, r.target, r.state, r.sid, r.uid, r.request, r.request_key, r.view, r.created_at, r.attempts, r.lease_until);
}

describe('the job queue', () => {
  it('shapes the catalog’s jobs like the local server: pending ones, and own failures for songs not in the catalog', () => {
    const rows = [row('0000000000000001', 'a', 'running', 1), row('0000000000000002', 'b', 'queued', 2), row('0000000000000003', 'c', 'failed', 3, 'me'), row('0000000000000004', 'd', 'failed', 4, 'other'), row('0000000000000005', 'e', 'failed', 5, 'me')];
    const active = rows.filter((r) => r.state === 'queued' || r.state === 'running');
    const jobs = catalogJobs(rows, active, new Set(['e']), 'me');
    expect(jobs.map((j) => [j.id, j.position, j.song])).toEqual([
      ['0000000000000003', 0, null],
      ['0000000000000002', 1, null],
      ['0000000000000001', 0, null],
    ]);
    expect(jobs[0]).not.toHaveProperty('pid');
    expect(jobs[0].request).toEqual({ chordsUrl: undefined, tabUrl: undefined, audioUrl: undefined, audioUpload: false, refresh: [] });
  });

  it('reads only the jobs the catalog can show, and shows what it showed reading them all', async () => {
    const env = testEnv();
    const rows = [
      row('0000000000000001', 'a', 'failed', 1, 'me'),
      row('0000000000000002', 'a', 'done', 2, 'other'), // a's latest is done: nothing for a
      row('0000000000000003', 'b', 'failed', 3, 'me'), // b: my failure, its latest
      row('0000000000000004', 'c', 'failed', 4, 'other'), // c: someone else's
      row('0000000000000005', 'd', 'queued', 5, 'other'),
      row('0000000000000006', 'e', 'failed', 6, 'me'),
      { ...row('0000000000000007', 'e', 'failed', 7, 'me'), dismissed_at: 8 }, // dismissed: e shows its earlier one
      row('0000000000000008', 'f', 'running', 8, 'other'),
    ];
    for (const r of rows) insert(env.DB, r);
    env.DB.raw.prepare('UPDATE jobs SET dismissed_at = 8 WHERE id = ?').run('0000000000000007');
    const shown = rows.filter((r) => !r.dismissed_at);
    const expected = catalogJobs(shown, shown.filter((r) => r.state === 'queued' || r.state === 'running'), new Set(), 'me');
    const cat = await call(env, 'GET', '/api/songs', { sid: 'me' });
    expect(cat.body.jobs.map((j: { id: string }) => j.id)).toEqual(expected.map((j) => j.id));
    expect(cat.body.jobs.map((j: { id: string }) => j.id)).toEqual(['0000000000000008', '0000000000000006', '0000000000000005', '0000000000000003']);
  });

  it('claims the oldest queued job once, and a running one again only when its lease ran out', async () => {
    const db = fakeD1();
    insert(db, row('0000000000000002', 'b', 'queued', 20));
    insert(db, row('0000000000000001', 'a', 'queued', 10));
    const now = 1_000_000;
    const a = await claim(db, now);
    expect(a).toMatchObject({ id: '0000000000000001', state: 'running', attempts: 1, lease_until: now + LEASE_MS, started_at: now });
    expect(JSON.parse(a!.view)).toMatchObject({ state: 'running', startedAt: now, text: 'starting' });
    expect((await claim(db, now))?.id).toBe('0000000000000002');
    expect(await claim(db, now)).toBeNull();
    // The first runner went away: its lease runs out and the job is claimed again.
    const again = await claim(db, now + LEASE_MS + 1);
    expect(again).toMatchObject({ id: '0000000000000001', attempts: 2 });
  });

  it('leaves a job for a song another runner is working on until that ends or its lease runs out', async () => {
    const db = fakeD1();
    insert(db, row('0000000000000001', 'a', 'queued', 10));
    insert(db, row('0000000000000002', 'a', 'queued', 20));
    insert(db, row('0000000000000003', 'b', 'queued', 30));
    const now = 1_000_000;
    expect((await claim(db, now))?.id).toBe('0000000000000001');
    // The second job for the song waits; another song's goes ahead.
    expect((await claim(db, now))?.id).toBe('0000000000000003');
    expect(await claim(db, now)).toBeNull();
    // Its runner is gone: the song's oldest job first, and only that one.
    expect((await claim(db, now + LEASE_MS + 1))?.id).toBe('0000000000000001');
    db.raw.prepare(`UPDATE jobs SET state = 'done' WHERE target = 'a' AND state = 'running'`).run();
    expect((await claim(db, now + LEASE_MS + 2))?.id).toBe('0000000000000002');
  });

  it('takes a job back from a runner told to stop: free at once, first in line, not counted as a try', async () => {
    const db = fakeD1();
    insert(db, row('0000000000000001', 'a', 'queued', 10));
    insert(db, row('0000000000000002', 'b', 'queued', 20));
    const now = 1_000_000;
    for (let i = 1; i <= MAX_RELEASES + MAX_ATTEMPTS; i++) {
      const j = await claim(db, now + i);
      expect(j).toMatchObject({ id: '0000000000000001', attempts: i });
      // Only the claim that has it can give it back.
      expect(await releaseJob(db, j!, i - 1)).toBe(false);
      expect(await releaseJob(db, j!, i)).toBe(true);
      expect(await releaseJob(db, j!, i)).toBe(false);
      const back = (await db.prepare('SELECT * FROM jobs WHERE id = ?').bind(j!.id).first()) as unknown as JobRow;
      expect(back).toMatchObject({ state: 'queued', started_at: null, lease_until: null, released: i });
      expect(JSON.parse(back.view)).toMatchObject({ state: 'queued', text: 'waiting to start', stages: { reference: { state: 'waiting' } } });
      expect(JSON.parse(back.view)).not.toHaveProperty('startedAt');
    }
    // Not for ever, though: past the free give-backs each one counts.
    expect((await claim(db, now + 100))?.id).toBe('0000000000000002');
    expect(((await db.prepare('SELECT * FROM jobs WHERE id = ?').bind('0000000000000001').first()) as unknown as JobRow).state).toBe('failed');
  });

  it('takes a job back whose result couldn’t be sent here: that was a try, so three of them are the end', async () => {
    const db = fakeD1();
    insert(db, row('0000000000000001', 'a', 'queued', 10));
    for (let i = 1; i <= MAX_ATTEMPTS; i++) expect(await releaseJob(db, (await claim(db, 100 + i))!, i, true)).toBe(true);
    expect(await claim(db, 200)).toBeNull();
    expect(((await db.prepare('SELECT * FROM jobs WHERE id = ?').bind('0000000000000001').first()) as unknown as JobRow).state).toBe('failed');
  });

  it('fails a job tried three times with plain words, and claims the next', async () => {
    const db = fakeD1();
    insert(db, { ...row('0000000000000001', 'a', 'running', 10), attempts: 3, lease_until: 5 });
    insert(db, row('0000000000000002', 'b', 'queued', 20));
    const next = await claim(db, 100);
    expect(next?.id).toBe('0000000000000002');
    const dead = (await db.prepare('SELECT * FROM jobs WHERE id = ?').bind('0000000000000001').first()) as unknown as JobRow;
    expect(dead.state).toBe('failed');
    expect(JSON.parse(dead.view)).toMatchObject({ state: 'failed', error: GAVE_UP, text: GAVE_UP });
  });
});

/* ---------------- the routes, through the Worker ---------------- */

describe('the Worker’s routes', () => {
  it('asks for the human check first', async () => {
    const env = testEnv();
    expect(await call(env, 'GET', '/api/songs')).toEqual({ status: 401, body: { error: 'please confirm you’re human first', verify: true } });
    expect((await call(env, 'GET', '/api/me')).body).toMatchObject({ human: false, loginEnabled: false, turnstileSiteKey: 'site' });
    expect((await call(env, 'GET', '/api/runner/state')).status).toBe(401);
    expect((await call(env, 'GET', '/api/nope', { sid: 's' })).status).toBe(404);
    expect((await call(env, 'GET', '/api/mix/x', { sid: 's' })).status).toBe(410);
    // Retune's page is told plainly that shifting isn't here.
    const retune = await call(env, 'GET', '/api/retune/methods', { sid: 's' });
    expect(retune.status).toBe(501);
    expect(retune.body).toMatchObject({ unavailable: true });
  });

  afterEach(() => vi.restoreAllMocks());

  it('tells a runner what it can do, and that its database lacks the last migration', async () => {
    for (const lack of ['DROP TABLE recipes', 'ALTER TABLE jobs DROP COLUMN run']) {
      const env = testEnv();
      expect((await call(env, 'GET', '/api/runner/version')).status).toBe(401);
      expect(await call(env, 'GET', '/api/runner/version', { runner: true })).toEqual({ status: 200, body: { api: RUNNER_API, sites: { ug: true, songsterr: true, flat: true }, ear: true } });
      env.DB.raw.exec(lack);
      expect(await call(env, 'GET', '/api/runner/version', { runner: true })).toMatchObject({ status: 503, body: { error: expect.stringMatching(/cf:migrate/) } });
    }
  });

  it('takes song requests by the local rules, five a day per session', async () => {
    // Every request a few ms apart (jobs made in the same millisecond share a queue place, as locally).
    let t = Date.now();
    vi.spyOn(Date, 'now').mockImplementation(() => (t += 7));
    const env = testEnv();
    const first = await call(env, 'POST', '/api/songs', { sid: 's1', body: { artist: 'Radiohead', title: 'Creep' } });
    expect(first.status).toBe(202);
    expect(first.body.job).toMatchObject({ songId: 'radiohead-creep', state: 'queued', position: 0, song: null });
    expect(first.body.job).not.toHaveProperty('request.audioUpload', expect.any(String));
    const joined = await call(env, 'POST', '/api/songs', { sid: 's2', body: { artist: 'radiohead', title: 'creep' } });
    expect(joined).toMatchObject({ status: 202, body: { joined: true, job: { id: first.body.job.id } } });
    expect((await call(env, 'POST', '/api/songs', { sid: 's2', body: { artist: 'Radiohead', title: 'Creep', refresh: ['tab'] } })).status).toBe(409);
    expect((await call(env, 'POST', '/api/songs', { sid: 's1', body: { artist: '' } })).status).toBe(400);
    for (let i = 2; i <= 5; i++) expect((await call(env, 'POST', '/api/songs', { sid: 's1', body: { artist: 'A', title: `Song ${i}` } })).status).toBe(202);
    const sixth = await call(env, 'POST', '/api/songs', { sid: 's1', body: { artist: 'A', title: 'Song 6' } });
    expect(sixth.status).toBe(429);
    expect(sixth.body.error).toMatch(/today · /);
    // The queue's own cap (8 waiting) for everyone else.
    for (let i = 0; i < 3; i++) expect((await call(env, 'POST', '/api/songs', { sid: `t${i}`, body: { artist: 'B', title: `Song ${i}` } })).status).toBe(202);
    expect((await call(env, 'POST', '/api/songs', { sid: 'u', body: { artist: 'C', title: 'Song' } })).status).toBe(429);
    const cat = await call(env, 'GET', '/api/songs', { sid: 's1' });
    expect(cat.body.jobs.map((j: { position: number }) => j.position)).toEqual([7, 6, 5, 4, 3, 2, 1, 0]);
  });

  it('holds the rules under parallel requests: one job for the same song, and dismissing doesn’t give a day back', async () => {
    let t = Date.now();
    vi.spyOn(Date, 'now').mockImplementation(() => (t += 7));
    const env = testEnv();
    const same = await Promise.all(Array.from({ length: 4 }, (_, i) => call(env, 'POST', '/api/songs', { sid: `p${i}`, body: { artist: 'Radiohead', title: 'Creep' } })));
    expect(same.map((r) => r.status)).toEqual([202, 202, 202, 202]);
    expect(new Set(same.map((r) => r.body.job.id)).size).toBe(1);
    expect(env.DB.raw.prepare('SELECT count(*) AS n FROM jobs').get()).toEqual({ n: 1 });
    // Five finished and dismissed: the sixth is still refused today.
    env.DB.raw.prepare(`UPDATE jobs SET state = 'failed', ended_at = 1, sid = 'd'`).run();
    for (let i = 1; i <= 4; i++) expect((await call(env, 'POST', '/api/songs', { sid: 'd', body: { artist: 'A', title: `S${i}` } })).status).toBe(202);
    env.DB.raw.prepare(`UPDATE jobs SET state = 'failed', ended_at = 1`).run();
    for (const r of env.DB.raw.prepare('SELECT id FROM jobs').all()) expect((await call(env, 'DELETE', `/api/songs/jobs/${r.id}`, { sid: 'd' })).status).toBe(200);
    expect((await call(env, 'GET', '/api/songs', { sid: 'd' })).body.jobs).toEqual([]);
    expect((await call(env, 'POST', '/api/songs', { sid: 'd', body: { artist: 'A', title: 'S6' } })).status).toBe(429);
  });

  it('limits splits for the mixer: five a day per session, and one that failed twice waits for the next day', async () => {
    const env = testEnv();
    const tracks = Array.from({ length: 7 }, (_, i) => `song-${i}`);
    for (const id of tracks) env.DB.raw.prepare(`INSERT INTO tracks (id, info, audio_key, multi_key, updated_at) VALUES (?, '{"duration":240}', ?, NULL, 1)`).run(id, `audio/${id}.0123456789abcdef.m4a`);
    const split = (id: string, sid: string) => call(env, 'POST', `/api/stems/${id}`, { sid });
    const fail = async () => {
      const j = (await call(env, 'POST', '/api/runner/claim?sites=1', { runner: true })).body.job;
      await call(env, 'POST', `/api/runner/jobs/${j.id}/finish`, { runner: true, body: { state: 'failed', view: { error: 'no' }, attempts: j.attempts } });
    };
    // Whoever asks: the same split failing again and again is paid for every time.
    for (const sid of ['a', 'b']) {
      expect(await split('song-0', sid)).toMatchObject({ status: 200, body: { state: 'running' } });
      await fail();
    }
    expect(await split('song-0', 'c')).toEqual({ status: 429, body: { error: 'splitting this recording failed twice today · try again tomorrow' } });
    // One session, also all at once.
    const asked = await Promise.all(tracks.slice(1).map((id) => split(id, 'a')));
    expect(env.DB.raw.prepare(`SELECT count(*) AS n FROM jobs WHERE sid = 'a'`).get()).toEqual({ n: 5 });
    // (Which of them came too late is chance.)
    const late = tracks[1 + asked.findIndex((r) => r.status === 429)];
    expect(await split(late, 'a')).toMatchObject({ status: 429, body: { error: expect.stringMatching(/^that’s 5 recordings split from here today/) } });
    env.DB.raw.prepare('UPDATE jobs SET created_at = created_at - 86400001').run();
    expect((await split('song-0', 'a')).status).toBe(200);
  });

  it('of two splits asked for in the same millisecond, the later one is the one that counts', async () => {
    const env = testEnv();
    env.DB.raw.prepare(`INSERT INTO tracks (id, info, audio_key, multi_key, updated_at) VALUES ('a', '{}', 'audio/a.0123456789abcdef.m4a', NULL, 1)`).run();
    // (Their ids are random: here the later one's comes first.)
    for (const [id, state] of [['f', 'failed'], ['0', 'running']]) env.DB.raw.prepare(`INSERT INTO jobs (id, kind, target, state, view, created_at, attempts) VALUES (?, 'stems', 'a', ?, '{}', 5, 1)`).run(id.repeat(16), state);
    expect((await call(env, 'GET', '/api/stems/a', { sid: 's' })).body.state).toBe('running');
  });

  it('remembers which container took a job, until another takes it', async () => {
    const env = testEnv();
    insert(env.DB, row('0000000000000001', 'a', 'queued', 1));
    const claims = (q: string) => call(env, 'POST', `/api/runner/claim?sites=1${q}`, { runner: true });
    const run = () => (env.DB.raw.prepare('SELECT run FROM jobs').get() as { run: string | null }).run;
    expect((await claims('&run=a%20b')).status).toBe(400);
    expect((await claims('&run=the-first')).status).toBe(200);
    expect(run()).toBe('the-first');
    env.DB.raw.prepare('UPDATE jobs SET lease_until = 0').run();
    expect((await claims('')).status).toBe(200);
    expect(run()).toBeNull();
  });

  it('says why when the INSERT finds the queue changed since it was read', async () => {
    const env = testEnv();
    // Another request for the song lands between the read and the INSERT.
    const prep = env.DB.prepare.bind(env.DB);
    let sneaked = false;
    (env.DB as { prepare: typeof prep }).prepare = (sql: string) => {
      if (!sneaked && /^\s*INSERT INTO jobs/.test(sql)) {
        sneaked = true;
        insert(env.DB, { ...row('00000000000000aa', 'radiohead-creep', 'queued', 1), request_key: 'other' });
      }
      return prep(sql);
    };
    const r = await call(env, 'POST', '/api/songs', { sid: 's', body: { artist: 'Radiohead', title: 'Creep' } });
    expect(r).toMatchObject({ status: 409, body: { job: '00000000000000aa' } });
  });

  it('removes the media a track no longer names when the runner replaces it', async () => {
    const env = testEnv();
    const k = (dir: string, h: string, ext: string) => `${dir}/a-b.${h.repeat(16)}.${ext}`;
    for (const key of [k('audio', '1', 'm4a'), k('audio', '2', 'm4a'), k('multi', '1', 'webm')]) await env.MEDIA.put(key, 'x');
    const put = (audioKey: string, multiKey: string | null) => call(env, 'PUT', '/api/runner/tracks/a-b', { runner: true, body: { info: { id: 'a-b' }, audioKey, multiKey } });
    expect((await put(k('audio', '1', 'm4a'), k('multi', '1', 'webm'))).status).toBe(200);
    expect(env.MEDIA.objects.size).toBe(3);
    // The same keys again: nothing removed.
    expect((await put(k('audio', '1', 'm4a'), k('multi', '1', 'webm'))).status).toBe(200);
    expect(env.MEDIA.objects.size).toBe(3);
    // A new audio file, and no split any more: the old audio and the old split go.
    expect((await put(k('audio', '2', 'm4a'), null)).status).toBe(200);
    expect([...env.MEDIA.objects.keys()]).toEqual([k('audio', '2', 'm4a')]);
  });

  it('keeps a song’s recipe and report for the next runner, with its track and its files, and shows them to nobody else', async () => {
    const env = testEnv();
    const key = 'audio/a-b.0123456789abcdef.m4a';
    await env.MEDIA.put(key, 'the recording');
    await call(env, 'PUT', '/api/runner/tracks/a-b', { runner: true, body: { info: { id: 'a-b', duration: 9 }, audioKey: key, multiKey: null } });
    const put = (more: object) => call(env, 'PUT', '/api/runner/songs/a-b', { runner: true, body: { entry: { id: 'a-b' }, detail: { id: 'a-b' }, trackId: 'a-b', plays: {}, ...more } });
    expect((await put({ recipe: { canonical: { id: 'a-b' } }, report: JSON.stringify({ builtAt: 'x' }) })).status).toBe(200);
    const track = { id: 'a-b', info: { id: 'a-b', duration: 9 }, audioKey: key, multiKey: null };
    expect(await call(env, 'GET', '/api/runner/songs/a-b', { runner: true })).toEqual({ status: 200, body: { id: 'a-b', updatedAt: expect.any(Number), builtAt: null, recipe: { canonical: { id: 'a-b' } }, report: { builtAt: 'x' }, track } });
    expect(await call(env, 'GET', '/api/runner/tracks/a-b', { runner: true })).toEqual({ status: 200, body: { track } });
    expect((await call(env, 'GET', '/api/runner/tracks/zz', { runner: true })).status).toBe(404);
    expect((await call(env, 'GET', '/api/runner/songs/zz', { runner: true })).status).toBe(404);
    const media = (path: string, auth = 'Bearer runner-token-for-tests') => worker.fetch(new Request(`https://app.example/api/runner/media/${path}`, { headers: { authorization: auth } }), env, ctx);
    const got = await media(key);
    expect([got.status, got.headers.get('content-type'), await got.text()]).toEqual([200, 'audio/mp4', 'the recording']);
    expect((await media('audio/a-b.ffffffffffffffff.m4a')).status).toBe(404);
    expect((await media('uploads/0123')).status).toBe(400);
    expect((await media(key, 'Bearer nope')).status).toBe(401);
    // Never in what a page reads.
    expect(JSON.stringify((await call(env, 'GET', '/api/songs/a-b', { sid: 's' })).body)).not.toMatch(/recipe|builtAt/);
    expect((await call(env, 'GET', '/api/runner/songs/a-b', { sid: 's' })).status).toBe(401);
    expect((await put({ claim: { id: 'x' } })).status).toBe(400);
    // One without the other is refused; a runner that sends neither leaves none that describe another result.
    expect((await put({ recipe: {} })).status).toBe(400);
    expect((await put({})).status).toBe(200);
    expect((await call(env, 'GET', '/api/runner/songs/a-b', { runner: true })).body).toMatchObject({ recipe: null, report: null });
    // Gone with the song.
    await put({ recipe: {}, report: {} });
    await call(env, 'DELETE', '/api/runner/songs/a-b', { runner: true });
    expect(env.DB.raw.prepare('SELECT count(*) AS n FROM recipes').get()).toEqual({ n: 0 });
  });

  it('serves a song the runner uploaded, with the track overlaid and the request’s job and checks', async () => {
    const env = testEnv();
    const track = { id: 'a-b', duration: 100, source: { title: 't', uploader: 'u', url: 'https://x' }, stems: [], stemsReady: false };
    await env.MEDIA.put('audio/a-b.0123456789abcdef.m4a', 'x');
    expect((await call(env, 'PUT', '/api/runner/tracks/a-b', { runner: true, body: { info: track, audioKey: 'audio/a-b.0123456789abcdef.m4a', multiKey: null } })).status).toBe(200);
    const detail = { id: 'a-b', artist: 'A', title: 'B', chosen: { tab: { partIndex: 2, parts: [{ index: 2 }, { index: 3 }] } } };
    const play = (v: string) => ({ recording: 'ok', track, sync: { v }, follow: 'synced', why: null });
    const put = await call(env, 'PUT', '/api/runner/songs/a-b', { runner: true, body: { entry: { id: 'a-b', artist: 'A', title: 'B' }, detail, trackId: 'a-b', plays: { chords: play('c'), tab: JSON.stringify(play('t')), 'tab:3': play('t3') } } });
    expect(put).toMatchObject({ status: 200, body: { plays: 3 } });
    expect((await call(env, 'PUT', '/api/runner/songs/a-b', { runner: true, body: { entry: {}, detail: {}, plays: { 'chords;drop': {} } } })).status).toBe(400);
    for (const bad of ['tab@', 'tab@evil:9', 'tab@songsterr:9:0:1', "tab@songsterr:9' OR 1"])
      expect((await call(env, 'PUT', '/api/runner/songs/a-b', { runner: true, body: { entry: {}, detail: {}, plays: { [bad]: {} } } })).status).toBe(400);

    const cat = await call(env, 'GET', '/api/songs', { sid: 's' });
    expect(cat.body).toEqual({ songs: [{ id: 'a-b', artist: 'A', title: 'B', job: null }], jobs: [] });
    const d = await call(env, 'GET', '/api/songs/a-b', { sid: 's' });
    expect(d.body).toMatchObject({ id: 'a-b', job: null, checks: [] });

    const p = await call(env, 'GET', '/api/songs/a-b/play?view=chords', { sid: 's' });
    expect(p.body.track).toEqual({ ...track, stemsReady: false, audioSrc: 'https://media.example/audio/a-b.0123456789abcdef.m4a', multiSrc: null });
    expect(p.body.sync).toEqual({ v: 'c' });
    expect((await call(env, 'GET', '/api/songs/a-b/play?view=tab&part=3', { sid: 's' })).body.sync).toEqual({ v: 't3' });
    expect((await call(env, 'GET', '/api/songs/a-b/play?view=tab&part=2', { sid: 's' })).body.sync).toEqual({ v: 't' });
    expect(await call(env, 'GET', '/api/songs/a-b/play?view=tab&part=7', { sid: 's' })).toEqual({ status: 404, body: { error: 'this tab has no such part' } });
    expect((await call(env, 'GET', '/api/songs/zz/play?view=tab', { sid: 's' })).status).toBe(404);

    // A song that keeps other tabs too: the keys the runner makes (server/cloud/publish.ts) are taken and found again.
    await env.MEDIA.put('audio/c-d.0123456789abcdef.m4a', 'x');
    const more = { chords: play('c'), tab: play('t'), 'tab@flat:abc': play('flat'), 'tab@songsterr:9': play('nine'), 'tab@songsterr:9:0': play('nine-0') };
    expect(await call(env, 'PUT', '/api/runner/songs/c-d', { runner: true, body: { entry: { id: 'c-d', artist: 'C', title: 'D' }, detail: { ...detail, id: 'c-d' }, trackId: null, plays: more } })).toMatchObject({ status: 200, body: { plays: 5 } });
    expect((await call(env, 'GET', '/api/songs/c-d/play?view=tab&tab=songsterr:9&part=0', { sid: 's' })).body.sync).toEqual({ v: 'nine-0' });
    expect((await call(env, 'GET', '/api/songs/c-d/play?view=tab&tab=flat:abc', { sid: 's' })).body.sync).toEqual({ v: 'flat' });
    expect((await call(env, 'DELETE', '/api/songs/c-d', { sid: 's' })).status).toBeGreaterThanOrEqual(400);
    await env.DB.prepare('DELETE FROM songs WHERE id = ?').bind('c-d').run();

    // A request for it that was measured but kept out shows as a check.
    const req = await call(env, 'POST', '/api/songs', { sid: 's', body: { artist: 'A', title: 'B', chordsUrl: 'https://tabs.ultimate-guitar.com/tab/a/b-chords-1' } });
    expect(req.status).toBe(202);
    expect((await call(env, 'GET', '/api/songs', { sid: 's' })).body.songs[0].job).toBe(req.body.job.id);
    const claimed = await call(env, 'POST', '/api/runner/claim?sites=1', { runner: true });
    expect(claimed.body.job).toMatchObject({ id: req.body.job.id, target: 'a-b', artist: 'A', title: 'B', request: { chordsUrl: 'https://tabs.ultimate-guitar.com/tab/a/b-chords-1' } });
    const view = { ...claimed.body.job.view, notes: ['the song keeps its chords: this sheet lined up worse'] };
    const attempts = claimed.body.job.attempts;
    expect(attempts).toBe(1);
    // Only the current claim may report: without its attempts, or with another claim's, it is refused.
    expect((await call(env, 'POST', `/api/runner/jobs/${req.body.job.id}/progress`, { runner: true, body: { view } })).status).toBe(400);
    expect((await call(env, 'POST', `/api/runner/jobs/${req.body.job.id}/progress`, { runner: true, body: { view, attempts: 0 } })).status).toBe(409);
    expect((await call(env, 'POST', `/api/runner/jobs/${req.body.job.id}/finish`, { runner: true, body: { state: 'done', view, attempts: 2 } })).status).toBe(409);
    expect((await call(env, 'POST', `/api/runner/jobs/${req.body.job.id}/progress`, { runner: true, body: { view, attempts } })).status).toBe(200);
    expect((await call(env, 'POST', `/api/runner/jobs/${req.body.job.id}/finish`, { runner: true, body: { state: 'done', view, attempts } })).status).toBe(200);
    expect((await call(env, 'POST', `/api/runner/jobs/${req.body.job.id}/progress`, { runner: true, body: { view, attempts } })).status).toBe(409);
    const d2 = await call(env, 'GET', '/api/songs/a-b', { sid: 's' });
    expect(d2.body.checks).toEqual([{ chordsUrl: 'https://tabs.ultimate-guitar.com/tab/a/b-chords-1', tabUrl: null, note: 'the song keeps its chords: this sheet lined up worse', at: expect.any(Number) }]);
    const jv = await call(env, 'GET', `/api/songs/jobs/${req.body.job.id}`, { sid: 's' });
    expect(jv.body).toMatchObject({ state: 'done', song: 'a-b', position: 0 });
    // Dismissed by the session that asked; nobody else.
    expect((await call(env, 'DELETE', `/api/songs/jobs/${req.body.job.id}`, { sid: 'other' })).status).toBe(403);
    expect((await call(env, 'DELETE', `/api/songs/jobs/${req.body.job.id}`, { sid: 's' })).status).toBe(200);
    // Hidden from then on (the row stays, so the session's day still counts it).
    expect((await call(env, 'GET', `/api/songs/jobs/${req.body.job.id}`, { sid: 's' })).status).toBe(404);
    expect((await call(env, 'GET', '/api/songs/a-b', { sid: 's' })).body.checks).toEqual([]);
    expect(env.DB.raw.prepare('SELECT dismissed_at FROM jobs WHERE id = ?').get(req.body.job.id)).toEqual({ dismissed_at: expect.any(Number) });
    // Removing a song is for an admin only.
    expect((await call(env, 'DELETE', '/api/songs/a-b', { sid: 's' })).status).toBe(403);
  });
});

async function upload(env: Env, sid: string, bytes = 'abc', name = 'take.mp3') {
  const headers = { origin: 'https://app.example', cookie: `fb_h=${await sign({ sid, exp: Date.now() + 60_000 }, SECRET)}`, 'content-type': 'audio/mpeg', 'content-length': String(bytes.length) };
  const res = await worker.fetch(new Request(`https://app.example/api/songs/uploads?name=${encodeURIComponent(name)}`, { method: 'POST', headers, body: bytes }), env, ctx);
  return { status: res.status, body: (await res.json()) as { upload?: string; error?: string } };
}

describe('uploads', () => {
  it('are refused, and a request naming one too, unless the server switches them on', async () => {
    const env = { ...testEnv(), ALLOW_UPLOADS: undefined };
    const up = await upload(env, 's1', 'hello');
    expect(up.status).toBe(403);
    expect(up.body.error).toMatch(/switched off/);
    expect(env.UPLOADS.objects.size).toBe(0);
    const req = await call(env, 'POST', '/api/songs', { sid: 's1', body: { artist: 'A', title: 'B', audioUpload: 'f'.repeat(64) } });
    expect((req.body as { error: string }).error).toMatch(/switched off/);
    expect(req.status).toBe(400);
    const me = await call(env, 'GET', '/api/me', { sid: 's1' });
    expect((me.body as { uploads: boolean }).uploads).toBe(false);
  });
  it('are kept in the private bucket, never the public one, and the runner reads them from there', async () => {
    const env = testEnv();
    const up = await upload(env, 's1', 'hello');
    expect(up.status).toBe(200);
    const key = `uploads/${up.body.upload}`;
    expect(env.UPLOADS.objects.has(key)).toBe(true);
    expect(env.MEDIA.objects.size).toBe(0);
    const res = await worker.fetch(new Request(`https://app.example/api/runner/uploads/${up.body.upload}`, { headers: { authorization: 'Bearer runner-token-for-tests' } }), env, ctx);
    expect(res.status).toBe(200);
    expect(await res.text()).toBe('hello');
    expect(res.headers.get('x-upload-name')).toBe('take.mp3');
  });
});

describe('upload limits', () => {
  it('five a day per session, the sixth refused; used ones still count', async () => {
    const env = testEnv();
    const first = await upload(env, 's1');
    for (let i = 0; i < 4; i++) expect((await upload(env, 's1')).status).toBe(200);
    // The runner used the first: its file goes, its row stays and still counts.
    const del = await worker.fetch(new Request(`https://app.example/api/runner/uploads/${first.body.upload}`, { method: 'DELETE', headers: { authorization: 'Bearer runner-token-for-tests' } }), env, ctx);
    expect(del.status).toBe(200);
    expect(env.UPLOADS.objects.has(`uploads/${first.body.upload}`)).toBe(false);
    expect(env.DB.raw.prepare('SELECT gone_at FROM uploads WHERE token = ?').get(first.body.upload)).toEqual({ gone_at: expect.any(Number) });
    const sixth = await upload(env, 's1');
    expect(sixth.status).toBe(429);
    expect(sixth.body.error).toMatch(/5 files uploaded from here today/);
    expect((await upload(env, 's2')).status).toBe(200);
    // A request can't name a used upload.
    const r = await call(env, 'POST', '/api/songs', { sid: 's1', body: { artist: 'A', title: 'B', audioUpload: first.body.upload } });
    expect(r.status).toBe(400);
  });

  it('holds under parallel uploads: at most five of six get in', async () => {
    const env = testEnv();
    const all = await Promise.all(Array.from({ length: 6 }, () => upload(env, 'p')));
    expect(all.filter((r) => r.status === 200).length).toBe(5);
    expect(all.filter((r) => r.status === 429).length).toBe(1);
    expect(env.UPLOADS.objects.size).toBe(5);
  });

  it('keeps all waiting uploads under 2 GB together (used ones don’t take space)', async () => {
    const env = testEnv();
    const GB = 1024 ** 3;
    env.DB.raw.prepare('INSERT INTO uploads (token, sid, name, bytes, created_at) VALUES (?, ?, ?, ?, ?)').run('big', 'x', 'n', 2 * GB - 2, Date.now());
    const full = await upload(env, 's1', 'abc');
    expect(full.status).toBe(429);
    expect(full.body.error).toMatch(/no room/);
    env.DB.raw.prepare('UPDATE uploads SET gone_at = 1').run();
    expect((await upload(env, 's1', 'abc')).status).toBe(200);
  });

  it('gives the row back when the file can’t be stored', async () => {
    const env = testEnv();
    env.UPLOADS.put = async () => {
      throw new Error('r2 down');
    };
    expect((await upload(env, 's1')).status).toBe(500);
    expect(env.DB.raw.prepare('SELECT count(*) AS n FROM uploads').get()).toEqual({ n: 0 });
  });
});

describe('the daily sweep', () => {
  it('removes finished jobs older than 14 days, unused upload files after a day, and upload rows after 14 days', async () => {
    const env = testEnv();
    const now = 100 * 24 * 3600_000;
    const old = now - KEEP_MS - 1;
    insert(env.DB, { ...row('0000000000000001', 'a', 'done', old), ended_at: old } as JobRow);
    insert(env.DB, row('0000000000000002', 'b', 'queued', old));
    insert(env.DB, row('0000000000000003', 'c', 'failed', now - 1000));
    // A waiting request still names this two-day-old upload: its file stays.
    insert(env.DB, { ...row('0000000000000004', 'd', 'queued', now - 1000), request: JSON.stringify({ audioUpload: 'named' }) });
    env.DB.raw.prepare('UPDATE jobs SET ended_at = created_at').run();
    for (const k of ['old', 'day', 'named', 'new']) await env.UPLOADS.put(`uploads/${k}`, 'x');
    const ins = env.DB.raw.prepare('INSERT INTO uploads (token, sid, name, bytes, created_at) VALUES (?, ?, ?, ?, ?)');
    ins.run('old', 's', 'n', 1, old);
    ins.run('day', 's', 'n', 1, now - 25 * 3600_000);
    ins.run('named', 's', 'n', 1, now - 48 * 3600_000);
    ins.run('new', 's', 'n', 1, now);
    expect(await sweep(env, now)).toEqual({ jobs: 1, uploads: 2, rows: 1 });
    expect(env.DB.raw.prepare('SELECT id FROM jobs ORDER BY id').all().map((r) => r.id)).toEqual(['0000000000000002', '0000000000000003', '0000000000000004']);
    expect([...env.UPLOADS.objects.keys()].sort()).toEqual(['uploads/named', 'uploads/new']);
    expect(env.DB.raw.prepare('SELECT token, gone_at FROM uploads ORDER BY token').all()).toEqual([
      { token: 'day', gone_at: now },
      { token: 'named', gone_at: null },
      { token: 'new', gone_at: null },
    ]);
  });
});
