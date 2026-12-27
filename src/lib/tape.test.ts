import { describe, expect, it } from 'vitest';
import { soundingMidi, type ScoreEvent } from './flat';
import { bendText, fretText, median, nearestNote, pageGap, pageShape, PAGE_GAP, PAGE_WORDS, TAPE_PX, TAPE_ROW, tapeEvents, tapeShape, tapeSpeed, tightSpeed } from './scoreLayout';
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
    const px = tapeSpeed({ ahead: 268, bar, tight: 40 });
    expect(268 / px).toBeGreaterThanOrEqual(2 * bar - 0.05);
    expect(tapeSpeed({ ahead: 700, bar, tight: 40 })).toBe(TAPE_PX);
  });
  it('a slow song needs no more than five seconds; a quick run up one string stays readable', () => {
    expect(268 / tapeSpeed({ ahead: 268, bar: 6, tight: 0 })).toBeCloseTo(5, 0);
    expect(tapeSpeed({ ahead: 268, bar: 2, tight: 90 })).toBe(90);
    expect(tapeSpeed({ ahead: 268, bar: 2, tight: 400 })).toBe(96);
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
    const out = tapeEvents(std, es, [0, 0.5, 1], 100, 12.5, false);
    expect(out.map((e) => [e.i, e.t, e.end])).toEqual([[0, 0, 1], [2, 1, 2]]);
  });
  it('a tie knows where its note was struck, string by string', () => {
    const es = [ev(0, [{ string: 1, fret: 7 }]), ev(1, [{ string: 1, fret: 7, tied: true }, { string: 2, fret: 5 }]), ev(2, [{ string: 1, fret: 7, tied: true }, { string: 2, fret: 5, tied: true }])];
    const out = tapeEvents(std, es, [0, 1, 2], 100, 12.5, true);
    expect(out[2].holds).toEqual([{ i: 0, string: 1 }, { i: 1, string: 2 }]);
  });
  it('numbers close together on a string get smaller and narrower, both of them; a desktop’s stay', () => {
    const es = [ev(0, [{ fret: 12 }]), ev(0.25, [{ fret: 10 }]), ev(2, [{ fret: 9 }])];
    const [a, b, c] = tapeEvents(std, es, [0, 0.15, 1], 100, 14.5, true).map((e) => e.notes[0]);
    expect(a.font).toBeLessThan(14.5);
    expect(a).toMatchObject({ font: b.font, w: b.w });
    expect(a.w).toBeLessThanOrEqual(15);
    expect(c.font).toBe(14.5);
    expect(tapeEvents(std, es, [0, 0.15, 1], 118, 12.5, false)[0].notes[0]).toMatchObject({ font: 12.5, w: 2 * 7.6 + 8 });
  });
  it('a slide goes to the next number on its string', () => {
    const es = [ev(0, [{ string: 3, fret: 9, slide: true }]), ev(1, [{ string: 4, fret: 1 }]), ev(2, [{ string: 3, fret: 7 }])];
    expect(tapeEvents(std, es, [0, 1, 2], 100, 12.5, false)[0].notes[0].slide).toEqual({ dx: 200, up: false });
  });
  it('how fast a part has to run for its numbers to stay apart', () => {
    const run = Array.from({ length: 16 }, (_, i) => ev(i / 4, [{ fret: 12 }]));
    expect(tightSpeed(run, run.map((_, i) => i * 0.15), 7)).toBeGreaterThan(100);
    const chords = Array.from({ length: 16 }, (_, i) => ev(i, [{ string: 0, fret: 3 }, { string: 1, fret: 2 }]));
    expect(tightSpeed(chords, chords.map((_, i) => i * 0.3), 7)).toBeLessThan(40);
    expect(tightSpeed([], [], 7)).toBe(0);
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
    for (const room of [387, 411, 263]) {
      const p = pageShape({ ...o, room });
      expect(used(p, room, 2), String(room)).toBeLessThanOrEqual(room);
    }
    expect(pageShape({ ...o, room: 387 }).lines).toBe(2);
    expect(pageShape({ ...o, room: 263 }).lines).toBe(0);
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
  const notes = tapeEvents(std, run, [0, 0.1, 0.2, 0.3], 80, 12.5, true);
  const tap = (x: number, at: number) => nearestNote(notes, x / 80, at, 80, 36);

  it('goes to the number under it, not to the one on the next string a moment later', () => {
    expect(tap(8, 1)).toBe(1);
    expect(tap(8 + 7, 1.3)).toBe(1);
    expect(tap(24 - 7, 2.8)).toBe(3);
  });
  it('goes nowhere when no number is near, and never to a tied one', () => {
    expect(tap(24 + 30, 3)).toBe(null);
    const held = tapeEvents(std, [ev(0, [{ fret: 5 }]), ev(1, [{ fret: 5, tied: true }])], [0, 1], 80, 12.5, true);
    expect(nearestNote(held, 1, 0, 80, 36)).toBe(null);
  });
});
