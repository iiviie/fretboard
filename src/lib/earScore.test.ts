/** The tab made from chords by ear. The songs are made up. */
import { describe, expect, it } from 'vitest';
import { earFrom, type Ear, type EarTab } from './ear';
import { heardOf } from './earMade';
import { asText, earBars, earScore, tabSaid } from './earScore';
import { soundingMidi } from './flat';

/** Four bars of two seconds from 1 s on, two beats a second, a capo on 2. */
const ear = earFrom(heardOf('A | E | F#m D | D'), 'audio/a-b.0123456789abcdef.m4a', 'made up 1');
const tab = (o: Partial<EarTab> = {}): EarTab => ({ v: 1, by: 'made up 1', capo: 2, from: 'guitar', heard: [], rhythm: [{ kind: null, grid: 2, hits: [0, 3, 4], way: 'strum' }], ...o });
const of = { id: 'a-b', title: 'B', artist: 'A' };
const make = (e: Ear = ear, t = tab()) => earScore(e, t, of)!;
const full = (s: ReturnType<typeof make>) => s.score.measures.every((m) => Math.abs(m.events.reduce((n, e) => n + e.dur, 0) - m.beats) < 1e-9);

describe('the tab of a song made by ear alone', () => {
  it('strikes each chord’s shape in the rhythm of its part, and says that it is arranged', () => {
    const s = make();
    expect(s.made).toEqual(Array(4).fill('arranged'));
    expect(s.score.measures[0].events.map((e) => [e.t, e.dur])).toEqual([[0, 1.5], [1.5, 0.5], [2, 2]]);
    expect(s.sync.times.slice(0, 4)).toEqual([1, 1.75, 2, 3]);
    expect(s.sync.bars).toEqual([1, 3, 5, 7]);
    // With the capo on, the G shape sounds as the A that was heard.
    expect(s.score.measures[0].events[0].notes.map((n) => n.fret)).toEqual([3, 2, 0, 0, 0, 3]);
    expect(new Set(s.score.measures[0].events[0].notes.map((n) => soundingMidi(s.score, n) % 12))).toEqual(new Set([9, 1, 4]));
    expect(s.score.measures.flatMap((m) => m.events).some((e) => e.faint)).toBe(false);
  });
  it('has a time for every strike, going forward, and every bar full', () => {
    const s = make(ear, tab({ rhythm: [{ kind: null, grid: 3, hits: [0, 2, 3, 5, 8], way: 'strum' }] }));
    expect(s.sync.times).toHaveLength(s.score.measures.flatMap((m) => m.events).filter((e) => !e.rest).length);
    expect(s.sync.times.every((t, i, a) => !i || t > a[i - 1])).toBe(true);
    expect(full(s)).toBe(true);
  });
  it('strikes a new chord where it comes, whatever the pattern says', () => {
    const at = make(ear, tab({ rhythm: [{ kind: null, grid: 2, hits: [0, 1], way: 'strum' }] })).score.measures[2].events.filter((e) => !e.rest).map((e) => e.t - 8);
    expect(at).toEqual([0, 0.5, 2]);
  });
  it('strikes one that comes between two beats there, and one just after a beat on it', () => {
    const turn = (t: number) => {
      const e = { ...ear, chords: ear.chords.map((c) => (c.end === 3 ? { ...c, end: t } : c.t === 3 ? { ...c, t } : c)) };
      const s = make(e, tab({ rhythm: [{ kind: null, grid: 2, hits: [0, 2, 4, 6], way: 'strum' }] }));
      // The E that comes at `t` rather than at 3 s: where it is struck first, its root on the lowest string but one or two.
      const first = s.score.measures.flatMap((m) => m.events).filter((x) => !x.rest).findIndex((x) => x.notes.map((n) => soundingMidi(s.score, n) % 12).includes(8));
      return s.sync.times[first];
    };
    expect([turn(3), turn(3.09), turn(3.25), turn(3.5)]).toEqual([3, 3, 3.25, 3.5]);
  });
  it('leaves the hands time in a fast song: a change between two beats stands alone', () => {
    // 160 beats a minute, struck on each; and two chords that come halfway between two beats.
    const t = (b: number) => b * 0.375;
    const told: [string, number, number][] = [['A', 0, 2.5], ['E', 2.5, 4.5], ['D', 4.5, 5], ['A', 5, 8]];
    const fast: Ear = { ...ear, bpm: 160, seconds: t(8), beats: Array.from({ length: 9 }, (_, i) => t(i)), bars: [0, t(4)], sections: [], chords: told.map(([chord, a, b]) => ({ ...ear.chords[0], chord, t: t(a), end: t(b) })) };
    const beats = (e: Ear, by: number) => make(e, tab({ rhythm: [{ kind: null, grid: 2, hits: [0, 2, 4, 6], way: 'strum' }] })).sync.times.map((x) => Math.round((x / by) * 100) / 100);
    // (The A on 5 is the first of its chord: it stays, however soon it comes.)
    expect(beats(fast, 0.375)).toEqual([0, 1, 2.5, 4.5, 5, 6, 7]);
    // At half the speed there is time for all of them.
    const slow: Ear = { ...fast, bpm: 80, seconds: 6, beats: fast.beats.map((x) => x * 2), bars: [0, 3], chords: fast.chords.map((c) => ({ ...c, t: c.t * 2, end: c.end * 2 })) };
    expect(beats(slow, 0.75)).toEqual([0, 1, 2, 2.5, 3, 4, 4.5, 5, 6, 7]);
  });
  it('begins with the first real bar, not with beats counted in a rush before it', () => {
    const e = { ...ear, beats: [0.6, 0.7, 0.8, 0.9, ...ear.beats], bars: [0.6, ...ear.bars] };
    expect(earBars(e)!.bars).toEqual(ear.bars);
    expect(make(e).score.measures).toHaveLength(4);
    // A short one of the song's own speed is a bar.
    expect(earBars({ ...ear, beats: [0, 0.5, ...ear.beats], bars: [0, ...ear.bars] })!.bars).toEqual([0, ...ear.bars]);
  });
  it('picks one string at a time where the guitar does', () => {
    const s = make(ear, tab({ rhythm: [{ kind: null, grid: 2, hits: [0, 1, 2, 3], way: 'pick', strings: [0, 2, 3, 9] }] }));
    expect(s.score.measures[0].events.map((e) => e.notes.map((n) => n.string))).toEqual([[0], [2], [3], [5]]);
  });
  it('shows what was heard where it was, at its own moment, and the rest fainter', () => {
    const s = make(ear, tab({ heard: [{ t: 3, end: 5, sure: 0.9, notes: [[3.01, 3.4, 2, 2, 0.9], [3.03, 3.4, 3, 1, 0.9], [3.52, 4, 3, 0, 0.9]] }] }));
    expect(s.made).toEqual(['arranged', 'heard', 'arranged', 'arranged']);
    expect(s.score.measures[1].events.map((e) => [e.t, !!e.faint, ...e.notes.map((n) => `${n.string}:${n.fret}`)])).toEqual([[4, false, '2:2', '3:1'], [5, false, '3:0']]);
    expect(s.sync.times.filter((t) => t >= 3 && t < 5)).toEqual([3.01, 3.52]);
    expect(s.score.measures[0].events.every((e) => e.faint)).toBe(true);
    expect([tabSaid(s, tab()).said, tabSaid(make(), tab()).said]).toEqual([expect.stringContaining('fainter bars arranged'), expect.stringContaining('not what the guitarist plays')]);
    expect([tabSaid(make(), tab()).said, tabSaid(make(), tab(), true).said].map((t) => /many chords may be wrong/.test(t))).toEqual([false, true]);
  });
  it('rests where no chord is told, and follows a bar with a beat more', () => {
    const gap = make(earFrom(heardOf('A | N | E? | D'), ear.audio, 'x'));
    expect(gap.made).toEqual(['arranged', 'empty', 'empty', 'arranged']);
    expect(full(gap)).toBe(true);
    const odd = make({ ...ear, bars: [1, 3.5, 5.5, 7.5] });
    expect(odd.score.measures.map((m) => [m.start, m.beats])).toEqual([[0, 5], [5, 4], [9, 4], [13, 4]]);
    expect(full(odd)).toBe(true);
  });
  it('is there without bars too: four beats stand for one, from the first chord on', () => {
    const e = { ...ear, bar: null, bars: [], sections: [], beats: [0, 0.5, ...ear.beats] };
    expect(earBars(e)).toMatchObject({ known: false, per: 4, bars: [1, 3, 5, 7, 9] });
    expect(make(e).made.slice(0, 4)).toEqual(Array(4).fill('arranged'));
    expect(earScore({ ...e, beats: [] }, tab(), of)).toBeNull();
  });
  it('says whose the rhythm is, and that an even strum is nobody’s', () => {
    const why = (hits: number[], grid: 2 | 3 | 4 = 2, from: EarTab['from'] = 'guitar') => tabSaid(make(), tab({ from, rhythm: [{ kind: null, grid, hits, way: 'strum' }] })).why;
    for (const [hits, grid] of [[[0, 2, 4, 6], 2], [[0, 1, 2, 3, 4, 5, 6, 7], 2], [[0, 2, 4, 6, 8, 10, 12, 14], 4]] as [number[], 2 | 4][]) expect(why(hits, grid), String(hits)).toMatch(/even one, not the rhythm/);
    for (const hits of [[0, 6, 12], [1, 3, 5, 7]]) expect(why(hits, hits[1] === 6 ? 4 : 2)).toMatch(/where the guitar is struck in most bars.*left out/);
    expect(why([0, 6, 12], 4, 'band')).toMatch(/where the band is heard/);
    expect(tabSaid(make(), tab({ rhythm: [] })).why).toMatch(/even one/);
  });
  it('of a song heard alone says it is a strum, and nothing of a guitar that is or isn’t on it', () => {
    const of = (hits: number[], bars = true, unsure = false) => tabSaid(make(), tab({ from: 'band', rhythm: [{ kind: null, grid: 2, hits, way: 'strum' }] }), unsure, { bars });
    expect(of([0, 2, 4, 6]).said).toMatch(/^an even strum of the chords, made by a program, not what the guitarist plays$/);
    expect(of([0, 3, 4, 7]).said).toMatch(/^a strum of/);
    for (const hits of [[0, 2, 4, 6], [0, 3, 4, 7]]) expect(of(hits).why).not.toMatch(/hardly a guitar|the guitar is struck/);
    expect([of([0, 2, 4, 6], false).brief, of([0, 2, 4, 6], false).said, of([0, 2, 4, 6], true, true).said]).toEqual(['even strum, bars guessed', expect.stringMatching(/bar lines are a guess/), expect.stringMatching(/many chords may be wrong/)]);
  });
  it('plays a chord heard for a moment behind the capo too, where it has no easy shape of its own', () => {
    // C#7 among chords with a capo on 2 is a B7 there: struck as C#7 it would sound as D#7.
    const e: Ear = { ...ear, chords: ear.chords.map((c, i) => (i === 1 ? { ...c, chord: 'C#7' } : c)) };
    expect(e.capo!.shapes).not.toHaveProperty('C#7');
    const s = make(e);
    expect(new Set(s.score.measures[1].events[0].notes.map((n) => soundingMidi(s.score, n) % 12))).toEqual(new Set([1, 5, 8, 11]));
  });
  it('has a rhythm also where none was heard, and the same one every time', () => {
    const plain = make(ear, tab({ rhythm: [] }));
    expect(plain.score.measures[0].events.map((e) => e.dur)).toEqual([1, 1, 1, 1]);
    expect(JSON.stringify(make())).toBe(JSON.stringify(make()));
    expect(asText(plain, 0, 1)).toContain('E|3-------3-------');
  });
});
