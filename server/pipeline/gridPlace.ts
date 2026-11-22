/** Pure placement of a tab part on a bar grid (see grid.ts). */
import type { Score } from '../../src/lib/flat';
import type { NoteSync } from '../../src/lib/track';

/** Beat → seconds through the bar times an alignment gave (linear within a bar; past the last bar at `spb`). */
export function timeAtBeat(measures: { start: number; beats: number }[], bars: number[], spb: number): (beat: number) => number {
  return (beat: number) => {
    let i = 0;
    while (i + 1 < measures.length && measures[i + 1].start <= beat) i++;
    const m = measures[i];
    const next = bars[i + 1] ?? bars[i] + m.beats * spb;
    return bars[i] + ((beat - m.start) * (next - bars[i])) / m.beats;
  };
}

export type GridSync = NoteSync & { placement: 'grid' };

/**
 * A part on a grid: the start time of each of its sounding notes (in the order notesSyncRequest
 * sends them), and the grid's own bar times. Pure. Throws when the part doesn't share the grid's bars.
 */
export function placeOnGrid(score: Score, bars: number[], secondsPerBeat: number, grid?: { beats: number }[]): GridSync {
  if (score.measures.length !== bars.length) throw new Error(`This part has ${score.measures.length} bars and the grid ${bars.length}: not the same transcription.`);
  // The same bar count with other bar lengths would be stretched silently: refuse it.
  const bad = grid ? score.measures.findIndex((m, i) => Math.abs(m.beats - grid[i].beats) > 1e-6) : -1;
  if (bad >= 0) throw new Error(`Bar ${bad + 1} has ${score.measures[bad].beats} beats in this part and ${grid![bad].beats} in the pinned one: it can't be placed on that grid.`);
  const at = timeAtBeat(score.measures, bars, secondsPerBeat);
  const times = score.measures.flatMap((m) => m.events).filter((e) => !e.rest).map((e) => Math.round(at(e.t) * 1000) / 1000);
  return { times, bars, contour: { dt: 0.05, midi: [] }, secondsPerBeat, quality: { gridPlaced: 1 }, placement: 'grid' };
}

