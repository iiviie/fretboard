/** The musical tidy-up after the hearing (scripts/ear/mend.py, which says what each rule is for and where it was read off): fixed rules, no song's name in them. */
import { barsOf, filled, MAJ, MIN, NONE, perBeat, shares, sure, type Heard, type Through, type Word } from './decide';
import { argmax, diff, mean, median, mod, round, stretches, type Mat } from './num';
import { easy, keyOf, namesIn, sections, shapeAt, spell, type Chord } from './tidy';

export const SET = {
  rounds: 2, own: 2, more: 1.6, bare: 0.33, roots: 4, softly: 0.4, off: 0.05, against: 0.2, any: 0.5, faint: 0.22, lead: 3, plain: 3.5, soft: { [MAJ]: 0.4, [MIN]: 0.2 } as Record<number, number>,
  power: 0.75, several: 3, alone: 0.36, told: 5.5, brief: 1.6, dim: 0.6, shown: 0.5, root: 0.7, heard: 0.5, long: 3, worth: 0.2, high: 0.02,
};

const SCALE = [0, 2, 4, 5, 7, 9, 11];
const MINOR_SCALE = [0, 2, 3, 5, 7, 8, 10];
/** {root: how loud its third is beside root and fifth all through the song, and for how long it sounds} */
type Thirds = Map<number, [loud: number, seconds: number]>;
/** For each part that comes back, the beats its rounds' bars begin on, and the end. */
export type Rounds = number[][][];

const total = (a: number[]) => a.reduce((x, y) => x + y, 0);
const notes = (d: Heard) => (d.chroma_h ?? d.chroma_w)!;

export function roundsOf(r: Pick<Through, 'place' | 'path' | 'long'>): Rounds {
  const edge = barsOf(r.place);
  if (!edge) return [];
  const out = new Map<string, number[][]>();
  for (const s of sections(filled(r.path, r.long, edge)))
    for (let t = 0; t < s.times; t++) {
      const k = `${s.kind}|${s.size}`;
      if (!out.has(k)) out.set(k, []);
      out.get(k)!.push(edge.slice(s.bar + t * s.size, s.bar + (t + 1) * s.size + 1));
    }
  return [...out.values()];
}

/** Every place of every part that comes twice or more: the beats that fall on it, one a round. */
function* places(rounds: Rounds): Generator<number[]> {
  for (const of of rounds) {
    if (of.length < SET.rounds) continue;
    for (let k = 0; k + 1 < of[0].length; k++)
      for (let j = 0, most = Math.max(...of.map((x) => x[k + 1] - x[k])); j < most; j++) {
        const at = of.filter((x) => x[k] + j < x[k + 1]).map((x) => x[k] + j);
        if (at.length >= SET.rounds) yield at;
      }
  }
}

/** The class of each beat, after its other rounds: together they say what is best there, and a round that plainly differs stays. */
export function agree(path: number[], E: Mat, rounds: Rounds): number[] {
  const p = [...path];
  for (const at of places(rounds)) {
    const ways = [...new Set(at.map((i) => path[i]))].sort((a, b) => a - b);
    if (ways.length < 2) continue;
    const best = ways[argmax(ways.map((c) => total(at.map((i) => E.v[i * E.k + c]))))];
    for (const i of at) if (p[i] !== best && E.v[i * E.k + p[i]] - E.v[i * E.k + best] < SET.own) p[i] = best;
  }
  return p;
}

export function thirds(d: Heard, path: number[], edges: number[]): Thirds {
  const x = perBeat(notes(d), edges);
  const long = diff(edges);
  const out: Thirds = new Map();
  for (let root = 0; root < 12; root++) {
    const on = path.flatMap((c, i) => (c < 24 && c % 12 === root ? [i] : []));
    if (!on.length) continue;
    const v = (k: number) => total(on.map((i) => x.v[i * 12 + ((root + k) % 12)] * long[i]));
    out.set(root, [Math.max(v(3), v(4)) / ((v(0) + v(7)) / 2 + 1e-9), total(on.map((i) => long[i]))]);
  }
  return out;
}

/** The roots that are played without a third all through the song, where that is most of the song and there are some of them; else none. */
function bareRoots(heard: Thirds): Set<number> {
  const soft = [...heard].filter(([, [x]]) => x < SET.bare);
  const all = total([...heard.values()].map(([, t]) => t));
  const enough = soft.filter(([, [, t]]) => t >= 0.05 * all).length >= SET.several;
  return new Set(enough && total(soft.map(([, [, t]]) => t)) >= SET.power * all ? soft.map(([root]) => root) : []);
}

