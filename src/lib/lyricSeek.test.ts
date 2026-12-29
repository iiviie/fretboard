import { describe, expect, it } from 'vitest';
import { governing, lastOf, roundOf, sectionStart, sheetSpots, spotTime } from './lyricSeek';
import { lineAt, lyricTimeline } from './lyrics';
import { chordSequence, layoutPair, parseSheet, type Line } from './sheet';

// Made-up words: no real lyrics live in this repo.
const SHEET = `[Verse 1]
G              C
Paper boats on a quiet street
     D
we fold the morning small
this line has no chords at all
nor does this one
Em       C
lanterns drift and fall

[Chorus]
C        G
hum the kettle, hum
[Bridge]
just words here
[Outro]
G
end`;

const sections = parseSheet(SHEET);
const lines = sections.flatMap((s) => s.lines);
const find = (text: string) => lines.find((l) => (l.kind === 'pair' ? l.lyric : l.kind === 'lyric' ? l.text : '').includes(text)) as Line;

describe('where a lyric click lands', () => {
  const spots = sheetSpots(sections);

  it('a paired line: words before its first chord take the chord before the line', () => {
    const l = find('we fold') as Extract<Line, { kind: 'pair' }>;
    // "     D" over "we fold…": D sits at column 5, in "fold".
    const pieces = layoutPair(l.lyric, l.chords).flat();
    const gov = governing(pieces, spots.get(l));
    // First piece ("we ") is before D: governed by C (id 1), the chord before the line.
    expect(pieces[0].text.trim()).toBe('we');
    expect(gov[0]).toBe(1);
    // Everything from D on is D (id 2).
    expect(gov[gov.length - 1]).toBe(2);
  });

  it('the very first words take the first chord', () => {
    const l = find('Paper boats');
    const pieces = layoutPair((l as Extract<Line, { kind: 'pair' }>).lyric, (l as Extract<Line, { kind: 'pair' }>).chords).flat();
    expect(governing(pieces, spots.get(l))[0]).toBe(0);
  });

  it('lines without chords sit between the chords around them', () => {
    const a = spots.get(find('this line has'))!;
    const b = spots.get(find('nor does'))!;
    expect(a).toEqual({ prev: 2, next: 3, k: 1, n: 2 });
    expect(b).toEqual({ prev: 2, next: 3, k: 2, n: 2 });
    const times: Record<number, number> = { 0: 10, 1: 12, 2: 14, 3: 26, 4: 28 };
    const timeOf = (id: number) => times[id] ?? null;
    expect(spotTime(a, timeOf)).toBe(18);
    expect(spotTime(b, timeOf)).toBe(22);
    // A long gap: at most 8 s a line past the chord before.
    expect(spotTime(a, (id) => (id === 3 ? 100 : timeOf(id)))).toBe(22);
    // The chord after is skipped by the recording: the chord before.
    expect(spotTime(a, (id) => (id === 3 ? null : timeOf(id)))).toBe(14);
    // Nothing known: null (the caller cues the chord instead).
    expect(spotTime(a, () => null)).toBeNull();
  });

  it('a chordless line after the last chord stays on it', () => {
    const s = spots.get(find('just words'))!;
    expect(s.prev).toBe(6);
    expect(s.next).toBe(7);
    expect(spotTime(s, (id) => ({ 6: 40, 7: 50 })[id] ?? null)).toBe(45);
  });

  it('section headings go to their first chord (or the next one)', () => {
    const idx = (label: string) => sections.findIndex((s) => s.label === label);
    expect(sectionStart(sections, idx('Verse 1'))).toBe(0);
    expect(sectionStart(sections, idx('Chorus'))).toBe(5);
    expect(sectionStart(sections, idx('Bridge'))).toBe(7);
    expect(sectionStart(sections, 99)).toBeNull();
  });
});

describe('a line that is played several times', () => {
  // Played: 0 1 | 2 3 | 2 3 | 2 3 | 4 5 | 4 5 | 6.
  const seq = chordSequence(parseSheet(`[A]
G    C
one and two

Em  D  x3
Am  F  x2

G
the end`));
  it('is as it says', () => expect(seq.map((c) => c.id)).toEqual([0, 1, 2, 3, 2, 3, 2, 3, 4, 5, 4, 5, 6]));

  it('a click on one of its chords stays in the round the song is in', () => {
    expect([2, 3].map((at) => roundOf(seq, 2, at))).toEqual([2, 2]);
    expect([4, 5].map((at) => [roundOf(seq, 2, at), roundOf(seq, 3, at)])).toEqual([[4, 5], [4, 5]]);
    expect([6, 7].map((at) => [roundOf(seq, 2, at), roundOf(seq, 3, at)])).toEqual([[6, 7], [6, 7]]);
  });

  it('from anywhere else it is the first round, also from a later round of the line beside it', () => {
    expect([-1, 0, 1, 8, 9, 10, 11, 12].map((at) => roundOf(seq, 3, at))).toEqual([3, 3, 3, 3, 3, 3, 3, 3]);
    expect([4, 5, 6, 7].map((at) => roundOf(seq, 4, at))).toEqual([8, 8, 8, 8]);
    expect([0, 7, 12].map((at) => roundOf(seq, 1, at))).toEqual([1, 1, 1]);
    expect(roundOf(seq, 99, 4)).toBe(-1);
  });

  it('what comes after it comes after its last round', () => {
    expect([1, 3, 5, 6, 99].map((id) => lastOf(seq, id))).toEqual([1, 7, 11, 12, -1]);
  });
});

describe('the line being sung', () => {
  const sec = parseSheet(`[A]
C        G
one two three
F
four five six

Am
seven eight`);
  const times: Record<number, number> = { 0: 10, 1: 12, 2: 16, 3: 40 };
  const tl = lyricTimeline(sec, (id) => times[id] ?? null);

  it('is the line whose start times bracket t', () => {
    expect(lineAt(tl, 5)).toEqual({ line: -1, sung: false });
    expect(lineAt(tl, 10)).toEqual({ line: 0, sung: true });
    expect(lineAt(tl, 15.9)).toEqual({ line: 0, sung: true });
    expect(lineAt(tl, 16)).toEqual({ line: 1, sung: true });
    // A long gap after a line: still that line, no longer sung.
    expect(lineAt(tl, 35)).toEqual({ line: 1, sung: false });
    expect(lineAt(tl, 400).line).toBe(2);
  });

  it('never throws', () => {
    expect(lineAt([], 3)).toEqual({ line: -1, sung: false });
    expect(lineAt(tl, NaN)).toEqual({ line: -1, sung: false });
  });
});
