/** The two other collections read: the Rock Corpus's rules and times, and the anthology's lead sheets; and words against sung notes. All made up: no song's words. */
import { describe, expect, it } from 'vitest';
import { earSheet } from '../../src/lib/earSheet';
import { hitEar, hitWords, type OldHit } from '../../src/lib/oldHits';
import { makersOf, played, readSheet, titleCase } from './anthology';
import { buildHit } from './build';
import { namesFor, readHarte } from './chordNames';
import { barsOf, harteOf, movedKeys, partOf, readRock, sungNotes, timesIn } from './rock';
import { sameArtist } from './names';
import { linesOf, putRight, type Sung } from './sheetWords';
import { placeByNotes } from './words';

const NOTES = 'C C# D Eb E F F# G Ab A Bb B'.split(' ');
const times = (n: number, each = 2, from = 1) => Array.from({ length: n + 1 }, (_, i) => `${from + i * each}\t${i}`).join('\n');
const HAR = `% A made-up song
BP: I | IV |   % a comment: with a colon
In: R | |
Vr: $BP*2
Ch: [2/4] V7 | [4/4] vi . . V6 |
Zz: $Vr $Ch
S: [D] $In $Zz*2 [E] I |*2`;

describe('a song of the Rock Corpus', () => {
  const said = (c: string, key = 0) => namesFor(readHarte(harteOf(c, key)), (p) => NOTES[p])[0];
  it('has its numerals read as they say on their page', () => {
    expect(['I', 'ii', 'IV7', 'IVd7', 'V7', 'viio', 'viih7', 'viix7', 'Va', 'Vs4', 'V11', 'bVII', '#IV', 'V9', 'ii9'].map((c) => said(c))).toEqual(['C', 'Dm', 'Fmaj7', 'F7', 'G7', 'Bdim', 'Bm7b5', 'Bdim7', 'Gaug', 'Gsus4', 'G9sus4', 'Bb', 'F#', 'G9', 'Dm9']);
    expect(['I6', 'V64', 'i42', 'V65', 'V7/V', 'V6/vi', 'viix42/V', 'IV+9', 'V7b9', 'Id7#9'].map((c) => said(c))).toEqual(['C/E', 'G/D', 'Cm7/Bb', 'G7/B', 'D7', 'E/Ab', 'F#dim7/Eb', 'Fadd9', 'G7b9', 'C7#9']);
    expect(said('V7/IV', 9)).toBe('A7');
    expect(() => harteOf('H', 0)).toThrow();
  });
  it('has its rules put in the place of their names, bar by bar', () => {
    const bars = barsOf(HAR);
    expect(bars).toHaveLength(2 + 2 * 6 + 2);
    expect(bars.map((b) => b.begins)).toEqual(['In', null, 'Vr', null, null, null, 'Ch', null, 'Vr', null, null, null, 'Ch', null, null, null]);
    expect(bars[1].chords).toEqual(['N']);
    expect(bars.slice(6, 9).map((b) => b.metre)).toEqual(['2/4', '4/4', '4/4']);
    expect(bars[7].chords.map((c) => c.split(':')[0])).toEqual(['B', 'B', 'B', 'A']);
    expect([bars[13].key, bars[15].key, bars[15].chords[0]]).toEqual(['D', 'E', 'E:1(3,5)']);
  });
  it('goes back to the key and metre of the rule around one that changes them', () => {
    const bars = barsOf('A: [G] [3/4] I |\nS: [C] $A I |');
    expect(bars.map((b) => [b.key, b.metre, b.chords[0].split(':')[0]])).toEqual([['G', '3/4', 'G'], ['C', '4/4', 'C']]);
  });
  it('is moved to where the record sounds, where its authors wrote another key', () => {
    expect(movedKeys('S: [G] i | [4/4] [Bb] $In |', -1)).toBe('S: [F#] i | [4/4] [A] $In |');
    expect(movedKeys(HAR, 0)).toBe(HAR);
  });
  it('is the same song as another collection’s by the whole name of its artist', () => {
    for (const [a, b] of [['U2', 'U2'], ['James Brown & The Famous Flames', 'James Brown'], ['The Beatles', 'Beatles'], ['Simon & Garfunkel', 'Simon and Garfunkel']]) expect(sameArtist(a, b), a).toBe(true);
    for (const [a, b] of [['James Brown', 'James Taylor'], ['The Four Tops', 'The Four Seasons'], ['U2', 'UB40']]) expect(sameArtist(a, b), a).toBe(false);
  });
  it('knows a part by its short name, and says nothing of a letter', () => {
    expect(['Vr2', 'Chend1', 'Fadeout', 'In', 'Inst', 'Vrsolo', 'So', 'Br', 'Bk', 'Prec', 'Co', 'A', 'BP', 'D1'].map(partOf)).toEqual(['verse', 'chorus', 'outro', 'intro', 'instrumental', 'solo', 'solo', 'bridge', 'interlude', 'pre-chorus', 'outro', null, null, null]);
  });
  it('begins where the record does, when that is after its first bar', () => {
    expect(timesIn('1.5\t1\n3.5\t2\n5.5\t3', 3)).toEqual([0, 1.5, 3.5, 5.5]);
    expect(() => timesIn(times(5), 4)).toThrow(/5 bars have times/);
  });
  it('becomes a song with each bar at its own time, its parts named', () => {
    const a = readRock(HAR, times(16), null);
    const { hit } = buildHit(a, { title: 'Song', artist: 'Band', year: 1970, from: 'rock' });
    const ear = hitEar(hit);
    expect([hit.key, hit.metre, hit.from, hit.lines[0].slice(2)]).toEqual(['D', '4/4', 'rock', ['N|N', 'A', 'intro']]);
    expect(hit.lines.map((l) => l[4]).filter(Boolean)).toEqual(['intro', 'verse', 'chorus', 'verse', 'chorus']);
    // (Its bar of two beats lasts as long as the others: a line of its own.)
    expect(hit.lines.slice(2, 4).map((l) => l[2])).toEqual(['(2)A7', 'Bm . . A/C#']);
    expect(ear.chords.find((c) => c.chord === 'G')).toMatchObject({ t: 7, end: 9 });
    expect(a.seconds).toBe(33);
  });
  it('breaks a line where the tempo moves, so no bar stands far from its time', () => {
    const at = [0, 2, 4, 6, 9, 12, 15, 18, 21];
    const { hit } = buildHit(readRock('S: [C] I | IV | V | I | I | IV | V | I |', at.map((t, i) => `${t}\t${i}`).join('\n'), null), { title: 'Song', artist: 'Band', year: null });
    const made = hitEar(hit).bars;
    for (const t of at.slice(0, -1)) expect(Math.min(...made.map((b) => Math.abs(b - t)))).toBeLessThanOrEqual(0.15);
  });
  it('has of its tune only when a note is sung', () => {
    expect(sungNotes('[C] [OCT=4] R*2 | 1.^3b5 | _ 5... | |')).toEqual([[], [], [0, 0.5, 0.75], [0.5], []]);
  });
});

