/**
 * For the tests, not part of the app: a Guitar Pro 3, 4 or 5 file built byte by byte from the published descriptions of the format, with a song nobody
 * wrote. Every version is given everything it can hold, so that a field read wrong spoils what follows.
 */
export type V = '3.00' | '4.00' | '4.06' | '5.00' | '5.10';
export const VERSIONS: V[] = ['3.00', '4.00', '4.06', '5.00', '5.10'];
export const major = (v: V) => Number(v[0]);

const i32 = (...ns: number[]) => ns.flatMap((n) => [n & 255, (n >> 8) & 255, (n >> 16) & 255, (n >> 24) & 255]);
const zeros = (n: number) => Array<number>(n).fill(0);
const chars = (s: string) => [...s].map((c) => c.charCodeAt(0));
const boxed = (s: string, box: number) => [s.length, ...chars(s), ...zeros(box - s.length)];
const text = (s: string) => [...i32(s.length + 1), s.length, ...chars(s)];
const i8 = (n: number) => n & 255;

export interface N {
  s: number;
  f?: number;
  /** 1 plays, 2 is tied, 3 is dead. */
  kind?: number;
  /** Everything a note can carry that a Score can't. */
  dressed?: boolean;
  slide?: number;
  bend?: number[];
}
export interface B {
  /** -2 whole … 3 a 32nd. */
  value?: number;
  dot?: boolean;
  tuplet?: number;
  rest?: boolean;
  empty?: boolean;
  notes?: N[];
  dressed?: boolean;
  bpm?: number;
  chord?: 'plain' | 'full' | 'name';
}
export interface Bar {
  sig?: [number, number];
  open?: boolean;
  /** As the version writes it: 3 and 4 the times it goes back, 5 the times it is played. */
  close?: number;
  ending?: number;
  marker?: string;
  key?: boolean;
}
export interface Track {
  name: string;
  drums?: boolean;
  /** High string first, as in the file. */
  tuning: number[];
  capo?: number;
  /** By bar, then voice (version 5 has two). */
  bars: B[][][];
}

const bend = (points: number[]) => [1, ...i32(Math.max(...points), points.length), ...points.flatMap((p, i) => [...i32(i * 10, p), 0])];

function note(v: V, n: N): number[] {
  const m = major(v);
  const d = !!n.dressed;
  const effects = d || n.bend || n.slide !== undefined;
  const out = [0x20 | (d ? 0x01 | 0x02 | 0x04 | 0x10 | 0x80 : 0) | (effects ? 0x08 : 0), n.kind ?? 1];
  if (d && m < 5) out.push(0, 3);
  if (d) out.push(7);
  out.push(i8(n.f ?? 0));
  if (d) out.push(1, i8(-1));
  if (m > 4) out.push(...(d ? zeros(8) : []), 0);
  if (!effects) return out;
  out.push((n.bend ? 1 : 0) | (m === 3 && n.slide ? 4 : 0) | (d ? 0x02 | 0x08 | 0x10 : 0));
  if (m > 3) out.push((n.slide !== undefined ? 8 : 0) | (d ? 0x01 | 0x02 | 0x04 | 0x10 | 0x20 | 0x40 : 0));
  if (n.bend) out.push(...bend(n.bend));
  if (d) out.push(5, 6, 1, 2, ...(m > 4 ? [1] : []));
  if (m > 3 && d) out.push(2);
  if (m > 3 && n.slide !== undefined) out.push(i8(n.slide));
  // An artificial harmonic, which in version 5 says its note, its sharp and its octave.
  if (m > 3 && d) out.push(...(m > 4 ? [2, 4, 0, 1] : [15]), 7, 1);
  return out;
}

function chord(v: V, kind: B['chord']): number[] {
  if (kind === 'name') return [0, ...text('Em'), ...i32(0)];
  if (kind === 'plain') return [0, ...text('Em'), ...i32(1, 0, 0, 0, 2, 2, 0)];
  const wide = major(v) === 3;
  const n = (x: number) => (wide ? i32(x) : [i8(x)]);
  return [1, 1, 0, 0, 0, ...n(4), ...n(1), ...n(0), ...i32(4, 0), 0, ...boxed('Em7', 22), ...n(0), ...n(0), ...n(0), ...i32(1), ...(wide ? i32(0, 3, 0, 2, 2, 0) : i32(0, 3, 0, 2, 2, 0, -1)), ...n(1), ...(wide ? i32(1, 0, 1, 0, 5, 0) : zeros(15)), 1, 1, 1, 1, 1, 1, 1, 0, ...(wide ? [] : [...zeros(7), 1])];
}

/** What a mix table says when only the volume and maybe the tempo change. */
function mix(v: V, bpm: number | undefined): number[] {
  const m = major(v);
  const no = i8(-1);
  return [no, ...(m > 4 ? [...i32(-1, -1, -1), ...i32(0)] : []), 12, no, no, no, no, no, ...(m > 4 ? text('slower') : []), ...i32(bpm ?? -1), 1, ...(bpm === undefined ? [] : [0, ...(v === '5.10' ? [0] : [])]), ...(m > 3 ? [1] : []), ...(m > 4 ? [no] : []), ...(v === '5.10' ? [...text('Box'), ...text('Amp')] : [])];
}

