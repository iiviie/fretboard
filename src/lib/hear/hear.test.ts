/**
 * Holds the browser's listener to the Python's: on made-up songs, which scripts/ear/browser/made.py makes too, the very same answer; of a made-up sound, the
 * same spectra with a little room. Real recordings are scripts/ear/browser/compare.ts's.
 */
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { earFrom } from '../ear';
import { DIM, MAJ, MIN, NONE, perBeat, SUS, sure, type Heard, type Through, type Word } from './decide';
import { bassOf, chromaOf, loudness, logMel, Sound, spectrum, SR, tuningOf } from './front';
import { counted, tell, type Told } from './listen';
import { agree, capo, doubtful, faded, flickers, keysThird, rootOnly, sameNames, SET } from './mend';
import { hearBeats, hearChords, hearNotes, type Run } from './nets';
import { half, mat, percentile, round, type Mat } from './num';
import { rhythmOf, type Grid } from './tab';
import { keyOf, type Chord } from './tidy';

const made = JSON.parse(readFileSync(process.env.MADE ?? new URL('./made.json', import.meta.url), 'utf8')) as {
  sound: Record<string, number[]> & { tune: number };
  whole: Record<string, { song: Told; rhythm: unknown }>;
  marks: string[];
};

/** n numbers from 0 to 1, by their place alone. */
function noise(seed: number, n: number): Float64Array {
  const out = new Float64Array(n);
  for (let i = 0; i < n; i++) {
    let x = Math.imul(i ^ ((seed * 7919) % 2 ** 32), 0x9e3779b1);
    x = Math.imul(x ^ (x >>> 15), 0x85ebca77);
    x = Math.imul(x ^ (x >>> 13), 0xc2b2ae3d);
    out[i] = ((x ^ (x >>> 16)) >>> 0) / 2 ** 32;
  }
  return out;
}

const TONES: Record<number, number[]> = { [MAJ]: [0, 4, 7], [MIN]: [0, 3, 7], [SUS]: [0, 5, 7], [DIM]: [0, 3, 6] };
const family = (c: number) => Math.floor(c / 12) * 12;

