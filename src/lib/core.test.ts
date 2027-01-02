import { describe, expect, it } from 'vitest';
import {
  capoSuggestions,
  detectKey,
  diatonicChords,
  keyName,
  parseChord,
  parseKey,
  parseTuning,
  romanNumeral,
  transposeChord,
} from './music';
import { chordSequence, layoutPair, parseSheet, sectionText } from './sheet';
import { parseTab, splitSystems } from './tabs';
import { songFromUG, strokeFromUG } from './song';
import { shapeFromUG, shapeNotes, voicingsFor } from './voicings';
import { DEMO_SONGS, buildTab } from '../data/demos';

describe('chords', () => {
  it('parses common qualities', () => {
    expect(parseChord('C')!.intervals).toEqual([0, 4, 7]);
    expect(parseChord('Am')!.intervals).toEqual([0, 3, 7]);
    expect(parseChord('G7')!.intervals).toEqual([0, 4, 7, 10]);
    expect(parseChord('Cmaj7')!.intervals).toEqual([0, 4, 7, 11]);
    expect(parseChord('Em7')!.intervals).toEqual([0, 3, 7, 10]);
    expect(parseChord('Dsus4')!.intervals).toEqual([0, 5, 7]);
    expect(parseChord('Asus2')!.intervals).toEqual([0, 2, 7]);
    expect(parseChord('Cadd9')!.intervals).toEqual([0, 4, 7, 2]);
    expect(parseChord('Bdim')!.intervals).toEqual([0, 3, 6]);
    expect(parseChord('Bm7b5')!.intervals).toEqual([0, 3, 6, 10]);
    expect(parseChord('E5')!.intervals).toEqual([0, 7]);
    expect(parseChord('F#m')!.root).toBe(6);
    expect(parseChord('D/F#')!.bass).toBe(6);
    expect(parseChord('Bbmaj7')!.root).toBe(10);
  });

  it('rejects non-chords', () => {
    for (const s of ['x4', 'N.C.', 'Hello', 'the', 'I', 'Verse', '|']) expect(parseChord(s)).toBeNull();
  });

  it('transposes with sensible spelling', () => {
    expect(transposeChord('Bm', 2, false)).toBe('C#m');
    expect(transposeChord('A', 1, true)).toBe('Bb');
    expect(transposeChord('D/F#', -2, false)).toBe('C/E');
    expect(transposeChord('Gmaj7', 5, false)).toBe('Cmaj7');
    expect(transposeChord('E', -12, false)).toBe('E');
  });
});

describe('keys and theory', () => {
  it('detects keys from progressions', () => {
    expect(keyName(detectKey(['G', 'D', 'Em', 'C', 'G'])!)).toBe('G');
    expect(keyName(detectKey(['Am', 'F', 'C', 'G', 'Am'])!)).toBe('Am');
    expect(keyName(detectKey(['Bm', 'A', 'E', 'Bm'])!)).toBe('Bm');
    expect(keyName(detectKey(['C', 'Am', 'F', 'G', 'C'])!)).toBe('C');
  });

  it('gives roman numerals', () => {
    const G = parseKey('G')!;
    expect(['G', 'C', 'D', 'Em', 'D7', 'F'].map((c) => romanNumeral(c, G))).toEqual(['I', 'IV', 'V', 'vi', 'V7', '♭VII']);
    const Am = parseKey('Am')!;
    expect(['Am', 'G', 'F', 'E', 'Dm'].map((c) => romanNumeral(c, Am))).toEqual(['i', 'VII', 'VI', 'V', 'iv']);
  });

  it('lists diatonic chords', () => {
    expect(diatonicChords(parseKey('C')!)).toEqual(['C', 'Dm', 'Em', 'F', 'G', 'Am', 'Bdim']);
    expect(diatonicChords(parseKey('F')!)[3]).toBe('Bb');
  });

  it('suggests capo positions that turn hard chords into open shapes', () => {
    // Bb F Gm Eb: with capo 3 you play G D Em C.
    const best = capoSuggestions(['Bb', 'F', 'Gm', 'Eb'])[0];
    expect(best.capo).toBe(3);
    expect(best.shapes).toEqual(['G', 'D', 'Em', 'C']);
  });

  it('reads tunings', () => {
    expect(parseTuning('E A D G B E')).toEqual([40, 45, 50, 55, 59, 64]);
    expect(parseTuning('D A D G B E')).toEqual([38, 45, 50, 55, 59, 64]);
    expect(parseTuning('Eb Ab Db Gb Bb Eb')).toEqual([39, 44, 49, 54, 58, 63]);
  });
});