/** The same, told from the recording alone: a voice and keys have thirds of their own, so the song is judged as one; and not where major is told from minor plainly. */
function softAll(path: number[], E: Mat, heard: Thirds): Set<number> {
  const on = path.flatMap((c, i) => (c < 24 ? [E.v[i * E.k + c] - E.v[i * E.k + (c < 12 ? c + 12 : c - 12)]] : []));
  if (!on.length || mean(on) >= SET.told) return new Set();
  const of = [...heard.values()];
  const all = total(of.map(([, t]) => t));
  return new Set(all && total(of.map(([x, t]) => x * t)) < SET.alone * all ? [...heard].filter(([, [x]]) => x < SET.any).map(([root]) => root) : []);
}

/** The roots of a song whose thirds fit no key though its roots and fifths do: the thirds are an amplifier's then, where they are soft as well. */
function parallel(path: number[], long: number[], heard: Thirds): Set<number> {
  const time = new Array<number>(24).fill(0);
  path.forEach((c, i) => c < 24 && (time[c] += long[i]));
  const all = total(time) + 1e-9;
  const of = [...heard.values()];
  if (time.slice(0, 12).filter((t, i) => t + time[i + 12] >= 0.05 * all).length < SET.roots || total(of.map(([x, t]) => x * t)) >= SET.softly * total(of.map(([, t]) => t))) return new Set();
  let [off, against] = [Infinity, Infinity];
  for (let k = 0; k < 12; k++) {
    const scale = new Set(SCALE.map((i) => (k + i) % 12));
    const sum = (on: (c: number) => boolean) => total(time.filter((_, c) => on(c))) / all;
    const a = sum((c) => !scale.has(c % 12) || !scale.has(((c % 12) + 7) % 12));
    const b = sum((c) => !scale.has(((c % 12) + (c < 12 ? 4 : 3)) % 12) && c !== (k + 4) % 12);
    if (a < off || (a === off && b < against)) [off, against] = [a, b];
  }
  return new Set(off < SET.off && against >= SET.against ? [...heard].filter(([, [x]]) => x < SET.any).map(([root]) => root) : []);
}

/** The key of a song of power chords: the scale most of its roots and fifths are of, and of its major and minor the one whose own root sounds longer. */
function bareKey(path: number[], long: number[]): number {
  const time = new Array<number>(12).fill(0);
  path.forEach((c, i) => c < NONE && (time[c % 12] += long[i]));
  let [best, key] = [-Infinity, 0];
  for (let k = 0; k < 12; k++) {
    const scale = SCALE.map((i) => (k + i) % 12);
    const low = (k + 9) % 12;
    const fit = total(scale.map((x) => time[x])) + 0.5 * total(scale.map((x) => time[(x + 5) % 12])) + 0.25 * Math.max(time[k], time[low]);
    if (fit > best + 1e-9) [best, key] = [fit, time[k] > time[low] ? k : 12 + low];
  }
  return key;
}

/** {root: the kind of chord whose third is the key's}: the roots of its scale where one third is and the other isn't. */
function inKey(key: number): Map<number, number> {
  const scale = new Set((key >= 12 ? MINOR_SCALE : SCALE).map((i) => (key + i) % 12));
  const out = new Map<number, number>();
  for (const root of scale) {
    const [minor, major] = [scale.has((root + 3) % 12), scale.has((root + 4) % 12)];
    if (minor !== major) out.set(root, minor ? MIN : MAJ);
  }
  return out;
}

/** Where a root's third is hardly heard in the whole song, it is the key's, not one that an amplifier's overtones make. */
export function keysThird(path: number[], heard: Thirds, key: number): number[] {
  const of = inKey(key);
  return path.map((c) => (c < 24 && heard.has(c % 12) && heard.get(c % 12)![0] < SET.faint && of.has(c % 12) ? (c % 12) + of.get(c % 12)! : c));
}

