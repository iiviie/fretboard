import { describe, expect, it } from 'vitest';
import { readGp5, scoreFromGp5 } from './gp5';

/**
 * A Guitar Pro file built byte by byte from the published descriptions of the format, with a song nobody
 * wrote. Every version is given everything it can hold, so that a field read wrong spoils what follows.
 */
type V = '3.00' | '4.00' | '4.06' | '5.00' | '5.10';
const VERSIONS: V[] = ['3.00', '4.00', '4.06', '5.00', '5.10'];
const major = (v: V) => Number(v[0]);

const i32 = (...ns: number[]) => ns.flatMap((n) => [n & 255, (n >> 8) & 255, (n >> 16) & 255, (n >> 24) & 255]);
const zeros = (n: number) => Array<number>(n).fill(0);
const chars = (s: string) => [...s].map((c) => c.charCodeAt(0));
const boxed = (s: string, box: number) => [s.length, ...chars(s), ...zeros(box - s.length)];
const text = (s: string) => [...i32(s.length + 1), s.length, ...chars(s)];
const i8 = (n: number) => n & 255;

interface N {
  s: number;
  f?: number;
  /** 1 plays, 2 is tied, 3 is dead. */
  kind?: number;
  /** Everything a note can carry that a Score can't. */
  dressed?: boolean;
  slide?: number;
  bend?: number[];
}
interface B {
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
interface Bar {
  sig?: [number, number];
  open?: boolean;
  /** As the version writes it: 3 and 4 the times it goes back, 5 the times it is played. */
  close?: number;
  ending?: number;
  marker?: string;
  key?: boolean;
}
interface Track {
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

function gp(v: V, bars: Bar[], tracks: Track[], o: { bpm?: number; title?: string; header?: string } = {}): Uint8Array {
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
  if (five) out.push(...Array<number>(38).fill(255), ...i32(0));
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

const GUITAR = [64, 59, 55, 50, 45, 38];
const one = (s: number, f: number, more: Partial<N> = {}): B => ({ notes: [{ s, f, ...more }] });
const simple = (v: V, ...bars: B[][]) => gp(v, bars.map((_, i) => (i ? {} : { sig: [4, 4] as [number, number] })), [{ name: 'Guitar', tuning: GUITAR, bars: bars.map((b) => [b]) }]);
const shape = (s: ReturnType<typeof scoreFromGp5>) => s.measures.map((m) => m.events.map((e) => `${e.t}+${e.dur} ${e.rest ? 'rest' : e.notes.map((n) => `${n.string}:${n.dead ? 'x' : n.fret}${n.tied ? 't' : ''}`).join(' ')}`));

describe.each(VERSIONS)('a Guitar Pro %s file', (v) => {
  const five = major(v) > 4;

  it('with all that its version can hold in it: every field is stepped over rightly', () => {
    const full: B = { value: 1, dressed: true, chord: 'full', bpm: 80, notes: [{ s: 1, f: 3, dressed: true, bend: [0, 100, 0], slide: 1 }, { s: 6, f: 0, dressed: true }] };
    const bars: Bar[] = [{ sig: [4, 4], key: true, marker: 'Verse', open: true }, { close: five ? 3 : 2, ending: five ? 0b011 : 2 }, { sig: [3, 4], ending: five ? 0b100 : 3, marker: 'Coda' }];
    const file = gp(v, bars, [
      { name: 'Lead', tuning: GUITAR, capo: 2, bars: [[[full, { ...one(2, 5), value: 1 }, { rest: true, value: -1 }, { ...one(3, 7), chord: 'name' }]], [[{ ...full, bpm: undefined }, { ...one(1, 1), value: -2, dressed: true }]], [[one(1, 1), one(1, 2), { ...one(4, 9), chord: five || major(v) === 4 ? 'full' : 'plain' }]]] },
      { name: 'Drums', drums: true, tuning: [0, 0, 0, 0, 0, 0], bars: [[[one(1, 36), one(2, 38)]], [[one(1, 36)]], [[{ ...one(1, 36), bpm: 120 }]]] },
      { name: 'Bass', tuning: [43, 38, 33, 28], bars: [[[{ ...one(4, 3), value: -2 }]], [[{ rest: true, value: -2 }]], [[{ ...one(3, 5), value: -1, dot: true }]]] },
    ]);
    const song = readGp5(file);
    expect(song.bars).toEqual([
      { signature: [4, 4], marker: 'Verse', repeatStart: true, plays: 0, endings: [] },
      { signature: [4, 4], marker: '', repeatStart: false, plays: 3, endings: [1, 2] },
      { signature: [3, 4], marker: 'Coda', repeatStart: false, plays: 0, endings: [3] },
    ]);
    const s = scoreFromGp5('own-a', file);
    expect(s).toMatchObject({ id: 'own-a', title: 'Tin Boats', subtitle: 'in the rain', artist: 'The Made Up Band', arranger: 'A. Tester', bpm: 80, beatsPerBar: 4, beatType: 4, tuning: [38, 45, 50, 55, 59, 64], capo: 2, melody: 'instrument', instrument: 'Lead', part: 0 });
    expect(s.source).toBeUndefined();
    expect(s.tracks).toEqual([{ index: 0, name: 'Lead', vocal: false }, { index: 1, name: 'Bass', vocal: false }]);
    expect(s.sections).toEqual([{ measure: 0, label: 'Verse' }, { measure: 2, label: 'Coda' }]);
    // The last one is written over the drums, and counts for all.
    expect(s.tempoMap).toEqual([{ beat: 0, bpm: 80 }, { beat: 8.5, bpm: 120 }]);
    expect(shape(s)).toEqual([
      ['0+0.5 5:3 0:0', '0.5+0.5 4:5', '1+2 rest', '3+1 3:7'],
      ['4+0.5 5:3 0:0', '4.5+4 5:1'],
      ['8.5+1 5:1', '9.5+1 5:2', '10.5+1 2:9'],
    ]);
    expect(s.measures.map((m) => [m.number, m.start, m.beats])).toEqual([['1', 0, 4], ['2', 4, 4.5], ['3', 8.5, 3]]);
    expect(s.measures[0].events[0].notes[0]).toEqual({ string: 5, fret: 3, tied: false, slide: true, bend: 1, bendBack: true });
    const bass = scoreFromGp5('own-a', file, 1);
    expect(bass).toMatchObject({ part: 1, instrument: 'Bass', tuning: [28, 33, 38, 43], totalBeats: 11.5 });
    expect(bass.capo).toBeUndefined();
    expect(shape(bass)).toEqual([['0+4 0:3'], ['4+4 rest'], ['8.5+3 1:5']]);
    expect(bass.measures[2].events[0]).toMatchObject({ type: 'half', dots: 1 });
    // A part that isn't there: the first.
    expect(scoreFromGp5('own-a', file, 7).part).toBe(0);
  });

  it('note values, dots, tuplets, rests, dead notes, and ties that name no fret', () => {
    const t = { value: 1, tuplet: 3 };
    const s = scoreFromGp5('x', simple(v, [{ ...one(1, 12), ...t }, { ...one(1, 0, { kind: 2 }), ...t }, { rest: true, ...t }, { ...one(2, 5), value: 0, dot: true }, { ...one(2, 0, { kind: 3 }), value: 1 }, { ...one(3, 2), value: 2 }, { ...one(3, 4), value: 3 }, { ...one(3, 5), value: 3 }, { rest: true, value: 1 }], [{ ...one(3, 0, { kind: 2 }), value: -2 }]));
    const e = s.measures[0].events;
    expect(e.map((x) => [x.type, x.dots, x.rest])).toEqual([['eighth', 0, false], ['eighth', 0, false], ['eighth', 0, true], ['quarter', 1, false], ['eighth', 0, false], ['16th', 0, false], ['32nd', 0, false], ['32nd', 0, false], ['eighth', 0, true]]);
    expect(e.map((x) => x.t)).toEqual([0, 1 / 3, 2 / 3, 1, 2.5, 3, 3.25, 3.375, 3.5]);
    expect(e[1].notes).toEqual([{ string: 5, fret: 12, tied: true, slide: false }]);
    expect(e[4].notes[0]).toMatchObject({ string: 4, dead: true });
    // Over the bar line it is still the fret it was.
    expect(s.measures[1].events[0].notes[0]).toMatchObject({ fret: 5, tied: true });
    expect(e.map((x) => x.beam)).toEqual(['begin', 'end', undefined, undefined, undefined, 'begin', 'continue', 'end', undefined]);
  });

  it('a slide counts when it goes to the next note, not when it comes from nowhere', () => {
    const kinds = five ? [1, 2, 4, 16] : major(v) === 4 ? [1, 2, 3, -1] : [1, 1, 0, 0];
    const s = scoreFromGp5('x', simple(v, kinds.map((slide) => one(2, 5, { slide }))));
    expect(s.measures[0].events.map((e) => e.notes[0].slide)).toEqual([true, true, false, false]);
  });

  it('a pickup is as long as its longest part; an empty bar is a rest as long as the bar', () => {
    const file = gp(v, [{ sig: [3, 4] }, {}, {}], [
      { name: '', tuning: GUITAR, bars: [[[one(1, 0)]], [[{ empty: true }]], [[{ ...one(1, 3), value: -1, dot: true }]]] },
      { name: 'Two', tuning: GUITAR, bars: [[[one(1, 0), one(1, 1)]], [[]], [[]]] },
    ]);
    const s = scoreFromGp5('x', file);
    expect(s.measures.map((m) => [m.start, m.beats])).toEqual([[0, 2], [2, 3], [5, 3]]);
    expect(shape(s)[1]).toEqual(['2+3 rest']);
    expect(s.tracks?.map((x) => x.name)).toEqual(['Part 1', 'Two']);
  });

  it('cut off anywhere, it says so in one sentence', () => {
    const file = simple(v, [one(1, 3), { ...one(2, 5, { dressed: true, bend: [0, 100] }), dressed: true, chord: 'full' }]);
    // What may be missing: the count of chord diagrams (3 and 4), the last line break (5).
    for (let n = 32; n < file.length - (five ? 1 : 4); n++) expect(() => readGp5(file.slice(0, n)), `${n} bytes`).toThrow(/^That file is damaged or cut short, so it can’t be read\.$/);
    expect(readGp5(file.slice(0, file.length - (five ? 1 : 4))).bars).toHaveLength(1);
  });

  it('with any byte wrong: read, or refused in a sentence, and soon', () => {
    const file = simple(v, [one(1, 3), { ...one(2, 5, { dressed: true, bend: [0, 100] }), dressed: true, chord: 'full', bpm: 70 }], [one(3, 3)]);
    const started = Date.now();
    for (let i = 0; i < file.length; i++)
      for (const x of [0, 1, 0x7f, 0x80, 0xff]) {
        const bad = file.slice();
        bad[i] = x;
        try {
          const s = scoreFromGp5('x', bad);
          for (const e of s.measures.flatMap((m) => m.events)) if (!(e.dur > 0) || e.notes.some((n) => !(n.fret >= 0 && n.string >= 0))) throw new TypeError(`byte ${i} = ${x}`);
        } catch (e) {
          expect((e as Error).message, `byte ${i} = ${x}`).toMatch(/^(That|This|Guitar Pro) .*\.$/);
        }
      }
    expect(Date.now() - started).toBeLessThan(10_000);
  });
});

describe('Guitar Pro files, all versions', () => {
  it('two voices are one line: a note wins over a rest, notes at one time are one chord', () => {
    const file = gp('5.10', [{ sig: [4, 4] }], [{ name: 'Guitar', tuning: GUITAR, bars: [[[{ rest: true }, one(1, 3), { ...one(1, 5), value: -1 }], [{ ...one(6, 0), value: -1 }, one(5, 2), one(1, 9)]]] }]);
    expect(shape(scoreFromGp5('x', file))).toEqual([['0+2 0:0', '1+1 5:3', '2+2 5:5 1:2', '3+1 5:9']]);
  });

  it('a tie with nothing before it is a played note', () => {
    expect(scoreFromGp5('x', simple('4.06', [one(1, 7, { kind: 2 })])).measures[0].events[0].notes[0]).toMatchObject({ fret: 7, tied: false });
  });

  it('names in UTF-8 or in Windows’ alphabet, and one with no title', () => {
    expect(scoreFromGp5('x', gp('5.10', [{ sig: [4, 4] }], [{ name: 'G', tuning: GUITAR, bars: [[[one(1, 1)]]] }], { title: 'Caf\u00e9' })).title).toBe('Café');
    expect(scoreFromGp5('x', gp('5.10', [{ sig: [4, 4] }], [{ name: 'G', tuning: GUITAR, bars: [[[one(1, 1)]]] }], { title: 'Caf\u00c3\u00a9' })).title).toBe('Café');
    expect(scoreFromGp5('x', gp('3.00', [{ sig: [4, 4] }], [{ name: 'G', tuning: GUITAR, bars: [[[one(1, 1)]]] }], { title: '' })).title).toBe('Untitled');
  });

  it('says what it is when there is no tab in it, or it is another kind of file', () => {
    const drums: Track = { name: 'Drums', drums: true, tuning: [0, 0, 0, 0, 0, 0], bars: [[[one(1, 36)]]] };
    expect(() => scoreFromGp5('x', gp('5.10', [{ sig: [4, 4] }], [drums]))).toThrow('This file has no part for strings, so there is no tab in it.');
    expect(() => scoreFromGp5('x', simple('4.06', [{ rest: true }]))).toThrow('This file has no notes in it.');
    const named = (header: string) => () => readGp5(gp('4.06', [{}], [], { header }));
    expect(named('FICHIER GUITARE PRO v1.04')).toThrow('That Guitar Pro file is too old to be read here.');
    expect(named('FICHIER GUITAR PRO v2.21')).toThrow('That Guitar Pro file is too old to be read here.');
    expect(named('FICHIER GUITAR PRO v9.00')).toThrow('Guitar Pro 9 files like this one can’t be read.');
    expect(named('SOMETHING ELSE')).toThrow('That file isn’t a Guitar Pro file.');
    expect(() => readGp5(new Uint8Array())).toThrow('damaged');
    // The other mark of version 4.
    expect(readGp5(gp('4.06', [{ sig: [4, 4] }], [drums], { header: 'FICHIER GUITAR PRO L4.06' })).tracks).toHaveLength(1);
  });

  it('a file that asks for more than a song has is refused before anything is made for it', () => {
    const many = gp('3.00', Array.from({ length: 4001 }, () => ({})), []);
    expect(() => readGp5(many)).toThrow('over 4,000 bars');
    const crowded = simple('3.00', Array.from({ length: 300 }, () => ({ ...one(1, 1), value: -2 })));
    expect(() => scoreFromGp5('x', crowded)).toThrow('damaged');
  });
});
