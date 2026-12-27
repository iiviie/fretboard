/**
 * Independent checks of a tab's placement (scripts/probe.py "tabcheck"), for a part whose own
 * onset gate is blind (wall-of-sound guitars give the onset detector almost no attacks):
 * - the transcription's drum part, placed with the same bar times, against the drums stem's
 *   onsets, compared with time-scaled placements (×0.98, ×1.02): confirms tempo and grid;
 * - the tab's pitched notes (every pitched part) per notated beat against the harmonic stems'
 *   chroma, compared with the same notes shifted by ±1, ±2 beats and ±1, ±2 bars: supports the
 *   offset, where the music isn't the same shifted (the tab's self-similarity says where it is).
 */
import { scoreFromSongsterr, songsterrTracks } from '../../src/lib/songsterr';
import { soundingMidi, type Score } from '../../src/lib/flat';
import { songsterr } from './net';

/** The time of every notated beat 0..N from the bar times an alignment gave (linear within a bar). */
export function beatTimes(measures: { start: number; beats: number }[], bars: number[], secondsPerBeat: number): number[] {
  const total = measures.length ? measures[measures.length - 1].start + measures[measures.length - 1].beats : 0;
  const out: number[] = [];
  let i = 0;
  for (let b = 0; b <= Math.ceil(total); b++) {
    while (i + 1 < measures.length && measures[i + 1].start <= b) i++;
    const m = measures[i];
    const next = bars[i + 1] ?? bars[i] + m.beats * secondsPerBeat;
    out.push(bars[i] + ((b - m.start) * (next - bars[i])) / m.beats);
  }
  return out;
}

/** The beat shifts tested against the placement: ±1, ±2 beats, ±1, ±2 bars. */
export const shiftsFor = (beatsPerBar: number) => [...new Set([-2 * beatsPerBar, -beatsPerBar, -2, -1, 1, 2, beatsPerBar, 2 * beatsPerBar])].sort((a, b) => a - b);

const isDrums = (t: { instrument: string; name: string }, raw: any) => !!raw?.isDrums || /drum|percussion/i.test(`${t.instrument} ${t.name}`);

/** Every other part of a Songsterr transcription: its drum part's note beats and its pitched notes. */
/** General MIDI drum numbers (Songsterr's drum "fret"): bass drums and snares. */
export const KICKS = new Set([35, 36]);
export const SNARES = new Set([38, 40]);

export async function otherParts(songId: number, chosen: number): Promise<{ drumBeats: number[] | null; kickBeats: number[]; snareBeats: number[]; pitched: [number, number, number[], boolean][]; parts: { index: number; kind: 'drums' | 'bass' | 'pitched' | 'voice' }[] }> {
  const { meta } = (await songsterr(songId, chosen)) as { meta: any };
  const tracks = songsterrTracks(meta);
  let drumBeats: number[] | null = null;
  const kickBeats: number[] = [];
  const snareBeats: number[] = [];
  const pitched: [number, number, number[], boolean][] = [];
  const parts: { index: number; kind: 'drums' | 'bass' | 'pitched' | 'voice' }[] = [];
  for (const t of tracks) {
    const raw = meta.tracks?.[t.index];
    const kind = isDrums(t, raw) ? 'drums' : t.vocal ? 'voice' : /bass/i.test(t.instrument) ? 'bass' : 'pitched';
    parts.push({ index: t.index, kind });
    if (kind === 'voice') continue;
    const { meta: m, part } = (await songsterr(songId, t.index)) as { meta: any; part: any };
    let s: Score;
    try {
      s = scoreFromSongsterr(m, part, t.index);
    } catch {
      continue;
    }
    const events = s.measures.flatMap((x) => x.events).filter((e) => !e.rest);
    if (kind === 'drums') {
      drumBeats = [...(drumBeats ?? []), ...events.map((e) => e.t)].sort((a, b) => a - b);
      for (const e of events) {
        if (e.notes.some((n) => KICKS.has(n.fret))) kickBeats.push(e.t);
        if (e.notes.some((n) => SNARES.has(n.fret))) snareBeats.push(e.t);
      }
    }
    else for (const e of events) pitched.push([e.t, e.dur, e.notes.filter((n) => !n.dead).map((n) => soundingMidi(s, n)), kind === 'bass']);
  }
  return { drumBeats, kickBeats: [...new Set(kickBeats)].sort((a, b) => a - b), snareBeats: [...new Set(snareBeats)].sort((a, b) => a - b), pitched, parts };
}

export interface TabCheck {
  drums?: { notes: number; onsets: number; within60ms: Record<string, number | null>; within30ms: Record<string, number | null> };
  pitch?: { beats: number; score: Record<string, number | null>; selfSimilarity: Record<string, number | null>; transpositions?: Record<string, number | null>; nullMargins?: number[] };
  kickSnare?: {
    kicks: number;
    snares: number;
    lowOnsets: number;
    midOnsets: number;
    byShift: Record<string, { kick: number | null; snare: number | null; both: number | null; b?: number; c?: number; z?: number }>;
    scaled?: Record<string, { kick: number | null; snare: number | null }>;
  };
}

/** True placement over the better of the two time-scaled ones (×0.98, ×1.02). */
export function drumTempoRatio(c: TabCheck): number | null {
  const w = c.drums?.within60ms;
  if (!w || w.true == null || w['x0.98'] == null || w['x1.02'] == null) return null;
  const worst = Math.max(w['x0.98'], w['x1.02']);
  return worst > 0 ? w.true / worst : null;
}

/**
 * The pitch offset check, per shift: the placement's score minus the shifted one's, and whether
 * that shift can be told apart at all (the tab's self-similarity at it below `maxSelf`).
 */
export function offsetMargins(c: TabCheck, maxSelf: number): { shift: string; margin: number | null; distinguishable: boolean }[] {
  const p = c.pitch;
  if (!p || p.score['0'] == null) return [];
  return Object.keys(p.selfSimilarity).map((k) => ({
    shift: k,
    margin: p.score[k] == null ? null : Math.round((p.score['0']! - p.score[k]!) * 10000) / 10000,
    distinguishable: (p.selfSimilarity[k] ?? 1) < maxSelf,
  }));
}
