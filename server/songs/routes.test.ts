/**
 * The core promise, tested: a page follows only the alignment the build gated. And the request
 * routes' guards: join vs 409, 413, 403 on another origin or content type, dismissing.
 */
import { mkdtempSync, rmSync } from 'node:fs';
import type { IncomingMessage, ServerResponse } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Readable } from 'node:stream';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { Refused, useSites } from '../sources';
import type { Recipe } from '../pipeline/recipe';
import type { Report } from '../pipeline/report';
import type { Song } from './catalog';
import type { Job } from './jobs';

const dir = mkdtempSync(join(tmpdir(), 'songs-routes-'));
process.env.FRETBOARD_JOBS = dir;
// Imported after FRETBOARD_JOBS is set: the routes' job store lives in the temporary folder.
let R: typeof import('./routes');
let J: typeof import('./jobs');
let PIPELINE: number;
beforeAll(async () => {
  R = await import('./routes');
  J = await import('./jobs');
  PIPELINE = (await import('../pipeline/recipe')).PIPELINE;
  // The songs here have their sheets and tabs on these sites. (Nothing is fetched: server/noNet.ts.)
  useSites({ READ_ULTIMATE_GUITAR: 'on', READ_SONGSTERR: 'on' });
});
afterAll(() => rmSync(dir, { recursive: true, force: true }));

/* ---------------- play() ---------------- */

const recipe = (): Recipe =>
  ({
    pipeline: 4,
    requested: { artist: 'Some Band', title: 'A Song' },
    canonical: { artist: 'Some Band', title: 'A Song', id: 'some-band-a-song' },
    reference: { durationSec: 200, bpm: 120, sources: [] },
    recording: { url: 'https://soundcloud.com/x/a-song', title: 'A Song', uploader: 'x', durationSec: 200, sha256: 'a'.repeat(64), chosenBecause: '', candidatesConsidered: [] },
    chords: { url: 'https://tabs.ultimate-guitar.com/tab/x/a-song-chords-1', version: 1, type: 'Chords', rating: 5, votes: 1, contentSha256: 'b'.repeat(64), chosenBecause: '', capo: 0, tuning: '', tuningOffsetSemitones: 0, soundingShift: 0, shiftSource: 'sheet', shiftEvidence: [] },
    tab: { source: 'songsterr', id: '1', partIndex: 2, partName: 'Lead Guitar', melody: 'instrument', tempoScale: 1, alignerStems: 'htdemucs', url: '', chosenBecause: '', parts: [{ index: 0, name: 'Vocals', instrument: '', vocal: true }, { index: 2, name: 'Lead Guitar', instrument: '', vocal: false }] },
    tools: {},
    requesterLinks: {},
    resolvedAt: '2026-01-01',
  }) as unknown as Recipe;

const stage = (measurements: object = {}) => ({ status: 'pass', gates: [], measurements, message: '', seconds: 0 });
const report = (o: Partial<Report['overall']> = {}, pipeline?: number): Report =>
  ({
    pipeline: pipeline ?? PIPELINE,
    id: 'some-band-a-song',
    overall: { chords: 'synced', tab: 'synced', recording: 'ok', stems: 'ok', blocked: [], caveats: {}, ...o },
    stages: { reference: stage(), recording: stage({ durationSec: 200 }), chords: stage({ changeTimes: [0.5, 2, 4] }), tab: stage({ barTimes: [0.1, 2.1] }), stems: stage() },
  }) as unknown as Report;

const track = { id: 'some-band-a-song', duration: 200, source: { title: '', uploader: '', url: '' }, stems: [], stemsReady: true };
const deps = (o: Partial<import('./routes').PlayDeps> = {}): import('./routes').PlayDeps => ({
  jobs: () => [],
  track: async () => track,
  chords: async () => ({ ok: true, sync: { tempo: 120, beats: [], changes: [0.5, 2, 4], quality: {} } as never }),
  tab: async () => ({ ok: true, sync: { times: [], bars: [0.1, 2.1], contour: { dt: 0.05, midi: [] }, secondsPerBeat: 0.5, quality: {} } }),
  grid: async (_r, pinned) => ({ ok: true, sync: { ...pinned, placement: 'grid' } as never }),
  prepare: () => ({ job: { id: 'j', kind: 'build', state: 'queued', text: 'waiting' } as never }),
  promoting: () => false,
  ...o,
});
const song = (rep: Report | null = report()): Song => ({ recipe: recipe(), report: rep });