/** made.py's `song`, line by line. */
function song(seed: number): { heard: Heard; onset: Mat; bars: Grid } {
  const dice = noise(seed * 1000 + 1, 40000);
  let thrown = 0;
  const die = () => dice[thrown++];
  const pick = (n: number) => Math.trunc(die() * n);
  const table = (from: number, n: number, k: number, of: (x: number) => number): Mat => ({ n, k, v: noise(seed * 1000 + from, n * k).map(of) });
  const step = 15 + pick(30);
  const size = [4, 4, 4, 3, 6][pick(5)];
  const third = [1, 0.6, 0.35, 0.12][pick(4)];
  const parts = pick(3);
  const key = pick(12);
  const on = (steps: number) => (key + steps) % 12;
  const usual = [key, on(5), on(7), MIN + on(9), MIN + on(2), MIN + on(4), on(10), SUS + key, DIM + on(11), on(3), on(8)];
  const kinds = Array.from({ length: 2 + pick(2) }, () =>
    Array.from({ length: 4 }, () => {
      const [a, b] = [usual[pick(4 + pick(8))], usual[pick(4 + pick(8))]];
      const first = pick(3) ? size : Math.floor(size / 2);
      return Array.from({ length: size }, (_, i) => (i < first ? a : b));
    }).flat(),
  );
  let told: number[] = [];
  for (let n = 5 + pick(6); n > 0; n--) {
    told = told.concat(kinds[pick(kinds.length)]);
    if (!pick(6)) told = told.concat(told.slice(-size + pick(2)));
  }
  const beats = told.length;
  const heard = told.map((c) => (pick(14) ? c : usual[pick(11)]));
  const early = pick(3) === 0;
  const seconds = (beats * step + pick(40)) / 50;
  const frames = Math.trunc((seconds * 22050) / 2048) + 1;
  const quiet = pick(4) ? [0, 0] : [pick(beats), 2 + pick(8)];
  const at = Array.from({ length: frames }, (_, i) => Math.min(Math.floor((Math.floor((i * 2048 * 50) / 22050) + (early ? Math.floor(step / 2) : 0)) / step), beats - 1));
  const sounds = parts ? ['h', 'w'] : ['w'];
  const d: Heard & Record<string, unknown> = { seconds, tune: (pick(100) - 50) / 128, rms: [] };
  const clear = 2 + 4 * die();
  ['btc', 'two'].flatMap((m) => sounds.map((s) => `${m}_${s}_n`)).forEach((name, i) => {
    const p = table(10 + i, frames, 170, (x) => -3 - 4 * x);
    const plus = noise(seed * 1000 + 20 + i, beats);
    at.forEach((b, f) => {
      const c = heard[b];
      if (b >= quiet[0] && b < quiet[0] + quiet[1]) return void (p.v[f * 170 + 169] += clear);
      const q = { [MAJ]: [1, 1, 9, 8], [MIN]: [0, 0, 6, 1], [SUS]: [13, 12, 13, 1], [DIM]: [2, 11, 10, 2] }[family(c)]!;
      p.v[f * 170 + (c % 12) * 14 + q[Math.trunc(plus[b] * 4)]] += clear;
      p.v[f * 170 + (c % 12) * 14 + q[0]] += clear / 2;
    });
    d[name] = p;
  });
  sounds.forEach((s, i) => {
    const c = table(30 + i, frames, 12, (x) => x / 4);
    at.forEach((b, f) => TONES[family(heard[b])].forEach((tone, j) => (c.v[f * 12 + ((heard[b] + tone) % 12)] += j === 1 ? third : 1)));
    d[`chroma_${s}`] = c;
  });
  const bass = table(40, frames, 12, (x) => x / 4);
  at.forEach((b, f) => (bass.v[f * 12 + ((heard[b] + (b % 7 === 3 ? TONES[family(heard[b])][1] : 0)) % 12)] += 1));
  if (parts) Object.assign(d, { bass, bassloud: noise(seed * 1000 + 41, frames).map((x) => 0.25 + x) });
  else d.bass_w = bass;
  if (parts === 2) d.there = { drums: [0, 0.5][pick(2)], guitar: [0.1, 0.9][pick(2)] };
  const beat = table(50, Math.trunc(seconds * 50), 2, (x) => -8 + x);
  const double = pick(3) ? [0, 0] : [pick(beats), 10 + pick(20)];
  for (let b = 0; b < beats; b++) {
    const put = (t: number, k: number, x: number) => (beat.v[Math.min(t, beat.n - 1) * 2 + k] = x);
    // (Python works out what is put before it works out where.)
    const over = (most: number) => [die(), pick(most)];
    if (pick(25)) {
      const [x, late] = over(3);
      put(b * step + late, 0, 3 + x);
    }
    if (b >= double[0] && b < double[0] + double[1]) put(b * step + Math.floor(step / 2), 0, 2 + die());
    if (b % size === 0 && pick(8)) {
      const [x, late] = over(2);
      put(b * step + late, 1, 2 + x);
    }
  }
  d.beat = beat;
  const rms = noise(seed * 1000 + 51, Math.trunc((seconds * 22050) / 512) + 1).map((x) => 0.25 + x / 4);
  const [a, b] = [quiet[0], quiet[0] + quiet[1]].map((x) => Math.trunc((((x * step) / 50) * 22050) / 512));
  for (let i = a; i < Math.min(b, rms.length); i++) rms[i] /= 1024;
  d.rms = rms;
  const grid = [2, 4, 3][pick(3)];
  const places = Array.from({ length: size * grid }, (_, i) => i).filter(() => !pick(2));
  const onset = table(60, Math.trunc(seconds * (22050 / 256)), 88, (x) => x / 2);
  for (let b = 0; b <= beats - size; b += size)
    for (const x of places)
      if (pick(8)) {
        const t = Math.trunc((((b + x / grid) * step) / 50) * (22050 / 256)) + pick(3);
        for (let s = 1 + pick(7); s > 0; s--) {
          const loud = 0.75 + die() / 4;
          const row = Math.min(t + pick(2), onset.n - 1);
          onset.v[row * 88 + 19 + pick(48)] = loud;
        }
      }
  const edges = Array.from({ length: beats }, (_, i) => (i * step) / 50);
  return { heard: d, onset, bars: { seconds, bpm: 3000 / step, beats: edges, per: size, bars: edges.filter((_, i) => i % size === 0), known: !!pick(4), sections: [], capo: 0 } };
}

