/**
 * Verdicts that are pure functions of measurements (so they can be tested without audio):
 * the tab's placement gates, and the recording's final verdict, which may use the chords' and
 * tab's own evidence.
 */
import { check, gate, round, stageStatus, type Gate, type StageReport } from './report';
import type { TabCheck } from './tabcheck';
import { THRESHOLDS } from './thresholds';

/* ---------------- tab ---------------- */

export interface TabMeasures {
  melody: 'instrument' | 'voice';
  quality: Record<string, any>;
  /** Start time of every bar in the recording (s). */
  bars: number[];
  /** The last bar's length in beats, and the aligned seconds per beat. */
  lastBarBeats: number;
  secondsPerBeat: number;
  /** The recording's length (s), or null if unknown. */
  durationSec: number | null;
  /** The transcription's own length from its tempo map (Songsterr), or null. */
  ownLengthSec: number | null;
  /** The recording is another cut than the transcription's own: a different span is expected. */
  otherCut?: boolean;
}

/**
 * The recording is another cut than the transcription's own: its length is further than the
 * recording tolerance from the tab's own tempo-map length (an extra intro, a missing chorus), so a
 * different span is expected. A recording at the tab's own length is the same cut, whichever
 * known version it was matched to.
 */
export function isOtherCut(durationSec: number | null, ownLengthSec: number | null, tol = THRESHOLDS.recording.versionTolerance): boolean {
  if (!durationSec || !ownLengthSec) return false;
  return Math.abs(durationSec / ownLengthSec - 1) > tol;
}

/** The tab stage's alignment gates (the revision check is added by the caller). */
export function tabGates(m: TabMeasures, t = THRESHOLDS.tab): { gates: Gate[]; firstBar: number; end: number; span: number } {
  const q = m.quality;
  const firstBar = m.bars[0];
  const end = m.bars[m.bars.length - 1] + m.lastBarBeats * m.secondsPerBeat;
  const span = end - firstBar;
  const gates: Gate[] = [];
  if (m.melody === 'instrument')
    gates.push(
      check('beat grid locked', q.beatGrid ? `offset ${q.beatGrid.offsetBeats}` : 'no', !!q.beatGrid, 'locked', "An instrument part is placed on the record's beat grid; without it the notes drift."),
      gate('onsetWithin60ms', q.onsetWithin60ms, '>=', t.onsetWithin60ms, 'Notes must start where the instrument stem has an attack.'),
    );
  else gates.push(gate('sungPitchMatch', q.sungPitchMatch, '>=', t.sungPitchMatch, 'A sung melody must match the pitch being sung.'));
  const dur = m.durationSec;
  gates.push(
    check(
      'tab inside the recording',
      dur === null ? null : `${round(firstBar, 1)}–${round(end, 1)} of ${round(dur, 1)} s`,
      dur === null ? null : firstBar >= -t.endSlackSec && end <= dur + t.endSlackSec,
      `first bar ≥ −${t.endSlackSec} s, last ends ≤ length + ${t.endSlackSec} s`,
      'A tab that runs off either end of the recording is placed wrong.',
    ),
  );
  if (m.ownLengthSec && Number.isFinite(m.ownLengthSec)) {
    const g = gate("span vs tab's own length", Math.abs(span / m.ownLengthSec - 1), '<=', t.lengthTolerance, "A full transcription's tempo map is the record's: the aligned tab should last about as long.", 'soft');
    // Another cut of the song (an extra intro, a cut chorus): a different span is no sign of a wrong placement.
    gates.push(m.otherCut && g.ok === false ? { ...g, caveat: 'cut' as const, why: `${g.why} This recording is another cut than the transcription's, so a different span is expected; "tab inside the recording" decides.` } : g);
  }
  return { gates, firstBar, end, span };
}

/* ---------------- recording ---------------- */

/** ok-other-cut: matches only a secondary known version (a shorter or other edit), never plain ok. */
export type RecordingVerdict = 'ok' | 'ok-unlisted-cut' | 'ok-other-cut' | 'unverified' | 'fail';

/** Every hard gate of a stage measured and passed (soft ones may warn). */
export const contentPasses = (s: StageReport | undefined) => !!s && s.status !== 'skipped' && s.gates.length > 0 && s.gates.every((g) => g.severity === 'soft' || g.ok === true);