describe('play: a page follows only what was gated', () => {
  it('follows the gated alignment when its times are the report’s', async () => {
    const p = await R.play(song(), 'chords', undefined, deps());
    expect(p).toMatchObject({ follow: 'synced', why: null });
    expect(p.sync).toBeTruthy();
  });
  it('a tab whose timing is approximate follows, saying why, end to end to what the page shows', async () => {
    const { shownFor } = await import('../../src/lib/songs');
    const p = await R.play(song(report({ tab: 'synced-approx' as never })), 'tab', undefined, deps());
    expect(p).toMatchObject({ follow: 'approx', why: /timing is approximate/ });
    expect(shownFor('tab', { kind: 'checked', play: p as never })).toMatchObject({ follows: true, plays: true, meta: 'timing approximate' });
  });
  it('refuses to follow when the times differ from the report’s by anything, once a rebuild here has judged this result', async () => {
    const built = { ...J.newJob('build', { id: 'some-band-a-song', artist: '', title: '' }, undefined, 1), state: 'done', endedAt: 2, basis: R.basisOf(song()) } as Job;
    const chords = async () => ({ ok: true as const, sync: { tempo: 120, beats: [], changes: [0.5, 2, 4.001], quality: {} } as never });
    expect(await R.play(song(), 'chords', undefined, deps({ chords, jobs: () => [built] }))).toMatchObject({ follow: 'none', sync: null, why: /isn’t the one that was checked/ });
    // Before any rebuild here of this result: one is asked for (it judges this cache's alignment).
    expect(await R.play(song(), 'chords', undefined, deps({ chords }))).toMatchObject({ follow: 'none', sync: null, preparing: { id: 'j' } });
  });
  it('follows the times a rebuild here gated for this very result (its own stems moved a bar by a frame)', async () => {
    const built = (o: Partial<Job>) => ({ ...J.newJob('build', { id: 'some-band-a-song', artist: '', title: '' }, undefined, 1), state: 'done', endedAt: 2, basis: R.basisOf(song()), gated: { barTimes: [0.1, 2.2] }, ...o }) as Job;
    const tab = async () => ({ ok: true as const, sync: { times: [], bars: [0.1, 2.2], contour: { dt: 0.05, midi: [] }, secondsPerBeat: 0.5, quality: {} } });
    expect(await R.play(song(), 'tab', undefined, deps({ tab, jobs: () => [built({})] }))).toMatchObject({ follow: 'synced' });
    // Not when the rebuild gated other times; one that was for another result or didn't finish asks for a build.
    expect(await R.play(song(), 'tab', undefined, deps({ tab, jobs: () => [built({ gated: { barTimes: [0.1, 2.3] } })] }))).toMatchObject({ follow: 'none', why: /isn’t the one that was checked/ });
    for (const o of [{ basis: 'another|result' }, { state: 'running' as const }])
      expect(await R.play(song(), 'tab', undefined, deps({ tab, jobs: () => [built(o)] }))).toMatchObject({ follow: 'none', sync: null, preparing: { id: 'j' } });
  });
  it('does not follow a report made by another version of the pipeline: it is rebuilt first', async () => {
    const p = await R.play(song(report({}, PIPELINE - 1)), 'tab', undefined, deps());
    expect(p).toMatchObject({ follow: 'none', sync: null, preparing: { id: 'j' } });
    expect(p.track).toBeTruthy();
  });
  it('answers at once while the cache is filled (a build job), never blocking', async () => {
    const p = await R.play(song(), 'chords', undefined, deps({ chords: async () => ({ ok: false, missing: 'the chords alignment' }) }));
    expect(p).toMatchObject({ follow: 'none', sync: null, preparing: { id: 'j' } });
  });
  it('an unsynced view plays the recording and follows nothing, without asking the cache', async () => {
    let asked = false;
    const p = await R.play(song(report({ tab: 'unsynced' })), 'tab', undefined, deps({ tab: async () => ((asked = true), { ok: false, missing: '' }) }));
    expect(p).toMatchObject({ follow: 'none', sync: null });
    expect(p.track).toBeTruthy();
    expect(asked).toBe(false);
  });
  it('another part follows on the tab’s grid, as the tab does; a part that doesn’t fit the bars says so', async () => {
    expect(await R.play(song(), 'tab', 0, deps())).toMatchObject({ follow: 'synced', sync: { placement: 'grid' } });
    const bad = await R.play(song(), 'tab', 0, deps({ grid: async () => ({ ok: false, why: 'this part doesn’t match the tab’s bars' }) }));
    expect(bad).toMatchObject({ follow: 'none', sync: null, why: 'this part doesn’t match the tab’s bars' });
  });
  it('a grid-placed part must keep the tab’s bar times too', async () => {
    const p = await R.play(song(), 'tab', 0, deps({ grid: async (_r, pinned) => ({ ok: true, sync: { ...pinned, bars: [0.1, 2.2], placement: 'grid' } as never }) }));
    expect(p).toMatchObject({ follow: 'none', sync: null });
  });
  it('serves nothing while the song’s new result is being moved into place', async () => {
    const p = await R.play(song(), 'chords', undefined, deps({ promoting: () => true }));
    expect(p).toMatchObject({ track: null, sync: null, follow: 'none' });
  });
  it('a song with no recording is synth only', async () => {
    const s = song(report({ recording: 'none', chords: 'unsynced' }));
    s.recipe.recording = null;
    expect(await R.play(s, 'chords', undefined, deps())).toMatchObject({ track: null, follow: 'none' });
  });
  it('a rebuild here that disagreed stops it following', async () => {
    const failed = { ...J.newJob('build', { id: 'some-band-a-song', artist: '', title: '' }, undefined, 1), state: 'failed', endedAt: 2, error: 'checked again here, the result differs (chords synced → unsynced)' } as Job;
    expect(await R.play(song(), 'chords', undefined, deps({ jobs: () => [failed] }))).toMatchObject({ follow: 'none', why: /result differs/ });
  });
});