/** Chord by chord, a third that goes against the key and was hardly heard: the one the song has on that root elsewhere, if that one is plain; otherwise it isn't claimed. */
export function doubtful(d: Heard, r: Pick<Through, 'S' | 'E' | 'grid' | 'key' | 'long'>, path: number[]): { path: number[]; bare: boolean[]; either: boolean[] } {
  const p = [...path];
  const bare = path.map(() => false);
  const either = path.map(() => false);
  const of = inKey(r.key);
  const x = perBeat(notes(d), r.grid);
  const B = path.length;
  const parts = stretches(path)
    .filter(([, , c]) => c < 24)
    .map(([a, b, c]) => {
      const [root, kind] = [c % 12, c < 12 ? MAJ : MIN];
      const other = root + MIN - kind;
      return { a, b, root, kind, lead: mean(Array.from({ length: b - a }, (_, i) => r.E.v[(a + i) * r.E.k + c] - r.E.v[(a + i) * r.E.k + other])) };
    });
  const clear = new Set([...of].filter(([root, kind]) => total(parts.filter((o) => o.root === root && o.kind === kind && o.lead >= SET.plain).map((o) => total(r.long.slice(o.a, o.b)))) >= 2).map(([root]) => root));
  for (const { a, b, root, kind, lead } of parts) {
    if ((of.get(root) ?? kind) === kind || lead >= SET.lead) continue;
    const v = (k: number) => {
      let s = 0;
      for (let i = a; i < b; i++) for (let j = 0; j < B; j++) s += r.S.v[i * B + j] * x.v[j * 12 + ((root + k) % 12)];
      return s / (b - a);
    };
    if (v(kind === MIN ? 3 : 4) / ((v(0) + v(7)) / 2 + 1e-9) >= SET.soft[kind]) continue;
    if (clear.has(root)) {
      p.fill(root + of.get(root)!, a, b);
      either.fill(true, a, b);
    } else if (kind === MAJ) {
      bare.fill(true, a, b);
      either.fill(true, a, b);
    }
  }
  return { path: p, bare, either };
}

const share = (on: boolean[], a: number, b: number) => on.slice(a, b).filter(Boolean).length / (b - a);
const beats = (a: number, b: number) => Array.from({ length: b - a }, (_, i) => a + i);

/** How clearly the chords of these beats were heard, major and minor together. */
export function byRoot(w: Word[], E: Mat, either: boolean[]): Word[] {
  const p = shares(E);
  return w.map((o) => (o.class < 24 && share(either, o.from, o.to) > 0.5 ? { ...o, raw: mean(beats(o.from, o.to).map((i) => p.v[i * p.k + (o.class % 12)] + p.v[i * p.k + (o.class % 12) + MIN])) } : o));
}

/** How clearly a root was heard in each beat, whatever stands on it. */
const roots = (p: Mat, o: Word) => beats(o.from, o.to).map((i) => total([MAJ, MIN, 24, 36].map((f) => p.v[i * p.k + (o.class % 12) + f])));

/** A chord that wasn't heard well enough to be shown, on a root that was: its root and fifth are told, as sure as they are, and no third. */
export function rootOnly(w: Word[], E: Mat): Word[] {
  const p = shares(E);
  return w.map((o) => {
    if (!o.chord || sure(o.raw) >= SET.shown) return o;
    const raw = mean(roots(p, o));
    return sure(raw) >= SET.root ? { ...o, chord: [o.chord[0], '5', o.chord[0]], raw } : o;
  });
}

/** Beats in a row in which hardly anything of the chord was heard, not even its root, are cut out of it, and told as unsure as they are. */
export function faded(w: Word[], r: Pick<Through, 'E' | 'grid'>): Word[] {
  const p = shares(r.E);
  return w.flatMap((o) => {
    if (!o.chord || sure(o.raw) < SET.shown) return [o];
    const there = roots(p, o);
    const own = o.chord[1] === '5' ? there : beats(o.from, o.to).map((i) => p.v[i * p.k + o.class]);
    const low = there.map((x) => Number(x < SET.heard));
    for (const [i, j, c] of stretches(low)) if (c && j - i < SET.long) low.fill(0, i, j);
    const cut = low.includes(1);
    return stretches(low).map(([i, j, c]): Word => ({
      ...o,
      from: o.from + i,
      to: o.from + j,
      raw: c ? mean(there.slice(i, j)) : cut ? Math.max(o.raw, mean(own.slice(i, j))) : o.raw,
      t: i ? r.grid[o.from + i] : o.t,
      end: o.from + j === o.to ? o.end : r.grid[o.from + j],
    }));
  });
}

export interface Capo {
  fret: number;
  easy: number;
  /** By the chord's key (tidy.keyOf). */
  shapes: Map<string, string>;
}
/** The fret that leaves most of the song's time in open shapes; 0 where a capo isn't worth it. `time`: each chord, and how long it sounds. */
export function capo(time: [Chord, number][], key: number | null = null): Capo | null {
  const all = total(time.map(([, t]) => t));
  if (!all) return null;
  const ways = Array.from({ length: 8 }, (_, at) => {
    const open = total(time.filter(([c]) => c[1] === '5' || easy(shapeAt(c, at))).map(([, t]) => t)) / all; // (a power chord is as easy on any fret)
    return { at, open, worth: round(open - SET.high * at, 6) };
  });
  let best = ways.reduce((a, b) => (b.worth > a.worth ? b : a));
  // Worth its while: a good deal more of the song in open shapes, and no more than half of the barre chords left.
  if (best.open - ways[0].open < SET.worth || 1 - best.open > 0.5 * (1 - ways[0].open)) best = ways[0];
  const fret = best.at;
  // (Spelt as in the key of the shapes: G#, not Ab, beside E and A.)
  const names = key === null ? null : namesIn(mod((key % 12) - fret, 12), key >= 12);
  return { fret, easy: round(best.open, 3), shapes: new Map(time.map(([c]) => [keyOf(c), names ? spell([mod(c[0] - fret, 12), c[1], mod(c[2] - fret, 12)], names) : shapeAt(c, fret)])) };
}

