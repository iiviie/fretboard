import { describe, expect, it } from 'vitest';
import { approxTabGates } from './judge';
import { check, gate, overallOf, skipped, stageStatus, type StageReport } from './report';
import { beatTimes, shiftsFor } from './tabcheck';
import type { TabCheck } from './tabcheck';

// Made-up measurements only.
const checks = (o: { ratio?: [number, number, number]; kickScaled?: number; score0?: number; others?: number[]; nulls?: number[]; z?: [number, number]; noKicks?: boolean } = {}): TabCheck => ({
  drums: { notes: 100, onsets: 90, within60ms: { true: o.ratio?.[0] ?? 0.7, 'x0.98': o.ratio?.[1] ?? 0.35, 'x1.02': o.ratio?.[2] ?? 0.36 }, within30ms: {} },
  pitch: {
    beats: 50,
    score: { '0': o.score0 ?? 0.8, ...Object.fromEntries((o.others ?? [0.75, 0.7]).map((v, i) => [`+${i + 1}`, v])) },
    selfSimilarity: {},
    nullMargins: o.nulls ?? Array.from({ length: 300 }, (_, i) => (i / 300) * 0.02),
  },
  kickSnare: o.noKicks ? { kicks: 0, snares: 0, lowOnsets: 0, midOnsets: 0, byShift: {} } : { kicks: 50, snares: 40, lowOnsets: 80, midOnsets: 70, byShift: { '0': { kick: 0.9, snare: 0.9, both: 0.9 }, '-1': { kick: 0.6, snare: 0.6, both: 0.6, z: o.z?.[0] ?? 6 }, '+1': { kick: 0.6, snare: 0.6, both: 0.6, z: o.z?.[1] ?? 7 } }, scaled: { 'x0.98': { kick: o.kickScaled ?? 0.4, snare: o.kickScaled ?? 0.4 }, 'x1.02': { kick: 0.35, snare: 0.35 } } },
});

describe('the synced-approx tier', () => {
  it('passes only when the drums, the pitch offset and kick/snare all confirm the placement', () => {
    expect(approxTabGates(checks()).map((g) => g.ok)).toEqual([true, true, true]);
    // The tempo check is kick/snare over the time-scaled placements; the all-onsets drum ratio
    // (blind on dense kits) no longer decides.
    expect(approxTabGates(checks({ ratio: [0.4, 0.38, 0.39] }))[0].ok).toBe(true);
    expect(approxTabGates(checks({ kickScaled: 0.8 }))[0].ok).toBe(false);
    // Another shift fits better, or the margin is within chance.
    expect(approxTabGates(checks({ others: [0.82] }))[1].ok).toBe(false);
    expect(approxTabGates(checks({ score0: 0.76, others: [0.75] }))[1].ok).toBe(false);
    // One side of ±1 beat not significant.
    expect(approxTabGates(checks({ z: [2.3, 8] }))[2].ok).toBe(false);
    // No kick or snare notes: can't be checked, no tier.
    expect(approxTabGates(checks({ noKicks: true }))[2].ok).toBeNull();
  });
  it('says "synced-approx" when the only failed gate is the blind onset gate, confirmed', () => {
    const st = (gates: StageReport['gates']): StageReport => ({ status: stageStatus(gates), measurements: {}, gates, message: '', seconds: 0 });
    const tab = st([{ ...gate('onsetWithin60ms', 0.02, '>=', 0.7, '', 'soft'), caveat: 'approx' }, check('beat grid locked', 'offset 1', true, '', ''), ...approxTabGates(checks())]);
    const o = overallOf({ reference: st([]), recording: st([check('x', 1, true, '', '')]), chords: skipped('x'), tab, stems: skipped('x') });
    expect(o.tab).toBe('synced-approx');
  });
  it('places every notated beat from the bar times', () => {
    expect(beatTimes([{ start: 0, beats: 4 }, { start: 4, beats: 4 }], [10, 12], 0.5)).toEqual([10, 10.5, 11, 11.5, 12, 12.5, 13, 13.5, 14]);
    expect(shiftsFor(4)).toEqual([-8, -4, -2, -1, 1, 2, 4, 8]);
  });
});
