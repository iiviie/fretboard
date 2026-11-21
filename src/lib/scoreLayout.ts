import type { Score, ScoreEvent, ScoreMeasure } from './flat';

export interface PlacedEvent {
  e: ScoreEvent;
  x: number;
}

export interface PlacedMeasure {
  m: ScoreMeasure;
  x: number;
  w: number;
  events: PlacedEvent[];
}

export interface Row {
  measures: PlacedMeasure[];
  from: number;
  to: number;
}


/** Natural width of each event: proportional to its length, but never so tight that frets collide. */
function eventWidth(e: ScoreEvent, d: Density) {
  const digits = Math.max(1, ...e.notes.map((n) => String(n.fret).length + (n.tied ? 2 : 0)));
  return Math.max(d.gap + digits * d.char, e.dur * d.beat);
}

interface Density {
  beat: number; // px per quarter note
  gap: number;
  char: number;
  pad: number; // space after a bar line
}

// Roomy on a desktop; on a phone tight enough that two bars share a line.
const WIDE: Density = { beat: 46, gap: 14, char: 7, pad: 14 };
const NARROW: Density = { beat: 22, gap: 8, char: 6.2, pad: 8 };

/** Break the score into rows that fit `width`, then stretch each full row to the edge. */
export function layoutScore(score: Score, width: number, left: number): Row[] {
  const avail = Math.max(200, width - left - 2);
  const d = width < 600 ? NARROW : WIDE;
  const natural = score.measures.map((m) => d.pad + m.events.reduce((s, e) => s + eventWidth(e, d), 0) + 6);
  const rows: Row[] = [];
  let cur: number[] = [];
  let used = 0;
  const flush = (last: boolean) => {
    if (!cur.length) return;
    const nat = cur.reduce((s, i) => s + natural[i], 0);
    const k = last && nat < avail * 0.7 ? 1 : avail / nat;
    let x = left;
    const measures = cur.map((i) => {
      const m = score.measures[i];
      const w = natural[i] * k;
      let ex = x + d.pad * k;
      const events = m.events.map((e) => {
        const p = { e, x: ex + 6 };
        ex += eventWidth(e, d) * k;
        return p;
      });
      const pm = { m, x, w, events };
      x += w;
      return pm;
    });
    rows.push({ measures, from: measures[0].m.start, to: measures[measures.length - 1].m.start + measures[measures.length - 1].m.beats });
    cur = [];
    used = 0;
  };
  natural.forEach((w, i) => {
    if (cur.length && used + w > avail) flush(false);
    cur.push(i);
    used += w;
  });
  flush(true);
  return rows;
}

/** x of a beat inside a row: between the event it falls in and the next one. */
export function xOfBeat(row: Row, beat: number): number | null {
  if (beat < row.from || beat >= row.to) return null;
  const pm = row.measures.find((p) => beat >= p.m.start && beat < p.m.start + p.m.beats);
  if (!pm) return null;
  const evs = pm.events;
  let i = evs.length - 1;
  while (i > 0 && evs[i].e.t > beat) i--;
  const a = evs[i];
  if (!a || a.e.t > beat) {
    const end = evs[0]?.x ?? pm.x + pm.w;
    return pm.x + ((beat - pm.m.start) / Math.max(1e-6, (evs[0]?.e.t ?? pm.m.start + pm.m.beats) - pm.m.start)) * (end - pm.x);
  }
  const nextX = evs[i + 1]?.x ?? pm.x + pm.w;
  const nextT = evs[i + 1]?.e.t ?? pm.m.start + pm.m.beats;
  return a.x + ((beat - a.e.t) / Math.max(1e-6, nextT - a.e.t)) * (nextX - a.x);
}
