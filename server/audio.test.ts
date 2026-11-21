import { describe, expect, it } from 'vitest';
import { isTrackId } from '../src/lib/stems';
import { parseRange, roundGains, slug, trackIdFor } from './audio';

describe('parseRange', () => {
  const size = 1000;
  it('serves normal, open-ended and suffix ranges', () => {
    expect(parseRange('bytes=0-99', size)).toEqual({ start: 0, end: 99 });
    expect(parseRange('bytes=900-', size)).toEqual({ start: 900, end: 999 });
    expect(parseRange('bytes=990-5000', size)).toEqual({ start: 990, end: 999 });
    expect(parseRange('bytes=-100', size)).toEqual({ start: 900, end: 999 });
    expect(parseRange('bytes=-5000', size)).toEqual({ start: 0, end: 999 });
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

describe('roundGains', () => {
  it('rounds to the 3 decimals the cache key is written with', () => {
    expect(roundGains({ vocals: 1 / 3, drums: 0.12349, bass: 0.1235, guitar: 0, other: 1 })).toEqual({ vocals: 0.333, drums: 0.123, bass: 0.124, guitar: 0, other: 1 });
  });
});