const told = (seed: number) => {
  const { heard, onset, bars } = song(seed);
  return { song: tell(heard), rhythm: rhythmOf(bars, { onset, bar: 0.6, by: 'made up' }).rhythm };
};
const line = (x: unknown): string =>
  Array.isArray(x) ? `[${x.map(line).join()}]` : x && typeof x === 'object' ? `{${Object.entries(x).sort(([a], [b]) => (a < b ? -1 : 1)).map(([k, v]) => `${k}:${line(v)}`).join()}}` : x === null ? 'none' : typeof x === 'number' ? String(Math.round(x * 1000)) : String(x);
const mark = (o: unknown) => createHash('sha256').update(line(o)).digest('hex').slice(0, 16);

describe('the rules, beside the Python’s', () => {
  it('tell the same song', () => {
    for (const [seed, theirs] of Object.entries(made.whole)) expect(told(Number(seed))).toEqual(theirs);
  });
  it('and of many more the same', () => {
    expect(made.marks.flatMap((m, seed) => (mark(told(seed)) === m ? [] : [seed]))).toEqual([]);
  }, 600_000);
});

describe('the sound’s spectra, beside librosa’s', () => {
  const t = Array.from({ length: 12 * SR }, (_, i) => i / SR);
  const y = new Float64Array(t.length);
  [[40, 52, 56, 59, 64], [45, 57, 60, 64, 69], [43, 55, 59, 62, 67]].forEach((chord, i) => {
    for (const n of chord) for (const over of [1, 2, 3]) for (let j = 4 * i * SR; j < (4 * i + 4) * SR; j++) y[j] += Math.sin(2 * Math.PI * 440 * 2 ** ((n + 0.2 - 69) / 12) * over * t[j]) / over / 20;
  });
  const hiss = noise(7, y.length);
  for (let j = 0; j < y.length; j++) if (Math.floor(t[j] * 2) % 2 === 0 && (t[j] * 2) % 1 < 0.05) y[j] += (hiss[j] - 0.5) * 0.5;
  const sound = Float32Array.from(y);
  const tune = tuningOf(sound);
  const s = new Sound(sound);
  const some = (v: ArrayLike<number>) => Array.from(v).filter((_, i) => i % (Math.max(1, Math.floor(v.length / 150)) | 1) === 0);
  const near = (v: ArrayLike<number>, name: string, room: number) => {
    const mine = some(v);
    expect(mine.length).toBe(made.sound[name].length);
    expect(Math.max(...mine.map((x, i) => Math.abs(x - made.sound[name][i])))).toBeLessThan(room);
  };
  it('tuning', () => expect(tune).toBeCloseTo(made.sound.tune, 3));
  it('what ChordMini is given', () => near(spectrum(s, tune).v, 'spectrum', 0.02));
  it('the twelve notes', () => near(chromaOf(s, tune).v, 'chroma', 0.002));
  it('the bass', () => near(bassOf(s, tune).v, 'bass', 0.002));
  it('what Beat This! is given', () => near(logMel(sound).v, 'mel', 0.001));
  it('how loud it is', () => near(loudness(sound), 'rms', 0.0002));
});

describe('asking the networks', () => {
  it('moves each key back and weighs a window by its middle', async () => {
    const T = 300;
    const spec = mat(T, 156);
    // A line at one bin: each key hears it two bins lower or higher, and says the chord it would be there.
    for (let t = 0; t < T; t++) spec.v[t * 156 + 6 + 2 * 20] = 1;
    const run: Run = async (_, x, [n, w, k]) => {
      const y = new Float32Array(n * w * 170).fill(-20);
      for (let i = 0; i < n * w; i++) {
        const row = x.subarray(i * k, i * k + k);
        const at = row.indexOf(1);
        y[i * 170 + (at < 0 ? 169 : ((at / 2) % 12) * 14 + 1)] = 0;
      }
      return { y };
    };
    const out = await hearChords(run, 'btc', spec);
    for (const t of [0, 53, 54, 200, 299]) {
      const row = Array.from(out.v.subarray(t * 170, t * 170 + 170));
      expect(row.indexOf(Math.max(...row))).toBe(8 * 14 + 1);
      expect(Math.max(...row)).toBeCloseTo(0, 5);
    }
  });
  it('joins the beats’ windows at every length', async () => {
    for (const T of [700, 1488, 1489, 3100]) {
      const mel = mat(T, 128);
      for (let t = 0; t < T; t++) mel.v[t * 128] = t + 1;
      const out = await hearBeats(async (_, x) => ({ y: Float32Array.from({ length: 3000 }, (_, i) => x[Math.floor(i / 2) * 128]) }), mel);
      expect(Array.from(out.v)).toEqual(Array.from({ length: 2 * T }, (_, i) => Math.floor(i / 2) + 1));
    }
  });
  it('puts where notes begin on one clock', async () => {
    const y = new Float32Array(5 * SR);
    y[3 * SR] = 1;
    // (A frame says whether the click lies in its 256 samples.)
    const run: Run = async (_, x) => ({ a1: new Float32Array(172 * 88), a2: Float32Array.from({ length: 172 * 88 }, (_, i) => Number(x.subarray(Math.floor(i / 88) * 256, Math.floor(i / 88) * 256 + 256).some((v) => v > 0.5))) });
    const { onset } = await hearNotes(run, y);
    const at = Array.from({ length: onset.n }, (_, t) => t).filter((t) => onset.v[t * 88]);
    expect(at.length).toBeGreaterThan(0);
    for (const t of at) expect(Math.abs((t * 256) / SR - 3)).toBeLessThan(0.02);
  });
});

