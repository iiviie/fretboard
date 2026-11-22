import { beforeAll, describe, expect, it } from 'vitest';

// A localStorage for node: what the settings are persisted in.
beforeAll(() => {
  const m = new Map<string, string>();
  (globalThis as { localStorage?: unknown }).localStorage = {
    getItem: (k: string) => m.get(k) ?? null,
    setItem: (k: string, v: string) => void m.set(k, v),
    removeItem: (k: string) => void m.delete(k),
  };
});

describe('count-in', () => {
  it('is off by default on both pages', async () => {
    const { DEFAULT_PREFS } = await import('./pagePrefs');
    const { SCORE_DEFAULTS } = await import('./pagePrefs');
    expect(DEFAULT_PREFS.countIn).toBe(false);
    expect(SCORE_DEFAULTS.countIn).toBe(false);
  });
  it('is kept per song once switched on, and settings saved before it existed read as off', async () => {
    const { songPrefs, saveSongPrefs } = await import('./storage');
    const { DEFAULT_PREFS } = await import('./pagePrefs');
    saveSongPrefs('some-song', { ...DEFAULT_PREFS, countIn: true });
    expect(songPrefs('some-song', DEFAULT_PREFS).countIn).toBe(true);
    saveSongPrefs('older-song', { transpose: 2 });
    expect(songPrefs('older-song', DEFAULT_PREFS)).toMatchObject({ countIn: false, transpose: 2 });
  });
});
