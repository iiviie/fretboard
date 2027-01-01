/** What a song becomes online: its play keys, its media keys, no local paths. */
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import type { Recipe } from '../pipeline/recipe';
import type { RunnerClient } from './client';
import { givenBy, mediaKey, playKeys, publish, soundOf, stripLocalPaths, viewOf } from './publish';
import { A_FILE, IN_A_ROOM } from '../songs/common';
import { newJob } from '../songs/jobs';

const recipe = (over: Partial<Recipe>): Recipe => ({ canonical: { id: 'a-b', artist: 'A', title: 'B' }, chords: null, tab: null, ...over }) as unknown as Recipe;

describe('playKeys', () => {
  it('chords, tab, and every listed part of the tab (the pinned one too)', () => {
    const r = recipe({ chords: {} as Recipe['chords'], tab: { partIndex: 2, parts: [{ index: 3 }, { index: 0 }, { index: 2 }] } as unknown as Recipe['tab'] });
    expect(playKeys(r).map((k) => k.key)).toEqual(['chords', 'tab', 'tab:0', 'tab:2', 'tab:3']);
    expect(playKeys(r).find((k) => k.key === 'tab:3')).toEqual({ key: 'tab:3', view: 'tab', part: 3 });
    expect(playKeys(r)[1]).toEqual({ key: 'tab', view: 'tab', part: undefined });
  });
  it('a tab without a list: its pinned part (what partCheck accepts)', () => {
    expect(playKeys(recipe({ tab: { partIndex: 1 } as unknown as Recipe['tab'] })).map((k) => k.key)).toEqual(['tab', 'tab:1']);
  });
  it('each other tab the song keeps: tab@<tab>, and every part it lists', () => {
    const r = recipe({ tab: { partIndex: 1 } as unknown as Recipe['tab'], alsoTabs: [{ source: 'flat', id: 'abc', partIndex: 0 }, { source: 'songsterr', id: '9', partIndex: 2, parts: [{ index: 2 }, { index: 0 }] }] as unknown as Recipe['alsoTabs'] });
    expect(playKeys(r).map((k) => k.key)).toEqual(['tab', 'tab:1', 'tab@flat:abc', 'tab@flat:abc:0', 'tab@songsterr:9', 'tab@songsterr:9:0', 'tab@songsterr:9:2']);
    expect(playKeys(r).find((k) => k.key === 'tab@songsterr:9:0')).toEqual({ key: 'tab@songsterr:9:0', view: 'tab', part: 0, tab: 'songsterr:9' });
  });
  it('chords only', () => {
    expect(playKeys(recipe({ chords: {} as Recipe['chords'] })).map((k) => k.key)).toEqual(['chords']);
  });
});

describe('mediaKey', () => {
  const sha = '0123456789abcdef'.repeat(4);
  it('the first 16 hex of the sha256', () => {
    expect(mediaKey('audio', 'chris-isaak-wicked-game', sha)).toBe('audio/chris-isaak-wicked-game.0123456789abcdef.m4a');
    expect(mediaKey('multi', 't-0a1b2c3d4e5f', sha)).toBe('multi/t-0a1b2c3d4e5f.0123456789abcdef.webm');
  });
  it('refuses anything that isn’t a hash', () => {
    expect(() => mediaKey('audio', 'x', 'nope')).toThrow();
  });
});

describe('soundOf', () => {
  const sha256 = '0123456789abcdef'.repeat(4);
  const song = (title: string, requesterFile?: object) => ({ recipe: recipe({ recording: { title, ...(requesterFile ? { requesterFile } : {}) } as unknown as Recipe['recording'] }) });
  const ear = {} as never;
  it('a visitor’s own sound stays off the site when the song is by ear alone, and only then', () => {
    expect(soundOf(song(A_FILE, { name: A_FILE, sha256 }), ear)).toEqual({ of: sha256 });
    expect(soundOf(song(IN_A_ROOM, { name: IN_A_ROOM, sha256 }), ear)).toEqual({ of: sha256, take: true });
    expect(soundOf(song('A - B'), ear)).toBeNull();
    expect(soundOf(song(A_FILE, { name: A_FILE, sha256 }), null)).toBeNull();
  });
});

describe('givenBy', () => {
  it('is the visitor for a file and for a link, unless the link is the artist’s own upload', () => {
    const by = (recording: object | null) => givenBy({ recipe: recipe({ recording: recording as unknown as Recipe['recording'] }) });
    expect(by({ provenance: 'requester', requesterFile: { name: A_FILE, sha256: 'x' } })).toBe('visitor');
    expect(by({ provenance: 'requester' })).toBe('visitor');
    expect(by({ provenance: 'requester', youtube: { channelProvenance: 'third-party' } })).toBe('visitor');
    expect(by({ provenance: 'requester', youtube: { channelProvenance: 'artist' } })).toBe('search');
    for (const provenance of ['artist', 'third-party']) expect(by({ provenance })).toBe('search');
  });
});

describe('stripLocalPaths', () => {
  it('takes absolute local paths out of every string, and leaves URLs alone', () => {
    const { value, stripped } = stripLocalPaths({
      a: 'failed: /Users/me/guitar-tabs/.cache/audio/x.m4a not found',
      b: ['ENOENT /private/var/folders/x/y', 'in /work/cache/uploads/0a.m4a and /app/js'],
      c: 'https://www.songsterr.com/a/wsa/opt/var/Users/x/work/y',
      d: 3,
      e: null,
    });
    expect(value).toEqual({ a: 'failed: … not found', b: ['ENOENT …', 'in … and …'], c: 'https://www.songsterr.com/a/wsa/opt/var/Users/x/work/y', d: 3, e: null });
    expect(stripped).toBe(4);
  });
});

describe('viewOf', () => {
  it('a local job without its pid and request (the upload token never goes up)', () => {
    const j = { ...newJob('request', { id: 'a-b', artist: 'A', title: 'B' }, { audioUpload: 'f'.repeat(64), refresh: [] }, 1, '0123456789abcdef'), pid: 42 };
    const v = viewOf(j, 'cloud-1');
    expect(v).not.toHaveProperty('pid');
    expect(v).not.toHaveProperty('request');
    expect(v).toMatchObject({ id: 'cloud-1', songId: 'a-b', state: 'queued', createdAt: 1 });
  });
});

describe('publish', () => {
  it('never puts an older song over one that was built later somewhere else: it is skipped, in words', async () => {
    const id = 'oasis-wonderwall';
    const { builtAt } = JSON.parse(readFileSync(`data/songs/${id}.report.json`, 'utf8')) as { builtAt: string };
    const later = new Date(Date.parse(builtAt) + 60_000).toISOString();
    const asked: string[] = [];
    // Anything but reading the song would throw: this client can do nothing else.
    const client = { song: async (x: string) => (asked.push(x), { id, updatedAt: 1, builtAt: later, recipe: {}, report: { builtAt: later }, track: null }) } as unknown as RunnerClient;
    const lines: string[] = [];
    const p = await publish(id, { client, log: (l) => lines.push(l) });
    expect(p).toMatchObject({ id, media: [], skipped: expect.stringContaining(later) });
    expect(lines.join()).toMatch(/left as it is/);
    expect(asked).toEqual([id]);
  });
});