/** Notes in phrases of uneven length, and lines of words at their beginnings. */
const PHRASES = [10, 14.3, 17.1, 22.6, 25.2, 31.9, 35, 40.7, 43.1, 49.6, 52.2, 58.8, 61.5, 67.3, 70.1, 75.9, 79.4, 84];
const SUNG = PHRASES.flatMap((t) => [0, 0.25, 0.5, 0.75].map((x) => t + x));
const lrc = (starts: number[]) => starts.map((t) => `[${String(Math.floor(t / 60)).padStart(2, '0')}:${(t % 60).toFixed(2).padStart(5, '0')}] la`).join('\n');
const place = (starts: number[], duration = 95) => placeByNotes(SUNG, 90, [{ id: 7, duration, syncedLyrics: lrc(starts) }]);
describe('words against the notes that are sung', () => {
  it('take the version whose lines begin where the phrases do', () => {
    expect(place(PHRASES).words).toMatchObject({ id: 7, lines: 18, first: 10, shift: 0 });
  });
  it('are moved by one distance where all of them want it', () => {
    expect(place(PHRASES.map((t) => t + 1.5)).words!.shift).toBeCloseTo(-1.5, 0);
  });
  it('have no place when they go off on the way, belong to another song, or to another length', () => {
    expect(place(PHRASES.map((t) => (t > 45 ? t + 2 : t))).words).toBeNull();
    expect(place(PHRASES.map((_, i) => 8 + i * 4.4)).words).toBeNull();
    expect(place(PHRASES, 140)).toEqual({ words: null, why: 'no version as long' });
  });
});