describe('voicings', () => {
  it('a power chord is root, fifth and octave, wherever it is', () => {
    const first = (c: string) => voicingsFor(c)[0];
    const frets = (c: string) => first(c).frets.map((f) => (f < 0 ? 'x' : f)).join('');
    expect(['E5', 'F5', 'G5', 'Ab5', 'A5', 'Bb5', 'C5', 'D5', 'Eb5'].map(frets)).toEqual(['022xxx', '133xxx', '355xxx', '466xxx', 'x022xx', 'x133xx', 'x355xx', 'xx023x', 'x688xx']);
    expect(first('F5').fingers.join('')).toBe('134000');
    expect(voicingsFor('G5', [67, 60, 64, 69]).every((s) => s.frets.length === 4)).toBe(true);
  });

  const pcsOf = (frets: number[]) => new Set(shapeNotes({ frets, fingers: [], barre: null }).map((m) => m % 12));

  it('uses the open shapes beginners know', () => {
    expect(voicingsFor('C')[0].frets).toEqual([-1, 3, 2, 0, 1, 0]);
    expect(voicingsFor('Em')[0].frets).toEqual([0, 2, 2, 0, 0, 0]);
    expect(voicingsFor('D')[0].frets).toEqual([-1, -1, 0, 2, 3, 2]);
    // Whole, as they are usually held: these had no fifth, or a stretch over four frets.
    for (const [name, frets, notes] of [['Eb', 'x,x,1,3,4,3', [3, 7, 10]], ['Ab', '4,6,6,5,4,4', [0, 3, 8]], ['Bsus4', 'x,2,4,4,0,0', [4, 6, 11]], ['B7sus4', 'x,2,4,2,0,0', [4, 6, 9, 11]]] as const) {
      const shape = voicingsFor(name)[0].frets;
      expect(shape.map((f) => (f < 0 ? 'x' : f)).join(), name).toBe(frets);
      expect([...new Set(shape.flatMap((f, i) => (f < 0 ? [] : [([40, 45, 50, 55, 59, 64][i] + f) % 12])))].sort((a, b) => a - b), name).toEqual(notes);
    }
  });

  it('finds a correct, playable shape for any chord', () => {
    for (const name of ['C#m', 'F#', 'Bb', 'G#m', 'Ebmaj7', 'F#m7', 'C#7', 'Absus4', 'Bm7b5', 'Gadd9', 'A/C#', 'Fm']) {
      const shapes = voicingsFor(name);
      expect(shapes.length, name).toBeGreaterThan(0);
      const s = shapes[0];
      const c = parseChord(name)!;
      const want = new Set(c.intervals.map((i) => (c.root + i) % 12));
      const got = pcsOf(s.frets);
      for (const pc of got) expect(want.has(pc) || pc === c.bass, `${name} has stray note`).toBe(true);
      expect(got.has(c.root), `${name} root`).toBe(true);
      const fretted = s.frets.filter((f) => f > 0);
      expect(Math.max(...fretted) - Math.min(...fretted), `${name} span`).toBeLessThanOrEqual(3);
      const lowest = shapeNotes(s)[0] % 12;
      expect(lowest, `${name} bass`).toBe(c.bass ?? c.root);
    }
  });

  it('reads UG applicature (high string first) into low-to-high shapes', () => {
    const bm = shapeFromUG({ frets: [2, 3, 4, 4, 2, -1], fingers: [0, 2, 4, 3, 0, 0], listCapos: [{ fret: 2, startString: 0, lastString: 4, finger: 1 }] })!;
    expect(bm.frets).toEqual([-1, 2, 4, 4, 3, 2]);
    expect(bm.barre).toEqual({ fret: 2, from: 1, to: 5 });
  });
});

