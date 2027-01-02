/** The McGill annotations made into songs: the odd cases, on made-up annotations (no song's words, nobody's recording). */
import { describe, expect, it } from 'vitest';
import { parseKey } from '../../src/lib/music';
import { hitEar } from '../../src/lib/oldHits';
import { beatsOf, readAnnotation } from './annotation';
import { buildHit, spelling, timesOf } from './build';
import { namesFor, readHarte } from './chordNames';
import { artistOf, readIndex, sameSong, titleOf } from './names';
import { against, agree, marksIn, placeWords, sungIn } from './words';

const of = { title: 'Song', artist: 'Band', year: 1970 };
const song = (lines: string[], { metre = '4/4', tonic = 'C' } = {}) => readAnnotation(['# title: Song', '# artist: Band', `# metre: ${metre}`, `# tonic: ${tonic}`, '', ...lines].join('\n'));
const hit = (lines: string[], how?: Parameters<typeof song>[1]) => buildHit(song(lines, how), of).hit;
/** So many lines of four bars, two seconds a bar. */
const plain = (n: number, from = 0, bars = '| C:maj | F:maj | G:maj | C:maj |') => Array.from({ length: n }, (_, i) => `${from + i * 8}\t${i ? '' : 'A, verse, '}${bars}`);

describe('an annotation', () => {
  it('gives each line its bars, and each bar its chords at equal steps', () => {
    const a = song(['0.0\tsilence', '1.0\tA, verse, | C:maj | G:maj . . D:7 |, (voice', '5.0\t| A:min |, voice)', '7.0\tend']);
    expect(a.phrases.map((p) => [p.t, p.end, p.name, p.bars.length, p.voice])).toEqual([[0, 1, null, 0, false], [1, 5, 'verse', 2, true], [5, 7, null, 1, true]]);
    expect(a.phrases[1].bars[1].chords).toEqual(['G:maj', 'G:maj', 'G:maj', 'D:7']);
    expect(a.seconds).toBe(7);
  });
  it('plays a line as often as it says', () => {
    expect(song(['0\tA, verse, | C:maj | F:maj | x3', '12\tend']).phrases[0].bars).toHaveLength(6);
  });
  it('counts bars of other metres in the song’s own beats', () => {
    expect([beatsOf('4/4', '4/4'), beatsOf('2/4', '4/4'), beatsOf('3/8', '4/4'), beatsOf('12/8', '12/8'), beatsOf('6/8', '12/8'), beatsOf('3/4', '3/4')]).toEqual([4, 2, 1.5, 4, 2, 3]);
    const a = song(['0\tA, verse, | C:maj | (2/4) G:maj | C:maj |', '5\tend']);
    expect(a.phrases[0].bars.map((b) => b.beats)).toEqual([4, 2, 4]);
  });
  it('follows a change of metre or key from there on, and goes by the longer', () => {
    const a = song([...plain(4), '# metre: 3/4', '# tonic: D', '32\tB, chorus, | D:maj | A:maj |', '35\tend']);
    expect([a.metre, a.beats, a.tonics[0][0]]).toEqual(['4/4', 4, 'C']);
    expect(a.phrases[4].bars.map((b) => b.beats)).toEqual([3, 3]);
  });
});

describe('the times of a song', () => {
  it('shares a line’s seconds among its bars by their length', () => {
    const h = hit([...plain(3), '24\t| C:maj | (2/4) G:maj | C:maj |', '29\tend']);
    const ear = hitEar(h);
    const last = ear.bars.filter((b) => b >= 24);
    expect(last.slice(0, 3)).toEqual([24, 26, 27]);
    expect(h.lines[3][2]).toBe('C|(2)G|C');
  });
  it('gives a pause what its line’s bars leave of it', () => {
    const t = timesOf(song([...plain(4), '32\t| C:maj | &pause |', '37\tend']));
    expect(t.odd.pauses).toBe(1);
    expect(t.lines[4].bars.map((b) => b.long)).toEqual([4, 6]);
  });
  it('stops where a song fades out before its line is over, and doesn’t slow down where the last chord rings on', () => {
    const cut = timesOf(song([...plain(4), '32\t| C:maj | F:maj | G:maj | C:maj |', '36\tend']));
    expect([cut.odd.cut, cut.lines[4].bars.length]).toEqual([1, 2]);
    const rung = timesOf(song([...plain(4), '32\t| C:maj | F:maj |', '42\tend']));
    expect([rung.odd.rung, rung.lines[4].end]).toEqual([1, 36]);
  });
  it('counts a chord held for longer than its bar on in bars', () => {
    const t = timesOf(song([...plain(3), '24\t| G:maj |', '30\t| C:maj | F:maj | G:maj | C:maj |', '38\tend']));
    expect([t.odd.held, t.lines[3].bars.length]).toEqual([1, 3]);
  });
  it('rests where nothing was written down, and names no chord there', () => {
    const ear = hitEar(hit([...plain(2), '16\tZ, applause', '20\tB, chorus, | F:maj | C:maj |', '24\tend']));
    expect(ear.chords.filter((c) => c.chord === 'N' && c.t >= 16 && c.t < 20)).toHaveLength(1);
    expect(ear.bars.filter((b) => b >= 16 && b < 20)).toEqual([16, 18]);
  });
  it('knows a part by the name it was given', () => {
    expect(hitEar(hit([...plain(2), '16\tB, pre-chorus, | F:maj | G:maj |', '20\tend'])).sections.map((s) => s.name)).toEqual(['verse', 'pre-chorus']);
  });
  it('strums threes in threes', () => {
    const ear = hitEar(hit(plain(4), { metre: '12/8' }));
    expect([ear.bar!.beats, ear.written!.metre, ear.tab!.rhythm[0].grid, ear.tab!.rhythm[0].hits]).toEqual([4, '12/8', 3, [0, 3, 6, 9]]);
  });
});

