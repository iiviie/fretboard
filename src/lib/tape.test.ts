import { describe, expect, it } from 'vitest';
import { soundingMidi, type ScoreEvent } from './flat';
import { bendText, evenScale, fretText, median, nearestNote, pageGap, pageShape, PAGE_GAP, PAGE_WORDS, TAPE_PX, TAPE_ROW, tapeEvents, stretched, tapeScale, tapeShape, tapeSpeed, wordStretches } from './scoreLayout';
import { scoreFromSongsterr } from './songsterr';
import { notesSyncRequest } from './track';

const base = { strings: 6, chords: true, voice: false, words: true, phone: true, compact: true, panel: true };

describe('the tape fits the height there is', () => {
  it('keeps every string in it, whatever the height', () => {
    for (const voice of [false, true])
      for (const strings of [4, 6, 7])
        for (let room = 150; room < 700; room += 7) {
          const s = tapeShape({ ...base, room, voice, strings });
          expect(s.height, `${strings} strings in ${room}`).toBeLessThanOrEqual(room);
          expect(s.top + (strings - 1) * s.row + s.font / 2).toBeLessThanOrEqual(s.height);
          expect(s.row).toBeGreaterThanOrEqual(12);
        }
  });
  it('a phone on its side: the voice goes, then the words, then the strings close up', () => {
    expect(tapeShape({ ...base, room: 263, voice: true })).toMatchObject({ voice: 0, words: expect.any(Number) });
    expect(tapeShape({ ...base, room: 263, voice: true }).row).toBeGreaterThan(TAPE_ROW);
    const low = tapeShape({ ...base, room: 192, voice: true });
    expect(low).toMatchObject({ voice: 0, words: null, row: 26 });
    expect(tapeShape({ ...base, room: 150 }).row).toBeLessThan(low.row);
  });
  it('upright it keeps room for two lines of the words under it', () => {
    for (const room of [362, 387, 411, 591]) expect(room - tapeShape({ ...base, room, voice: true }).height).toBeGreaterThanOrEqual(54);
  });
  it('a desktop window keeps the shape it had, and gives way only when it no longer fits', () => {
    const desk = { ...base, phone: false, compact: false };
    expect(tapeShape({ ...desk, room: 600 })).toMatchObject({ row: 28, voice: 0, height: 278, font: 12.5, oneLine: false });
    expect(tapeShape({ ...desk, room: 600, voice: true })).toMatchObject({ row: 28, voice: 110, height: 374 });
    expect(tapeShape({ ...desk, room: 0, voice: true })).toMatchObject({ row: 28, voice: 110 });
    expect(tapeShape({ ...desk, room: 120, voice: true }).height).toBeLessThanOrEqual(120);
  });
});

describe('the tape’s speed', () => {
  it('shows two bars ahead on a narrow window, and is as it was on a wide one', () => {
    const bar = (4 * 60) / 112;
    const px = tapeSpeed({ ahead: 268, bar });
    expect(268 / px).toBeGreaterThanOrEqual(2 * bar - 0.05);
    expect(tapeSpeed({ ahead: 700, bar })).toBe(TAPE_PX);
  });
  it('a slow song needs no more than five seconds', () => {
    expect(268 / tapeSpeed({ ahead: 268, bar: 6 })).toBeCloseTo(5, 0);
  });
  it('the usual bar, not the pickup', () => {
    expect(median([0.5, 2, 2.1, 2, 9])).toBe(2);
    expect(median([])).toBe(0);
  });
});

const ev = (t: number, notes: Partial<ScoreEvent['notes'][number]>[], o: Partial<ScoreEvent> = {}): ScoreEvent => ({
  t,
  dur: 1,
  notes: notes.map((n) => ({ string: 0, fret: 0, tied: false, slide: false, ...n })),
  rest: !notes.length,
  type: 'quarter',
  dots: 0,
  ...o,
});
const std = { tuning: [40, 45, 50, 55, 59, 64] };

