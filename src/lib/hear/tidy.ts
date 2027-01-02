/** Names, easy shapes and the parts of a song that come back (scripts/ear/tidy.py, which says why). */
import { mean, mod } from './num';

/** As it sounds: root, what is added, bass. Null: none. */
export type Chord = readonly [root: number, quality: string, bass: number];
export const keyOf = (c: Chord) => c.join('|');

const SHARPS = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'];
const FLATS = ['C', 'Db', 'D', 'Eb', 'E', 'F', 'Gb', 'G', 'Ab', 'A', 'Bb', 'B'];
const FLAT_MAJOR = new Set([5, 10, 3, 8, 1, 6]);
const SHARPS_OF: Record<number, number> = { 7: 1, 2: 2, 9: 3, 4: 4, 11: 5 };
const OPEN = new Set('C A G E D Am Em Dm A7 E7 D7 G7 C7 B7 Am7 Em7 Dm7 Cmaj7 Fmaj7 Asus2 Asus4 Dsus2 Dsus4 Esus4 Cadd9'.split(' '));

const relative = (tonic: number, minor: boolean) => (minor ? (tonic + 3) % 12 : tonic);
export const keyName = (tonic: number, minor: boolean) => (FLAT_MAJOR.has(relative(tonic, minor)) ? FLATS : SHARPS)[tonic] + (minor ? 'm' : '');

/** Twelve names for the notes of a key; in the sharp keys the notes outside it that guitarists know as Bb, Eb and Ab are called that. */
export function namesIn(tonic: number, minor: boolean): string[] {
  if (FLAT_MAJOR.has(relative(tonic, minor))) return FLATS;
  const n = SHARPS_OF[relative(tonic, minor)] ?? 0;
  const out = [...SHARPS];
  for (const [pc, order] of [[8, 3], [3, 4], [10, 5]]) if (n < order) out[pc] = FLATS[pc];
  return out;
}