function beat(v: V, b: B): number[] {
  const m = major(v);
  const mixed = b.bpm !== undefined || b.dressed;
  const flags = (b.dot ? 1 : 0) | (b.chord ? 2 : 0) | (b.dressed ? 4 | 8 : 0) | (mixed ? 0x10 : 0) | (b.tuplet ? 0x20 : 0) | (b.rest || b.empty ? 0x40 : 0);
  const out = [flags];
  if (b.rest || b.empty) out.push(b.empty ? 0 : 2);
  out.push(i8(b.value ?? 0));
  if (b.tuplet) out.push(...i32(b.tuplet));
  if (b.chord) out.push(...chord(v, b.chord));
  if (b.dressed) {
    out.push(...text('hum'), 0x20 | 0x40 | 0x10 | 0x02);
    // Version 3: tapped, with four bytes more; a stroke. 4 and 5: tapped, the whammy bar, a stroke, a pick stroke.
    out.push(...(m === 3 ? [1, ...i32(0), 0, 4] : [0x01 | 0x02 | 0x04, 1, ...bend([0, -100, 0]), 0, 4, 1]));
  }
  if (mixed) out.push(...mix(v, b.bpm));
  const notes = [...(b.notes ?? [])].sort((x, y) => x.s - y.s);
  out.push(notes.reduce((bits, n) => bits | (0x40 >> (n.s - 1)), 0), ...notes.flatMap((n) => note(v, n)));
  if (m > 4) out.push(1, b.dressed ? 0x08 : 0, ...(b.dressed ? [2] : []));
  return out;
}

export function gp(v: V, bars: Bar[], tracks: Track[], o: { bpm?: number; title?: string; header?: string; signs?: Record<number, number> } = {}): Uint8Array {
  const m = major(v);
  const five = m > 4;
  const late = v === '5.10';
  const info = [o.title ?? 'Tin Boats', 'in the rain', 'The Made Up Band', 'Kettles', 'words', ...(five ? ['music'] : []), 'nobody', 'A. Tester', 'slowly'];
  const out = [...boxed(o.header ?? `FICHIER GUITAR PRO v${v}`, 30), ...info.flatMap(text), ...i32(2), ...text('one'), ...text('')];
  if (!five) out.push(1);
  if (m > 3) out.push(...i32(1), ...[1, 2, 3, 4, 5].flatMap((n) => [...i32(n), ...i32(n === 1 ? 3 : 0), ...(n === 1 ? chars('la ') : [])]));
  if (late) out.push(...i32(100, 0), ...zeros(11));
  if (five) out.push(...i32(210, 297, 10, 10, 15, 10, 100), 255, 1, ...['%T', '%S', '%A', '%B', 'w', 'm', 'wm', 'c', 'cc', 'p'].flatMap(text), ...text('Moderate'));
  out.push(...i32(o.bpm ?? 96));
  if (late) out.push(0);
  out.push(...(m === 3 ? i32(1) : m === 4 ? [...i32(1), 0] : [1, ...i32(0)]));
  for (let c = 0; c < 64; c++) out.push(...i32(25), 13, 8, 0, 0, 0, 0, 0, 0);
  if (five) out.push(...Array.from({ length: 19 }, (_, n) => [(o.signs?.[n] ?? -1) & 255, ((o.signs?.[n] ?? -1) >> 8) & 255]).flat(), ...i32(0));
  out.push(...i32(bars.length, tracks.length));
  bars.forEach((b, i) => {
    if (five && i) out.push(0);
    out.push((b.sig ? 3 : 0) | (b.open ? 4 : 0) | (b.close ? 8 : 0) | (b.ending ? 0x10 : 0) | (b.marker ? 0x20 : 0) | (b.key ? 0x40 : 0));
    if (b.sig) out.push(...b.sig);
    if (b.close) out.push(b.close);
    if (b.ending && !five) out.push(b.ending);
    if (b.marker) out.push(...text(b.marker), 255, 0, 0, 0);
    if (b.key) out.push(2, 0);
    if (five) out.push(...(b.sig ? [2, 2, 2, 2] : []), b.ending ?? 0, 0);
  });
  tracks.forEach((t, i) => {
    if (five && (i === 0 || !late)) out.push(0);
    out.push(t.drums ? 1 : 0, ...boxed(t.name, 40), ...i32(t.tuning.length), ...i32(...t.tuning, ...zeros(7 - t.tuning.length)), ...i32(1, t.drums ? 10 : i + 1, i + 2, 24, t.capo ?? 0), 255, 0, 0, 0);
    if (five) out.push(3, 0, 0, 0, 100, ...i32(0, 0, 100), ...zeros(12), ...i32(-1, -1, -1), ...(late ? [...i32(-1), 0, 0, 0, 0, ...text('Clean'), ...text('Amp')] : [0, 0, 0]));
  });
  if (five) out.push(...(late ? [0] : [0, 0]));
  bars.forEach((_, i) =>
    tracks.forEach((t) => {
      for (let voice = 0; voice < (five ? 2 : 1); voice++) {
        const beats = t.bars[i]?.[voice] ?? (voice ? [{ empty: true }] : []);
        out.push(...i32(beats.length), ...beats.flatMap((b) => beat(v, b)));
      }
      if (five) out.push(0);
    }),
  );
  if (!five) out.push(...i32(0));
  return new Uint8Array(out);
}

export const GUITAR = [64, 59, 55, 50, 45, 38];
export const one = (s: number, f: number, more: Partial<N> = {}): B => ({ notes: [{ s, f, ...more }] });
export const simple = (v: V, ...bars: B[][]) => gp(v, bars.map((_, i) => (i ? {} : { sig: [4, 4] as [number, number] })), [{ name: 'Guitar', tuning: GUITAR, bars: bars.map((b) => [b]) }]);