describe('what the tape draws', () => {
  it('a ring ends at the next note, a rest in between left out', () => {
    const es = [ev(0, [{ fret: 3 }], { dur: 4 }), ev(1, []), ev(2, [{ fret: 5 }])];
    const out = tapeEvents(std, es, [0, 0.5, 1], evenScale(100), 12.5, false);
    expect(out.map((e) => [e.i, e.t, e.end])).toEqual([[0, 0, 1], [2, 1, 2]]);
  });
  it('a tie knows where its note was struck, string by string', () => {
    const es = [ev(0, [{ string: 1, fret: 7 }]), ev(1, [{ string: 1, fret: 7, tied: true }, { string: 2, fret: 5 }]), ev(2, [{ string: 1, fret: 7, tied: true }, { string: 2, fret: 5, tied: true }])];
    const out = tapeEvents(std, es, [0, 1, 2], evenScale(100), 12.5, true);
    expect(out[2].holds).toEqual([{ i: 0, string: 1 }, { i: 1, string: 2 }]);
  });
  it('a desktop’s numbers keep their size and their box, however close', () => {
    const es = [ev(0, [{ fret: 12 }]), ev(0.25, [{ fret: 10 }])];
    expect(tapeEvents(std, es, [0, 0.15], evenScale(118), 12.5, false)[0].notes[0]).toMatchObject({ font: 12.5, w: 2 * 7.6 + 8, bare: false });
  });
  it('a slide goes to the next number on its string', () => {
    const es = [ev(0, [{ string: 3, fret: 9, slide: true }]), ev(1, [{ string: 4, fret: 1 }]), ev(2, [{ string: 3, fret: 7 }])];
    expect(tapeEvents(std, es, [0, 1, 2], evenScale(100), 12.5, false)[0].notes[0].slide).toEqual({ dx: 200, up: false });
  });
});

describe('a phone’s tape is wider where its numbers would touch', () => {
  const font = 14.3;
  /** How far apart the numbers of a part stand on their strings, edge to edge. */
  const gaps = (es: ScoreEvent[], times: number[], px: number) => {
    const scale = tapeScale(es, times, px, font);
    const last = new Map<number, { x: number; w: number }>();
    const out: number[] = [];
    for (const e of tapeEvents(std, es, times, scale, font, true))
      for (const n of e.notes) {
        const [x, w] = [scale.x(e.t), n.text.length * n.font * 0.608];
        const p = last.get(n.string);
        if (p) out.push(x - p.x - (w + p.w) / 2);
        last.set(n.string, { x, w });
      }
    return out;
  };
  // Sixteenths at 112 on one string, then a chord struck in quarters.
  const run = Array.from({ length: 16 }, (_, i) => ev(i / 4, [{ fret: 12 + (i % 3) }]));
  const runT = run.map((_, i) => i * 0.134);
  const chords = Array.from({ length: 4 }, (_, i) => ev(4 + i, [{ string: 0, fret: 3 }, { string: 1, fret: 2 }]));
  const chordsT = chords.map((_, i) => 16 * 0.134 + i * 0.536);

  it('a fast run up one string: at least 3 px from number to number, none smaller than 12', () => {
    for (const px of [54, 63, 96]) expect(Math.min(...gaps(run, runT, px))).toBeGreaterThan(2.9);
    const notes = tapeEvents(std, run, runT, tapeScale(run, runT, 63, font), font, true).map((e) => e.notes[0]);
    expect(Math.min(...notes.map((n) => n.font))).toBeGreaterThanOrEqual(12);
    expect(notes[5].bare).toBe(true);
  });
  it('a pair played close together, and one after a note on another string', () => {
    const es = [ev(0, [{ fret: 19 }]), ev(0.2, [{ fret: 17 }]), ev(1, [{ string: 2, fret: 10 }]), ev(1.1, [{ string: 3, fret: 5 }]), ev(1.2, [{ string: 2, fret: 9 }])];
    expect(Math.min(...gaps(es, [0, 0.03, 1, 1.05, 1.1], 60))).toBeGreaterThan(2.9);
  });
  it('the rest keeps the usual speed, so two bars stay in sight there', () => {
    const [es, times] = [[...run, ...chords], [...runT, ...chordsT]];
    const scale = tapeScale(es, times, 63, font);
    expect(scale.x(chordsT[3]) - scale.x(chordsT[0])).toBeCloseTo(3 * 0.536 * 63, 5);
    expect(scale.x(runT[8]) - scale.x(runT[0])).toBeGreaterThan(8 * 0.134 * 100);
    const slow = tapeScale(chords, chordsT, 63, font);
    for (const t of [0, 1, 2.5, 9]) expect(slow.x(t)).toBeCloseTo(t * 63, 5);
    expect(tapeEvents(std, chords, chordsT, slow, font, true)[0].notes[0]).toMatchObject({ font, bare: false });
  });
  it('there and back: a finger on it pulls the place it holds, and time never runs backwards', () => {
    const scale = tapeScale([...run, ...chords], [...runT, ...chordsT], 63, font);
    let was = -1;
    for (let t = 0; t < 6; t += 0.07) {
      expect(scale.t(scale.x(t))).toBeCloseTo(t, 6);
      expect(scale.x(t)).toBeGreaterThan(was);
      was = scale.x(t);
    }
    expect(tapeScale([], [], 63, font).x(2)).toBe(126);
  });
});