/**
 * The recording's final verdict, once the chords and tab have been measured on it.
 * - ok: within the tolerance of a known version, and in tune.
 * - ok-unlisted-cut: matches no known version, but in tune, within `unlistedCutMax` of the nearest
 *   version, AND the content agrees (chords pass every hard gate at the declared shift, or the tab
 *   does). Without content evidence it stays a fail.
 * - unverified: no (or only one source's) known version to check against.
 * - fail: anything else.
 * - A recording the requester supplied is never 'fail': failing it would throw away their explicit
 *   choice. Its failed gates stay in the report (caveat 'requester') and it is 'unverified'.
 * Rewrites the recording stage's length gate, status, verdict and message in place.
 */
export function finalizeRecording(rec: StageReport, chords: StageReport | undefined, tab: StageReport | undefined, t = THRESHOLDS.recording, requester = false): RecordingVerdict {
  if (rec.status === 'skipped') return 'fail';
  const m = rec.measurements as { matchedVersion?: unknown; nearestVersion?: { off: number } | null };
  const length = rec.gates.find((g) => g.name === 'matches a known version');
  const tuning = rec.gates.find((g) => g.name.startsWith('tuning offset'));
  let verdict: RecordingVerdict;
  // Content may clear a length mismatch only on an upload whose identity something else vouches
  // for (the artist's or a label's own, or the requester's): a faithful cover makes every content
  // gate pass, so a third-party upload that matches no known length is never an unlisted cut.
  const provenance = rec.measurements.provenance as string | undefined;
  const vouched = provenance === 'artist' || provenance === 'label' || provenance === 'requester';
  const couldBeCut = rec.status === 'fail' && length && length.ok === false && tuning?.ok === true && rec.gates.filter((g) => g.ok === false && g.severity === 'hard').length === 1 && m.nearestVersion && Math.abs(m.nearestVersion.off) <= t.unlistedCutMax;
  if (couldBeCut && !vouched) {
    rec.measurements.clearedBy = [];
    rec.measurements.unlistedCutRefused = 'a third-party upload that matches no known length is not taken as an unlisted cut, however well its content passes';
  } else if (couldBeCut && length && m.nearestVersion) {
    const evidence = [contentPasses(chords) ? 'chords pass every gate at the declared shift' : '', contentPasses(tab) ? 'tab passes every gate' : ''].filter(Boolean);
    if (evidence.length) {
      length.severity = 'soft';
      length.value = `${length.value}: unlisted cut, cleared by ${evidence.join(' and ')}`;
      rec.status = stageStatus(rec.gates);
      rec.measurements.clearedBy = evidence;
      rec.message = `This recording is a cut no source lists (${round(m.nearestVersion.off * 100, 1)}% from the nearest), but it is in tune and ${evidence.join(' and ')}, so it is taken as the song.`;
    } else rec.measurements.clearedBy = [];
  }
  if (rec.status === 'fail' && requester) {
    const bad = rec.gates.filter((g) => g.ok === false && g.severity === 'hard');
    for (const g of bad) Object.assign(g, { severity: 'soft', caveat: 'requester' });
    rec.status = stageStatus(rec.gates);
    rec.measurements.unverifiedBecause = bad.map((g) => `${g.name}: ${g.value}`);
    // Its length matches no version AND the chord sheet's key doesn't fit it: most likely another song.
    const keyFails = !!chords?.gates.some((g) => g.name.startsWith('scan best') && g.ok === false);
    const lengthFails = bad.some((g) => g.name === 'matches a known version');
    rec.measurements.looksLikeAnotherSong = lengthFails && keyFails;
    rec.message =
      lengthFails && keyFails
        ? `This is the recording the requester supplied, and it looks like a different song than the chord sheet and tab: its length matches no version of the song and the sheet's key doesn't fit it. Check the link or file. It is used as asked, labelled unverified, and nothing is lined up on it.`
        : `This is the recording the requester supplied. It is used as asked, but it doesn't pass ${bad.map((g) => g.name).join(', ')} (${bad.map((g) => g.value).join('; ')}), so it is labelled unverified.`;
    verdict = 'unverified';
  } else if (rec.status === 'fail') verdict = 'fail';
  else if (rec.measurements.clearedBy && (rec.measurements.clearedBy as string[]).length) verdict = 'ok-unlisted-cut';
  else if (length && length.caveat === 'edit') verdict = 'ok-other-cut';
  else if (length && length.ok === null) verdict = 'unverified';
  else verdict = 'ok';
  rec.measurements.verdict = verdict;
  return verdict;
}

