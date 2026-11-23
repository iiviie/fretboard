/**
 * What the runner does with a claimed request given the local job (decide), and the restart cases
 * end to end against a fake runner API and a temporary local job store.
 */
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { decide, localJobId, shouldSend } from './decide';
import type { ClaimedJob, RunnerClient } from './client';
import type { Job } from '../songs/jobs';

const dir = mkdtempSync(join(tmpdir(), 'runner-jobs-'));
process.env.FRETBOARD_JOBS = dir;
// Imported after FRETBOARD_JOBS is set: the local job store lives in the temporary folder.
let R: typeof import('./runner');
let J: typeof import('../songs/jobs');
let P: typeof import('./publish');
beforeAll(async () => {
  R = await import('./runner');
  J = await import('../songs/jobs');
  P = await import('./publish');
});
afterAll(() => rmSync(dir, { recursive: true, force: true }));

const job = (over: Partial<Job>): Job => ({ ...J.newJob('request', { id: 'a-b', artist: 'A', title: 'B' }, { refresh: [] }, 1, '0123456789abcdef'), ...over });

describe('decide', () => {
  const here = { songExists: true, cloudHasSong: true };
  it('no local job: make one', () => {
    expect(decide(null, here)).toEqual({ do: 'create' });
  });
  it('queued or running here: mirror it', () => {
    expect(decide(job({ state: 'queued' }), here)).toEqual({ do: 'mirror' });
    expect(decide(job({ state: 'running', pid: 1 }), here)).toEqual({ do: 'mirror' });
  });
  it('done with the song in the catalog: publish', () => {
    expect(decide(job({ state: 'done' }), here)).toEqual({ do: 'publish' });
  });
  it('done but the song keeps what it had: finish done, nothing published (unless the cloud lacks the song)', () => {
    const kept = job({ state: 'done', notes: ['another version measured worse · the song keeps what it had'] });
    expect(decide(kept, here)).toEqual({ do: 'finish', state: 'done' });
    expect(decide(kept, { songExists: true, cloudHasSong: false })).toEqual({ do: 'publish' });
  });
  it('done without the song: failed in words', () => {
    expect(decide(job({ state: 'done' }), { songExists: false, cloudHasSong: false })).toMatchObject({ do: 'finish', state: 'failed' });
  });
  it('failed here: finish failed', () => {
    expect(decide(job({ state: 'failed', error: 'x' }), here)).toEqual({ do: 'finish', state: 'failed' });
  });
});

describe('ids and sending', () => {
  it('a local-style id stays; another becomes a stable 16-hex one', () => {
    expect(localJobId('0123456789abcdef')).toBe('0123456789abcdef');
    expect(localJobId('8f2c-uuid-like')).toMatch(/^[0-9a-f]{16}$/);
    expect(localJobId('8f2c-uuid-like')).toBe(localJobId('8f2c-uuid-like'));
  });
  it('sends on a change, or to renew the lease', () => {
    expect(shouldSend(null, 'a', 0)).toBe(true);
    expect(shouldSend({ text: 'a', at: 0 }, 'a', 1000)).toBe(false);
    expect(shouldSend({ text: 'a', at: 0 }, 'b', 1000)).toBe(true);
    expect(shouldSend({ text: 'a', at: 0 }, 'a', 60_000)).toBe(true);
  });
});

/* ---------------- the restart cases, end to end ---------------- */

function fakeClient(over: Partial<Record<keyof RunnerClient, unknown>> = {}) {
  const calls: { fn: string; args: unknown[] }[] = [];
  const rec =
    (fn: string, answer: (...a: unknown[]) => unknown = () => undefined) =>
    async (...args: unknown[]) => {
      calls.push({ fn, args });
      return answer(...args);
    };
  const client = {
    progress: rec('progress'),
    finish: rec('finish'),
    deleteUpload: rec('deleteUpload'),
    putSong: rec('putSong'),
    putTrack: rec('putTrack'),
    state: rec('state', () => ({ songs: [{ id: 'chris-isaak-wicked-game', updatedAt: 1 }], tracks: [] })),
    getUpload: rec('getUpload'),
    ...over,
  } as unknown as RunnerClient;
  return { client, calls };
}