describe('a chord’s name', () => {
  const best = (c: string) => namesFor(readHarte(c), (p) => 'C C# D Eb E F F# G Ab A Bb B'.split(' ')[p])[0];
  it('is the one guitarists write', () => {
    expect(['C:maj', 'A:min7', 'G:7', 'D:sus4', 'F:maj7', 'B:dim', 'E:min/5', 'G:maj/3'].map(best)).toEqual(['C', 'Am7', 'G7', 'Dsus4', 'Fmaj7', 'Bdim', 'Em/B', 'G/B']);
  });
  it('is one that can be drawn, whatever was written', () => {
    for (const c of ['C:1', 'C:5', 'D:11', 'G:13', 'F:maj13', 'A:sus4(b7,9,13)', 'C:min(b13)', 'D:1(b5,11)', 'E:maj/b7', 'Bb:aug(b7)']) {
      const h = hit(plain(3, 0, `| ${c} | C:maj | ${c} | C:maj |`));
      expect(h.lines[0][2].split('|').every((b) => /^[A-G]/.test(b)), c).toBe(true);
    }
  });
});

describe('the letters of a chord', () => {
  const in_ = (key: string, ...c: [number, number?][]) => c.map(([r, b]) => spelling(parseKey(key))(r, b));
  it('are flat where it is borrowed, in any key, and sharp where the key has them so', () => {
    expect(in_('C', [10], [3], [8], [6])).toEqual(['Bb', 'Eb', 'Ab', 'F#']);
    expect(in_('D', [10], [6])).toEqual(['Bb', 'F#']);
    expect(in_('E', [8], [1])).toEqual(['G#', 'C#']);
    expect(in_('Am', [10], [8], [3])).toEqual(['Bb', 'G#', 'Eb']);
    expect(in_('F', [10], [3])).toEqual(['Bb', 'Eb']);
  });
  it('are sharp where a diminished chord leads up', () => expect([spelling(parseKey('C'))(1, undefined, 'dim7'), spelling(parseKey('C'))(1, undefined, 'maj7')]).toEqual(['C#', 'Db']));
  it('name a bass by what it is of the chord', () => {
    expect(in_('C', [2, 6], [0, 3], [0, 10], [9, 1], [3, 7])).toEqual(['D/F#', 'C/Eb', 'C/Bb', 'A/C#', 'Eb/G']);
    expect(in_('Bb', [2, 6])).toEqual(['D/F#']);
  });
  it('go the same way behind a capo', () => {
    const h = hit(plain(4, 0, '| Eb:maj | Ab:maj | B:maj | Eb:maj |'), { tonic: 'Eb' });
    expect(h.capo).toMatchObject({ fret: 1, shapes: { B: 'Bb', Ab: 'G' } });
  });
});

describe('the capo', () => {
  it('goes where it opens the shapes, and the shapes behind it sound the song’s chords', () => {
    const h = hit(plain(4, 0, '| Ab:maj | Db:maj | Eb:maj | Ab:maj |'), { tonic: 'Ab' });
    expect(h.capo?.fret).toBe(1);
    expect(h.capo?.shapes.Ab).toBe('G');
  });
  it('stays off where the chords are open as they are', () => expect(hit(plain(4, 0, '| G:maj | C:maj | D:maj | G:maj |'), { tonic: 'G' }).capo).toBeNull());
});

describe('the names of songs', () => {
  it('have their apostrophes back, and say no more than the name', () => {
    expect([titleOf('I Don t Mind'), titleOf('Somethin  Else'), titleOf('Shaft (From Shaft)'), artistOf('Ike,Tina')]).toEqual(["I Don't Mind", "Somethin' Else", 'Shaft', 'Ike & Tina']);
  });
  it('tell one song from two entries of it', () => {
    const rows = [...readIndex('id,chart_date,target_rank,actual_rank,title,artist,peak_rank,weeks_on_chart\n1,1970-01-01,1,1,"Come On (Part 1)","The Band",1,1\n2,1971-01-01,1,1,Come On,Band,1,1\n3,1971-01-01,1,,,,,\n').values()];
    expect(rows).toHaveLength(2);
    expect(sameSong(rows[0])).toBe(sameSong(rows[1]));
  });
});

