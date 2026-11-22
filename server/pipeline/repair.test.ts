import { describe, expect, it } from 'vitest';
import { noGateWorse, otherVersions, shiftDecision } from './repair';
import { banded, check, gate } from './report';

describe('sounding shift repair', () => {
  it("keeps the sheet's shift when the scan agrees or only narrowly disagrees", () => {
    expect(shiftDecision(3, { bestShift: 3, margin: 0.1 })).toMatchObject({ shift: 3, source: 'sheet' });
    expect(shiftDecision(-1, { bestShift: 11, margin: 0.1 })).toMatchObject({ shift: -1, source: 'sheet' });
    expect(shiftDecision(0, { bestShift: 1, margin: 0.049 })).toMatchObject({ shift: 0, source: 'sheet' });
  });
  it("takes the scan's shift when it wins clearly, and says the sheet disagrees", () => {
    const d = shiftDecision(4, { bestShift: 11, margin: 0.08 });
    expect(d).toMatchObject({ shift: -1, source: 'scan' });
    expect(d.why).toMatch(/capo \/ tuning note disagrees/);
    expect(shiftDecision(0, { bestShift: 2, margin: 0.05 }).shift).toBe(2);
  });
});

describe('keeping a repair', () => {
  const before = [gate('fit − evenlySpread', 0.14, '>=', 0.12, ''), banded('scan margin', 0.04, true, 0.03, 0.02, ''), check('tempo vs reference', '2/3', false, '', '', 'soft')];
  it('keeps a change that makes nothing worse', () => {
    const after = [gate('fit − evenlySpread', 0.13, '>=', 0.12, ''), banded('scan margin', 0.05, true, 0.03, 0.02, ''), check('tempo vs reference', '1', true, '', '')];
    expect(noGateWorse(before, after)).toEqual({ ok: true, worse: [] });
  });
  it('drops a change that turns a passing gate into a warning or a failure', () => {
    const after = [gate('fit − evenlySpread', 0.1, '>=', 0.12, ''), banded('scan margin', 0.025, true, 0.03, 0.02, ''), check('tempo vs reference', '1', true, '', '')];
    const r = noGateWorse(before, after);
    expect(r.ok).toBe(false);
    expect(r.worse).toHaveLength(2);
    expect(noGateWorse(before, after, ['fit − evenlySpread', 'scan margin']).ok).toBe(true);
  });
});

describe('other versions of a sheet', () => {
  const v = (url: string, type: string, rating: number, votes: number, version = 1) => ({ url, type, rating, votes, version });
  it('tries chords versions only, best rated × voted first, at most two, never the current one', () => {
    const list = [v('a', 'Chords', 4.8, 900), v('b', 'Chords', 4.9, 30, 2), v('c', 'Tabs', 5, 500), v('d', 'Chords', 4.5, 300, 3), v('e', 'Chords', 3, 2, 4)];
    expect(otherVersions(list, 'a').map((x) => x.url)).toEqual(['d', 'b']);
    expect(otherVersions(list, 'd', 5).map((x) => x.url)).toEqual(['a', 'b', 'e']);
  });
});

describe('tab tempo scale', () => {
  it('keeps the passing scale with the best match, the scale nearest 1 on a tie', async () => {
    const { chooseTempoScale } = await import('./repair');
    expect(chooseTempoScale([{ scale: 2 / 3, usable: false, match: 0.9 }, { scale: 3 / 2, usable: true, match: 0.72 }, { scale: 2, usable: true, match: 0.8 }])).toBe(2);
    expect(chooseTempoScale([{ scale: 1 / 2, usable: true, match: 0.75 }, { scale: 2 / 3, usable: true, match: 0.75 }])).toBe(2 / 3);
    expect(chooseTempoScale([{ scale: 2, usable: false, match: 0.9 }])).toBeNull();
  });
});

describe('two sheets sounding in the same key', () => {
  it('compares chords moved by each one\'s own shift, not shift numbers', async () => {
    const { keyAgreement, soundingProfile } = await import('./sheetKey');
    // Made-up progression in G shapes (G C D Em) with capo 1, and the same in Ab shapes, no capo.
    const g = [{ pcs: [7, 11, 2], bass: 7 }, { pcs: [0, 4, 7], bass: 0 }, { pcs: [2, 6, 9], bass: 2 }, { pcs: [4, 7, 11], bass: 4 }];
    const ab = g.map((c) => ({ pcs: c.pcs.map((p) => (p + 1) % 12), bass: (c.bass + 1) % 12 }));
    expect(keyAgreement(soundingProfile(g, 1), soundingProfile(ab, 0))).toMatchObject({ offset: 0 });
    expect(keyAgreement(soundingProfile(g, 1), soundingProfile(ab, 0)).margin).toBeGreaterThan(0.05);
    // Same shift number, different shapes: not the same key.
    expect(keyAgreement(soundingProfile(g, 0), soundingProfile(ab, 0)).offset).toBe(-1);
  });
});
