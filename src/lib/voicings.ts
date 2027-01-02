import { mod12, parseChord, type Chord } from './music';

/** A chord shape. Arrays run from the lowest string to the highest. */
export interface Shape {
  frets: number[]; // -1 = muted, 0 = open
  fingers: number[]; // 0 = none / unknown
  barre: { fret: number; from: number; to: number } | null; // string indexes, inclusive
}

const STANDARD = [40, 45, 50, 55, 59, 64];

function s(frets: string, fingers?: string, barre?: Shape['barre']): Shape {
  return {
    frets: frets.split('').map((c) => (c === 'x' ? -1 : parseInt(c, 36))),
    fingers: fingers ? fingers.split('').map(Number) : Array(frets.length).fill(0),
    barre: barre ?? null,
  };
}

/** Hand-checked open shapes for standard tuning, keyed by "rootPc|quality|bassPc". */
const OPEN: Record<string, Shape> = {
  '0||': s('x32010', '032010'),
  '2||': s('xx0232', '000132'),
  '4||': s('022100', '023100'),
  '7||': s('320003', '210003'),
  '9||': s('x02220', '001230'),
  '5||': s('133211', '134211', { fret: 1, from: 0, to: 5 }),
  '3||': s('xx1343', '001243'),
  '8||': s('466544', '134211', { fret: 4, from: 0, to: 5 }),
  '11|m|': s('x24432', '013421', { fret: 2, from: 1, to: 5 }),
  '9|m|': s('x02210', '002310'),
  '4|m|': s('022000', '023000'),
  '2|m|': s('xx0231', '000231'),
  '9|7|': s('x02020', '002030'),
  '4|7|': s('020100', '020100'),
  '2|7|': s('xx0212', '000213'),
  '7|7|': s('320001', '320001'),
  '0|7|': s('x32310', '032410'),
  '11|7|': s('x21202', '021304'),
  '9|m7|': s('x02010', '002010'),
  '4|m7|': s('020000', '020000'),
  '2|m7|': s('xx0211', '000211'),
  '0|maj7|': s('x32000', '032000'),
  '5|maj7|': s('xx3210', '003210'),
  '9|maj7|': s('x02120', '002130'),
  '2|maj7|': s('xx0222', '000111'),
  '7|maj7|': s('320002', '320001'),
  '9|sus2|': s('x02200', '001200'),
  '9|sus4|': s('x02230', '001230'),
  '2|sus2|': s('xx0230', '000130'),
  '2|sus4|': s('xx0233', '000134'),
  '4|sus4|': s('022200', '023400'),
  '11|sus4|': s('x24400', '013400'),
  '11|7sus4|': s('x24200', '013200'),
  '0|add9|': s('x32030', '021030'),
  '7||11': s('x20003', '010003'),
  '2||6': s('200232', '100243'),
  '0||7': s('332010', '342010'),
};

function canonicalQuality(q: string): string {
  return q
    .replace(/^min(?!or)/, 'm')
    .replace(/^M7|^Δ7?/, 'maj7')
    .replace(/^maj$/, '')
    .replace(/^sus$/, 'sus4')
    .replace(/^add2$/, 'add9')
    .replace(/^2$/, 'sus2');
}

const isStandard = (t: number[]) => t.length === 6 && t.every((m, i) => m === STANDARD[i]);

const searchCache = new Map<string, Shape[]>();

/** Up to `limit` playable shapes for a chord symbol, best first. */
export function voicingsFor(symbol: string, tuning: number[] = STANDARD, limit = 4): Shape[] {
  const chord = parseChord(symbol);
  if (!chord) return [];
  const key = `${chord.root}|${canonicalQuality(chord.quality)}|${chord.bass ?? ''}`;
  const cacheKey = key + '@' + tuning.join(',');
  const hit = searchCache.get(cacheKey);
  if (hit) return hit;
  const found = [...powers(chord, tuning), ...search(chord, tuning, limit + 2)];
  const open = isStandard(tuning) ? OPEN[key] : undefined;
  const list = open ? [open, ...found.filter((f) => f.frets.join() !== open.frets.join())] : found;
  const result = list.slice(0, limit);
  searchCache.set(cacheKey, result);
  return result;
}