const chord = (root: string, kind: string, more = '') => `<harmony><root><root-step>${root[0]}</root-step>${root[1] ? `<root-alter>${root[1] === 'b' ? -1 : 1}</root-alter>` : ''}</root><kind>${kind}</kind>${more}</harmony>`;
const rest = (quarters: number) => `<note><rest/><duration>${quarters * 4}</duration></note>`;
const sheet = (bars: string[], { time = '4/4', fifths = 0 } = {}) => `<?xml version="1.0"?><!DOCTYPE x><score-partwise><work><work-title>A MADE-UP SONG\n(OF MINE)</work-title></work><identification><creator type="composer">American Folk Song/Jo Doe</creator></identification><part id="P1">${bars
  .map((b, i) => `<!-- bar --><measure number="${i + 1}">${i ? '' : `<attributes><divisions>4</divisions><key><fifths>${fifths}</fifths></key><time><beats>${time.split('/')[0]}</beats><beat-type>${time.split('/')[1]}</beat-type></time></attributes>`}${b}</measure>`)
  .join('')}</part></score-partwise>`;
const made = (xml: string): OldHit => buildHit(readSheet(xml), { title: 'Song', artist: 'Traditional', year: null, from: 'sheet' }).hit;

describe('a lead sheet of the anthology', () => {
  it('has its chords where they stand over the bar, and its first notes before it', () => {
    const hit = made(sheet([rest(1), chord('C', 'major') + rest(4), chord('F', 'major') + rest(2) + chord('G', 'dominant') + rest(2), rest(4), chord('Bb', 'major', '<bass><bass-step>D</bass-step></bass>') + rest(3)]));
    expect(hit.lines.map((l) => l[2])).toEqual(['(1)N|C|F . G7 .|G7|Bb/D']);
    expect([hit.key, hit.bpm, hit.year]).toEqual(['C', 96, null]);
  });
  it('is played again from the sign, each ending in its turn', () => {
    const b = { again: false, back: false, only: null };
    expect(played([b, { ...b, back: true }, b])).toEqual([0, 1, 0, 1, 2]);
    expect(played([b, { ...b, again: true }, { ...b, only: [1], back: true }, { ...b, only: [2] }, b])).toEqual([0, 1, 2, 1, 3, 4]);
    expect(played([b, { ...b, back: true }, { ...b, again: true }, { ...b, back: true }])).toEqual([0, 1, 0, 1, 2, 3, 2, 3]);
  });
  it('goes back from "D.C." and "D.S." to the Fine, without repeats, and by the ending that has it', () => {
    const b = { again: false, back: false, only: null };
    expect(played([b, { ...b, fine: true }, b, { ...b, jump: 'start', al: true }])).toEqual([0, 1, 2, 3, 0, 1]);
    expect(played([b, { ...b, segno: true }, { ...b, fine: true }, { ...b, jump: 'segno', al: true }])).toEqual([0, 1, 2, 3, 1, 2]);
    expect(played([b, { ...b, only: [1], back: true, fine: true }, { ...b, only: [2] }, { ...b, jump: 'start', al: true }])).toEqual([0, 1, 0, 2, 3, 0, 1]);
    // (Without "al Fine" it goes on past it; a coda's sign at the very end leads to the other, and that to the Fine.)
    expect(played([{ ...b, segno: true }, { ...b, jump: 'segno' }, { ...b, coda: true }, { ...b, fine: true }, { ...b, coda: true }])).toEqual([0, 1, 0, 1, 2, 3, 4, 2, 3]);
    const say = (words: string) => `<direction><direction-type><words>${words}</words></direction-type></direction>`;
    expect(made(sheet([chord('C', 'major') + rest(4) + say('Fine'), chord('F', 'major') + rest(4) + say('DC al Fine')])).lines.map((l) => l[2])).toEqual(['C|F', 'C']);
  });
  it('has its first notes once, where the bar it goes back from has them too', () => {
    const b = { again: false, back: false, only: null };
    expect(played([{ ...b, short: true }, b, { ...b, back: true }, b])).toEqual([0, 1, 2, 1, 2, 3]);
    expect(played([{ ...b, short: true }, b, { ...b, back: true, short: true }, b])).toEqual([0, 1, 2, 0, 1, 2, 3]);
  });
  it('is in the minor it ends in, whatever its signature is called', () => {
    const key = (fifths: number, ...chords: [string, string][]) => made(sheet(chords.map(([r, k]) => chord(r, k) + rest(4)), { fifths })).key;
    expect(key(0, ['D', 'minor'], ['C', 'major'], ['D', 'minor'])).toBe('Dm');
    expect(key(-1, ['D', 'minor'], ['A', 'dominant'], ['D', 'minor'])).toBe('Dm');
    expect(key(-1, ['D', 'minor'], ['C', 'dominant'], ['F', 'major'])).toBe('F');
    // (A signature that is another song's.)
    expect(key(0, ['Eb', 'major'], ['Bb', 'dominant'], ['Eb', 'major'])).toBe('Eb');
  });
  it('counts three eighths as three', () => {
    const hit = made(sheet([chord('G', 'major') + rest(1.5), chord('D', 'dominant') + rest(1.5)], { time: '3/8', fifths: 1 }));
    expect([hit.metre, hit.beats, hit.key, hit.lines[0][2]]).toEqual(['3/4', 3, 'G', 'G|D7']);
  });
  it('has its name on one line, and who made it', () => {
    const a = readSheet(sheet([chord('C', 'major') + rest(4)]));
    expect([titleCase(a.title), makersOf(a.by)]).toEqual(['A Made-Up Song (Of Mine)', 'Jo Doe']);
    expect(['Traditional', 'Creamer/Layton', "Thomas a'Becket, Sr.", 'British Hymn/John Newton', 'American/English Sea Chanty', 'W.C. Handy'].map(makersOf)).toEqual(['Traditional', 'Creamer & Layton', "Thomas a'Becket, Sr.", 'John Newton', 'Traditional', 'W. C. Handy']);
    expect(titleCase("WHEN THE SAINTS GO MARCHING IN")).toBe('When the Saints Go Marching In');
  });
});

