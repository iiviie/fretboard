/** A page made of chords by ear: in bars, and over words. The song and its words are made up. */
import { describe, expect, it } from 'vitest';
import { earFrom, type Ear } from './ear';
import { heardOf, heardSong, type Heard } from './earMade';
import { earSheet, earSong, restsOnFifths, syllables, wordsOf } from './earSheet';
import { chordSequence, sungAt, type ChordAt, type Section } from './sheet';
import { indexAt } from './track';

const earOf = (h: Heard) => earFrom(h, 'audio/a-b.0123456789abcdef.m4a', 'made up 1');
/** "| G C | D | ×2", a line of words under its chords, "" for a pause. */
function drawn(sections: Section[]): string[] {
  return sections.flatMap((s) => [
    ...(s.label ? [`[${s.label}]`] : []),
    ...s.lines.flatMap((l) => {
      if (l.kind === 'blank') return [''];
      if (l.kind === 'lyric') return [l.text];
      if (l.kind === 'pair') return [l.chords.reduce((row, c) => row.padEnd(c.col) + c.chord, ''), l.lyric.trimEnd()];
      if (l.kind !== 'chords') throw new Error(l.kind);
      return [`${l.chords.map((c, i) => (l.bars?.includes(i) ? '| ' : '') + c.chord).join(' ')} |${l.repeat > 1 ? ` ×${l.repeat}` : ''}`];
    }),
  ]);
}
const goes = (lines: { start: number }[], shift = 0): Ear['words'] => ({ lines: lines.length, first: lines[0].start, shift });
const words = (...all: [number, number, string][]) => {
  const lines = all.map(([start, end, text]) => ({ start, end, text }));
  return wordsOf(lines, { words: goes(lines), seconds: 100 });
};
/** Every chord that is shown, with its time: one for each, in order, never back. */
function follows({ sections, changes }: ReturnType<typeof earSheet>) {
  const names = chordSequence(sections).map((c) => c.chord);
  expect(changes).toHaveLength(names.length);
  expect(changes.every((t, i) => !i || t > changes[i - 1])).toBe(true);
  return names.map((n, i) => [changes[i], n]);
}

it('a song rests on power chords where most of what is told of it is a root and its fifth', () => {
  const song = (...names: [string, number][]) => ({ chords: names.map(([chord, sure], i) => ({ t: i, end: i + 1, chord, sure })) });
  expect(restsOnFifths(song(['F5', 0.9], ['Bb5', 0.9], ['Ab', 0.9]))).toBe(true);
  expect(restsOnFifths(song(['F5', 0.9], ['Bb', 0.9]))).toBe(false);
  // What isn't shown has no say, nor has a song without chords.
  expect(restsOnFifths(song(['F5', 0.9], ['Bb', 0.4], ['Ab', 0.3], ['N', 1]))).toBe(true);
  expect(restsOnFifths(song(['N', 1]))).toBe(false);
});

describe('without words', () => {
  it('stand in bars as played with the capo, a round that comes back at once written once', () => {
    const page = earSheet(earOf(heardSong()), null);
    expect(drawn(page.sections)).toEqual(['| G | C |', '| G | C | D | G | ×2', '| Em | Em C | – |']);
    // Each bar's chord is timed, also where it is only held; the round played twice has both its times.
    expect(follows(page)).toEqual([[1, 'G'], [3, 'C'], [5, 'G'], [7, 'C'], [9, 'D'], [11, 'G'], [13, 'G'], [15, 'C'], [17, 'D'], [19, 'G'], [21, 'Em'], [23, 'Em'], [24, 'C'], [25, '–']]);
  });

  it('one the listener is less than half sure of is a gap, not a guess', () => {
    const page = earSheet(earOf(heardOf('A | D? | E | A')), null);
    expect(drawn(page.sections)).toEqual(['| G | – | D | G |']);
    expect(JSON.stringify(page)).not.toContain('"C"');
  });

  it('name the parts that come back, where they make up half of the song', () => {
    const verse = 'A | D | A | D';
    const rest = 'E | E | F#m | D';
    const h = heardOf([verse, rest, verse, rest].join(' | '), [{ kind: 'A', bar: 0, size: 4, times: 1 }, { kind: 'B', bar: 4, size: 4, times: 1 }, { kind: 'A', bar: 8, size: 4, times: 1 }, { kind: 'B', bar: 12, size: 4, times: 1 }]);
    expect(drawn(earSheet(earOf(h), null).sections)).toEqual(['[part 1]', '| G | C | G | C |', '[part 2]', '| D | D | Em | C |', '[part 1]', '| G | C | G | C |', '[part 2]', '| D | D | Em | C |']);
    // One that comes back once in a long song: no names.
    const long = heardOf([verse, rest, rest, rest, rest, rest, rest, verse].join(' | '), [{ kind: 'A', bar: 0, size: 4, times: 1 }, { kind: 'A', bar: 28, size: 4, times: 1 }]);
    expect(earSheet(earOf(long), null).sections.map((s) => s.label)).toEqual([null]);
  });

  it('a chord half a beat before the bar is that bar’s', () => {
    const h = heardOf('A | D | E | A');
    h.chords[0].end = h.chords[1].t = 2.75;
    const page = earSheet(earOf(h), null);
    expect(drawn(page.sections)).toEqual(['| G | C | D | G |']);
    expect(page.changes[1]).toBe(2.75);
  });

  it('draw no bars where they can’t be told', () => {
    const page = earSheet(earOf({ ...heardOf('A | D | A | D | E | E'), bar: null }), null);
    expect(page.sections.flatMap((s) => s.lines).every((l) => l.kind === 'chords' && !l.bars)).toBe(true);
    expect(follows(page).map(([, n]) => n)).toEqual(['G', 'C', 'G', 'C', 'D']);
  });
});