describe('sheet parser', () => {
  const UG = [
    '[Intro]',
    '[ch]Am[/ch]  [ch]F[/ch]  [ch]C[/ch]    x2',
    '',
    '[Verse 1]',
    '[tab][ch]Am[/ch]            [ch]F[/ch]',
    'Down by the river side[/tab]',
    '[ch]C[/ch]Inline [ch]G[/ch]chords here',
    'Just a lyric line',
    '',
    '[Solo]',
    'e|-----0---|',
    'B|---1---1-|',
    'G|-2-------|',
  ].join('\r\n');

  it('splits sections and line kinds', () => {
    const s = parseSheet(UG);
    expect(s.map((x) => x.label)).toEqual(['Intro', 'Verse 1', 'Solo']);
    const intro = s[0].lines[0];
    expect(intro.kind).toBe('chords');
    if (intro.kind === 'chords') expect(intro.repeat).toBe(2);
    const pair = s[1].lines[0];
    expect(pair.kind).toBe('pair');
    if (pair.kind === 'pair') {
      expect(pair.lyric).toBe('Down by the river side');
      expect(pair.chords.map((c) => [c.chord, c.col])).toEqual([['Am', 0], ['F', 14]]);
    }
    const inline = s[1].lines[1];
    expect(inline.kind).toBe('pair');
    if (inline.kind === 'pair') {
      expect(inline.lyric).toBe('Inline chords here');
      expect(inline.chords.map((c) => [c.chord, c.col])).toEqual([['C', 0], ['G', 7]]);
    }
    expect(s[1].lines[2]).toEqual({ kind: 'lyric', text: 'Just a lyric line' });
    expect(s[2].lines[0].kind).toBe('tab');
  });

  it('detects plain-text chord lines without markup', () => {
    const s = parseSheet('Verse:\nG       D/F#    Em\nHello there my friend\nIt is a fine day');
    expect(s[0].label).toBe('Verse');
    expect(s[0].lines[0].kind).toBe('pair');
    expect(s[0].lines[1].kind).toBe('lyric');
  });

  it('does not mistake lyrics for chords', () => {
    const s = parseSheet('A day in the life\nI am a man');
    expect(s[0].lines.every((l) => l.kind === 'lyric')).toBe(true);
  });

  it('builds the playback sequence with repeats', () => {
    const seq = chordSequence(parseSheet(UG)).map((c) => c.chord);
    expect(seq.slice(0, 6)).toEqual(['Am', 'F', 'C', 'Am', 'F', 'C']);
    expect(seq.slice(6)).toEqual(['Am', 'F', 'C', 'G']);
  });

  it('lays out pairs word by word without losing text', () => {
    const lyric = 'Down by the river side';
    const words = layoutPair(lyric, [
      { chord: 'Am', col: 0, id: 0 },
      { chord: 'F', col: 13, id: 1 },
      { chord: 'C', col: 30, id: 2 },
    ]);
    expect(words.flat().map((p) => p.text).join('')).toBe(lyric);
    expect(words.flat().filter((p) => p.chord).map((p) => p.chord!.chord)).toEqual(['Am', 'F', 'C']);
    // F lands inside "river" (col 13 = "v"), splitting the word.
    const river = words.find((w) => w.map((p) => p.text).join('').includes('river'))!;
    expect(river.length).toBe(2);
  });

  it('round-trips to text', () => {
    const s = parseSheet(UG);
    expect(sectionText(s[1]).split('\n').slice(0, 3)).toEqual(['[Verse 1]', 'Am            F', 'Down by the river side']);
  });
});