/* ---------------- the synced-approx tier ---------------- */

const percentile = (xs: number[], p: number) => {
  const s = [...xs].sort((a, b) => a - b);
  if (!s.length) return null;
  const i = (p / 100) * (s.length - 1);
  const lo = Math.floor(i);
  return s[lo] + (s[Math.min(lo + 1, s.length - 1)] - s[lo]) * (i - lo);
};

/** Kick and snare share at the placement over the better of the same placement ×0.98 / ×1.02. */
export function kickTempo(c: TabCheck): number | null {
  const ks = c.kickSnare;
  if (!ks || !(ks.kicks + ks.snares) || !ks.scaled) return null;
  const both = (x?: { kick: number | null; snare: number | null }) => (x && x.kick != null && x.snare != null ? (x.kick * ks.kicks + x.snare * ks.snares) / (ks.kicks + ks.snares) : null);
  const t = both(ks.byShift['0']);
  const s = Math.max(both(ks.scaled['x0.98']) ?? 0, both(ks.scaled['x1.02']) ?? 0);
  return t === null || s <= 0 ? null : Math.round((t / s) * 1000) / 1000;
}

/** All-onsets drum share over the time-scaled placements (informational: blind on dense kits). */
export function drumRatio(c: TabCheck): number | null {
  const w = c.drums?.within60ms;
  return w && w.true != null && w['x0.98'] != null && w['x1.02'] != null && Math.max(w['x0.98'], w['x1.02']) > 0 ? Math.round((w.true / Math.max(w['x0.98'], w['x1.02'])) * 1000) / 1000 : null;
}

/**
 * The independent placement checks a blind onset gate can be replaced by (THRESHOLDS.tab.approx):
 * the drum part confirms tempo and grid, the pitched notes the offset, kick and snare the beat.
 * Each gate is hard: all must pass for the tier. A song without a drum part, or without kick and
 * snare notes, can't be checked (ok null: no tier).
 */
export function approxTabGates(c: TabCheck, t = THRESHOLDS.tab.approx): Gate[] {
  const gates: Gate[] = [];
  const tempo = kickTempo(c);
  gates.push(gate('kick/snare confirm the tempo (vs ×0.98, ×1.02)', tempo, '>=', t.kickTempoMin, "The drum part's kick and snare notes, placed on the same bars, must hit the drums stem's low- and mid-band onsets far better than the same placement a little faster or slower (a share of their own hits: it doesn't depend on how dense the whole kit is)."));
  const sc = c.pitch?.score ?? {};
  const others = Object.entries(sc).filter(([k, v]) => k !== '0' && v != null).map(([, v]) => v as number);
  const margin = sc['0'] != null && others.length ? sc['0'] - Math.max(...others) : null;
  const p = percentile(c.pitch?.nullMargins ?? [], t.pitchNullPercentile);
  gates.push(
    check(
      'pitch: placement beats every feasible shift, above its null',
      margin === null || p === null ? null : `margin ${round(margin, 4)} vs null p${t.pitchNullPercentile} ${round(p, 4)} (${others.length} shifts)`,
      margin === null || p === null ? null : margin > 0 && margin > p,
      `> 0 and > p${t.pitchNullPercentile} of ${t.pitchNullShuffles} bar-shuffles`,
      "The tab's notes must fit the harmonic stems best exactly where it is placed, among every offset that keeps it inside the recording, by more than chance (the same tab with its bars shuffled).",
    ),
  );
  const ks = c.kickSnare?.byShift;
  const z = ks && ks['-1']?.z !== undefined && ks['+1']?.z !== undefined ? Math.min(ks['-1'].z!, ks['+1'].z!) : null;
  gates.push(
    gate(
      'kick/snare prefer the placement over ±1 beat (McNemar z)',
      c.kickSnare && (c.kickSnare.kicks || c.kickSnare.snares) ? z : null,
      '>=',
      t.kickSnareZMin,
      'Kick notes on the low-band onsets and snare notes on the mid-band ones must fit the placement significantly better than one beat earlier or later (a one-beat error swaps downbeat and backbeat).',
    ),
  );
  return gates;
}