/** A chord of a beat that was hardly heard, between two that are the same, is none: the one around it goes on. */
export function flickers(w: Word[], grid: number[]): Word[] {
  const beat = median(diff(grid));
  const out: Word[] = [];
  for (let o of w) {
    const [a, mid] = out.slice(-2);
    if (mid && o.chord && a.chord && keyOf(a.chord) === keyOf(o.chord) && mid.end - mid.t <= SET.brief * beat && sure(mid.raw) < SET.dim) {
      out.length -= 2;
      const [x, y] = [a.end - a.t, o.end - o.t];
      o = { ...a, end: o.end, to: o.to, raw: (a.raw * x + o.raw * y) / (x + y) };
    }
    out.push(o);
  }
  return out;
}

const PLAIN = ['', 'm', 'dim'];
/** As Python writes a chord down: where two names weigh the same, the first by this is taken. */
const written = ([root, q, bass]: Chord) => `(${root}, '${q}', ${bass})`;

/** One name for a chord in all rounds of a place: whichever sounds longer there, a beat counting for as much as it was heard clearly. */
export function sameNames(w: Word[], n: number, rounds: Rounds): Word[] {
  const of = new Array<number>(n).fill(-1);
  w.forEach((o, i) => of.fill(i, o.from, o.to));
  const votes = w.map(() => new Map<string, { chord: Chord; x: number }>());
  const vote = (m: Map<string, { chord: Chord; x: number }>, chord: Chord, x: number) => m.set(keyOf(chord), { chord, x: (m.get(keyOf(chord))?.x ?? 0) + x });
  for (const at of places(rounds)) {
    const said = new Map<number, Map<string, { chord: Chord; x: number }>>();
    for (const i of at) {
      const o = w[of[i]];
      if (!o.chord) continue;
      if (!said.has(o.class)) said.set(o.class, new Map());
      vote(said.get(o.class)!, o.chord, (0.2 + o.raw) * (PLAIN.includes(o.chord[1]) ? 1 : SET.more));
    }
    for (const i of at) if (w[of[i]].chord) for (const { chord, x } of said.get(w[of[i]].class)!.values()) vote(votes[of[i]], chord, x);
  }
  return w.map((o, i) => {
    const v = [...votes[i].values()];
    if (!o.chord || !v.length) return o;
    const top = Math.max(...v.map((x) => x.x)) - 1e-9;
    if ((votes[i].get(keyOf(o.chord))?.x ?? 0) >= top) return o;
    return { ...o, chord: v.filter((x) => x.x >= top).map((x) => x.chord).reduce((a, b) => (written(b) < written(a) ? b : a)) };
  });
}

/** All of it, on a song heard through: its chords as they are told, and its key. `edges`: where changes fall, once the path is mended. */
export function mended(d: Heard, r: Through, say: (path: number[], key: number) => Word[]): { words: Word[]; key: number; path: number[] } {
  const rounds = roundsOf(r);
  let path = agree(r.path, r.E, rounds);
  const heard = thirds(d, path, r.grid);
  // (A voice beside them hides what the guitars leave out: without separated parts the song is judged as one.)
  let bare = d.chroma_h ? bareRoots(heard) : softAll(path, r.E, heard);
  if (d.chroma_h && !bare.size) bare = parallel(path, r.long, heard);
  let key = r.key;
  let open = path.map(() => false);
  let either = open;
  if (bare.size) key = bareKey(path, r.long);
  else {
    path = keysThird(path, heard, key);
    ({ path, bare: open, either } = doubtful(d, r, path));
  }
  let w = sameNames(byRoot(say(path, key), r.E, either), r.E.n, rounds);
  w = w.map((o) => (o.chord && o.class < 24 && (bare.has(o.class % 12) || share(open, o.from, o.to) > 0.5) ? { ...o, chord: [o.chord[0], '5', o.chord[0]] } : o));
  return { words: faded(rootOnly(flickers(w, r.grid), r.E), r), key, path };
}