describe('tab parser', () => {
  it('finds notes, chords and bars', () => {
    const t = parseTab(['e|-----0---|', 'B|---1---1-|', 'G|-2-------|', 'D|---------|', 'A|-3--10---|', 'E|---------|']);
    expect(t.labels).toEqual(['E', 'A', 'D', 'G', 'B', 'e']);
    expect(t.events.map((e) => e.col)).toEqual([1, 3, 4, 5, 7]);
    expect(t.events[0].notes).toEqual(expect.arrayContaining([{ string: 3, fret: 2, tech: '' }, { string: 1, fret: 3, tech: '' }]));
    expect(t.events.find((e) => e.col === 4)!.notes).toEqual([{ string: 1, fret: 10, tech: '' }]);
    expect(t.bars).toEqual([9]);
    expect(t.repeat).toBe(1);
  });

  it('a repeat mark after the notes is how many times to play, never a note (First Love / Late Spring, UG 4159366)', () => {
    const t = parseTab(['E|---------------|', 'B|---------------|', 'G|---------------| x3', 'D|---------------|', 'A|-3--3--3-3-3p2-|', 'E|---------------|']);
    expect(t.repeat).toBe(3);
    // Only the A string's notes: no fret 3 on the G string.
    expect(t.events.flatMap((e) => e.notes.map((n) => n.string))).toEqual([1, 1, 1, 1, 1, 1]);
    expect(t.width).toBe(16);
    for (const end of ['|x4', '| (x4)', '| 4x', '|×4', '|  X4 ', '--- x4']) expect(parseTab([`A|-3-${end}`]).repeat).toBe(4);
    // Set against the notes, it stays notes: a fret, or a muted string then a fret.
    for (const notes of ['A|-3-3x', 'A|--x3-', 'A|-3-|-5']) expect(parseTab([notes]).repeat).toBe(1);
    expect(parseTab(['A|--x3-']).events.map((e) => e.notes[0].fret)).toEqual([3]);
  });

  it('splits long tabs into systems at bar lines', () => {
    const t = parseTab(buildTab('e0 e1 | e3 e1 | e0 e1 | e3 e1 | e0 e1 | e3 e1', 6).split('\n').slice(0, 6));
    const systems = splitSystems(t, 20);
    expect(systems.length).toBeGreaterThan(1);
    expect(systems[systems.length - 1].to).toBe(t.width);
    systems.slice(1).forEach((s, i) => expect(s.from).toBe(systems[i].to));
  });
});

describe('songs', () => {
  it('every demo parses into something playable', () => {
    for (const s of DEMO_SONGS) {
      expect(s.sections.length, s.title).toBeGreaterThan(0);
      if (s.type === 'Chords') expect(chordSequence(s.sections).length, s.title).toBeGreaterThan(4);
      else expect(s.sections.some((x) => x.lines.some((l) => l.kind === 'tab')), s.title).toBe(true);
    }
  });

  it('maps UG strum codes', () => {
    expect([1, 101, 202, 2, 102].map(strokeFromUG)).toEqual(['D', 'U', '-', 'd', 'u']);
  });

  it('normalizes a UG payload', () => {
    const song = songFromUG({
      url: 'https://tabs.ultimate-guitar.com/tab/x/y-chords-1',
      song: 'Y',
      artist: 'X',
      type: 'Chords',
      rating: 4.5,
      votes: 10,
      key: '',
      capo: 2,
      tuning: 'E A D G B E',
      difficulty: 'novice',
      content: '[Verse]\n[ch]G[/ch]   [ch]D[/ch]\nla la\n[ch]Em[/ch]  [ch]C[/ch]\nla la',
      applicature: { G: [{ frets: [3, 0, 0, 0, 2, 3], fingers: [4, 0, 0, 0, 1, 2], listCapos: [] }] },
      strummings: [{ part: 'Verse', denuminator: 8, bpm: 120, is_triplet: 0, measures: [1, 1, 101, 202, 101, 1, 101, 202].map((m) => ({ measure: m })) }],
      versions: [],
    });
    expect(keyName(song.key!)).toBe('G');
    expect(song.keyFromSource).toBe(false);
    expect(song.bpm).toBe(120);
    expect(song.shapes.G.frets).toEqual([3, 2, 0, 0, 0, 3]);
    expect(song.strumming[0].strokes.join('')).toBe('DDU-UDU-');
  });
});