// ---------------------------------------------------------------- scripts/ear/test_ear.py's own songs

const [C, F, G, AM] = [0, 5, 7, MIN + 9];
const BEAT = 0.5;
const ROUND = [[C, 4], [AM, 4], [F, 4], [G, 4]];
const times = (song: number[][], n: number) => Array.from({ length: n }, () => song).flat();

function plain(song: number[][], third = 1): Heard {
  const classes = song.flatMap(([c, n]) => Array<number>(n).fill(c));
  const seconds = classes.length * BEAT;
  const frames = Math.trunc(seconds * (22050 / 2048));
  const [p, chroma, bass] = [mat(frames, 170, -9), mat(frames, 12, 0.02), mat(frames, 12, 0.01)];
  for (let i = 0; i < frames; i++) {
    const c = classes[Math.min(Math.trunc(i / (22050 / 2048) / BEAT), classes.length - 1)];
    p.v[i * 170 + (c % 12) * 14 + (family(c) === MAJ ? 1 : 0)] = -0.1;
    TONES[family(c)].forEach((t, j) => (chroma.v[i * 12 + ((c + t) % 12)] = j === 1 ? third : 1));
    bass.v[i * 12 + (c % 12)] = 1;
  }
  const beat = mat(seconds * 50, 2, -8);
  classes.forEach((_, b) => {
    beat.v[b * 50] = 8;
    if (b % 4 === 0) beat.v[b * 50 + 1] = 8;
  });
  return { seconds, tune: 0, btc_h_n: p, two_h_n: p, chroma_h: chroma, bass, bassloud: Array(frames).fill(1), beat, rms: Array(Math.trunc((seconds * 22050) / 512)).fill(0.1) };
}
const at = (o: Told, beat: number) => o.chords.find((c) => c.t <= (beat + 0.5) * BEAT && (beat + 0.5) * BEAT < c.end)!.chord;