describe('with words', () => {
  const sung = words([5.1, 9, 'Paper lanterns over the river'], [9, 12.6, 'carry me home again'], [21, 25, 'Carry me home']);

  it('each chord stands over the word sung then; what is played before and between stands in bars', () => {
    const page = earSheet(earOf(heardSong()), sung);
    expect(drawn(page.sections)).toEqual([
      '| G | C |',
      '',
      'G              C',
      'Paper lanterns over the river',
      'D        G',
      'carry me home again',
      '',
      '| G | C | D | G |',
      '',
      'Em             C   –',
      'Carry me home',
    ]);
    expect(follows(page).map(([t]) => t)).toEqual([1, 3, 5, 7, 9, 11, 13, 15, 17, 19, 21, 24, 25]);
  });

  it('a line with no chord of its own keeps its time', () => {
    const page = earSheet(earOf(heardOf('A | A | A | A | D | D')), words([1, 3, 'one of them'], [3, 5, 'and another'], [9, 12, 'the last one']));
    expect(page.sections.flatMap((s) => s.lines).find((l) => l.kind === 'lyric')).toMatchObject({ text: 'and another', t: 3 });
  });

  it('chords before the first word stand before it', () => {
    const page = earSheet(earOf(heardOf('A D | E | A | D')), words([2.6, 5, 'late to begin'], [5, 8, 'and on it goes']));
    expect(drawn(page.sections).slice(0, 2)).toEqual(['G   C   D', '        late to begin']);
  });

  it('are moved to where the voice was found to sing them, and none when they aren’t the ones that were checked', () => {
    const lines = [{ start: 1, end: 3, text: 'one line' }, { start: 3, end: 5, text: 'two lines' }, { start: 60, end: 63, text: 'after the end' }];
    const [w, seconds] = [goes(lines, 2), 50];
    expect(wordsOf(lines, { words: w, seconds })!.map((l) => l.start)).toEqual([3, 5]);
    expect(wordsOf(lines, { words: null, seconds })).toBeNull();
    expect(wordsOf(null, { words: w, seconds })).toBeNull();
    expect(wordsOf(lines.slice(0, 2), { words: w, seconds })).toBeNull();
    expect(wordsOf(lines.map((l) => ({ ...l, start: l.start + 6 })), { words: w, seconds })).toBeNull();
  });
});