/** Syllables a beat each: "la-", "-la", "la". */
const sing = (...said: string[]): Sung[] => said.map((s, t) => ({ t, end: t + 1, text: s.replace(/^-|-$/g, ''), joins: s.startsWith('-'), goes: s.endsWith('-') }));
const note = (text: string, how = 'single', verse = 1, long = 1, more = '') => `<note><pitch><step>C</step><octave>4</octave></pitch><duration>${long * 4}</duration>${text && `<lyric number="part1verse${verse}"><syllabic>${how}</syllabic><text>${text}</text></lyric>`}${more}</note>`;
describe('the words of a lead sheet', () => {
  it('are whole words, in lines that end where their phrases do', () => {
    const lines = linesOf(sing('O-', '-ver', 'the', 'riv-', '-er', 'and', 'down,', 'Un-', '-der', 'the', 'wil-', '-low', 'I', 'lie.'), 1);
    expect(lines.map((l) => l[2])).toEqual(['O·ver the riv·er and down,', 'Un·der the wil·low I lie.']);
    expect(lines[1]).toEqual([7, 14, 'Un·der the wil·low I lie.', [7, 8, 9, 10, 11, 12, 13]]);
  });
  it('aren’t broken inside a name, nor after a word that leads on', () => {
    const said = sing('All', 'the', 'day', 'we', 'wan-', '-dered', 'down', 'the', 'road', 'to', 'see', 'the', 'folk', 'of', 'Ap-', '-ple', 'Hol-', '-low,');
    expect(linesOf(said, 1).map((l) => l[2].replace(/·/g, '')).join(' / ')).toBe('All the day we wandered down the road / to see the folk of Apple Hollow,');
  });
  it('don’t end a line at "St.", nor at a call in the middle of a sentence', () => {
    const cut = (...said: string[]) => linesOf(sing(...said), 1).map((l) => l[2].replace(/·/g, ''));
    expect(cut('I', 'went', 'down', 'to', 'the', 'St.', 'James', 'In-', '-fir-', '-ma-', '-ry.', 'Saw', 'my', 'ba-', '-by', 'there.')).toEqual(['I went down to the St. James Infirmary.', 'Saw my baby there.']);
    expect(cut('Hel-', '-lo!', 'my', 'ba-', '-by,', 'Hel-', '-lo!', 'my', 'hon-', '-ey,', 'Hel-', '-lo!', 'my', 'rag-', '-time', 'gal.')).toEqual(['Hello! my baby,', 'Hello! my honey,', 'Hello! my ragtime gal.']);
  });
  it('are put right a syllable for a syllable, and only where the slip is', () => {
    expect(putRight([[0, 2, 'litt·tle one', [0, 1, 1.5]]], { 'litt·tle': 'lit·tle' })[0][2]).toBe('lit·tle one');
    // Syllables the sheet leaves out, and one too many.
    expect(putRight([[0, 4, 'my brow·day; Life', [0, 1, 2, 3]]], { 'brow·day;': ['brow to·day;', 0.5] })).toEqual([[0, 4, 'my brow to·day; Life', [0, 1, 1.5, 2, 3]]]);
    expect(putRight([[0, 4, 'a cloud in', [0, 1, 2]]], { in: ['in the blue', 0.3, 0.6] })).toEqual([[0, 4, 'a cloud in the blue', [0, 1, 2, 2.3, 2.6]]]);
    expect(putRight([[0, 1, 'sing.', [0]], [1, 2, 'Oh!', [1]]], { 'Oh!': '' })).toEqual([[0, 1, 'sing.', [0]]]);
    expect(() => putRight([[0, 2, 'lit·tle one', [0, 1, 1.5]]], { 'lit·tle': 'small' })).toThrow(/syllables/);
    expect(() => putRight([[0, 1, 'one', [0]]], { two: 'three' })).toThrow(/not in the words/);
  });
  it('are the second verse the second time, a held syllable until its last note, and each chord over its own syllable', () => {
    const xml = sheet([
      `<barline><repeat direction="forward"/></barline>${chord('C', 'major')}${note('Hol-', 'begin')}${note('-ly', 'end').replace('>-', '>')}${chord('F', 'major')}${note('grows,')}${note('')}${''}`.replace('Hol-', 'Hol'),
      `${chord('G', 'dominant')}${note('red', 'single', 1, 2, '<lyric number="part1verse2"><syllabic>single</syllabic><text>green</text></lyric>')}${note('still.', 'single', 1, 2, '<lyric number="part1verse2"><syllabic>single</syllabic><text>yet.</text></lyric>')}<barline><repeat direction="backward"/></barline>`,
    ]);
    const a = readSheet(xml);
    expect(a.sung.map((l) => l[2]).join(' / ')).toBe('Hol·ly grows, red still. / Hol·ly grows, green yet.');
    const hit = { ...made(xml), sung: a.sung };
    const words = hitWords(hit)!;
    expect(words[0].words[0]).toMatchObject({ text: 'Holly', t: 0, parts: [[0, 0], [3, 0.625]] });
    const line = earSheet(hitEar(hit), words).sections[0].lines[0];
    expect(line).toMatchObject({ kind: 'pair', lyric: 'Holly grows, red still.' });
    expect(line.kind === 'pair' && line.chords.map((c) => c.col)).toEqual([0, 6, 13]);
  });
});
