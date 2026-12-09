import { describe, expect, it } from 'vitest';
import { judgeLyricAlignment } from './lyricsAlign';

describe('judgeLyricAlignment', () => {
  it('marks tightly aligned studio vocals as matched', () => {
    const r = judgeLyricAlignment({
      durationSec: 278,
      vocalDuty: 0.42,
      offsetSec: 0,
      scale: 1,
      overlap: 0.86,
      precision: 0.79,
      f1: 0.82,
      lift: 0.44,
      zeroOverlap: 0.86,
    });
    expect(r.status).toBe('matched');
    expect(r.offsetSec).toBe(0);
    expect(r.scale).toBe(1);
  });

  it('reconciles a slower acoustic cover with a longer intro as cover-aligned', () => {
    const r = judgeLyricAlignment({
      durationSec: 302,
      vocalDuty: 0.4,
      offsetSec: 2.4,
      scale: 1.08,
      overlap: 0.78,
      precision: 0.72,
      f1: 0.75,
      lift: 0.38,
      zeroOverlap: 0.35,
    });
    expect(r.status).toBe('cover-aligned');
    expect(r.offsetSec).toBe(2.4);
    expect(r.scale).toBe(1.08);
    expect(r.note).toMatch(/tempo/);
    expect(r.note).toMatch(/\+2\.4 s/);
  });

  it('detects instrumental / karaoke recordings', () => {
    const r = judgeLyricAlignment({
      durationSec: 240,
      vocalDuty: 0.02,
      offsetSec: 0,
      scale: 1,
      overlap: 0.03,
      precision: 0.2,
      f1: 0.05,
      lift: 0.01,
      zeroOverlap: 0.03,
    });
    expect(r.status).toBe('instrumental');
  });

  it('flags mismatched vocals when singing does not follow the lyric rhythm', () => {
    const r = judgeLyricAlignment({
      durationSec: 240,
      vocalDuty: 0.45,
      offsetSec: 1.2,
      scale: 1,
      overlap: 0.38,
      precision: 0.35,
      f1: 0.36,
      lift: -0.07,
      zeroOverlap: 0.34,
    });
    expect(r.status).toBe('mismatched');
    expect(r.offsetSec).toBe(0);
  });
});
