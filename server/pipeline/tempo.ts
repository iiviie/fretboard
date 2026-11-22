/**
 * Is the aligner's beat grid at the song's tempo? Three outcomes: at the reference tempo (pass);
 * at a simple multiple of it (the alignment can still be right, but beats and strums would be
 * shown at the wrong metrical level: a warning); anything else (fail).
 */
import { check, round, type Gate } from './report';
import { THRESHOLDS } from './thresholds';

const NAMES: [number, string][] = [
  [1, '1'],
  [3 / 2, '3/2'],
  [2, '2'],
  [1 / 2, '1/2'],
  [2 / 3, '2/3'],
];
const nameOf = (r: number) => NAMES.find(([x]) => Math.abs(x - r) < 1e-9)?.[1] ?? String(round(r));

export function tempoGate(tempo: number, refBpm: number | null, t = THRESHOLDS.chords): Gate & { ratio: number | null; nearest: string | null } {
  const why = "The beat grid the chords sit on should run at the song's tempo; at half, double or 2/3 of it the chords can still line up but the beat and strum display is wrong.";
  const threshold = `≈ 1 (±${t.tempoTolerance * 100}%); 1/2, 2, 2/3, 3/2 warn`;
  if (!refBpm || !tempo) return { ...check('tempo vs reference', null, null, threshold, `${why} No reference tempo to check against.`, 'soft'), caveat: 'beats', ratio: null, nearest: null };
  const ratio = tempo / refBpm;
  const near = [...t.tempoRatios].sort((a, b) => Math.abs(ratio / a - 1) - Math.abs(ratio / b - 1))[0];
  const within = Math.abs(ratio / near - 1) <= t.tempoTolerance;
  const value = `${round(tempo, 1)}/${round(refBpm, 1)} ≈ ${within ? nameOf(near) : round(ratio, 3)}`;
  const base = { ratio: round(ratio), nearest: within ? nameOf(near) : null };
  if (within && near === 1) return { ...check('tempo vs reference', value, true, threshold, why), ...base };
  if (within) return { ...check('tempo vs reference', `${value}: beat grid at the wrong metrical level`, false, threshold, why, 'soft'), caveat: 'beats', ...base };
  return { ...check('tempo vs reference', value, false, threshold, why, 'hard'), ...base };
}