describe('a plain song', () => {
  it('is heard as it is, and is a song src/lib/ear.ts takes', () => {
    const o = tell(plain(times(ROUND, 6)));
    expect([1, 5, 9, 13].map((b) => at(o, b))).toEqual(['C', 'Am', 'F', 'G']);
    expect([o.key, o.bar?.beats, o.bpm, o.capo?.fret]).toEqual(['C', 4, 120, 5]);
    expect(earFrom(o, 'audio/x.0123456789abcdef.m4a', 'x').bars.length).toBe(24);
  });
  it('has power chords only where most of it has no third, with its parts and without', () => {
    const bare = plain(times(ROUND, 6), 0.1);
    expect([1, 5, 9, 13].map((b) => at(tell(bare), b))).toEqual(['C5', 'A5', 'F5', 'G5']);
    /** `other`: how likely the chord's minor (or major) sounds to the networks beside it. */
    const alone = (third: number, other = -9) => {
      const { chroma_h, btc_h_n, two_h_n, bass, bassloud: _, ...rest } = plain(times(ROUND, 6), third);
      for (let i = 0; i < btc_h_n!.n; i++) {
        const v = btc_h_n!.v.subarray(i * 170, (i + 1) * 170);
        const top = v.indexOf(Math.max(...v));
        v[top ^ 1] = other;
      }
      return tell({ ...rest, chroma_w: chroma_h, btc_w_n: btc_h_n, two_w_n: two_h_n, bass_w: bass });
    };
    expect([1, 5, 9, 13].map((b) => at(alone(0.1, -3), b))).toEqual(['C5', 'A5', 'F5', 'G5']);
    // Thirds that aren't soft are there, and so are soft ones the networks plainly hear.
    for (const o of [alone(0.45, -3), alone(0.1)]) expect([1, 5, 9, 13].map((b) => at(o, b))).toEqual(['C', 'Am', 'F', 'G']);
  });
  it('of soft thirds that fit no key is an amplifier’s', () => {
    const o = tell(plain(times([[5, 4], [10, 4], [8, 2], [1, 2], [5, 4]], 5), 0.36));
    expect([...[1, 5, 8, 10].map((b) => at(o, b)), o.key]).toEqual(['F5', 'Bb5', 'Ab5', 'Db5', 'Fm']);
  });
  it('that nobody beats is counted slow and without bars', () => {
    const o = tell({ ...plain(times(ROUND, 6)), there: { drums: 0, guitar: 0.1 } });
    expect([o.bpm, o.bar, o.bars, o.noGuitar]).toEqual([60, null, undefined, true]);
  });
  it('without a beat to go by still has its chords', () => {
    const { beat: _, ...d } = plain(times(ROUND, 4));
    expect(tell(d).chords.length).toBeGreaterThan(10);
  });
});