describe('play: another tab the song keeps follows on its own page', () => {
  const flat = { source: 'flat', id: 'abc123', partIndex: 0, partName: 'Classical Guitar', melody: 'voice', tempoScale: 1, alignerStems: 'htdemucs', url: '', chosenBecause: '' };
  const withAlso = (built = true): Song => {
    const s = song();
    (s.recipe as any).alsoTabs = [flat];
    if (built) (s.report as any).alsoTabs = [{ key: 'flat:abc123', stage: stage({ barTimes: [49.6, 52.5] }), verdict: 'synced' }];
    return s;
  };
  const flatSync = { times: [], bars: [49.6, 52.5], contour: { dt: 0.05, midi: [] }, secondsPerBeat: 0.75, quality: {} };
  it('follows its own alignment against its own stage, with the tab as that tab', async () => {
    const seen: string[] = [];
    const tab = async (r: Recipe) => (seen.push(r.tab!.id), { ok: true as const, sync: r.tab!.id === 'abc123' ? flatSync : { times: [], bars: [0.1, 2.1], contour: { dt: 0.05, midi: [] }, secondsPerBeat: 0.5, quality: {} } });
    expect(await R.play(withAlso(), 'tab', undefined, deps({ tab }), 'flat:abc123')).toMatchObject({ follow: 'synced', sync: { bars: [49.6, 52.5] } });
    // The song's own tab, named or not, is the tab.
    expect(await R.play(withAlso(), 'tab', undefined, deps({ tab }), 'songsterr:1')).toMatchObject({ follow: 'synced', sync: { bars: [0.1, 2.1] } });
    expect(await R.play(withAlso(), 'tab', undefined, deps({ tab }))).toMatchObject({ follow: 'synced', sync: { bars: [0.1, 2.1] } });
    expect(seen).toEqual(['abc123', '1', '1']);
  });
  it('its times are its own report stage’s: the song tab’s times don’t pass for it', async () => {
    const tab = async () => ({ ok: true as const, sync: { ...flatSync, bars: [0.1, 2.1] } });
    const built = { ...J.newJob('build', { id: 'some-band-a-song', artist: '', title: '' }, undefined, 1), state: 'done', endedAt: 2, basis: R.basisOf(withAlso()), gated: { barTimes: [0.1, 2.1] } } as Job;
    expect(await R.play(withAlso(), 'tab', undefined, deps({ tab, jobs: () => [built] }), 'flat:abc123')).toMatchObject({ follow: 'none', why: /isn’t the one that was checked/ });
    // …but a rebuild here that gated this tab's times passes them.
    const gated = { ...built, gated: { tabs: { 'flat:abc123': [0.1, 2.1] } } } as Job;
    expect(await R.play(withAlso(), 'tab', undefined, deps({ tab, jobs: () => [gated] }), 'flat:abc123')).toMatchObject({ follow: 'synced' });
  });
  it('listed but not built yet: a build is asked for; a tab the song doesn’t keep: none', async () => {
    expect(await R.play(withAlso(false), 'tab', undefined, deps(), 'flat:abc123')).toMatchObject({ follow: 'none', preparing: { id: 'j' } });
    expect(await R.play(withAlso(), 'tab', undefined, deps(), 'flat:zzz')).toMatchObject({ follow: 'none', sync: null, why: 'this song has no such tab' });
  });
  it('the chords are the song’s, whatever tab is named', async () => {
    expect(await R.play(withAlso(), 'chords', undefined, deps(), 'flat:abc123')).toMatchObject({ follow: 'synced' });
  });
});