describe('words that stand at their own notes', () => {
  // Short notes with long words, then slow ones; "sung" at 2 s as the last.
  const words = [0, 0.2, 0.4, 0.5, 2].map((t, i) => ({ t, wide: [40, 25, 60, 30, 20][i], gap: i === 1 ? 3 : 7 }));
  const scale = stretched(63, wordStretches(words));

  it('each has the room it needs before the next, and none is moved from its moment', () => {
    for (let i = 1; i < words.length; i++) expect(scale.x(words[i].t) - scale.x(words[i - 1].t)).toBeGreaterThanOrEqual(words[i - 1].wide + words[i].gap - 1e-6);
  });
  it('the tape is wider only where they are close', () => {
    expect(scale.x(0.5)).toBeCloseTo(43 + 32 + 67, 5);
    expect(scale.x(2) - scale.x(0.5)).toBeCloseTo(1.5 * 63, 5);
    expect(scale.x(9) - scale.x(2)).toBeCloseTo(7 * 63, 5);
    for (const t of [0, 0.1, 0.45, 1, 5]) expect(scale.t(scale.x(t))).toBeCloseTo(t, 6);
  });
  it('two at one moment ask for nothing that can’t be given', () => {
    expect(stretched(63, wordStretches([{ t: 1, wide: 40, gap: 7 }, { t: 1, wide: 40, gap: 7 }])).x(3)).toBe(189);
  });
});

const part = (notes: any[], o: any = {}) => ({ tuning: [64, 59, 55, 50, 45, 40], measures: [{ signature: [4, 4], voices: [{ beats: [{ duration: [1, 4], type: 4, notes }] }] }], ...o });
const meta = { songId: 1, title: 'x', artist: 'y', tracks: [] };