describe('the words', () => {
  // Sung from 8 to 24, and from 32 to 48.
  const a = song(['0\tA, intro, | C:maj | C:maj |', '8\tB, verse, | C:maj | F:maj |, (voice', '16\t| G:maj | C:maj |, voice)', '24\tC, solo, | C:maj | C:maj |', '32\tB, verse, | C:maj | F:maj |, (voice', '40\t| G:maj | C:maj |, voice)', '48\tC, outro, | C:maj | C:maj |', '56\tend']);
  const lrc = (by: number, duration = 56) => ({ id: 7, duration, syncedLyrics: [8, 12, 16, 20, 32, 36, 40, 44].map((t) => `[00:${String(t + by).padStart(2, '0')}.00] la la la`).join('\n') });
  it('are taken where they come when somebody sings', () => {
    expect(sungIn(a)).toEqual([{ t: 8, end: 24 }, { t: 32, end: 48 }]);
    expect(placeWords(a, 56, [lrc(0)])).toMatchObject({ why: 'placed', words: { id: 7, lines: 8, first: 8, shift: 0 } });
  });
  it('are not taken from a version that is longer, or comes at other times', () => {
    expect(placeWords(a, 56, [lrc(0, 61)]).why).toBe('no version as long');
    expect(placeWords(a, 56, [lrc(3)]).why).toBe('they don’t agree');
    expect(placeWords(a, 56, [lrc(-4)]).why).toBe('they don’t agree');
  });
  it('are not taken where the marks say nothing', () => {
    const b = song(['0\tA, verse, | C:maj | C:maj |, (voice', '56\tend']);
    expect(placeWords(b, 56, [lrc(0)]).why).toBe('the marks can’t tell');
  });
  describe('of several versions', () => {
    // Sung from 10 to 90 and from 110 to 190, a line of bars every 5 s.
    const sungLines = (from: number) => Array.from({ length: 16 }, (_, i) => `${from + i * 5}\t${i ? '' : 'B, verse, '}| C:maj | F:maj |${i ? '' : ', (voice'}${i === 15 ? ', voice)' : ''}`);
    const long = song(['0\tA, intro, | C:maj | F:maj |', ...sungLines(10), '90\tC, solo, | C:maj | F:maj |', '100\t| C:maj | F:maj |', ...sungLines(110), '190\tD, outro, | C:maj | F:maj |', '200\tend']);
    const marks = marksIn(long);
    const stamp = (t: number) => `[${String(Math.floor(t / 60)).padStart(2, '0')}:${(t % 60).toFixed(2).padStart(5, '0')}] la la la`;
    const version = (id: number, by: (t: number, i: number) => number, duration = 200) => ({ id, duration, syncedLyrics: marks.map((t, i) => stamp(t + by(t, i))).join('\n') });
    // (Lines that come early and late by turns, as in words timed for another take.)
    const loose = version(1, (_, i) => [-1.4, 0.9, -0.5, 1.9, 0.2, -2][i % 6] * (i ? 1 : 0.5));
    it('take the one that keeps its distance from the sung lines, not the oldest or the one as long', () => {
      expect(placeWords(long, 200, [loose, version(9, () => 0.8, 201)])).toMatchObject({ why: 'placed', words: { id: 9 } });
    });
    it('take the oldest of those that say the same', () => expect(placeWords(long, 200, [version(9, () => 0.1), version(4, () => 0.1)]).words?.id).toBe(4));
    it('take none where two as steady are more than a second apart', () => {
      expect(placeWords(long, 200, [version(3, () => 0), version(4, () => -1.4)])).toMatchObject({ why: 'two that differ', words: null });
      expect(placeWords(long, 200, [version(3, () => 0), version(4, () => -0.5)]).why).toBe('placed');
    });
    it('take none that goes off half-way', () => {
      for (const d of [-2, 2]) expect(placeWords(long, 200, [version(3, (t) => (t > 130 ? d : 0))]), String(d)).toMatchObject({ why: 'they aren’t steady', words: null });
    });
    it('say by how much they are off', () => {
      const starts = marks.map((t) => t + 0.8);
      expect(against(starts, marks)).toMatchObject({ steady: 1, off: 0 });
      expect(against(starts.map((t) => (t > 100 ? t - 2 : t)), marks).off).toBe(1);
    });
  });
  it('look at the worse of two entries', () => expect(Math.abs(agree([{ start: 8, end: 12 }, { start: 36, end: 39 }], sungIn(a)!).enters)).toBe(4));
  it('look at the worse of two entries, the earlier one too', () => expect(agree([{ start: 4, end: 12 }, { start: 32, end: 39 }], sungIn(a)!).enters).toBe(-4));
  it('say how long after the voice their lines come', () => expect(agree([{ start: 9, end: 12 }, { start: 33, end: 36 }], sungIn(a)!)).toMatchObject({ fits: 1, enters: 1, first: 1 }));
});