const claimed = (over: Partial<ClaimedJob> = {}): ClaimedJob => ({ id: '0123456789abcdef', kind: 'request', target: 'chris-isaak-wicked-game', artist: 'Chris Isaak', title: 'Wicked Game', request: { refresh: [] }, view: null, attempts: 2, ...over });
const local = (over: Partial<Job>): Job => ({ ...J.newJob('request', { id: 'chris-isaak-wicked-game', artist: 'Chris Isaak', title: 'Wicked Game' }, { refresh: [] }, 1, '0123456789abcdef'), ...over });
const quiet = () => {};

describe('a request claimed again after a restart', () => {
  it('failed here: finished failed with its words; the upload removed', async () => {
    P.localJobs().write(local({ state: 'failed', error: 'a linked page doesn’t exist (404)', endedAt: 5, pid: 9 }));
    const { client, calls } = fakeClient();
    await R.processJob(client, claimed({ request: { refresh: [], audioUpload: 'f'.repeat(64) } }), quiet);
    const fin = calls.find((c) => c.fn === 'finish')!;
    expect(fin.args[0]).toMatchObject({ id: '0123456789abcdef', attempts: 2 });
    expect(fin.args[1]).toBe('failed');
    expect(fin.args[2]).toMatchObject({ state: 'failed', error: 'a linked page doesn’t exist (404)' });
    expect(fin.args[2]).not.toHaveProperty('pid');
    expect(calls.some((c) => c.fn === 'putSong')).toBe(false);
    expect(calls.find((c) => c.fn === 'deleteUpload')?.args[0]).toBe('f'.repeat(64));
  });

  it('done, but the song kept what it had (and the cloud has it): finished done, nothing published', async () => {
    P.localJobs().write(local({ state: 'done', endedAt: 5, notes: ['the song keeps what it had'] }));
    const { client, calls } = fakeClient();
    await R.processJob(client, claimed(), quiet);
    expect(calls.map((c) => c.fn)).toEqual(['state', 'finish']);
    expect(calls[1].args[1]).toBe('done');
  });

  it('running with a live worker: mirrored until it ends', async () => {
    P.localJobs().write(local({ state: 'running', pid: process.pid, startedAt: Date.now(), text: 'lining the chords up' }));
    const { client, calls } = fakeClient();
    setTimeout(() => P.localJobs().write(local({ state: 'failed', error: 'stopped before it finished · retry', endedAt: Date.now() })), 500);
    await R.processJob(client, claimed(), quiet);
    const progress = calls.filter((c) => c.fn === 'progress');
    expect(progress.length).toBeGreaterThanOrEqual(1);
    expect(progress[0].args[0]).toMatchObject({ id: '0123456789abcdef', attempts: 2 });
    expect(progress[0].args[1]).toMatchObject({ id: '0123456789abcdef', state: 'running', text: 'lining the chords up' });
    expect(progress[0].args[1]).not.toHaveProperty('pid');
    expect(calls.at(-1)).toMatchObject({ fn: 'finish', args: [{ id: '0123456789abcdef', attempts: 2 }, 'failed', { state: 'failed' }] });
  }, 10_000);

  it('a 4xx on progress: the job is left alone (another runner has it), never finished', async () => {
    const { RunnerApiError } = await import('./client');
    P.localJobs().write(local({ state: 'running', pid: process.pid, startedAt: Date.now() }));
    const { client, calls } = fakeClient({
      progress: async () => {
        throw new RunnerApiError(409, 'not yours');
      },
    });
    await R.processJob(client, claimed(), quiet);
    expect(calls.some((c) => c.fn === 'finish')).toBe(false);
  }, 10_000);
});

describe('a new request with an upload', () => {
  it('a file that isn’t audio: finished failed with the same words a local upload gets', async () => {
    const { client, calls } = fakeClient({
      getUpload: async (_t: string, file: string) => {
        writeFileSync(file, 'this is not audio at all');
        return { name: 'notes.txt', bytes: 24 };
      },
    });
    await R.processJob(client, claimed({ id: 'feedfacefeedface', request: { refresh: [], audioUpload: 'e'.repeat(64) } }), quiet);
    const fin = calls.find((c) => c.fn === 'finish')!;
    expect(fin.args[1]).toBe('failed');
    expect(fin.args[2]).toMatchObject({ state: 'failed', error: 'that file isn’t audio this server can read', id: 'feedfacefeedface' });
    expect(calls.find((c) => c.fn === 'deleteUpload')?.args[0]).toBe('e'.repeat(64));
    // No local job was made for it.
    expect(P.localJobs().read('feedfacefeedface')).toBeNull();
  });
});