describe('tab merging', () => {
  it('joins tab lines that continue across blank lines', () => {
    const s = parseSheet('e|--0--|\nB|--1--|\n\ne|--3--|\nB|--1--|\nSome words');
    const tabs = s[0].lines.filter((l) => l.kind === 'tab');
    expect(tabs.length).toBe(1);
    if (tabs[0].kind === 'tab') expect(tabs[0].lines).toEqual(['e|--0--|--3--|', 'B|--1--|--1--|']);
  });
  it('keeps a block marked "x3" apart: it plays three times, then the next block once', () => {
    const s = parseSheet('[Intro]\n\nG|---------------| x3\nA|-3--3--3-3-3p2-|\n\nG|---------------|\nA|-3--3--3-3-3---|\n\nG|---------------|\nA|-5--5--5-5-5---|');
    const tabs = s[0].lines.filter((l) => l.kind === 'tab').map((l) => (l.kind === 'tab' ? parseTab(l.lines) : null)!);
    expect(tabs.map((t) => t.repeat)).toEqual([3, 1]);
    // No fret 3 on the G string from the mark, and the unmarked blocks after it still join.
    expect(tabs.flatMap((t) => t.events.flatMap((e) => e.notes)).filter((n) => n.string === 1)).toEqual([]);
    expect(tabs[1].events.map((e) => e.notes[0].fret)).toEqual([3, 3, 3, 3, 3, 5, 5, 5, 5, 5]);
  });
});

describe('ukulele and bass', () => {
  const base = { url: 'https://tabs.ultimate-guitar.com/tab/x/y-ukulele-1', song: 'Y', artist: 'X', rating: 5, votes: 1, key: '', capo: 0, difficulty: '', strummings: [], versions: [] };

  it('reads a ukulele tuning re-entrant (G4 C4 E4 A4) and a bass tuning low', () => {
    expect(parseTuning('G C E A', 'ukulele')).toEqual([67, 60, 64, 69]);
    expect(parseTuning(undefined, 'ukulele')).toEqual([67, 60, 64, 69]);
    expect(parseTuning('E A D G B E', 'ukulele')).toEqual([67, 60, 64, 69]);
    expect(parseTuning('E A D G', 'bass')).toEqual([28, 33, 38, 43]);
    expect(parseTuning('B E A D G', 'bass')).toEqual([23, 28, 33, 38, 43]);
    expect(parseTuning('D A D G', 'bass')).toEqual([26, 33, 38, 43]);
  });

  it('finds the shapes a ukulele player knows, every string strummed', () => {
    const uke = parseTuning('G C E A', 'ukulele');
    const first = (c: string) => voicingsFor(c, uke)[0].frets.join('');
    expect(['C', 'Am', 'F', 'G', 'Dm', 'A7', 'E7', 'G7', 'Bb', 'D', 'C7'].map(first)).toEqual(['0003', '2000', '2010', '0232', '2210', '0100', '1202', '0212', '3211', '2220', '0001']);
  });

  it('opens a UG ukulele sheet with ukulele strings and its own diagrams', () => {
    const song = songFromUG({
      ...base,
      type: 'Ukulele',
      tuning: 'G C E A',
      content: '[ch]Am[/ch] [ch]G[/ch] [ch]C[/ch]\nla la',
      applicature: { Am: [{ frets: [0, 0, 0, 2], fingers: [0, 0, 0, 1], listCapos: [] }] },
    });
    expect(song.instrument).toBe('ukulele');
    expect(song.tuning).toEqual([67, 60, 64, 69]);
    expect(song.shapes.Am.frets).toEqual([2, 0, 0, 0]);
    // UG's guitar default on a ukulele page means the ukulele's standard tuning.
    const bare = songFromUG({ ...base, type: 'Ukulele', tuning: 'E A D G B E', content: '[ch]C[/ch]', applicature: {} });
    expect(bare.tuning).toEqual([67, 60, 64, 69]);
    expect(bare.tuningName).toBe('G C E A');
  });

  it('opens a UG bass tab on four low strings', () => {
    const song = songFromUG({ ...base, type: 'Bass', tuning: 'E A D G', content: 'G|-----|\nD|-----|\nA|--2--|\nE|0----|', applicature: {} });
    expect(song.instrument).toBe('bass');
    expect(song.tuning).toEqual([28, 33, 38, 43]);
  });
});
