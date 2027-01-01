/**
 * What the runner does with a claimed request given the local job (decide), and the restart cases
 * end to end against a fake runner API and a temporary local job store.
 */
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { useSites } from '../sources';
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
    release: rec('release'),
    deleteUpload: rec('deleteUpload'),
    putSong: rec('putSong'),
    putTrack: rec('putTrack'),
    putMedia: rec('putMedia'),
    song: rec('song', () => ({ id: 'chris-isaak-wicked-game', updatedAt: 1, recipe: null, report: null, track: null })),
    track: rec('track', () => null),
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
    expect(calls.map((c) => c.fn)).toEqual(['song', 'finish']);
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

describe('a site that can’t be reached, or a queue that can’t be told', () => {
  const token = 'f'.repeat(64);
  const withUpload = () => claimed({ request: { refresh: [], audioUpload: token } });
  const down = async () => {
    const { RunnerApiError } = await import('./client');
    throw new RunnerApiError(502, 'POST …: 502 (after 20 tries)');
  };
  const failedHere = () => P.localJobs().write(local({ state: 'failed', error: 'a linked page doesn’t exist (404)', endedAt: 5 }));

  it('the job goes back to the queue, counted as a try, never failed; its upload stays for that try', async () => {
    failedHere();
    const { client, calls } = fakeClient({ finish: down });
    expect(await R.processJob(client, withUpload(), quiet)).toBe('outage');
    expect(calls.map((c) => c.fn)).toEqual(['release']);
    expect(calls[0].args[1]).toBe(true);
  });

  it('nor can it be given back: its lease runs out by itself', async () => {
    failedHere();
    const { client, calls } = fakeClient({ finish: down, release: down });
    expect(await R.processJob(client, withUpload(), quiet)).toBe('outage');
    expect(calls).toEqual([]);
  });

  it('once the result is online it is never said to have failed, whatever the queue answers', async () => {
    const { RunnerApiError } = await import('./client');
    failedHere();
    for (const [status, end] of [[502, 'outage'], [400, 'outage'], [409, 'lost']] as const) {
      const said: unknown[] = [];
      const { client, calls } = fakeClient({ finish: async (_j: unknown, state: unknown) => (said.push(state), Promise.reject(new RunnerApiError(status, 'no'))) });
      expect(await R.processJob(client, withUpload(), quiet, { stage: 'publish', online: true })).toBe(end);
      expect(said.length).toBe(1);
      expect(calls).toEqual([]);
    }
  });
});

describe('a site put back to an older version while the runner runs', () => {
  it('its next job is left to its lease, not failed, and the runner stops with words', async () => {
    const { RunnerApiError } = await import('./client');
    const older = async () => {
      throw new RunnerApiError(426, 'https://… runs an older version than this runner');
    };
    let back = false;
    const jobs = [claimed({ id: 'aaaaaaaaaaaaaaaa', target: 'some-song' }), claimed({ id: 'bbbbbbbbbbbbbbbb', target: 'another-song' })];
    const { client, calls } = fakeClient({
      checkVersion: async () => (back ? older() : undefined),
      claim: async () => ((back = true), jobs.shift() ?? null),
      song: older,
      release: older,
    } as never);
    (client as unknown as { another: () => unknown }).another = () => client;
    await expect(R.loop(client, quiet, { stopping: () => false, idleMs: 1 })).rejects.toThrow(/older version/);
    expect(jobs.length).toBe(1);
    expect(calls.map((c) => c.fn)).not.toContain('finish');
  });

  it('it is asked again after every claim that failed', async () => {
    let checks = 0;
    let claims = 0;
    const { client } = fakeClient({
      checkVersion: async () => void checks++,
      claim: async () => {
        if (++claims % 2) throw new Error('network');
        return null;
      },
    } as never);
    await R.loop(client, quiet, { stopping: () => claims >= 5, idleMs: 1 });
    expect(checks).toBe(3);
  });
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
  it('of a song by ear alone: no sound of it stays on this machine, whatever became of the song', async () => {
    const { UPLOADS } = await import('../songs/common');
    const { audioFile } = await import('../audio');
    const { candidateDir } = await import('../pipeline/recording');
    const [token, target] = ['d'.repeat(64), 'made-up-runner-test'];
    const { CACHE } = await import('../audio');
    const scratch = join(CACHE, 'scratch', `${target}-0123456789ab`);
    const here = [join(scratch, 'x.m4a'), join(UPLOADS, `${token}.wav`), join(UPLOADS, `${token}.json`), audioFile(target).file, join(candidateDir(target), 'requester-0.m4a')];
    for (const ear of [false, true]) {
      mkdirSync(candidateDir(target), { recursive: true });
      mkdirSync(UPLOADS, { recursive: true });
      mkdirSync(scratch, { recursive: true });
      for (const f of here) writeFileSync(f, '{}');
      P.localJobs().write(local({ state: 'failed', error: 'no', endedAt: 5 }));
      const { client } = fakeClient();
      await R.processJob(client, claimed({ target, request: { refresh: [], audioUpload: token, ...(ear ? { ear: true as const } : {}) } }), quiet);
      expect(here.map((f) => existsSync(f))).toEqual(here.map(() => !ear));
    }
  });
});

describe('a recording too long for the mixer', () => {
  it('is told so before its split is paid for: the file would be more than one upload takes', async () => {
    const { client, calls } = fakeClient({ track: async () => ({ id: 'a-b', info: { duration: 18 * 60 }, audioKey: 'audio/a-b.0123456789abcdef.m4a', multiKey: null }) } as unknown as Partial<RunnerClient>);
    expect(await R.processJob(client, claimed({ kind: 'stems', target: 'a-b', request: null }), quiet)).toBe('failed');
    expect(calls.map((c) => c.fn)).toEqual(['finish']);
    expect(calls[0].args[2]).toMatchObject({ state: 'error', error: 'this recording is 18 minutes long · the mixer takes up to 14' });
    // The split's own weight, as measured: 79.8 MB for 707 s.
    expect(P.uploadable({ bytes: (79.8 / 707) * P.MIXER_MAX_SEC * 1024 * 1024 })).toBe(true);
    expect(P.uploadable({ bytes: (79.8 / 707) * 15 * 60 * 1024 * 1024 })).toBe(false);
  });
});

describe('a song whose sheet can’t be read any more', () => {
  it('is not published: what is online stays, times and all', async () => {
    useSites({});
    const { client, calls } = fakeClient();
    await expect(P.publish('chris-isaak-wicked-game', { client, log: quiet, force: true })).rejects.toThrow('doesn’t let Fretboard read its tabs');
    expect(calls.filter((c) => c.fn.startsWith('put'))).toEqual([]);
  });
});

describe('a play that asks for a build first', () => {
  beforeAll(() => useSites({ READ_ULTIMATE_GUITAR: 'on', READ_SONGSTERR: 'on' }));
  afterAll(() => useSites({}));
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
