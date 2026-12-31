/** Where a song's words belong, on its way online: the command (server/cloud/words.ts), the runner's route, and what a page gets. */
import { beforeEach, describe, expect, it } from 'vitest';
import { placedOf, wordsCmd } from '../server/cloud/words';
import type { Report } from '../server/pipeline/report';
import type { LyricSyncInfo } from '../src/lib/songs';
import { call, testEnv, type TestEnv } from './testkit';

const id = 'the-hollow-pines-paper-lanterns';
const [ONE, TWO] = ['0123456789abcdef', 'fedcba9876543210'].map((s) => `audio/${id}.${s}.m4a`);
const placed: LyricSyncInfo = { status: 'matched', offsetSec: 1.35, scale: 1, overlap: 0.61, lift: 0.26, vocalDuty: 0.35, note: 'lyrics placed by the voice (+1.35 s)', words: { lines: 37, first: 14.36 } };

let site: TestEnv;
const runner = (method: string, path: string, body?: unknown) => call(site, method, `/api/runner/${path}`, { runner: true, body });
const page = async (q: string) => (await call(site, 'GET', `/api/songs/${id}/play?${q}`, { sid: 's' })).body;
const all = () => JSON.stringify(['songs', 'tracks', 'recipes', 'plays'].map((t) => site.DB.raw.prepare(`SELECT * FROM ${t} ORDER BY 1, 2`).all()));
beforeEach(async () => {
  site = testEnv();
  await site.MEDIA.put(ONE, 'x');
  const play = (v: string) => ({ recording: 'ok', sync: { v, bars: [0.1, 2.25, 4.123456789] }, follow: 'synced' });
  const put = await runner('PUT', `songs/${id}`, {
    entry: { id, artist: 'The Hollow Pines', title: 'Paper Lanterns' },
    detail: { id, chosen: { tab: { source: 'flat', id: 'x', partIndex: 0 } } },
    trackId: id,
    track: { info: { id, duration: 30 }, audioKey: ONE, multiKey: null },
    plays: { chords: play('c'), tab: play('t'), 'tab:1': play('t1'), 'tab@flat:abc': play('other') },
  });
  expect(put.status).toBe(200);
});

describe('where a song’s words belong', () => {
  it('goes to every tab of the song and to nothing else of it, and can be taken back', async () => {
    const views = ['view=chords', 'view=tab', 'view=tab&part=1', 'view=tab&tab=flat:abc'];
    const [before, pages] = [all(), await Promise.all(views.map(page))];
    expect(await runner('PUT', `songs/${id}/words`, { audio: ONE, lyricSync: { ...placed, lyrics: 'la la' } })).toEqual({ status: 200, body: { ok: true, plays: 3 } });
    expect(await Promise.all(views.map(page))).toEqual([pages[0], ...pages.slice(1).map((p) => ({ ...p, lyricSync: placed }))]);
    expect((await runner('DELETE', `songs/${id}/words`)).body).toEqual({ ok: true, plays: 3 });
    expect(all()).toBe(before);
  });

  it('is taken only from the runner, when it is certain, for the recording it was measured on', async () => {
    const before = all();
    const put = (body: unknown, of = id) => runner('PUT', `songs/${of}/words`, body);
    expect((await call(site, 'PUT', `/api/runner/songs/${id}/words`, { sid: 's', body: { audio: ONE, lyricSync: placed } })).status).toBe(401);
    expect((await put({ audio: ONE, lyricSync: placed }, 'no-such-song')).status).toBe(404);
    expect(await put({ audio: TWO, lyricSync: placed })).toMatchObject({ status: 412, body: { error: expect.stringMatching(/another recording/) } });
    for (const l of [{ ...placed, status: 'mismatched' }, { ...placed, offsetSec: '1' }, { ...placed, offsetSec: 400 }, { ...placed, words: undefined }, undefined]) expect((await put({ audio: ONE, lyricSync: l })).status, JSON.stringify(l)).toBe(400);
    expect(all()).toBe(before);
  });
});

describe('the command', () => {
  const report = (lyricSync?: LyricSyncInfo) => ({ stages: { recording: { measurements: { sha256: '0123456789abcdef'.repeat(4), lyricSync } } } }) as unknown as Report;
  const client = () => ({
    putWords: async (song: string, audio: string, lyricSync: LyricSyncInfo) => {
      const r = await runner('PUT', `songs/${song}/words`, { audio, lyricSync });
      if (r.status !== 200) throw new Error(r.body.error);
      return r.body.plays as number;
    },
    deleteWords: async (song: string) => (await runner('DELETE', `songs/${song}/words`)).body.plays as number,
  });

  it('sends what the report is certain of, with its recording', async () => {
    const said: string[] = [];
    expect(await wordsCmd([id], (l) => void said.push(l), client, () => report(placed))).toBe(true);
    expect(said).toEqual([`${id}: ${placed.note} · in 3 plays`]);
    expect((await page('view=tab')).lyricSync).toEqual(placed);
    expect(await wordsCmd(['--off', id], (l) => void said.push(l), client)).toBe(true);
    expect((await page('view=tab')).lyricSync).toBeUndefined();
  });

  it('sends nothing dry, and nothing that isn’t certain', async () => {
    const before = all();
    const never = () => {
      throw new Error('not asked');
    };
    expect(await wordsCmd([id, '--dry'], () => {}, never, () => report(placed))).toBe(true);
    expect(await wordsCmd([id], () => {}, client, () => report())).toBe(true);
    expect(placedOf(id, report({ ...placed, status: 'mismatched' }))).toBeNull();
    expect(placedOf(id, report({ ...placed, words: undefined }))).toBeNull();
    expect(placedOf(id, null)).toBeNull();
    expect(all()).toBe(before);
    await expect(wordsCmd([], () => {}, client)).rejects.toThrow(/words <id>/);
  });
});
