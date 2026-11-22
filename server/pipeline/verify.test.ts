import { describe, expect, it } from 'vitest';
import { check, gate, overallOf, stageStatus, type Report, type StageReport } from './report';
import { close, compareReports, compareTimes } from './verify';

const st = (gates: StageReport['gates'], m: Record<string, unknown> = {}): StageReport => ({ status: stageStatus(gates), measurements: m, gates, message: '', seconds: 1 });
const report = (o: { fit?: number; times?: (number | null)[]; sha?: string; sheet?: boolean } = {}): Report => {
  const stages = {
    reference: st([]),
    recording: st([{ ...check('same file as recipe', o.sha ?? 'aaaaaaaaaaaa', (o.sha ?? 'aaaaaaaaaaaa') === 'aaaaaaaaaaaa', 'sha256 aaaaaaaaaaaa…', '', 'soft'), caveat: 'drift' as const }, gate('tuning offset |semitones|', 0.04, '<', 0.12, '')]),
    chords: st([{ ...check('sheet unchanged', 'bbbb', o.sheet ?? true, 'sha256 bbbb…', '', 'soft'), caveat: 'drift' as const }, gate('fit − evenlySpread', o.fit ?? 0.3, '>=', 0.12, ''), check('tempo vs reference', '112.4/112 ≈ 1', true, '', '')], { changeTimes: o.times ?? [1, 2.5, null, 4] }),
    tab: st([]),
    stems: st([gate('residual of the sum (dB)', -20.1, '<=', -15, '')]),
  };
  return { pipeline: 2, id: 'x', artist: 'a', title: 't', builtAt: '', recipeHash: 'h', stages, overall: overallOf(stages), tools: { recipe: {}, actual: {}, mismatches: [], nondeterminism: [] } };
};

describe('verify', () => {
  it('finds nothing when a rebuild matches within tolerance', () => {
    expect(compareReports(report(), report({ fit: 0.303, times: [1.004, 2.5, null, 3.995] }))).toEqual([]);
  });
  it('names changed numbers, verdicts and times', () => {
    const d = compareReports(report(), report({ fit: 0.1, times: [1, 2.6, null, 4] }));
    expect(d.map((x) => x.kind).sort()).toEqual(['gate', 'gate', 'status', 'time', 'verdict']);
    expect(d.find((x) => x.kind === 'time')?.what).toMatch(/1 of 4 differ by more than 10 ms \(worst 100 ms\)/);
  });
  it('says plainly when an upstream source changed', () => {
    const d = compareReports(report(), report({ sha: 'cccccccccccc', sheet: false }));
    expect(d.filter((x) => x.kind === 'upstream').map((x) => x.what)).toEqual([
      expect.stringMatching(/recording downloaded again is another file.*re-encoded/),
      expect.stringMatching(/sheet was edited/),
    ]);
  });
  it('compares numbers by their kind', () => {
    expect(close(0.30, 0.304, 0.005)).toBe(true);
    expect(close(0.30, 0.31, 0.005)).toBe(false);
    expect(close(112.4, 112.9, 0.005)).toBe(true);
    expect(close(12801632, 12801633, 0.005)).toBe(false);
    expect(compareTimes('t', [1, null], [1, 2])[0].what).toMatch(/skipped in one build only/);
    expect(compareTimes('t', [1], [1, 2])[0].what).toMatch(/1 vs 2/);
  });
  it('names a recording that cannot be fetched again, instead of listing every consequence', () => {
    const fresh = report();
    fresh.stages.recording = st([check('ran', 'The pinned recording https://x can\'t be downloaded any more (HTTP Error 404)', false, 'no error', '')]);
    const d = compareReports(report(), fresh);
    expect(d[0]).toMatchObject({ kind: 'upstream', what: expect.stringMatching(/could not be fetched again.*404/) });
    expect(d).toHaveLength(2);
  });
  it('treats the same stage failure in both builds as the same result', () => {
    const failing = () => {
      const r = report();
      r.stages.tab = st([check('ran', 'AlignError: no tempo fits', false, 'no error', '')]);
      return r;
    };
    expect(compareReports(failing(), failing())).toEqual([]);
  });
  it('says whether a difference comes from different stems or from the aligner on identical stems', () => {
    const a = report();
    const b = report({ times: [1, 2.6, null, 4] });
    a.stages.stems.measurements.stemSha256 = { 'htdemucs/other.mp3': 'x' };
    b.stages.stems.measurements.stemSha256 = { 'htdemucs/other.mp3': 'x' };
    expect(compareReports(a, b).find((d) => d.kind === 'time')?.what).toMatch(/on identical stems: the aligner itself differs/);
    // harmonic.flac (made from the stems later) present in one report only is no difference.
    a.stages.stems.measurements.stemSha256 = { 'htdemucs/other.mp3': 'x', 'htdemucs_6s/harmonic.flac': 'h' };
    expect(compareReports(a, b).some((d) => d.kind === 'stems')).toBe(false);
    b.stages.stems.measurements.stemSha256 = { 'htdemucs/other.mp3': 'y' };
    const d = compareReports(a, b);
    expect(d[0]).toMatchObject({ kind: 'stems', what: expect.stringMatching(/htdemucs\/other.mp3/) });
  });
});

describe('what a verify found', () => {
  it("tells stems that aren't bit-identical from a changed result", async () => {
    const { verifyResult } = await import('./verify');
    expect(verifyResult([])).toBe('same');
    expect(verifyResult([{ kind: 'upstream', what: 're-encoded' }, { kind: 'tools', what: 'x' }])).toBe('same');
    expect(verifyResult([{ kind: 'stems', what: 'the stems differ' }])).toBe('same-stems');
    expect(verifyResult([{ kind: 'stems', what: 'the stems differ' }, { kind: 'time', what: 'tab bar times: 1 of 29 differ by more than 10 ms' }])).toBe('differs');
    expect(verifyResult([{ kind: 'gate', what: 'chords.fit: 0.2 → 0.1' }])).toBe('differs');
  });
});