describe('play: a song whose sheet can’t be read because its site refuses', () => {
  const refuse = async (): Promise<never> => {
    throw new Refused('ug');
  };
  it('throws, so that publishing stops before it puts “follows nothing” over times that were measured', async () => {
    await expect(R.play(song(), 'chords', undefined, deps({ chords: refuse }))).rejects.toBeInstanceOf(Refused);
  });
  it('throws instead of asking for a build, which would read the sheet again: its failure is no answer either', async () => {
    useSites({});
    try {
      // Nothing cached here; made by another pipeline; the recording isn't here.
      for (const d of [{ chords: async () => ({ ok: false, missing: 'the parts split' }) as never }, { track: async () => null }]) await expect(R.play(song(), 'chords', undefined, deps(d))).rejects.toBeInstanceOf(Refused);
      await expect(R.play(song(report({}, 1)), 'tab', undefined, deps())).rejects.toBeInstanceOf(Refused);
      // What was never lined up needs nothing read: the recording, and the report's reason.
      expect(await R.play(song(report({ chords: 'unsynced' })), 'chords', undefined, deps())).toMatchObject({ follow: 'none', track: { id: track.id } });
    } finally {
      useSites({ READ_ULTIMATE_GUITAR: 'on', READ_SONGSTERR: 'on' });
    }
  });
  it('on the page here: its recording, and nothing follows', async () => {
    expect(await R.playHere(song(), 'chords', undefined, deps({ chords: refuse }))).toMatchObject({ follow: 'none', sync: null, track: { id: expect.any(String) }, why: 'Ultimate Guitar doesn’t let Fretboard read its tabs.' });
    await expect(R.playHere(song(), 'chords', undefined, deps({ chords: async () => Promise.reject(new Error('disk')) }))).rejects.toThrow('disk');
  });
});

describe('which part a page may ask for', () => {
  it('a part the tab lists, as a whole number; anything else is refused', () => {
    expect(R.partCheck(song(), 'tab', null)).toEqual({ ok: true, part: undefined });
    expect(R.partCheck(song(), 'tab', '0')).toEqual({ ok: true, part: 0 });
    expect(R.partCheck(song(), 'tab', '99')).toMatchObject({ ok: false, status: 404, error: 'this tab has no such part' });
    expect(R.partCheck(song(), 'tab', '-1')).toMatchObject({ ok: false, status: 400 });
    expect(R.partCheck(song(), 'tab', '1.5')).toMatchObject({ ok: false, status: 400 });
    expect(R.partCheck(song(), 'chords', '0')).toMatchObject({ ok: false, status: 400 });
  });
});