export const spell = (c: Chord | null, names: string[]) => (c ? names[c[0]] + c[1] + (c[2] === c[0] ? '' : `/${names[c[2]]}`) : 'N');
export const easy = (shape: string) => OPEN.has(shape);
/** What is fingered for a chord with a capo on fret `at`. */
export const shapeAt = ([root, q, bass]: Chord, at: number) =>
  spell([mod(root - at, 12), q, mod(bass - at, 12)], SHARPS).replace(/^(A#|D#|G#)/, (s) => ({ 'A#': 'Bb', 'D#': 'Eb', 'G#': 'Ab' })[s]!);

// ---------------------------------------------------------------- the parts of a song

/** Of a bar, what share each chord fills: by "root|family", or "none". */
export type Fill = Map<string, number>;
export interface Section {
  kind: string;
  /** Bars: where it begins and the one after its last; where its first round begins, bars a round, and rounds. */
  from: number;
  to: number;
  bar: number;
  size: number;
  times: number;
}

const same = (a: Fill, b: Fill) => {
  let s = 0;
  for (const [k, x] of a) s += Math.min(x, b.get(k) ?? 0);
  return s;
};

/** The song cut into phrases of four bars, a bar left over here and there, so that as many as can be go like another one: [kind, first bar]. */
function phrases(S: number[][], silent: boolean[], size: number): [number, number][] {
  const near = 0.75;
  const n = S.length;
  const m = n - size + 1;
  if (m < 1) return [];
  const like = Array.from({ length: m }, (_, i) => Array.from({ length: m }, (_, j) => mean(Array.from({ length: size }, (_, k) => S[i + k][j + k]))));
  const others = like.map((row, i) => row.filter((x, j) => Math.abs(i - j) >= size && x >= near).length);
  const cost = new Array<number>(n + 1).fill(0);
  const took = new Array<number>(n + 1).fill(0);
  for (let i = n - 1; i >= 0; i--) {
    cost[i] = (silent[i] ? 0.02 : 0.45) + cost[i + 1];
    took[i] = 1;
    if (i >= m) continue;
    const c = (others[i] ? 0.35 - 0.01 * Math.min(others[i], 5) : 1) + cost[i + size];
    if (c <= cost[i]) [cost[i], took[i]] = [c, size];
  }
  const out: [number, number][] = [];
  const seen: number[] = [];
  for (let i = 0; i < n; i += took[i]) {
    if (took[i] !== size) continue;
    let k = -1;
    seen.forEach((s, x) => {
      if (k < 0 || like[s][i] > like[seen[k]][i]) k = x;
    });
    if (k < 0 || like[seen[k]][i] < near) k = seen.push(i) - 1;
    out.push([k, i]);
  }
  return out;
}

interface Unit {
  kinds: number[];
  at: number;
  bars: number;
}
const name = (u: Unit) => u.kinds.join();

/** Phrases that come back in the same order become one longer part, as long as that makes the song shorter to write down. */
function grouped(units: Unit[]): Unit[] {
  const most = 4;
  const length = (u: Unit[]) => {
    const rows = u.filter((x, i) => !i || name(u[i - 1]) !== name(x) || u[i - 1].at + u[i - 1].bars !== x.at).length;
    return rows + 0.5 * [...new Map(u.map((x) => [name(x), x.kinds.length])).values()].reduce((a, b) => a + b, 0);
  };
  const joined = (u: Unit[], of: string, n: number) => {
    const out: Unit[] = [];
    for (let i = 0; i < u.length; ) {
      const part = u.slice(i, i + n);
      if (part.map(name).join(';') === of && part.every((p, k) => !k || part[k - 1].at + part[k - 1].bars === p.at)) {
        out.push({ kinds: part.flatMap((p) => p.kinds), at: part[0].at, bars: part.reduce((a, p) => a + p.bars, 0) });
        i += n;
      } else out.push(u[i++]);
    }
    return out;
  };
  for (;;) {
    let best: { length: number; units: Unit[] } | null = null;
    const now = length(units);
    for (let n = 2; n <= most; n++) {
      const seen = new Set<string>();
      for (let i = 0; i + n <= units.length; i++) {
        const part = units.slice(i, i + n);
        const of = part.map(name).join(';');
        if (seen.has(of)) continue;
        seen.add(of);
        // (A part twice over is said better as twice.)
        if (part.some((p, k) => k && name(part[k - 1]) === name(p)) || part.reduce((a, p) => a + p.kinds.length, 0) > most) continue;
        const next = joined(units, of, n);
        const l = length(next);
        if (units.length - next.length >= 2 * (n - 1) && l < now - 1e-9 && (!best || l < best.length - 1e-9)) best = { length: l, units: next };
      }
    }
    if (!best) return units;
    units = best.units;
  }
}

/** The parts of the song that come back. Bars left over go with the part before them; at the start, with the one after. */
export function sections(fill: Fill[], size = 4): Section[] {
  const n = fill.length;
  if (!n) return [];
  const S = fill.map((a) => fill.map((b) => same(a, b)));
  const units = grouped(phrases(S, fill.map((f) => (f.get('none') ?? 0) > 0.5), size).map(([k, at]) => ({ kinds: [k], at, bars: size })));
  if (!units.length) return [{ kind: 'A', from: 0, to: n, bar: 0, size: n, times: 1 }];
  const letters = new Map<string, string>();
  const out: (Section & { of: string })[] = [];
  for (const u of units) {
    const of = name(u);
    const last = out[out.length - 1];
    if (last && last.of === of && last.bar + last.size * last.times === u.at) last.times++;
    else {
      if (!letters.has(of)) letters.set(of, 'ABCDEFGHIJKLMNOPQRSTUVWXYZ'[Math.min(letters.size, 25)]);
      out.push({ of, kind: letters.get(of)!, from: u.at, to: 0, bar: u.at, size: u.bars, times: 1 });
    }
  }
  out[0].from = 0;
  return out.map(({ of: _, ...s }, i) => ({ ...s, to: out[i + 1]?.from ?? n }));
}

/** Each kind of section once: its bars' chords, in each bar what is said there most often. */
export function shown(found: Section[], names: string[][]): Record<string, string[][]> {
  const out = new Map<string, string[][][]>();
  for (const s of found) {
    if (!out.has(s.kind)) out.set(s.kind, Array.from({ length: s.size }, () => []));
    const of = out.get(s.kind)!;
    for (let t = 0; t < s.times; t++) for (let k = 0; k < s.size; k++) if (names[s.bar + t * s.size + k]) of[k].push(names[s.bar + t * s.size + k]);
  }
  const usual = (v: string[][]) => {
    const n = new Map<string, number>();
    for (const x of v) n.set(x.join('\n'), (n.get(x.join('\n')) ?? 0) + 1);
    const top = Math.max(...n.values());
    return v.find((x) => n.get(x.join('\n')) === top) ?? [];
  };
  return Object.fromEntries([...out].map(([k, of]) => [k, of.map(usual)]));
}
