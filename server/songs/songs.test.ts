import { mkdtempSync, rmSync, utimesSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { detailOf, entryOf, fixesOf, foundLine, isStaleUpgradeDiff, keepsOld, listNote, worseVerdicts, plainNone, readCatalog, stageLines, viewsOf, type Verdicts } from './catalog';
import { displayName, plainError } from './common';
import { activate, failJob, finish, JobStore, newJob, nextToRun, position, progressText, pump, stageFromLog, supervises, withPumpLock, workerState, type Job } from './jobs';
import { splitLines } from '../pipeline/build';
import { judgeProbe, UPLOAD } from './upload';
import { useSites } from '../sources';
import { asksForChange, cleanName, linkKind, siteTrouble, validateRequest } from './validate';
import { forward } from './worker';
import { parseRoute } from '../../src/lib/routes';
import { SONGS } from '../pipeline/song';
import type { Recipe } from '../pipeline/recipe';
import type { Report } from '../pipeline/report';

/* ---------------- request validation ---------------- */

describe('a song request', () => {
  beforeAll(() => useSites({ READ_ULTIMATE_GUITAR: 'on', READ_SONGSTERR: 'on' }));
  afterAll(() => useSites({}));
  const ok = (b: object) => {
    const v = validateRequest({ artist: 'Some Band', title: 'A Song', ...b });
    if (!v.ok) throw new Error(`${v.field}: ${v.error}`);
    return v.value;
  };
  const err = (b: object) => {
    const v = validateRequest({ artist: 'Some Band', title: 'A Song', ...b });
    if (v.ok) throw new Error('expected an error');
    return v;
  };

  it('needs an artist and a title, trimmed and single-spaced, at most 120 characters, no control characters', () => {
    expect(ok({ artist: '  Some   Band ' }).artist).toBe('Some Band');
    expect(err({ artist: '' }).field).toBe('artist');
    expect(err({ title: 'x'.repeat(121) }).error).toMatch(/120/);
    expect(err({ title: 'a\u0000b' }).error).toMatch(/control/);
    expect(cleanName('चार दीवारी', 'artist')).toEqual({ ok: true, value: 'चार दीवारी' });
    expect(err({ artist: 42 }).field).toBe('artist');
    expect(validateRequest(null).ok).toBe(false);
    expect(validateRequest([]).ok).toBe(false);
  });

  it('refuses fields it does not know', () => {
    expect(err({ cmd: 'rm -rf' }).field).toBe('cmd');
  });

  it('takes chords only from Ultimate Guitar, normalised to tabs.ultimate-guitar.com', () => {
    expect(ok({ chordsUrl: 'https://www.ultimate-guitar.com/tab/some-band/a-song-chords-123?x=1' }).chordsUrl).toBe('https://tabs.ultimate-guitar.com/tab/some-band/a-song-chords-123');
    expect(err({ chordsUrl: 'https://example.com/tab/x' }).field).toBe('chordsUrl');
    expect(err({ chordsUrl: 'https://evil.ultimate-guitar.com.example.com/tab/x' }).field).toBe('chordsUrl');
    expect(err({ chordsUrl: 'javascript:alert(1)' }).error).toMatch(/not a link/);
  });

  it('takes a tab from Songsterr or flat.io only', () => {
    expect(ok({ tabUrl: 'https://www.songsterr.com/a/wsa/some-band-a-song-tab-s1234t2' }).tabUrl).toMatch(/s1234t2/);
    expect(ok({ tabUrl: 'https://flat.io/score/61e75489c065e90013fa1480-a-song' }).tabUrl).toMatch(/flat\.io/);
    expect(err({ tabUrl: 'https://www.ultimate-guitar.com/tab/x/y-tabs-1' }).field).toBe('tabUrl');
    expect(err({ tabUrl: 'https://songsterr.com.attacker.net/a/wsa/x-s1' }).field).toBe('tabUrl');
  });

  it('takes a recording link: one SoundCloud track or one YouTube video (normalised)', () => {
    expect(ok({ audioUrl: 'https://soundcloud.com/someone/a-song' }).audioUrl).toBe('https://soundcloud.com/someone/a-song');
    expect(ok({ audioUrl: 'https://www.youtube.com/watch?v=abcdefghijk' }).audioUrl).toBe('https://www.youtube.com/watch?v=abcdefghijk');
    expect(ok({ audioUrl: 'https://youtu.be/abcdefghijk?si=TRACKING123' }).audioUrl).toBe('https://www.youtube.com/watch?v=abcdefghijk');
    expect(ok({ audioUrl: 'https://music.youtube.com/watch?v=abcdefghijk&feature=share' }).audioUrl).toBe('https://www.youtube.com/watch?v=abcdefghijk');
    // A video opened from a playlist: the video, without the playlist.
    expect(ok({ audioUrl: 'https://www.youtube.com/watch?v=abcdefghijk&list=PL123&index=4&t=30s' }).audioUrl).toBe('https://www.youtube.com/watch?v=abcdefghijk');
    expect(ok({ audioUrl: 'https://m.youtube.com/watch?v=abcdefghijk' }).audioUrl).toBe('https://www.youtube.com/watch?v=abcdefghijk');
  });

  it('refuses a recording link that isn’t one video or track, or isn’t plain https', () => {
    expect(err({ audioUrl: 'https://www.youtube.com/playlist?list=PL123' }).error).toMatch(/not a playlist/);
    expect(err({ audioUrl: 'https://www.youtube.com/@someband' }).error).toMatch(/not a channel/);
    expect(err({ audioUrl: 'https://www.youtube.com/channel/UC123' }).error).toMatch(/not a channel/);
    expect(err({ audioUrl: 'https://www.youtube.com/shorts/abcdefghijk' }).error).toMatch(/not a short/);
    expect(err({ audioUrl: 'https://www.youtube.com/live/abcdefghijk' }).error).toMatch(/not a live page/);
    expect(err({ audioUrl: 'https://www.youtube.com/watch?v=short' }).field).toBe('audioUrl');
    expect(err({ audioUrl: 'http://www.youtube.com/watch?v=abcdefghijk' }).error).toMatch(/https/);
    expect(err({ audioUrl: 'https://www.youtube.com:8443/watch?v=abcdefghijk' }).field).toBe('audioUrl');
    expect(err({ audioUrl: 'https://youtube.com.evil.example/watch?v=abcdefghijk' }).field).toBe('audioUrl');
    expect(err({ audioUrl: 'https://example.com/song.mp3' }).field).toBe('audioUrl');
    expect(err({ audioUrl: 'file:///etc/passwd' }).field).toBe('audioUrl');
    expect(err({ audioUrl: `https://soundcloud.com/${'a'.repeat(600)}` }).error).toMatch(/500/);
  });

  it('takes an upload only as a token this server made, and not together with a link', () => {
    expect(ok({ audioUpload: 'a'.repeat(64) }).audioUpload).toBe('a'.repeat(64));
    expect(err({ audioUpload: '../../etc/passwd' }).field).toBe('audioUpload');
    expect(err({ audioUpload: 'a'.repeat(64), audioUrl: 'https://soundcloud.com/x/y' }).field).toBe('audioUpload');
  });

  it('refreshes only the parts the pipeline knows, once each', () => {
    expect(ok({ refresh: ['recording', 'recording', 'tab'] }).refresh).toEqual(['recording', 'tab']);
    expect(err({ refresh: ['everything'] }).field).toBe('refresh');
    expect(err({ refresh: 'recording' }).field).toBe('refresh');
  });

  it('knows a plain request from one that asks for a change', () => {
    expect(asksForChange(ok({}))).toBe(false);
    expect(asksForChange(ok({ refresh: ['recording'] }))).toBe(true);
    expect(asksForChange(ok({ tabUrl: 'https://flat.io/score/61e75489c065e90013fa1480' }))).toBe(true);
  });

  it('tells link kinds apart by host and path only', () => {
    expect(linkKind('https://on.soundcloud.com/abc')).toBe('soundcloud');
    expect(linkKind('https://youtu.be/abcdefghijk')).toBe('youtube');
    expect(linkKind('https://soundcloud.com/')).toBe('other');
    expect(linkKind('not a url')).toBe('other');
  });
});

/* ---------------- uploads ---------------- */

describe('a song request while a site isn’t read', () => {
  afterEach(() => useSites({}));
  const check = (b: object) => validateRequest({ artist: 'Some Band', title: 'A Song', ...b });
  const asked = (b: object) => {
    const v = check(b);
    if (!v.ok) throw new Error(v.error);
    return v.value;
  };
  const FLAT = 'https://flat.io/score/0123456789abcdef01234567';

  it('refuses a link there with the site’s sentence; a flat.io link still goes', () => {
    expect(check({ chordsUrl: 'https://tabs.ultimate-guitar.com/tab/some-band/a-song-chords-123' })).toMatchObject({ ok: false, field: 'chordsUrl', error: 'Ultimate Guitar doesn’t let Fretboard read its tabs.' });
    expect(check({ tabUrl: 'https://www.songsterr.com/a/wsa/some-band-a-song-tab-s1234' })).toMatchObject({ ok: false, field: 'tabUrl', error: 'Songsterr doesn’t let Fretboard read its tabs.' });
    expect(asked({ tabUrl: FLAT }).tabUrl).toBe(FLAT);
  });
  it('asks for a flat.io link for a new song, and says why; with a site to look on, a name is enough', () => {
    expect(siteTrouble(asked({}), null)).toMatchObject({ field: 'tabUrl', error: expect.stringMatching(/^a flat\.io link is needed: Ultimate Guitar and Songsterr/) });
    expect(siteTrouble(asked({ tabUrl: FLAT }), null)).toBeNull();
    useSites({ READ_SONGSTERR: 'on' });
    expect(siteTrouble(asked({}), null)).toBeNull();
  });
  it('refuses a new recording for a song whose sheet or tab is there: it couldn’t be lined up again', () => {
    const r = asked({ audioUrl: 'https://soundcloud.com/some-band/a-song' });
    const sheet = { url: 'x' };
    expect(siteTrouble(r, { chords: sheet, tab: null })).toMatchObject({ field: 'audioUrl', error: expect.stringMatching(/^Ultimate Guitar doesn’t let/) });
    expect(siteTrouble(r, { chords: null, tab: { source: 'songsterr' } })).toMatchObject({ field: 'audioUrl', error: expect.stringMatching(/^Songsterr doesn’t let/) });
    expect(siteTrouble(r, { chords: null, tab: { source: 'flat' } })).toBeNull();
    useSites({ READ_ULTIMATE_GUITAR: 'on' });
    expect(siteTrouble(r, { chords: sheet, tab: null })).toBeNull();
  });
});

describe('an uploaded file', () => {
  const probe = (codec: string, dur: number, fmt = 'mp3') => ({ streams: [{ codec_type: codec }], format: { format_name: fmt, duration: String(dur) } });
  it('must be audio, 20 s to 20 min long', () => {
    expect(judgeProbe(probe('audio', 200))).toEqual({ ok: true, ext: 'mp3', durationSec: 200 });
    expect(judgeProbe(probe('audio', 200, 'mov,mp4,m4a,3gp,3g2,mj2'))).toMatchObject({ ok: true, ext: 'm4a' });
    expect(judgeProbe(probe('video', 200))).toMatchObject({ ok: false, why: /no audio/ });
    expect(judgeProbe(probe('audio', 5))).toMatchObject({ ok: false, why: /only 5 s/ });
    expect(judgeProbe(probe('audio', UPLOAD.maxSec + 60))).toMatchObject({ ok: false, why: /21 min/ });
    expect(judgeProbe({})).toMatchObject({ ok: false });
  });
  it('keeps its name as text only: no directories, no control characters', () => {
    expect(displayName('../../etc/passwd')).toBe('passwd');
    expect(displayName('C:\\Users\\x\\My Song.mp3')).toBe('My Song.mp3');
    expect(displayName('a\u0000b"<c>.wav')).toBe('abc.wav');
    expect(displayName('')).toBe('uploaded recording');
  });
});

describe('pipeline errors in plain words', () => {
  it('keeps the pipeline’s words when YouTube refuses this network, and hides local paths', () => {
    const vpn = "YouTube is refusing downloads from this network right now (a VPN often causes this) · try again later, or drop the audio file";
    expect(plainError(new Error(vpn))).toBe(vpn);
    expect(plainError(new Error('ENOENT: /Users/someone/x/y.m4a missing'))).not.toMatch(/Users/);
    // The songs' container keeps everything in these two.
    expect(plainError(new Error('ENOENT:/work/cache/uploads/0a1b.m4a missing, /app/js/x.mjs'))).toBe('ENOENT:… missing, …');
    expect(plainError(new Error('no answer from https://a.example/work/app/1'))).toMatch(/example\/work\/app\/1$/);
  });
});

/* ---------------- jobs ---------------- */

const song = { id: 'some-band-a-song', artist: 'Some Band', title: 'A Song' };

describe('a job’s stages', () => {
  it('lights one stage at a time and finishes the one before', () => {
    let j = newJob('request', song, { refresh: [] }, 1);
    expect(Object.values(j.stages).every((s) => s.state === 'waiting')).toBe(true);
    j = activate(j, 'reference');
    j = activate(j, 'recording');
    expect(j.stages.reference.state).toBe('done');
    expect(j.stages.recording.state).toBe('active');
  });

  it('moves only forward on the pipeline’s progress: repeated measuring passes change the text, not the stage', () => {
    let j = activate(newJob('request', song, { refresh: [] }, 1), 'reference');
    j = forward(j, 'recording', 'finding a recording: SoundCloud search…');
    expect(j.stages.recording.state).toBe('active');
    // resolve checks a candidate's chords while still choosing the recording
    j = forward(j, 'chords', 'chords…');
    expect(j.stages.recording.state).toBe('active');
    j = forward(j, 'stems', 'splitting stems (Demucs)…');
    expect(j.stages.stems.state).toBe('active');
    expect(j.text).toMatch(/splitting/);
    // repair measures from the reference again
    j = forward(j, 'reference', 'reference…');
    expect(j.stages.stems.state).toBe('active');
    j = forward(j, 'chords', 'repairing the chords…');
    expect(j.stages.chords.state).toBe('active');
    expect(j.stages.stems.state).toBe('done');
    j = forward(j, 'tab', 'tab…');
    expect(j.stages.tab.state).toBe('active');
  });

  it('of a song by ear: its tab after its chords, and then its words', () => {
    let j = activate(newJob('request', song, { refresh: [], ear: true }, 1), 'reference');
    for (const [stage, line] of [['recording', 'finding a recording: YouTube and SoundCloud search…'], ['stems', 'stems…'], ['chords', 'hearing the chords…']] as const) j = forward(j, stage, line);
    expect(j).toMatchObject({ text: 'hearing the chords', stages: { stems: { state: 'done' }, chords: { state: 'active' }, tab: { state: 'waiting' } } });
    j = forward(j, 'tab', 'making the tab…');
    expect(j).toMatchObject({ text: 'making the tab', stages: { chords: { state: 'done' }, tab: { state: 'active' } } });
    j = forward(j, 'words', 'placing the words…');
    expect(j).toMatchObject({ text: 'placing the words', stages: { chords: { state: 'done' }, tab: { state: 'done' }, words: { state: 'active' } } });
    // (Any other job has no such stage.)
    expect(forward(activate(newJob('request', song, { refresh: [] }, 1), 'stems'), 'words', 'x').stages.words).toBeUndefined();
  });

  it('ends done with every line, or failed with the active stage marked', () => {
    const j = activate(newJob('request', song, { refresh: [] }, 1), 'recording');
    const f = failJob(j, 9, 'no recording');
    expect(f).toMatchObject({ state: 'failed', error: 'no recording', endedAt: 9 });
    expect(f.stages.recording.state).toBe('failed');
    const v: Verdicts = { chords: 'synced', tab: 'none', recording: 'ok', stems: 'ok' };
    const d = finish(j, 10, v, { recording: { state: 'done', line: '3:26 · matches the album length' } }, []);
    expect(d.state).toBe('done');
    expect(d.stages.recording.line).toMatch(/3:26/);
  });

  it('reads the pipeline’s log lines for progress words', () => {
    expect(stageFromLog('reference: Songsterr, YouTube metadata, MusicBrainz…', 'resolve')).toBe('reference');
    expect(stageFromLog('repairing the tab…', 'repair')).toBe('tab');
    expect(stageFromLog('stems…', 'build')).toBe('stems');
    expect(progressText('finding a recording: SoundCloud search, ranked…')).toBe('looking for a recording');
    expect(progressText('id x')).toBeNull();
    expect(progressText('splitting stems (htdemucs-rs-kimmega)…')).toBe('splitting the recording into parts');
    expect(progressText('splitting stems · 45%')).toBe('splitting the recording into parts · 45%');
  });

});

describe('the queue', () => {
  const j = (id: string, state: Job['state'], at: number): Job => ({ ...newJob('request', { ...song, id: `s-${id}` }, { refresh: [] }, at, id.padStart(16, '0')), state });
  it('runs one job at a time, oldest first, and says how many are ahead', () => {
    const a = j('a', 'queued', 3);
    const b = j('b', 'queued', 1);
    expect(nextToRun([a, b])?.id).toBe(b.id);
    expect(nextToRun([a, j('c', 'running', 0)])).toBeNull();
    expect(position(a, [a, b, j('c', 'running', 0)])).toBe(2);
    expect(position(j('d', 'done', 0), [])).toBe(0);
  });

  let dir: string | null = null;
  afterEach(() => dir && rmSync(dir, { recursive: true, force: true }));
  it('starts the next worker, and fails a running job whose worker died (it survives a reload by id)', () => {
    dir = mkdtempSync(join(tmpdir(), 'jobs-'));
    const store = new JobStore(dir);
    store.write(j('1', 'queued', 2));
    store.write({ ...j('2', 'running', 1), pid: 999999, startedAt: 0 });
    const started: string[] = [];
    const r = pump(store, (job) => (started.push(job.id), 4242), 100_000, () => 'gone');
    expect(store.read('2'.padStart(16, '0'))).toMatchObject({ state: 'failed', error: /stopped before it finished/ });
    expect(started).toEqual(['1'.padStart(16, '0')]);
    expect(r).toMatchObject({ state: 'running', pid: 4242 });
    // nothing else starts while it runs
    pump(store, (job) => (started.push(job.id), 1), 100_001, () => 'ok');
    expect(started).toHaveLength(1);
    expect(store.read('../../x')).toBeNull();
  });

  it('fails a stuck worker (no progress for 30 minutes) and starts the next', () => {
    dir = mkdtempSync(join(tmpdir(), 'jobs-'));
    const store = new JobStore(dir);
    store.write({ ...j('1', 'running', 1), pid: 2147480000, startedAt: 0 });
    store.write(j('2', 'queued', 2));
    const started: string[] = [];
    pump(store, (job) => (started.push(job.id), 7), 100_000, () => 'stalled');
    expect(store.read('1'.padStart(16, '0'))).toMatchObject({ state: 'failed', error: /no progress for 30 minutes/ });
    expect(started).toEqual(['2'.padStart(16, '0')]);
  });

  it('never lets two servers start jobs at once: the queue’s lock', () => {
    dir = mkdtempSync(join(tmpdir(), 'jobs-'));
    const store = new JobStore(dir);
    store.write(j('1', 'queued', 1));
    store.write(j('2', 'queued', 2));
    const started: string[] = [];
    // Another pass holds the lock (a second server in the middle of its pass): this one does nothing.
    const held = withPumpLock(dir, () => pump(store, (job) => (started.push(job.id), 9), 50_000, () => 'ok'), 50_000);
    expect(held).toBeNull();
    expect(started).toEqual([]);
    // A lock left by a pass that crashed is taken over after 30 s.
    writeFileSync(join(dir, 'pump.lock'), '');
    utimesSync(join(dir, 'pump.lock'), new Date(0), new Date(0));
    expect(pump(store, (job) => (started.push(job.id), 9), Date.now(), () => 'ok')).toMatchObject({ state: 'running' });
    expect(started).toHaveLength(1);
  });

  it('knows a running job’s worker is gone when its pid is no process at all', () => {
    dir = mkdtempSync(join(tmpdir(), 'jobs-'));
    const store = new JobStore(dir);
    const job = { ...j('3', 'running', 1), pid: 2147480001, startedAt: Date.now() };
    store.write(job);
    expect(workerState(job, store)).toBe('gone');
    expect(workerState({ ...job, pid: process.pid, startedAt: Date.now() }, store)).toBe('ok');
  });

  it('a split that takes over half an hour keeps saying how far it is, so it isn’t taken for stuck', () => {
    const said: string[] = [];
    const far = splitLines((l) => said.push(l));
    for (const p of [0, 0.02, 0.049, 0.05, 0.051, 0.3, 0.29, 0.31, 0.95, 0.99, 1]) far(p);
    expect(said.map(progressText)).toEqual(['5%', '30%', '95%'].map((x) => `splitting the recording into parts · ${x}`));
  });

  it('only a server looks after the queue, never a job’s own processes', () => {
    expect(supervises({})).toBe(true);
    expect(supervises({ FRETBOARD_IN_JOB: '1' })).toBe(false);
  });
});

/* ---------------- the catalog ---------------- */

const recipe = (over: Partial<Recipe> = {}): Recipe =>
  ({
    pipeline: 2,
    requested: { artist: 'Some Band', title: 'A Song' },
    canonical: { artist: 'Some Band', title: 'A Song', id: 'some-band-a-song' },
    reference: { durationSec: 206, bpm: 120, sources: [] },
    recording: { url: 'https://soundcloud.com/x/a-song', title: 'A Song', uploader: 'x', durationSec: 206, sha256: 'a'.repeat(64), chosenBecause: 'rank 1', candidatesConsidered: [] },
    chords: { url: 'https://tabs.ultimate-guitar.com/tab/some-band/a-song-chords-1', version: 1, type: 'Chords', rating: 4.8, votes: 100, contentSha256: 'b'.repeat(64), chosenBecause: '', capo: 0, tuning: 'E A D G B E', tuningOffsetSemitones: 0, soundingShift: 0, shiftSource: 'sheet', shiftEvidence: [] },
    tab: { source: 'songsterr', id: '12', partIndex: 2, partName: 'Someone | Some Guitar | Lead Guitar', melody: 'instrument', tempoScale: 1, alignerStems: 'htdemucs', url: '', chosenBecause: '', parts: [{ index: 0, name: 'Vocals', instrument: 'Voice', vocal: true }, { index: 2, name: 'Lead Guitar', instrument: 'Distortion Guitar', vocal: false }] },
    tools: {} as Recipe['tools'],
    requesterLinks: {},
    resolvedAt: '',
    ...over,
  }) as Recipe;

const stage = (status: string, gates: object[] = [], measurements: object = {}, message = '') => ({ status, gates, measurements, message, seconds: 0 });
const report = (overall: Partial<Report['overall']>, stages: Partial<Record<string, object>> = {}): Report =>
  ({
    id: 'some-band-a-song',
    builtAt: '2026-01-01T00:00:00Z',
    overall: { chords: 'synced', tab: 'synced', recording: 'ok', stems: 'ok', blocked: [], caveats: {}, ...overall },
    stages: {
      reference: stage('pass', [], { knownVersions: [{ source: 'musicbrainz', kind: 'recording', durationSec: 206 }, { source: 'youtube', kind: 'official audio', durationSec: 207 }] }),
      recording: stage('pass', [], { durationSec: 206, matchedVersion: { kind: 'official audio' } }),
      chords: stage('pass'),
      tab: stage('pass'),
      stems: stage('pass'),
      ...stages,
    },
  }) as unknown as Report;

describe('distilling a song for the app', () => {
  it('lists its views as the pinned sheet and the pinned part', () => {
    const v = viewsOf(recipe());
    expect(v.map((x) => x.label)).toEqual(['chords', 'tab']);
    expect(parseRoute(v[0].href)).toEqual({ name: 'ug', url: 'https://tabs.ultimate-guitar.com/tab/some-band/a-song-chords-1' });
    expect(parseRoute(v[1].href)).toEqual({ name: 'songsterr', id: 12, part: 2 });
  });

  it('says nothing in the list when everything follows the recording, a few words otherwise', () => {
    const all = (o: Partial<Verdicts>): Verdicts => ({ chords: 'synced', tab: 'synced', recording: 'ok', stems: 'ok', ...o });
    expect(listNote(all({}), true)).toBeNull();
    expect(listNote(all({ chords: 'synced-beats-unreliable', tab: 'synced-approx' }), true)).toBeNull();
    expect(listNote(all({ chords: 'unsynced', tab: 'unsynced' }), true)).toBe('not lined up');
    expect(listNote(all({ tab: 'unsynced' }), true)).toBe('tab not lined up');
    expect(listNote(all({ recording: 'none', chords: 'unsynced', tab: 'none' }), false)).toBe('no recording');
  });

  it('gives each stage a plain reason, from the gate that failed', () => {
    const rep = report(
      { chords: 'unsynced', tab: 'unsynced' },
      {
        chords: stage('fail', [{ name: 'fit − evenlySpread', ok: false, severity: 'hard' }, { name: 'spot checks: bass right (share)', ok: false, severity: 'hard' }, { name: 'scan margin', ok: false, severity: 'soft' }]),
        tab: stage('fail', [{ name: 'onsetWithin60ms', ok: false, severity: 'hard' }]),
      },
    );
    const d = detailOf(recipe(), rep);
    expect(d.reasons.chords).toBe("The chords aren’t lined up with this recording: they don't follow it closely enough to trust; the bass under the changes often isn't the chord's.");
    expect(d.reasons.tab).toMatch(/^The tab \(lead guitar\) isn’t lined up with this recording: too few/);
    expect(d.reasons.recording).toBe('3:26, matches the official audio, in tune.');
    expect(d.fixes.map((f) => f.needs)).toEqual(['chords', 'tab']);
  });

  it('marks the pinned part checked and the others not, pinned first', () => {
    const d = detailOf(recipe(), report({}));
    expect(d.chosen.tab?.parts.map((p) => [p.index, p.checked])).toEqual([
      [2, true],
      [0, false],
    ]);
  });

  it('a song with no recording: synth only, and the fix is a recording', () => {
    const r = recipe({ recording: null, recordingNone: { message: 'No recording matching 5:23 was found: SoundCloud had 4 results. The chords and tab can still be played with the synth. To line them up with the record, supply a recording: `npm run song -- resolve "a" "b" --audio <x>`.', candidatesConsidered: [] }, tab: null });
    const rep = report({ chords: 'unsynced', tab: 'none', recording: 'none', stems: 'none' });
    const d = detailOf(r, rep);
    expect(d.reasons.recording).toBe('No recording matching 5:23 was found: SoundCloud had 4 results.');
    expect(d.reasons.chords).toMatch(/synth only/);
    expect(fixesOf(r, d.verdicts).map((f) => f.needs)).toEqual(['audio', 'tab']);
    expect(entryOf(r, rep).note).toBe('no recording');
    expect(plainNone(undefined)).toMatch(/No recording/);
  });

  it('a caveated verdict still follows, with its caveat in words', () => {
    const d = detailOf(recipe(), report({ chords: 'synced-beats-unreliable', tab: 'synced-approx' as never }));
    expect(d.reasons.chords).toMatch(/beat grid is unchecked/);
    expect(d.reasons.tab).toMatch(/timing is approximate/);
    expect(d.fixes).toEqual([]);
  });

  it('writes the request page’s five short lines', () => {
    const l = stageLines(recipe(), report({ tab: 'unsynced' }));
    expect(l.reference.line).toBe('found · 3:27');
    expect(l.reference.hint).toMatch(/3:26 release \(musicbrainz\), 3:27 audio \(youtube\)/);
    expect(l.recording).toMatchObject({ state: 'done', line: '3:26 · matches the official audio' });
    expect(l.chords.line).toBe('follows the recording');
    expect(l.tab).toEqual({ state: 'failed', line: 'lead guitar · not lined up with this recording' });
    expect(l.stems.line).toBe('vocals, drums, bass, guitar, other');
    for (const x of Object.values(l)) expect(x.line.length).toBeLessThan(60);
  });

  it('names the lengths found in a musician’s words, the recording’s own first, at most three', () => {
    const v = (kind: string, durationSec: number) => ({ source: 'x', kind, durationSec });
    expect(foundLine([v('recording', 290.4), v('official video', 266), v('tab tempo map', 292.5)], { kind: 'official video', durationSec: 266 })).toBe('found · 4:26');
    expect(foundLine([v('recording', 290.4), v('official video', 266)], null)).toBe('found · 4:50');
    expect(foundLine([], null)).toBe('no known length found');
  });

  it('reads every committed song without error', () => {
    const songs = readCatalog(SONGS);
    expect(songs.length).toBeGreaterThanOrEqual(6);
    for (const s of songs) {
      const d = detailOf(s.recipe, s.report);
      expect(d.views.length).toBeGreaterThan(0);
      for (const r of Object.values(d.reasons)) expect(r).not.toMatch(/npm run|`/);
    }
  });
});

describe('a request for a song already in the catalog', () => {
  const song = (o: Partial<Report['overall']> = {}, r: Partial<Recipe> = {}) => ({ recipe: recipe(r), report: report(o) });
  it('may improve it', () => {
    expect(keepsOld(song({ tab: 'unsynced' }), song({}, { tab: { ...recipe().tab!, partIndex: 0, partName: 'Vocals' } }))).toBeNull();
    expect(keepsOld(song({ recording: 'none', chords: 'unsynced' }, { recording: null }), song())).toBeNull();
  });
  it('never makes it worse: a view that followed stops following, a usable recording is lost', () => {
    expect(keepsOld(song(), song({ tab: 'unsynced' }, { tab: { ...recipe().tab!, partIndex: 0, partName: 'Vocals' } }))).toBe('vocals isn’t lined up · the song keeps its checked tab');
    expect(keepsOld(song(), song({ chords: 'unsynced' }))).toMatch(/keeps its checked sheet/);
    expect(keepsOld(song(), song({ recording: 'fail' }))).toMatch(/keeps its own/);
  });
  it('made by ear alone, it takes a tab that lines up beside the very recording its chords were heard on, and no other', () => {
    const alone = { recipe: recipe({ chords: null, tab: null }), report: report({ chords: 'none', tab: 'none' }) };
    const withTab = (o: object = {}, r: Partial<Recipe> = {}) => song({ chords: 'none', ...o }, { chords: null, ...r });
    expect(keepsOld(alone, withTab())).toBeNull();
    expect(keepsOld(alone, withTab({ tab: 'unsynced' }))).toBe('that tab isn’t lined up · the song keeps its chords by ear');
    expect(keepsOld(alone, withTab({}, { recording: { ...recipe().recording!, sha256: 'f'.repeat(64) } }))).toMatch(/keeps its own/);
    const fromFile = { ...alone, recipe: { ...alone.recipe, recording: { ...alone.recipe.recording!, requesterFile: { name: 'x', sha256: 'e'.repeat(64) } } } };
    expect(keepsOld(fromFile, withTab({}, { recording: { ...recipe().recording!, sha256: 'f'.repeat(64) } }))).toBeNull();
    expect(keepsOld(fromFile, withTab({ tab: 'unsynced' }))).toMatch(/keeps its chords by ear/);
    // Made again by ear, by who had it made: it may.
    expect(keepsOld(alone, { recipe: recipe({ chords: null, tab: null, recording: { ...recipe().recording!, sha256: 'f'.repeat(64) } }), report: alone.report })).toBeNull();
  });
  it('never switches a checked part or sheet that lines up for another that also does', () => {
    expect(keepsOld(song(), song({}, { tab: { ...recipe().tab!, partIndex: 0, partName: 'Vocals' } }))).toBe('vocals lines up too · the song keeps lead guitar as its checked tab');
    expect(keepsOld(song(), song({}, { chords: { ...recipe().chords!, url: 'https://tabs.ultimate-guitar.com/tab/x/y-chords-2' } }))).toMatch(/keeps its checked sheet/);
  });
});

describe('a rebuild under a newer pipeline', () => {
  const v = (o: Partial<Verdicts> = {}): Verdicts => ({ chords: 'synced', tab: 'synced', recording: 'ok', stems: 'ok', ...o });
  it('is kept when no verdict is worse, named when one is', () => {
    expect(worseVerdicts(v({ tab: 'unsynced' }), v())).toEqual([]);
    expect(worseVerdicts(v(), v({ tab: 'synced-approx' }))).toEqual(['tab synced → synced-approx']);
    expect(worseVerdicts(v(), v({ recording: 'ok-other-cut' }))).toEqual(['recording ok → ok-other-cut']);
    expect(worseVerdicts(v({ chords: 'synced-approx' }), v({ chords: 'synced-beats-unreliable' }))).toEqual([]);
  });
  it('recognizes stale upgrade-only result-differs errors so old failed builds do not block playback', () => {
    expect(isStaleUpgradeDiff("checked again here, the result differs (tab synced-approx → synced) · it won't follow the recording until that's resolved")).toBe(true);
    expect(isStaleUpgradeDiff("checked again here, the result differs (chords synced → unsynced) · it won't follow")).toBe(false);
    expect(isStaleUpgradeDiff("checked again here, the result differs (tab synced-approx → synced, chords synced → unsynced)")).toBe(false);
    expect(isStaleUpgradeDiff('some other failure')).toBe(false);
  });
});

describe('why there is no recording, in plain words', () => {
  it('says other performances or protected uploads plainly; never the pipeline’s file names, keys or commands', () => {
    const nirvana = 'The only recordings found are in a different key from the song\'s chord sheet ("Some Band - A Song" by someone: 0 vs the sheet\'s -1): probably other performances. Add a link or a file: `npm run song -- resolve "a" "b" --audio <x>`.';
    expect(plainNone(nirvana)).toBe('The recordings found look like other performances of the song: they are in another key than its chord sheet.');
    expect(plainNone("No recording matching 3:30 was found: SoundCloud had 3 results; the artist's own upload is protected (DRM) and can't be fetched. The chords and tab can still be played with the synth.")).toMatch(/^The artist’s own uploads are protected/);
    expect(plainNone('Nothing found. Add a link or a file: `npm run song`.')).toBe('Nothing found.');
  });
  it('reads the display transposition from the report’s chords measurements', () => {
    const rep = report({}, { chords: stage('pass', [], { displayTranspose: -3 }) });
    expect(detailOf(recipe(), rep).displayTranspose).toBe(-3);
    expect(detailOf(recipe(), report({})).displayTranspose).toBe(0);
  });
  it('a requester’s recording that looks like another song says so on its line', () => {
    const rep = report({ recording: 'unverified' }, { recording: stage('warn', [], { durationSec: 200 }, 'This is the recording the requester supplied, and it looks like a different song than the chord sheet and tab: …') });
    expect(stageLines(recipe(), rep).recording).toMatchObject({ state: 'failed', line: '3:20 · looks like a different song · check the link or file' });
    expect(detailOf(recipe(), rep).reasons.recording).toMatch(/looks like a different song/);
  });
});

describe('the tab’s placement checks, in words', () => {
  it('a tab whose bar start the drums can’t confirm says so plainly', () => {
    const rep = report({ tab: 'unsynced' }, { tab: stage('fail', [{ name: 'kick/snare prefer the placement over ±1 beat (McNemar z)', ok: false, severity: 'hard' }], {}, "The tab doesn't line up with this recording (kick/snare prefer the placement over ±1 beat (McNemar z)).") });
    expect(detailOf(recipe(), rep).reasons.tab).toBe('The tab (lead guitar) isn’t lined up with this recording: the drums can’t confirm where its bars start (it could be a beat off).');
  });
});