/* ---------------- the routes ---------------- */

function req(method: string, path: string, body?: string | Buffer, headers: Record<string, string> = {}): IncomingMessage {
  const r = Readable.from(body === undefined ? [] : [Buffer.from(body)]) as unknown as IncomingMessage;
  Object.assign(r, { method, url: path, headers: { host: 'localhost:5175', ...headers } });
  return r;
}
async function call(method: string, path: string, body?: string | Buffer, headers: Record<string, string> = {}) {
  let out: { status: number; body: any } | null = null;
  const handled = await R.songsApi(req(method, path, body, headers), {} as ServerResponse, new URL(path, 'http://local'), (_res, status, b) => void (out = { status, body: b }));
  expect(handled).toBe(true);
  return out!;
}
const json = { 'content-type': 'application/json' };

describe('the request routes', () => {
  it('refuse another origin, and bodies of the wrong type', async () => {
    expect((await call('POST', '/api/songs', '{}', { ...json, origin: 'https://evil.example' })).status).toBe(403);
    expect((await call('POST', '/api/songs', '{}', { 'content-type': 'text/plain' })).status).toBe(403);
    expect((await call('POST', '/api/songs/uploads', 'x', { 'content-type': 'application/octet-stream' })).status).toBe(403);
    expect((await call('DELETE', '/api/songs/jobs/0000000000000000', undefined, { origin: 'https://evil.example' })).status).toBe(403);
  });
  it('take the same origin', async () => {
    const r = await call('POST', '/api/songs', JSON.stringify({ artist: '', title: '' }), { ...json, origin: 'http://localhost:5175' });
    expect(r.status).toBe(400);
  });
  it('answer 413 to an oversized body', async () => {
    expect((await call('POST', '/api/songs', JSON.stringify({ artist: 'x'.repeat(30_000), title: 'y' }), json)).status).toBe(413);
  });
  it('keep a name split across chunks whole', async () => {
    const body = Buffer.from(JSON.stringify({ artist: 'चार दीवारी', title: 'इस तरह', chordsUrl: 'nope' }));
    const split = Readable.from([body.subarray(0, 15), body.subarray(15)]) as unknown as IncomingMessage;
    Object.assign(split, { method: 'POST', url: '/api/songs', headers: { host: 'localhost:5175', ...json } });
    let out: any = null;
    await R.songsApi(split, {} as ServerResponse, new URL('/api/songs', 'http://local'), (_r, s, b) => void (out = { s, b }));
    // Decoded whole: the names pass, only the link is wrong.
    expect(out.s).toBe(400);
    expect(out.b.errors).toEqual([{ field: 'chordsUrl', error: expect.stringMatching(/https/) }]);
  });
  it('report every bad field at once', async () => {
    const r = await call('POST', '/api/songs', JSON.stringify({ artist: '', title: 'x', tabUrl: 'https://example.com/x', audioUrl: 'https://soundcloud.com/someone/sets/an-album' }), json);
    expect(r.status).toBe(400);
    expect(r.body.errors.map((e: { field: string }) => e.field)).toEqual(['artist', 'tabUrl', 'audioUrl']);
    expect(r.body.errors[2].error).toMatch(/not a set/);
  });
  it('join the same request, and refuse a different one while one runs', async () => {
    const body = { artist: 'Made Up Band', title: 'Made Up Song', chordsUrl: 'https://tabs.ultimate-guitar.com/tab/made-up/made-up-song-chords-1' };
    const first = await call('POST', '/api/songs', JSON.stringify(body), json);
    expect(first.status).toBe(202);
    const again = await call('POST', '/api/songs', JSON.stringify(body), json);
    expect(again).toMatchObject({ status: 202, body: { joined: true, job: { id: first.body.job.id } } });
    const other = await call('POST', '/api/songs', JSON.stringify({ ...body, chordsUrl: 'https://tabs.ultimate-guitar.com/tab/made-up/made-up-song-chords-2' }), json);
    expect(other).toMatchObject({ status: 409, body: { error: /already running/ } });
    // A queued request can't be dismissed; an unknown one isn't there.
    expect((await call('DELETE', `/api/songs/jobs/${first.body.job.id}`)).status).toBe(409);
    expect((await call('DELETE', '/api/songs/jobs/ffffffffffffffff')).status).toBe(404);
  });
});

