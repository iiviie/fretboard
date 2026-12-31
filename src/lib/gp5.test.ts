import { describe, expect, it } from 'vitest';
import { readGp5, scoreFromGp5 } from './gp5';
import { gp, GUITAR, major, one, simple, VERSIONS, type B, type Bar, type Track } from './madeUpGp5';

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
    // Played three times, the third with an ending of its own.
    expect(s.sections).toEqual([{ measure: 0, label: 'Verse' }, { measure: 2, label: 'Verse' }, { measure: 4, label: 'Verse' }, { measure: 5, label: 'Coda' }]);
    // The last one is written over the drums, and counts for all.
    expect(s.tempoMap).toEqual([{ beat: 0, bpm: 80 }, { beat: 21, bpm: 120 }]);
    expect(shape(s).slice(0, 3)).toEqual([
      ['0+0.5 5:3 0:0', '0.5+0.5 4:5', '1+2 rest', '3+1 3:7'],
      ['4+0.5 5:3 0:0', '4.5+4 5:1'],
      ['8.5+0.5 5:3 0:0', '9+0.5 4:5', '9.5+2 rest', '11.5+1 3:7'],
    ]);
    expect(shape(s)[5]).toEqual(['21+1 5:1', '22+1 5:2', '23+1 2:9']);
    expect(s.measures.map((m) => [m.number, m.start, m.beats])).toEqual([['1', 0, 4], ['2', 4, 4.5], ['3', 8.5, 4], ['4', 12.5, 4.5], ['5', 17, 4], ['6', 21, 3]]);
    expect(s.measures[0].events[0].notes[0]).toEqual({ string: 5, fret: 3, tied: false, slide: true, bend: 1, bendBack: true });
    const bass = scoreFromGp5('own-a', file, 1);
    expect(bass).toMatchObject({ part: 1, instrument: 'Bass', tuning: [28, 33, 38, 43], totalBeats: 24 });
    expect(bass.capo).toBeUndefined();
    expect(shape(bass)).toEqual([['0+4 0:3'], ['4+4 rest'], ['8.5+4 0:3'], ['12.5+4 rest'], ['17+4 0:3'], ['21+3 1:5']]);
    expect(bass.measures[5].events[0]).toMatchObject({ type: 'half', dots: 1 });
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

  it('a first bar left unfilled is as long as any other; an empty bar is a rest as long as the bar', () => {
    const file = gp(v, [{ sig: [3, 4] }, {}, {}], [
      { name: '', tuning: GUITAR, bars: [[[one(1, 0)]], [[{ empty: true }]], [[{ ...one(1, 3), value: -1, dot: true }]]] },
      { name: 'Two', tuning: GUITAR, bars: [[[one(1, 0), one(1, 1)]], [[]], [[]]] },
    ]);
    const s = scoreFromGp5('x', file);
    expect(s.measures.map((m) => [m.start, m.beats])).toEqual([[0, 3], [3, 3], [6, 3]]);
    expect(shape(s)[1]).toEqual(['3+3 rest']);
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
          expect((e as Error).message, `byte ${i} = ${x}`).toMatch(/^(That|This|There) .*\.$/);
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

  it('a repeat goes back to the tempo there, and a tie that reached over its end is played the second time', () => {
    const whole = (f: number, more = {}): B => ({ ...one(1, f, more), value: -2 });
    const bars: Bar[] = [{ sig: [4, 4] }, { open: true }, { close: 2 }, {}];
    const s = scoreFromGp5('x', gp('5.10', bars, [{ name: 'G', tuning: GUITAR, bars: [[[whole(3)]], [[whole(0, { kind: 2 })]], [[{ ...whole(5), bpm: 60 }]], [[whole(0, { kind: 2 })]]] }]));
    expect(shape(s)).toEqual([['0+4 5:3'], ['4+4 5:3t'], ['8+4 5:5'], ['12+4 5:3'], ['16+4 5:5'], ['20+4 5:5t']]);
    expect(s.tempoMap).toEqual([{ beat: 0, bpm: 96 }, { beat: 8, bpm: 60 }, { beat: 12, bpm: 96 }, { beat: 16, bpm: 60 }]);
  });

  it('versions 3 and 4 name an ending by its number: a lower one than before is another repeat’s, with a start or without', () => {
    const endings = (...of: number[]) => readGp5(gp('4.06', of.map((ending, i) => ({ ending, ...(i ? {} : { sig: [4, 4] as [number, number] }) })), [{ name: 'G', tuning: GUITAR, bars: of.map(() => [[one(1, 1)]]) }])).bars.map((b) => b.endings.join());
    expect(endings(0, 2, 3, 0, 1, 2)).toEqual(['', '1,2', '3', '', '1', '2']);
  });

  it('a D.C., D.S. or coda isn’t followed, and the score says it has one', () => {
    const song = (o: object) => scoreFromGp5('x', gp('5.10', [{ sig: [4, 4] }, {}], [{ name: 'G', tuning: GUITAR, bars: [[[one(1, 1)]], [[one(1, 2)]]] }], o));
    expect(song({}).jumps).toBeUndefined();
    // The segno alone is no jump; "Da Segno al Coda" is.
    expect(song({ signs: { 2: 1 } }).jumps).toBeUndefined();
    expect(song({ signs: { 2: 1, 10: 2 } }).jumps).toBe(true);
    expect(song({ signs: { 10: 900 } }).jumps).toBeUndefined();
  });

  it('a fret past the 36th is no note', () => {
    expect(shape(scoreFromGp5('x', simple('4.06', [one(1, 36), one(1, 37)])))).toEqual([['0+1 5:36', '1+1 rest']]);
  });

  it('a few bars that ask to be played without end are refused', () => {
    const again = (n: number, beats: B[]) => () => scoreFromGp5('x', gp('5.10', [{ sig: [4, 4], open: true }, ...Array.from({ length: n }, () => ({ close: 255 }))], [{ name: 'G', tuning: GUITAR, bars: Array.from({ length: n + 1 }, () => [beats]) }]));
    expect(again(20, [one(1, 1)])).toThrow('over 4,000 bars');
    expect(again(1, Array.from({ length: 900 }, () => ({ ...one(1, 1), value: 5 })))).toThrow('too many notes for one song');
  });

  it('names in UTF-8 or in Windows’ alphabet, and one with no title', () => {
    expect(scoreFromGp5('x', gp('5.10', [{ sig: [4, 4] }], [{ name: 'G', tuning: GUITAR, bars: [[[one(1, 1)]]] }], { title: 'Caf\u00e9' })).title).toBe('Café');
    expect(scoreFromGp5('x', gp('5.10', [{ sig: [4, 4] }], [{ name: 'G', tuning: GUITAR, bars: [[[one(1, 1)]]] }], { title: 'Caf\u00c3\u00a9' })).title).toBe('Café');
    expect(scoreFromGp5('x', gp('3.00', [{ sig: [4, 4] }], [{ name: 'G', tuning: GUITAR, bars: [[[one(1, 1)]]] }], { title: '' })).title).toBe('Untitled');
  });

  it('says what it is when there is no tab in it, or it is another kind of file', () => {
    const drums: Track = { name: 'Drums', drums: true, tuning: [0, 0, 0, 0, 0, 0], bars: [[[one(1, 36)]]] };
    expect(() => scoreFromGp5('x', gp('5.10', [{ sig: [4, 4] }], [drums]))).toThrow('This file has notes but no strings and frets, so there is no tab in it.');
    expect(() => scoreFromGp5('x', simple('4.06', [{ rest: true }]))).toThrow('There are no notes in that file.');
    const named = (header: string) => () => readGp5(gp('4.06', [{}], [], { header }));
    expect(named('FICHIER GUITARE PRO v1.04')).toThrow('That Guitar Pro file is too old to be read here.');
    expect(named('FICHIER GUITAR PRO v2.21')).toThrow('That Guitar Pro file is too old to be read here.');
    expect(named('FICHIER GUITAR PRO v9.00')).toThrow('That file isn’t a Guitar Pro file.');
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
