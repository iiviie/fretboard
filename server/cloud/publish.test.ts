/** What a song becomes online: its play keys, no media, no local paths, and a recording only when the site can embed it. */
import { describe, expect, it } from 'vitest';
import type { Recipe } from '../pipeline/recipe';
import { forSite, offSiteWhy, playKeys, stripLocalPaths, viewOf } from './publish';
import { NO_EMBED, NOT_YOUTUBE } from '../embed';
import type { TrackInfo } from '../audio';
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
  it('chords only', () => {
    expect(playKeys(recipe({ chords: {} as Recipe['chords'] })).map((k) => k.key)).toEqual(['chords']);
  });
});

describe('forSite', () => {
  const info: TrackInfo = { id: 'a-b', duration: 200, source: { title: 'B', uploader: 'A', url: 'https://www.youtube.com/watch?v=rj5wZqReXQE' }, stems: [], stemsReady: true };
  const play = (v: string) => ({ recording: 'ok', track: info, sync: { v }, follow: 'synced', why: null });
  const song = { entry: { id: 'a-b' }, detail: { id: 'a-b' }, trackId: 'a-b', plays: { chords: play('c'), tab: play('t') } };

  it('an embeddable video: the plays as computed, the track as its info only (never a media key)', () => {
    const r = forSite(song, info, { embeddable: true });
    expect(r.song).toBe(song);
    expect(r.track).toEqual({ info, audioKey: null, multiKey: null });
    expect(r.siteNotes).toEqual([]);
  });

  it('a recording the site can’t embed: no track named, nothing follows, and the requester is told why', () => {
    for (const why of [NOT_YOUTUBE, NO_EMBED]) {
      const r = forSite(song, info, { embeddable: false, why });
      expect(r.song.trackId).toBeNull();
      for (const p of Object.values(r.song.plays)) expect(p).toEqual({ recording: 'ok', track: null, sync: null, follow: 'none', why: offSiteWhy(why) });
      expect(r.siteNotes).toEqual([`no recording on the site: ${why} · it plays with the synth there`]);
      // The track's info still goes up (with no keys): that takes any old copies off R2.
      expect(r.track).toEqual({ info, audioKey: null, multiKey: null });
    }
  });

  it('when YouTube couldn’t be asked, nothing half-decided goes up', () => {
    expect(() => forSite(song, info, { embeddable: null, why: 'couldn’t check' })).toThrow('couldn’t check');
  });

  it('a song with no recording is left as it is', () => {
    const none = { ...song, trackId: null };
    expect(forSite(none, null, null)).toEqual({ song: none, track: null, siteNotes: [] });
  });
});

describe('stripLocalPaths', () => {
  it('takes absolute local paths out of every string, and leaves URLs alone', () => {
    const { value, stripped } = stripLocalPaths({
      a: 'failed: /Users/me/guitar-tabs/.cache/audio/x.m4a not found',
      b: ['ENOENT /private/var/folders/x/y'],
      c: 'https://www.songsterr.com/a/wsa/opt/var/Users/x',
      d: 3,
      e: null,
    });
    expect(value).toEqual({ a: 'failed: … not found', b: ['ENOENT …'], c: 'https://www.songsterr.com/a/wsa/opt/var/Users/x', d: 3, e: null });
    expect(stripped).toBe(2);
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