describe('filling the cache for a song', () => {
  const s = song();
  const start = (j: Job) => j;
  it('queues one build for the song’s result, and joins it while it runs', () => {
    const first = R.prepareWith(s, [], start);
    expect(first).toMatchObject({ job: { kind: 'build', basis: R.basisOf(s) } });
    const running = { ...(first as { job: Job }).job, state: 'running' } as Job;
    expect(R.prepareWith(s, [running], start)).toMatchObject({ job: { id: running.id } });
  });
  it('a build that failed for this very result says why, without building again — until the result changes', () => {
    const failed = { ...J.newJob('build', { id: 'some-band-a-song', artist: '', title: '' }, undefined, 1), state: 'failed', endedAt: 2, error: 'this song’s recording can no longer be fetched · add one', basis: R.basisOf(s) } as Job;
    expect(R.prepareWith(s, [failed], start)).toEqual({ why: 'this song’s recording can no longer be fetched · add one' });
    const rebuilt = song({ ...report(), builtAt: '2027-01-01' } as Report);
    expect(R.prepareWith(rebuilt, [failed], start)).toMatchObject({ job: { kind: 'build' } });
  });
  it('retries automatically when a stale failed build only reported a verdict upgrade', () => {
    const stale = {
      ...J.newJob('build', { id: 'some-band-a-song', artist: '', title: '' }, undefined, 1),
      state: 'failed',
      endedAt: 2,
      error: "checked again here, the result differs (tab synced-approx → synced) · it won't follow the recording until that's resolved",
      basis: R.basisOf(s),
    } as Job;
    expect(R.prepareWith(s, [stale], start)).toMatchObject({ job: { kind: 'build', basis: R.basisOf(s) } });
  });
});

describe('removing a song', () => {
  it('refuses another origin, an unknown song', async () => {
    expect((await call('DELETE', '/api/songs/chris-isaak-wicked-game', undefined, { origin: 'https://evil.example' })).status).toBe(403);
    expect((await call('DELETE', '/api/songs/no-such-made-up-song')).status).toBe(404);
  });
  it('takes its recipe, report and every cache entry, and nothing of another song', async () => {
    const { mkdirSync, writeFileSync, existsSync } = await import('node:fs');
    const root = mkdtempSync(join(tmpdir(), 'remove-'));
    const cache = join(root, 'cache');
    const songs = join(root, 'songs');
    const files = (id: string) => [
      join(songs, `${id}.recipe.json`), join(songs, `${id}.report.json`), join(cache, 'audio', `${id}.m4a`), join(cache, 'audio', `${id}.json`),
      join(cache, 'stems', 'htdemucs', id, 'vocals.mp3'), join(cache, 'stems', 'htdemucs_6s', id, 'multi.v2.webm'), join(cache, 'mix', id, 'v2-x.m4a'),
      join(cache, 'pipeline', id, 'p.json'), join(cache, 'sync', `${id}-chords-abc.json`), join(cache, 'sync', `${id}-notes-def.json`),
    ];
    for (const f of [...files('made-up-a'), ...files('made-up-ab')]) {
      mkdirSync(join(f, '..'), { recursive: true });
      writeFileSync(f, 'x');
    }
    const { removeSong } = await import('./remove');
    removeSong('made-up-a', { cache, songs });
    expect(files('made-up-a').filter(existsSync)).toEqual([]);
    expect(files('made-up-ab').every(existsSync)).toBe(true);
    rmSync(root, { recursive: true, force: true });
  });
});