describe('the tidy-up’s rules', () => {
  const grid = Array.from({ length: 17 }, (_, i) => i * BEAT);
  const E = (n: number, fill: number) => mat(n, 49, fill);
  const word = (from: number, to: number, c: number, raw: number, chord: Chord | null = [c % 12, '', c % 12]): Word => ({ t: from * BEAT, end: to * BEAT, from, to, class: c, chord, raw });
  it('a chord heard three ways on one root is told by its root', () => {
    const e = E(8, -9);
    for (let i = 0; i < 4; i++) for (const c of [9, SUS + 9, MIN + 9]) e.v[i * 49 + c] = -1.1;
    for (let i = 4; i < 8; i++) for (const c of [C, G, F]) e.v[i * 49 + c] = -1.1;
    const [a, b] = rootOnly([word(0, 4, SUS + 9, 0.33, [9, 'sus4', 9]), word(4, 8, C, 0.33)], e);
    expect([a.chord, b.chord, b.raw]).toEqual([[9, '5', 9], [0, '', 0], 0.33]);
    expect(sure(a.raw)).toBeGreaterThan(SET.root);
  });
  it('beats with nothing of their chord are cut out of it', () => {
    const e = E(12, -9);
    for (let i = 0; i < 12; i++) e.v[i * 49] = i < 8 ? -0.1 : -3;
    for (let i = 8; i < 12; i++) for (const c of [F, G, 2, 4]) e.v[i * 49 + c] = -1;
    const w = [word(0, 12, C, 0.7)];
    const [a, b] = faded(w, { E: e, grid });
    expect([a.to, a.end, b.from, b.t, b.end]).toEqual([8, 4, 8, 4, 6]);
    expect(sure(b.raw)).toBeLessThan(SET.shown);
    for (const i of [10, 11]) e.v[i * 49] = 2;
    expect(faded(w, { E: e, grid })).toEqual(w);
  });
  it('a third nobody hears is the key’s', () => {
    const path = [C, C, MIN + F, MIN + F, G, G];
    const loud = (x: number) => new Map<number, [number, number]>([[C, [0.6, 30]], [F, [x, 20]], [G, [0.6, 20]]]);
    expect(keysThird(path, loud(0.1), 0)).toEqual([C, C, F, F, G, G]);
    expect(keysThird(path, loud(0.5), 0)).toEqual(path);
  });
  it('a third in doubt is the one heard elsewhere, or left out', () => {
    const path = [C, C, C, C, 9, 9, 9, 9, AM, AM, AM, AM, G, G, G, G];
    const e = E(16, -9);
    path.forEach((c, i) => (e.v[i * 49 + c] = -0.1));
    for (let i = 4; i < 8; i++) e.v[i * 49 + AM] = -1.5;
    const chroma = mat(100, 12, 0.01);
    for (let i = 0; i < 100; i++) chroma.v[i * 12 + 9] = chroma.v[i * 12 + 4] = 1;
    const S = mat(16, 16);
    for (let i = 0; i < 16; i++) S.v[i * 17] = 1;
    const r: Pick<Through, 'S' | 'E' | 'grid' | 'key' | 'long'> = { S, E: e, grid, key: 0, long: Array(16).fill(1) };
    const d = { chroma_h: chroma } as unknown as Heard;
    expect(doubtful(d, r, path).path.slice(4, 8)).toEqual([AM, AM, AM, AM]);
    const alone = path.map((c) => (c === AM ? C : c));
    const o = doubtful(d, r, alone);
    expect([o.path, o.bare.flatMap((x, i) => (x ? [i] : []))]).toEqual([alone, [4, 5, 6, 7]]);
  });
  it('a beat hardly heard between two alike is no chord', () => {
    const w = (raw: number, long = 1) => [word(0, 4, MIN + 4, 0.9), word(4, 4 + long, AM, raw), word(4 + long, 12, MIN + 4, 0.9)];
    expect(flickers(w(0.02), grid).map((o) => [o.from, o.to, o.end])).toEqual([[0, 12, 6]]);
    for (const x of [w(0.95), w(0.02, 2)]) expect(flickers(x, grid)).toEqual(x);
  });
  it('rounds agree unless one is plainly otherwise', () => {
    const usual = [C, C, G, G, C, C, G, G, C, C, G, G];
    const e = E(12, -4);
    usual.forEach((c, i) => (e.v[i * 49 + c] = -0.5));
    const path = usual.map((c, i) => (i === 6 ? AM : c));
    e.v[6 * 49 + AM] = -0.4;
    expect(agree(path, e, [[[0, 4], [4, 8], [8, 12]]])[6]).toBe(G);
    [e.v[6 * 49 + AM], e.v[6 * 49 + G]] = [0, -5];
    expect(agree(path, e, [[[0, 4], [4, 8], [8, 12]]])[6]).toBe(AM);
  });
  it('one name for a chord in every round', () => {
    const w = ['7', '', '7'].map((q, i) => word(4 * i, 4 * i + 4, C, 0.5, [0, q, 0]));
    expect(sameNames(w, 12, [[[0, 4], [4, 8], [8, 12]]]).map((o) => o.chord![1])).toEqual(['7', '7', '7']);
  });
  it('a capo only where it opens plainly more of the song', () => {
    expect(capo([[[0, '', 0], 60], [[7, '', 7], 60]])!.fret).toBe(0);
    const high = capo([[[1, '', 1], 60], [[8, '', 8], 60], [[10, 'm', 10], 60], [[6, '', 6], 60]])!;
    expect([high.fret, high.shapes.get(keyOf([1, '', 1]))]).toEqual([6, 'G']);
    expect(capo([[[11, '', 11], 9], [[4, '', 4], 90], [[9, '', 9], 90], [[8, '', 8], 9]], 4)!.shapes.get('8||8')).toBe('G#');
  });
  it('bars of many lengths are no bars', () => {
    const even = Array.from({ length: 81 }, (_, i) => i);
    expect(counted(Array.from({ length: 20 }, (_, i) => 4 * i), even)).toBe(true);
    expect(counted([0, 4, 7, 11, 16, 20, 23, 27, 32], even)).toBe(false);
  });
});

describe('numpy’s small change', () => {
  it('rounds as Python does', () => expect([round(0.125, 2), round(2.675, 2), round(-12.5, 0), round(0.5, 0), round(1.5, 0), round(0.0005, 3), round(1e-9, 2)]).toEqual([0.12, 2.67, -12, 0, 2, 0.001, 0]));
  it('has halves as numpy has them', () => expect([1.0001, -0.3, 1e-6, 6e-8, 2049, 2051, 1e-9].map(half)).toEqual([1, -0.300048828125, 1.0132789611816406e-6, 5.960464477539063e-8, 2048, 2052, 0]));
  it('and percentiles', () => expect([percentile([4, 1, 3, 2], 90), percentile([1], 99)]).toEqual([3.7, 1]));
  it('a beat’s mean counts a frame by how much of it lies there', () => expect(Array.from(perBeat({ n: 3, k: 1, v: new Float64Array([1, 2, 3]) }, [0, 1.5 / (22050 / 2048)]).v)[0]).toBeCloseTo((0.5 + 2) / 1.5, 9));
  it('knows its classes', () => expect(NONE).toBe(48));
});