/** Turn UG "applicature" (strings high→low) into our low→high Shape. */
export function shapeFromUG(a: any, strings = 6): Shape | null {
  if (!a || !Array.isArray(a.frets)) return null;
  const frets = [...a.frets].slice(0, strings).reverse().map((f: number) => (f < 0 ? -1 : f));
  const fingers = Array.isArray(a.fingers) ? [...a.fingers].slice(0, strings).reverse() : Array(strings).fill(0);
  const cap = Array.isArray(a.listCapos) && a.listCapos[0];
  const barre = cap
    ? { fret: cap.fret, from: strings - 1 - cap.lastString, to: strings - 1 - cap.startString }
    : null;
  return { frets, fingers, barre };
}

/**
 * A power chord as it is played: root, fifth and octave on three strings beside each other, the others silent. The
 * lowest on the two low strings comes first, before it only one with the open third string from below (D5), after it
 * that string's others. None for other chords, nor on fewer than six strings.
 */
function powers(chord: Chord, tuning: number[]): Shape[] {
  if (tuning.length < 6 || chord.bass !== null || chord.intervals.join() !== '0,7') return [];
  return [0, 1, 2]
    .flatMap((low) => {
      const root = mod12(chord.root - tuning[low]);
      const at = [0, 7, 12].map((up, i) => tuning[low] + root + up - tuning[low + i]);
      if (at.some((f) => f < 0 || f > root + 3)) return [];
      const frets = tuning.map((_, i) => at[i - low] ?? -1);
      return [{ shape: withFingers(frets), order: low === 2 ? (root ? 20 : -1) : root }];
    })
    .sort((a, b) => a.order - b.order)
    .map((x) => (x.shape.fingers.includes(3) && Math.min(...x.shape.frets.filter((f) => f >= 0)) > 0 ? { ...x.shape, fingers: x.shape.fingers.map((f) => (f > 1 ? f + 1 : f)) } : x.shape));
}

function search(chord: Chord, tuning: number[], keep: number): Shape[] {
  const n = tuning.length;
  const pcs = new Set(chord.intervals.map((i) => mod12(chord.root + i)));
  const bass = chord.bass ?? chord.root;
  pcs.add(bass);
  const third = chord.intervals.find((i) => i === 3 || i === 4 || i === 2 || i === 5);
  const essential = new Set([chord.root, bass, ...(third !== undefined ? [mod12(chord.root + third)] : [])]);
  // 7ths and extensions are essential too; the fifth is optional.
  chord.intervals.filter((i) => i !== 0 && i !== 7 && i !== third).forEach((i) => essential.add(mod12(chord.root + i)));

  const candidates: { shape: Shape; score: number }[] = [];
  const seen = new Set<string>();

  for (let base = 1; base <= 10; base++) {
    const options = tuning.map((open) => {
      const o: number[] = [-1];
      if (pcs.has(mod12(open))) o.push(0);
      for (let f = base; f < base + 4; f++) if (pcs.has(mod12(open + f))) o.push(f);
      return o;
    });
    const cur: number[] = Array(n).fill(-1);
    const walk = (i: number) => {
      if (i === n) {
        const key = cur.join(',');
        if (seen.has(key)) return;
        const score = evaluate(cur, tuning, pcs, essential, bass);
        if (score !== null) {
          seen.add(key);
          candidates.push({ shape: withFingers([...cur]), score });
        }
        return;
      }
      for (const f of options[i]) {
        cur[i] = f;
        walk(i + 1);
      }
    };
    walk(0);
  }
  candidates.sort((a, b) => a.score - b.score);
  return candidates.slice(0, keep).map((c) => c.shape);
}