describe('while one word is held', () => {
  const line = (text: string, ...at: number[]) => wordsOf([{ start: 1, end: 9, text }, { start: 20, end: 21, text: 'the end' }], { words: { lines: 2, first: 1, shift: 0, at: [[0, 1, 9, at], [1, 20, 21]] }, seconds: 100 });
  const top = (rows: string, text: string, ...at: number[]) => drawn(earSheet(earOf(heardOf(rows)), line(text, ...at)).sections).slice(0, 2);
  it('the chords stand over its syllables, and in spaces after it: no word is pulled apart', () => {
    expect(top('A | D | E | A | N', 'so high now', 1, 2.9, 8.9)).toEqual(['G  C     D   G', 'so high         now']);
    expect(top('A | D | E | A | N', 'remember it', 1, 8.9)).toEqual(['G C  D    G', 'remember     it']);
  });
  it('each word is where it was heard, not where its length would put it', () => {
    expect(top('A | D | N', 'one two three four', 1, 1.3, 1.6, 3)[0]).toBe('G             C     –');
    // Another number of words than the line has: they aren't this line's.
    expect(line('one two', 1, 2, 3)![0].words[1].t).toBe(5);
  });
  it('syllables are told well enough', () => {
    const cut = (w: string) => syllables(w).map((a, i, all) => w.slice(a, all[i + 1])).join('-');
    expect(['home', 'river', 'lanterns', 'little', 'called', 'wanted', 'mother', 'alone,', 'places', 'hmm', 'नदी'].map(cut)).toEqual(['home', 'ri-ver', 'lan-terns', 'lit-tle', 'called', 'wan-ted', 'mo-ther', 'a-lone,', 'pla-ces', 'hmm', 'नदी']);
  });
});

describe('a chord it is less sure of', () => {
  it('says so, wherever it stands', () => {
    const h = heardOf('A | D | E | A');
    h.chords[1].sure = 0.55;
    const chords = (w: Parameters<typeof earSheet>[1]) => earSheet(earOf(h), w).sections.flatMap((s) => s.lines.flatMap((l): ChordAt[] => ('chords' in l ? l.chords : []))).map((c) => c.chord + (c.unsure ? '?' : ''));
    expect(chords(null)).toEqual(['G', 'C?', 'D', 'G']);
    expect(chords(words([1, 4, 'one line'], [5, 8, 'another line']))).toEqual(['G', 'C?', 'D', 'G']);
  });
});

describe('with words placed line by line', () => {
  const lines = [{ start: 1, end: 3, text: 'one line' }, { start: 3, end: 5, text: 'not sung here' }, { start: 60, end: 63, text: 'much later on that other cut' }];
  const w: Ear['words'] = { lines: 3, first: 1, shift: 1, id: 5, at: [[0, 2, 4], [2, 9, 13], [0, 20, 22.5]] };
  it('each is where it is sung: one that isn’t is left out, one sung again is said again', () => {
    const got = wordsOf(lines, { words: w, seconds: 50 })!;
    expect(got.map((l) => [l.start, l.end, l.words.map((x) => x.text).join(' ')])).toEqual([[2, 4, 'one line'], [9, 13, 'much later on that other cut'], [20, 22.5, 'one line']]);
    const page = earSheet(earOf(heardSong()), got);
    expect(drawn(page.sections).filter((l) => /line|later/.test(l))).toHaveLength(3);
    follows(page);
  });
  it('a line lights from when it is sung to a little after, and none where nobody sings', () => {
    const { sections } = earSheet(earOf(heardSong()), wordsOf(lines, { words: w, seconds: 50 }));
    const lit = [1, 2, 4.5, 6, 9, 13.5, 21, 30].map((t) => {
      const l = sungAt(sections, t);
      return l && (l.kind === 'pair' ? l.lyric : (l as { text: string }).text).trim().slice(0, 4);
    });
    expect(lit).toEqual([null, 'one', 'one', null, 'much', 'much', 'one', null].map((x) => x && expect.stringContaining(x)));
  });
  it('none of another version’s', () => {
    expect(wordsOf([...lines, lines[2]], { words: w, seconds: 50 })).toBeNull();
  });
});

describe('the song of them', () => {
  const { song, sync } = earSong(earOf(heardSong()), { id: 'a-b', title: 'Paper Lanterns', artist: 'The Hollow Pines', sheet: '#/tab?url=x' }, null);
  it('says it is by ear, with the capo and the key of its shapes', () => {
    expect(song).toMatchObject({ id: 'ear-a-b', capo: 2, bpm: 120, beatsPerBar: 4, keyFromSource: false, source: { kind: 'ear', sheet: '#/tab?url=x' } });
    expect(song.key).toMatchObject({ tonic: 7, minor: false });
  });
  it('follows the recording: the chord that sounds at a moment is the one shown', () => {
    const names = chordSequence(song.sections).map((c) => c.chord);
    expect([0.5, 4, 10, 24.5].map((t) => names[indexAt(sync.changes as number[], t)] ?? null)).toEqual([null, 'C', 'D', 'C']);
    expect(sync.bars).toEqual([1, 3, 5, 7, 9, 11, 13, 15, 17, 19, 21, 23, 25, 27]);
  });
});
