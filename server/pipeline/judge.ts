/**
 * Verdicts that are pure functions of measurements (so they can be tested without audio):
 * the tab's placement gates, and the recording's final verdict, which may use the chords' and
 * tab's own evidence.
 */
import { check, gate, round, stageStatus, type Gate, type StageReport } from './report';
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

export type RecordingVerdict = 'ok' | 'ok-unlisted-cut' | 'unverified' | 'fail';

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
  if (rec.status === 'fail' && length && length.ok === false && tuning?.ok === true && rec.gates.filter((g) => g.ok === false && g.severity === 'hard').length === 1 && m.nearestVersion && Math.abs(m.nearestVersion.off) <= t.unlistedCutMax) {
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
    rec.message = `This is the recording the requester supplied. It is used as asked, but it doesn't pass ${bad.map((g) => g.name).join(', ')} (${bad.map((g) => g.value).join('; ')}), so it is labelled unverified.`;
    verdict = 'unverified';
  } else if (rec.status === 'fail') verdict = 'fail';
  else if (rec.measurements.clearedBy && (rec.measurements.clearedBy as string[]).length) verdict = 'ok-unlisted-cut';
  else if (length && length.ok === null) verdict = 'unverified';
  else verdict = 'ok';
  rec.measurements.verdict = verdict;
  return verdict;
}