function evaluate(frets: number[], tuning: number[], pcs: Set<number>, essential: Set<number>, bass: number): number | null {
  const sounding = frets.map((f, i) => (f >= 0 ? i : -1)).filter((i) => i >= 0);
  // A re-entrant tuning (a ukulele's high G) is strummed on every string, and its chords are mostly
  // inversions: no string is reliably the lowest note, so the bass isn't asked of the lowest string.
  const reentrant = tuning.some((m, i) => i > 0 && m < tuning[i - 1]);
  const minStrings = reentrant ? tuning.length : tuning.length >= 6 ? 4 : 3;
  if (sounding.length < minStrings) return null;
  const lo = sounding[0];
  const hi = sounding[sounding.length - 1];
  // No muted strings in the middle of a strum.
  for (let i = lo; i <= hi; i++) if (frets[i] < 0) return null;
  if (!reentrant && mod12(tuning[lo] + frets[lo]) !== bass) return null;
  const have = new Set(sounding.map((i) => mod12(tuning[i] + frets[i])));
  for (const e of essential) if (!have.has(e)) return null;

  const fretted = sounding.filter((i) => frets[i] > 0);
  const fs = fretted.map((i) => frets[i]);
  const min = fs.length ? Math.min(...fs) : 0;
  const max = fs.length ? Math.max(...fs) : 0;
  if (max - min > 3) return null;
  if (fingersNeeded(frets) > 4) return null;

  const opens = sounding.length - fretted.length;
  const topMuted = tuning.length - 1 - hi;
  let score = 0;
  score += min * 1.6; // lower on the neck is easier
  score += (max - min) * 1.2;
  score += lo * 1.8 + topMuted * 4; // prefer full strums
  score -= opens * (min <= 3 ? 1.2 : -0.5); // open strings are great low, odd high up
  score += fingersNeeded(frets) * 0.8;
  if (!have.has(mod12([...pcs][0] + 7)) && pcs.size >= 3) score += 0.5;
  return score;
}

function fingersNeeded(frets: number[]): number {
  const fretted = frets.map((f, i) => [f, i]).filter(([f]) => f > 0);
  if (!fretted.length) return 0;
  const min = Math.min(...fretted.map(([f]) => f));
  const atMin = fretted.filter(([f]) => f === min);
  if (atMin.length >= 2) {
    const from = atMin[0][1];
    const to = atMin[atMin.length - 1][1];
    // A barre works if nothing between its ends is open or muted below it.
    const ok = frets.slice(from, to + 1).every((f) => f >= min);
    if (ok) return 1 + fretted.filter(([f]) => f > min).length;
  }
  return fretted.length;
}

function withFingers(frets: number[]): Shape {
  const fingers = Array(frets.length).fill(0);
  const fretted = frets.map((f, i) => ({ f, i })).filter((x) => x.f > 0);
  if (!fretted.length) return { frets, fingers, barre: null };
  const min = Math.min(...fretted.map((x) => x.f));
  const atMin = fretted.filter((x) => x.f === min);
  let barre: Shape['barre'] = null;
  let next = 1;
  if (atMin.length >= 2 && frets.slice(atMin[0].i, atMin[atMin.length - 1].i + 1).every((f) => f >= min) && fretted.length > 4) {
    barre = { fret: min, from: atMin[0].i, to: frets.length - 1 };
    for (let i = atMin[0].i; i < frets.length; i++) if (frets[i] === min) fingers[i] = 1;
    // Extend the barre only as far as it is needed.
    barre.to = atMin[atMin.length - 1].i;
    next = 2;
  }
  fretted
    .filter((x) => !(barre && x.f === min && x.i >= barre.from && x.i <= barre.to))
    .sort((a, b) => a.f - b.f || a.i - b.i)
    .forEach((x) => {
      fingers[x.i] = Math.min(4, next++);
    });
  return { frets, fingers, barre };
}

/** MIDI notes a shape sounds, low to high (for audio). */
export function shapeNotes(shape: Shape, tuning: number[] = STANDARD): number[] {
  return shape.frets.map((f, i) => (f >= 0 ? tuning[i] + f : -1)).filter((m) => m >= 0);
}
