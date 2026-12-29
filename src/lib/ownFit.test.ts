import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { knownFit, listenFor, pitchAbove, timesFor, type OwnSheet } from './ownFit';
import { recordingOf } from './madeUp';
import { handWords, shownFor, type CatalogEntry, type Play } from './songs';
import { forgetSong } from './storage';

const kept = new Map<string, string>();
beforeEach(() => {
  kept.clear();
  vi.stubGlobal(
    'localStorage',
    new Proxy({ getItem: (k: string) => kept.get(k) ?? null, setItem: (k: string, v: string) => void kept.set(k, v), removeItem: (k: string) => void kept.delete(k) }, { ownKeys: () => [...kept.keys()], getOwnPropertyDescriptor: () => ({ enumerable: true, configurable: true }) }),
  );
});
afterEach(() => vi.unstubAllGlobals());

const CHORDS = ['Em', 'C', 'G', 'D', 'C', 'D', 'Em'];
const TIMES = [1, 3, 5, 7, 9, 11, 13];
const sheet = (chords = CHORDS): OwnSheet => ({ id: 'a000000000000001', chords });
const play = (o: Partial<Play> = {}, changes: (number | null)[] = TIMES): Play => ({ track: { id: 'paper-boats', duration: 16, source: { title: 'Paper Boats', uploader: 'x', url: 'https://soundcloud.com/x/paper-boats' }, stems: [] }, sync: { tempo: 60, beats: [], changes, quality: {} }, follow: 'synced', why: null, recording: 'ok', ...o });
const signal = new AbortController().signal;
const entry = {} as CatalogEntry;

describe('a chord sheet of the visitor’s own beside the recording', () => {
  it('follows it when it is the one that was lined up: heard once, then remembered', async () => {
    const listen = vi.fn(async () => recordingOf(CHORDS, TIMES, 2));
    expect(knownFit(sheet(), play())).toBeNull();
    const goes = await listenFor(sheet(), play(), signal, listen);
    expect(goes).toEqual({ follows: true, shift: 2 });
    expect(knownFit(sheet(), play())).toEqual(goes);
    // The recording sounds two frets up: a capo the text left out, or one it names.
    expect([pitchAbove(goes, 0), pitchAbove(goes, 2), pitchAbove(goes, 3)]).toEqual([2, 0, -1]);
    const shown = shownFor('chords', { kind: 'own', entry, play: play(), goes });
    expect(shown).toMatchObject({ plays: true, follows: true, beats: true, status: null, pending: false });
    // Lined up anew, or another recording: asked again. Removed: forgotten.
    expect(knownFit(sheet(), play({}, [1, 3, 5, 7, 9, 11, 14]))).toBeNull();
    forgetSong('own-a000000000000001');
    expect(knownFit(sheet(), play())).toBeNull();
  });

  it('doesn’t when it isn’t, however alike: that is remembered too', async () => {
    const wrong = sheet(['Em', 'G', 'C', 'D', 'Em', 'C', 'D']);
    const goes = await listenFor(wrong, play(), signal, async () => recordingOf(CHORDS, TIMES));
    expect(goes.follows).toBe(false);
    expect(knownFit(wrong, play())).toEqual(goes);
    const shown = shownFor('chords', { kind: 'own', entry, play: play(), goes });
    expect(shown).toMatchObject({ plays: true, follows: false, status: 'yours · scroll along by hand' });
  });

  it('isn’t listened for where the count alone says no, or the song’s own sheet doesn’t follow', () => {
    for (const [s, p] of [[sheet(CHORDS.slice(1)), play()], [sheet(), play({ follow: 'none' })], [sheet(), play({ track: null })], [sheet(), play({ sync: null })]] as const) {
      expect(timesFor(s, p)).toBeNull();
      expect(knownFit(s, p)).toEqual({ follows: false, shift: null });
    }
    expect(knownFit(sheet(), null)).toEqual({ follows: false, shift: null });
  });

  it('says it is listening meanwhile, and a recording that can’t be had is asked for again the next time', async () => {
    const shown = shownFor('chords', { kind: 'own', entry, play: play(), goes: null });
    expect(shown).toMatchObject({ plays: true, follows: false, pending: true, status: 'yours · listening for its chords' });
    expect([true, false].map((p) => handWords(shown, p))).toEqual(['yours', 'yours']);
    expect(await listenFor(sheet(), play(), signal, () => Promise.reject(new Error('offline')))).toEqual({ follows: false, shift: null });
    expect(knownFit(sheet(), play())).toBeNull();
  });
});
