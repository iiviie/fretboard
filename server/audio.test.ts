import { existsSync, mkdirSync, mkdtempSync, rmSync, utimesSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { isTrackId } from '../src/lib/stems';
import { isPageUrl } from '../src/lib/track';
import { pageUrl, parseRange, pruneMixes, roundGains, slug, sweepStale, trackIdFor } from './audio';

describe('parseRange', () => {
  const size = 1000;
  it('serves normal, open-ended and suffix ranges', () => {
    expect(parseRange('bytes=0-99', size)).toEqual({ start: 0, end: 99 });
    expect(parseRange('bytes=900-', size)).toEqual({ start: 900, end: 999 });
    expect(parseRange('bytes=990-5000', size)).toEqual({ start: 990, end: 999 });
    expect(parseRange('bytes=-100', size)).toEqual({ start: 900, end: 999 });
    expect(parseRange('bytes=-5000', size)).toEqual({ start: 0, end: 999 });
    expect(parseRange('Bytes=0-99', size)).toEqual({ start: 0, end: 99 });
    expect(parseRange('BYTES=-10', size)).toEqual({ start: 990, end: 999 });
  });
  it('refuses what cannot be satisfied', () => {
    expect(parseRange('bytes=1000-', size)).toBe('unsatisfiable');
    expect(parseRange('bytes=999999999-', size)).toBe('unsatisfiable');
    expect(parseRange('bytes=50-10', size)).toBe('unsatisfiable');
    expect(parseRange('bytes=-0', size)).toBe('unsatisfiable');
    expect(parseRange('bytes=0-', 0)).toBe('unsatisfiable');
  });
  it('ignores missing, malformed and multi-range headers (whole file)', () => {
    expect(parseRange(undefined, size)).toBe(null);
    expect(parseRange('bytes=-', size)).toBe(null);
    expect(parseRange('items=0-1', size)).toBe(null);
    expect(parseRange('bytes=0-1,5-6', size)).toBe(null);
  });
});

describe('track ids', () => {
  it('keep the slug for Latin names (cached ids stay the same)', () => {
    expect(trackIdFor('Chris Isaak', 'Wicked Game')).toBe('chris-isaak-wicked-game');
    expect(trackIdFor('Mitski', 'First Love / Late Spring')).toBe('mitski-first-love-late-spring');
    expect(slug('Sigur Rós', 'Hoppípolla')).toBe('sigur-ros-hoppipolla');
    // The tracks cached in .cache/audio, by the names stored with them.
    expect(trackIdFor('John Newton (trad.)', 'Amazing Grace')).toBe('john-newton-trad-amazing-grace');
    expect(trackIdFor('Mitski', 'First Love   Late Spring')).toBe('mitski-first-love-late-spring');
    expect(trackIdFor('Sigur Rós', 'Hoppípolla')).toBe('sigur-ros-hoppipolla');
    expect(trackIdFor('Beyoncé', 'Halo')).toBe('beyonce-halo');
    expect(trackIdFor('Røyksopp', 'Eple')).toBe(slug('Røyksopp', 'Eple')); // Latin script: slug as before
  });
  it('hash any name the slug would lose characters from', () => {
    const a = trackIdFor('Artist', '愛 Love');
    const b = trackIdFor('Artist', '恋 Love');
    expect(a).toMatch(/^t-[0-9a-f]{12}$/);
    expect(b).toMatch(/^t-[0-9a-f]{12}$/);
    expect(a).not.toBe(b);
    expect(trackIdFor('Кино Band', 'Song')).toMatch(/^t-/);
  });
  it('hash names with nothing Latin to a stable, valid, distinct id', () => {
    // A non-Latin artist with a Latin title must not become just "first-love".
    expect(trackIdFor('宇多田ヒカル', 'First Love')).toMatch(/^t-[0-9a-f]{12}$/);
    expect(trackIdFor('宇多田ヒカル', 'First Love')).not.toBe(trackIdFor('Кино', 'First Love'));
    const jp = trackIdFor('宇多田ヒカル', '初恋');
    expect(jp).toMatch(/^t-[0-9a-f]{12}$/);
    expect(isTrackId(jp)).toBe(true);
    expect(trackIdFor('宇多田ヒカル', '初恋')).toBe(jp);
    expect(trackIdFor('宇多田ヒカル', ' 初恋 ')).toBe(jp); // spacing and punctuation don't matter
    expect(trackIdFor('宇多田ヒカル!', '初恋')).toBe(jp);
    expect(trackIdFor('Кино', 'Группа крови')).not.toBe(jp);
    expect(trackIdFor('', '')).toMatch(/^t-/);
  });
});

describe('recording page links', () => {
  it('prefer the page a person can open over the API address', () => {
    // What yt-dlp prints for the chosen entry, then the search result's own fields.
    expect(pageUrl('https://soundcloud.com/someone/a-song\n', undefined, 'https://api.soundcloud.com/tracks/123')).toBe('https://soundcloud.com/someone/a-song');
    expect(pageUrl('', 'https://soundcloud.com/someone/b', 'https://api.soundcloud.com/tracks/1')).toBe('https://soundcloud.com/someone/b');
    expect(pageUrl('WARNING: something\nhttps://soundcloud.com/x/y')).toBe('https://soundcloud.com/x/y');
  });
  it('keep the API address when nothing better is known (the app then hides the link)', () => {
    expect(pageUrl('', undefined, 'https://api.soundcloud.com/tracks/123')).toBe('https://api.soundcloud.com/tracks/123');
    expect(pageUrl(undefined, null)).toBe('');
    expect(isPageUrl('https://api.soundcloud.com/tracks/123')).toBe(false);
    expect(isPageUrl('https://soundcloud.com/a/b')).toBe(true);
    expect(isPageUrl('javascript:alert(1)')).toBe(false);
    expect(isPageUrl('')).toBe(false);
    expect(isPageUrl(undefined)).toBe(false);
  });
});

describe('roundGains', () => {
  it('rounds to the 3 decimals the cache key is written with', () => {
    expect(roundGains({ vocals: 1 / 3, drums: 0.12349, bass: 0.1235, guitar: 0, other: 1 })).toEqual({ vocals: 0.333, drums: 0.123, bass: 0.124, guitar: 0, other: 1 });
  });
});

describe('cache housekeeping never throws', () => {
  it('sweeps old partial files and ignores stray files and missing dirs', () => {
    const root = mkdtempSync(join(tmpdir(), 'cache-'));
    const d = (...p: string[]) => join(root, ...p);
    const file = (p: string, ageH = 0) => {
      writeFileSync(p, '');
      const t = (Date.now() - ageH * 3600_000) / 1000;
      utimesSync(p, t, t);
    };
    for (const x of ['tmp', 'mix/song', 'stems/song']) mkdirSync(d(x), { recursive: true });
    file(d('mix', '.DS_Store'), 5); // a plain file where track folders are expected
    file(d('stems', '.DS_Store'), 5);
    file(d('mix', 'song', 'v2-a.part.m4a'), 2);
    file(d('mix', 'song', 'v2-b.part.m4a'), 0); // still being written
    file(d('mix', 'song', 'v2-c.m4a'), 5);
    file(d('stems', 'song', 'multi.part.webm'), 2);
    file(d('tmp', 'x.wav'), 2);
    expect(() => sweepStale({ tmp: d('tmp'), mix: d('mix'), stems: d('stems') })).not.toThrow();
    expect(existsSync(d('mix', 'song', 'v2-a.part.m4a'))).toBe(false);
    expect(existsSync(d('stems', 'song', 'multi.part.webm'))).toBe(false);
    expect(existsSync(d('tmp', 'x.wav'))).toBe(false);
    expect(existsSync(d('mix', 'song', 'v2-b.part.m4a'))).toBe(true);
    expect(existsSync(d('mix', 'song', 'v2-c.m4a'))).toBe(true);
    expect(existsSync(d('mix', '.DS_Store'))).toBe(true);
    expect(() => sweepStale({ tmp: d('nope'), mix: d('mix', '.DS_Store'), stems: d('nope2') })).not.toThrow();
    expect(() => pruneMixes(d('missing'))).not.toThrow();
    expect(() => pruneMixes(d('mix', '.DS_Store'))).not.toThrow();
    rmSync(root, { recursive: true });
  });
});