describe('a play that asks for a build first', () => {
  it('waits for that local build job, then computes again; never keeps a `preparing` answer', async () => {
    const id = 'chris-isaak-wicked-game';
    const build = { ...J.newJob('build', { id, artist: 'Chris Isaak', title: 'Wicked Game' }, undefined, 1, 'b0b0b0b0b0b0b0b0'), state: 'running' as const };
    P.localJobs().write(build);
    let asked = 0;
    const deps = {
      ...P.playDeps,
      track: async () => null,
      // The first answers: the build job is running; once it has ended, plain words.
      prepare: () => (asked++ === 0 ? { job: { id: build.id } as never } : { why: 'the checked alignment can’t be made on this machine · build the song again' }),
    };
    setTimeout(() => P.localJobs().write({ ...build, state: 'done', endedAt: Date.now() }), 300);
    const { plays } = await P.computePlays(id, () => {}, deps);
    expect(Object.keys(plays)[0]).toBe('chords');
    for (const p of Object.values(plays)) {
      expect(p.preparing).toBeUndefined();
      expect(p.why).toMatch(/can’t be made on this machine/);
    }
    expect(asked).toBeGreaterThan(1);
  }, 10_000);
});

describe('a stems job', () => {
  it('is failed in plain words, never run: no split, nothing uploaded', async () => {
    const { client, calls } = fakeClient();
    await R.processJob(client, claimed({ id: '5555555555555555', kind: 'stems', target: 'chris-isaak-wicked-game' }), quiet);
    expect(calls.map((c) => c.fn)).toEqual(['finish']);
    expect(calls[0].args[1]).toBe('failed');
    expect(calls[0].args[2]).toEqual({ state: 'error', progress: 0, text: R.NO_STEMS, error: R.NO_STEMS });
  });
});

describe('what a song puts online', () => {
  it('a recording that isn’t an embeddable YouTube video: no track named, nothing follows, and why', async () => {
    const { embedVerdict } = await import('../embed');
    const id = 'chris-isaak-wicked-game';
    const asked: string[] = [];
    const track = { id, duration: 290, source: { title: 'Wicked Game', uploader: '8 Track Man', url: 'https://soundcloud.com/jer_the_bear/chris-isaak-wicked-game' }, stems: [], stemsReady: false };
    const deps = { ...P.playDeps, jobs: () => [], promoting: () => false, track: async () => track, chords: async () => ({ ok: false as const, missing: 'x' }), tab: async () => ({ ok: false as const, missing: 'x' }), prepare: () => ({ why: 'lined up on another machine' }) };
    const c = await P.computeSong(id, () => {}, deps, async (link) => (asked.push(link), embedVerdict(link, { oembedStatus: 200 })));
    expect(asked).toHaveLength(1);
    expect(asked[0]).toMatch(/soundcloud\.com/);
    expect(c.song.trackId).toBeNull();
    for (const p of Object.values(c.song.plays) as { track: unknown; follow: string; why: string }[]) {
      expect(p.track).toBeNull();
      expect(p.follow).toBe('none');
      expect(p.why).toMatch(/isn’t a YouTube video.*plays with the synth/);
    }
    expect(c.siteNotes[0]).toMatch(/^no recording on the site: it isn’t a YouTube video/);
    expect(c.track === null || (c.track.audioKey === null && c.track.multiKey === null)).toBe(true);
    expect(c).not.toHaveProperty('media');
  });

  it('an embeddable YouTube video: the song names its track, and the track goes up as its info alone', async () => {
    const id = 'chris-isaak-wicked-game';
    const track = { id, duration: 290, source: { title: 'Wicked Game', uploader: 'Chris Isaak', url: 'https://www.youtube.com/watch?v=0123456789a' }, stems: [], stemsReady: false };
    const deps = { ...P.playDeps, jobs: () => [], promoting: () => false, track: async () => track, chords: async () => ({ ok: false as const, missing: 'x' }), tab: async () => ({ ok: false as const, missing: 'x' }), prepare: () => ({ why: 'lined up on another machine' }) };
    const c = await P.computeSong(id, () => {}, deps, async () => ({ embeddable: true }));
    expect(c.song.trackId).toBe(id);
    expect(c.siteNotes).toEqual([]);
    expect(c.track === null || (c.track.audioKey === null && c.track.multiKey === null)).toBe(true);
  });
});