describe('muted notes, bends and the capo', () => {
  it('a muted note is an x', () => {
    const s = scoreFromSongsterr(meta, part([{ string: 3, fret: 0, dead: true }, { string: 2, fret: 2 }]), 0);
    expect(s.measures[0].events[0].notes.map(fretText)).toEqual(['x', '2']);
  });
  it('bends keep how far they go, and whether they come back', () => {
    const s = scoreFromSongsterr(
      meta,
      part([
        { string: 1, fret: 8, bend: { tone: 100, points: [{ position: 0, tone: 0 }, { position: 60, tone: 100 }] } },
        { string: 2, fret: 7, bend: { tone: 50, points: [{ position: 0, tone: 0 }, { position: 30, tone: 50 }, { position: 60, tone: 0 }] } },
        { string: 3, fret: 5 },
      ]),
      0,
    );
    const [a, b, c] = s.measures[0].events[0].notes;
    expect(a).toMatchObject({ bend: 1 });
    expect(a.bendBack).toBeUndefined();
    expect(b).toMatchObject({ bend: 0.5, bendBack: true });
    expect(c.bend).toBeUndefined();
    expect([0.25, 0.5, 1, 1.5, 2, 2.75].map(bendText)).toEqual(['¼', '½', 'full', '1½', '2', '2¾']);
  });
  it('frets are counted from the capo: heard, and lined up, that much higher', () => {
    const s = scoreFromSongsterr(meta, part([{ string: 1, fret: 3 }], { capo: 7 }), 0);
    expect(s.capo).toBe(7);
    expect(s.tuning).toEqual([40, 45, 50, 55, 59, 64]);
    expect(soundingMidi(s, s.measures[0].events[0].notes[0])).toBe(59 + 7 + 3);
    expect(notesSyncRequest(s).notes[0].midi).toEqual([69]);
    expect(scoreFromSongsterr(meta, part([{ string: 1, fret: 3 }], { capo: 0 }), 0).capo).toBeUndefined();
  });
});

describe('the page layout keeps two rows in sight', () => {
  const o = { strings: 6, chords: true, words: true };
  const used = ({ shape, lines }: ReturnType<typeof pageShape>, room: number, rows: number) =>
    rows * shape.height + (rows - 1) * PAGE_GAP + pageGap(room) + (lines ? PAGE_WORDS.gap + lines * PAGE_WORDS.line : 0) + (lines === 3 ? PAGE_WORDS.section : 0);
  it('as it was where there is room', () => {
    expect(pageShape({ ...o, room: 591 })).toMatchObject({ lines: 3, shape: { height: 168, row: 14 } });
  });
  it('on a small phone, and on its side', () => {
    for (const room of [387, 411, 263, 247]) {
      const p = pageShape({ ...o, room });
      expect(used(p, room, 2), String(room)).toBeLessThanOrEqual(room);
    }
    expect(pageShape({ ...o, room: 387 }).lines).toBe(2);
    expect(pageShape({ ...o, room: 263 }).lines).toBe(0);
    expect(pageShape({ ...o, room: 247 }).lines).toBe(0);
  });
  it('one whole row where two can’t be', () => {
    const p = pageShape({ ...o, room: 192 });
    expect(p.shape.height).toBe(168);
    expect(used(p, 192, 1)).toBeLessThanOrEqual(192);
  });
});

describe('a thumb’s tap', () => {
  // A fast run: 8 px from note to note, each on the string above, 36 px apart.
  const run = [0, 1, 2, 3].map((k) => ev(k / 10, [{ string: k, fret: 5 }]));
  const scale = evenScale(80);
  const notes = tapeEvents(std, run, [0, 0.1, 0.2, 0.3], scale, 12.5, true);
  const tap = (x: number, at: number) => nearestNote(notes, x / 80, at, scale, 36);

  it('goes to the number under it, not to the one on the next string a moment later', () => {
    expect(tap(8, 1)).toBe(1);
    expect(tap(8 + 7, 1.3)).toBe(1);
    expect(tap(24 - 7, 2.8)).toBe(3);
  });
  it('goes nowhere when no number is near, and never to a tied one', () => {
    expect(tap(24 + 30, 3)).toBe(null);
    const held = tapeEvents(std, [ev(0, [{ fret: 5 }]), ev(1, [{ fret: 5, tied: true }])], [0, 1], scale, 12.5, true);
    expect(nearestNote(held, 1, 0, scale, 36)).toBe(null);
  });
});
