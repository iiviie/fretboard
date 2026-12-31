import { describe, expect, it } from 'vitest';
import { note, musicXml, PAPER_BOATS, PAPER_TAB, TIN_BOATS, tuningXml, zip } from './madeUp';
import { gp, GUITAR, one, simple, VERSIONS } from './madeUpGp5';
import { disk, gpif, squeeze, track, TUNED, v } from './madeUpGpif';
import { scoreFromMusicXml } from './musicxml';
import { ACCEPT, decodeText, FILES, kindOf, MAX_FILE, MAX_NAME, MAX_TEXT, openOwn, readOwn } from './ownFile';
import { chordSequence } from './sheet';
import { blockTuning, parseTab } from './tabs';
import type { Song } from './song';
import type { Score } from './flat';
import { kid, parseXml } from './xml';
import { unzip, zipNames } from './zip';

const bytes = (s: string) => new TextEncoder().encode(s);
const sheet = async (text: string): Promise<Song> => {
  const r = await openOwn({ id: 'a1', title: '', artist: '', kind: 'text' }, text);
  if (!('song' in r)) throw new Error('not a sheet');
  return r.song;
};
const score = async (data: string | Uint8Array, part?: number): Promise<Score> => {
  const r = await openOwn({ id: 'a1', title: '', artist: '', kind: 'musicxml' }, typeof data === 'string' ? bytes(data) : data, part);
  if (!('score' in r)) throw new Error('not a score');
  return r.score;
};
const played = (s: Song) => chordSequence(s.sections).map((c) => c.chord).join(' ');
const words = (s: Song) => s.sections.flatMap((x) => x.lines).flatMap((l) => (l.kind === 'pair' ? [l.lyric] : l.kind === 'lyric' ? [l.text] : []));

describe('a pasted sheet', () => {
  it('chords over words, with what its first lines say taken out of the words', async () => {
    const s = await sheet(PAPER_BOATS);
    expect(s).toMatchObject({ id: 'own-a1', title: 'Paper Boats', artist: 'The Made Up Band', type: 'Chords', capo: 2, tuningName: 'Eb Ab Db Gb Bb Eb', bpm: 104, bpmGuess: false, source: { kind: 'own', id: 'a1' } });
    expect(s.tuning[0]).toBe(39);
    expect(played(s)).toBe('Em C G D C D Em');
    expect(s.sections.map((x) => x.label)).toEqual(['Verse 1', 'Chorus']);
    expect(words(s)).toEqual(['Paper boats go down the drain', 'Nobody taught them rain']);
  });

  it('chords inside the words, and the lines ChordPro has for the rest', async () => {
    const s = await sheet('{title: Paper Boats}\n{artist: The Made Up Band}\n{capo: 3}\n{tempo: 88}\n# made up\n{start_of_chorus}\n[G]Paper [C]boats go [D/F#]down\n{end_of_chorus}\n{comment: Bridge}\n[Em]Nobody [D]taught them\n');
    expect(s).toMatchObject({ title: 'Paper Boats', artist: 'The Made Up Band', capo: 3, bpm: 88 });
    expect(played(s)).toBe('G C D/F# Em D');
    expect(s.sections.filter((x) => x.label).map((x) => x.label)).toEqual(['Chorus', 'Bridge']);
    expect(words(s)).toEqual(['Paper boats go down', 'Nobody taught them']);
  });

  it('a heading that is one letter stays a heading in a sheet with its chords over the words', async () => {
    const s = await sheet('[A]\nG      D\nPaper boats\n\n[B]\nC      G\nIn the rain\n');
    expect(s.sections.map((x) => x.label)).toEqual(['A', 'B']);
    expect(played(s)).toBe('G D C G');
  });

  it('Ultimate Guitar’s own marks, Windows line ends and tabs in it', async () => {
    const s = await sheet('[Verse]\r\n[tab][ch]G[/ch]      [ch]D[/ch]\r\nPaper boats[/tab]\r\n');
    expect(played(s)).toBe('G D');
    expect(words(s)).toEqual(['Paper boats']);
  });

  it('a text tab, in the tuning it names', async () => {
    const s = await sheet(PAPER_TAB);
    expect(s).toMatchObject({ type: 'Tab', tuningName: 'D A D G B E' });
    expect(s.tuning[0]).toBe(38);
    expect(s.sections.map((x) => x.label)).toEqual(['Riff']);
    expect(s.sections[0].lines[0]).toMatchObject({ kind: 'tab' });
    expect((await readOwn(PAPER_TAB)).view).toBe('tab');
    expect((await readOwn(PAPER_BOATS)).view).toBe('chords');
  });

  it('says so when there is no music in it, or nothing at all', async () => {
    await expect(readOwn('Dear diary,\ntoday I made a paper boat.\n')).rejects.toThrow('There are no chords or tab lines in that text.');
    await expect(readOwn('   \n ')).rejects.toThrow('Paste a tab or choose a file.');
    await expect(readOwn('G '.repeat(MAX_FILE / 2 + 1))).rejects.toThrow('over 10 MB');
  });
});

describe('a MusicXML file', () => {
  it('is read as a timed tab: strings, frets, where each note is, the tuning and the tempo', async () => {
    const s = await score(TIN_BOATS);
    expect(s).toMatchObject({ id: 'own-a1-0', title: 'Tin Boats & Kettles', artist: 'The Made Up Band', bpm: 96, beatsPerBar: 4, tuning: [38, 45, 50, 55, 59, 64], melody: 'instrument', part: 0, tracks: [{ index: 0, name: 'Guitar', vocal: false }] });
    expect(s.source).toBeUndefined();
    expect(s.measures.map((m) => [m.start, m.beats, m.events.map((e) => [e.t, e.dur, e.notes.map((n) => `${n.string}:${n.fret}`).join('+')])])).toEqual([
      [0, 4, [[0, 1, '5:3+4:1'], [1, 3, '5:5'], [2, 2, '0:0']]],
      [4, 4, [[4, 4, '3:2']]],
    ]);
  });

  it('written twice, notes above and tab below: the tab staff, once', async () => {
    const both = `<attributes><divisions>1</divisions><time><beats>2</beats><beat-type>4</beat-type></time><staves>2</staves><clef number="1"><sign>G</sign></clef><clef number="2"><sign>TAB</sign></clef>${tuningXml(undefined, ' number="2"')}</attributes>`;
    const s = await score(musicXml([{ name: 'Guitar', measures: [`${both}${note({ s: 6, f: 0, d: 1, staff: 1 })}${note({ s: 6, f: 2, d: 1, staff: 1 })}<backup><duration>2</duration></backup>${note({ s: 6, f: 0, d: 1, staff: 2 })}${note({ s: 6, f: 2, d: 1, staff: 2 })}`] }]));
    expect(s.tuning[0]).toBe(38);
    expect(s.measures[0].events.map((e) => e.notes.map((n) => `${n.string}:${n.fret}`))).toEqual([['0:0'], ['0:2']]);
  });

  it('a pickup is as long as its notes; the bars after it start where it ends', async () => {
    const s = await score(musicXml([{ name: 'Guitar', measures: [{ attrs: 'implicit="yes"', xml: `<attributes><divisions>2</divisions><time><beats>4</beats><beat-type>4</beat-type></time></attributes>${note({ s: 1, f: 0, d: 2 })}` }, `${note({ s: 1, f: 1, d: 8 })}`, `${note({ s: 1, f: 3, d: 8 })}`] }]));
    expect(s.measures.map((m) => [m.start, m.beats, m.events[0].t])).toEqual([[0, 1, 0], [1, 4, 1], [5, 4, 5]]);
    expect(s.totalBeats).toBe(9);
  });

  it('every tempo, wherever it is written, headings, a capo, dead notes, slides, bends and ties', async () => {
    const s = await score(
      musicXml([
        {
          name: 'Lead',
          measures: [
            `<attributes><divisions>1</divisions><time><beats>4</beats><beat-type>4</beat-type></time><staff-details><capo>2</capo></staff-details></attributes><direction><direction-type><rehearsal>Verse</rehearsal></direction-type></direction><direction><direction-type><metronome><beat-unit>half</beat-unit><per-minute>50</per-minute></metronome></direction-type></direction>${note({ s: 5, f: 3, d: 2, extra: '<notehead>x</notehead>' })}${note({ s: 5, f: 5, d: 2, tech: '<bend><bend-alter>2</bend-alter></bend>', notations: '<slide type="start"/>' })}`,
            `<direction><direction-type><words>slower</words></direction-type><sound tempo="80"/></direction>${note({ s: 5, f: 5, d: 4, extra: '<tie type="stop"/>', type: '' })}`,
          ],
        },
      ]),
    );
    expect(s).toMatchObject({ bpm: 100, capo: 2, sections: [{ measure: 0, label: 'Verse' }], tempoMap: [{ beat: 0, bpm: 100 }, { beat: 4, bpm: 80 }] });
    const [a, b, c] = s.measures.flatMap((m) => m.events);
    expect(a.notes[0]).toMatchObject({ dead: true, string: 1, fret: 3 });
    expect(b.notes[0]).toMatchObject({ slide: true, bend: 1 });
    expect(c).toMatchObject({ type: 'whole', notes: [{ tied: true }] });
  });

  it('several parts: only those with frets, each on its own strings', async () => {
    const plain = (x: string) => x.replace(/<notations>.*?<\/notations>/g, '');
    const head = '<attributes><divisions>1</divisions><time><beats>4</beats><beat-type>4</beat-type></time></attributes>';
    const file = musicXml([
      { name: 'Voice', measures: [plain(`${head}${note({ s: 1, f: 0, d: 4 })}`)] },
      { name: 'Seven string guitar', measures: [`${head}${note({ s: 7, f: 0, d: 4 })}`] },
      { name: 'Bass', measures: [`${head}${note({ s: 4, f: 3, d: 4 })}`] },
    ]);
    const first = await score(file);
    expect(first.tracks?.map((t) => t.name)).toEqual(['Seven string guitar', 'Bass']);
    expect(first.tuning).toEqual([35, 40, 45, 50, 55, 59, 64]);
    expect(first.measures[0].events[0].notes[0].string).toBe(0);
    const bass = await score(file, 1);
    expect(bass).toMatchObject({ id: 'own-a1-1', part: 1, tuning: [28, 33, 38, 43] });
    // A part that isn't there: the first.
    expect((await score(file, 9)).part).toBe(0);
  });

  it('without strings and frets there is no tab in it, and it says so', async () => {
    const notes = TIN_BOATS.replace(/<notations>.*?<\/notations>/g, '');
    await expect(readOwn({ name: 'a.musicxml', bytes: bytes(notes) })).rejects.toThrow('This file has notes but no strings and frets, so there is no tab in it.');
  });

  it('cut off, or another kind of XML', () => {
    expect(() => scoreFromMusicXml('x', TIN_BOATS.slice(0, 900))).toThrow('That file is damaged, or isn’t MusicXML.');
    expect(() => scoreFromMusicXml('x', '<html><p>no</p></html>')).toThrow('That file isn’t MusicXML.');
    expect(() => scoreFromMusicXml('x', '<score-timewise/>')).toThrow('by time');
  });

  it('packed as .mxl, and in UTF-16', async () => {
    const container = '<?xml version="1.0"?><container><rootfiles><rootfile full-path="music/score.xml"/></rootfiles></container>';
    const mxl = zip({ mimetype: 'application/vnd.recordare.musicxml', 'META-INF/container.xml': container, 'other.xml': '<nothing/>', 'music/score.xml': TIN_BOATS }, ['mimetype']);
    const read = await readOwn({ name: 'tin_boats.mxl', bytes: mxl });
    expect(read).toMatchObject({ kind: 'musicxml', view: 'tab', title: 'Tin Boats & Kettles', artist: 'The Made Up Band', data: mxl });
    expect((await score(mxl)).bpm).toBe(96);
    const wide = new Uint8Array(Buffer.concat([Buffer.from([0xff, 0xfe]), Buffer.from(TIN_BOATS, 'utf16le')]));
    expect((await score(wide)).bpm).toBe(96);
  });

  it('is called by its file’s name when it has none in it, and by the visitor’s when they give one', async () => {
    const bare = TIN_BOATS.replace(/<work>.*?<\/work>/, '');
    expect((await readOwn({ name: 'my_boats.musicxml', bytes: bytes(bare) })).title).toBe('my boats');
    const r = await openOwn({ id: 'a1', title: 'Kettles', artist: 'Me', kind: 'musicxml' }, bytes(bare));
    expect('score' in r && [r.score.title, r.score.artist]).toEqual(['Kettles', 'Me']);
  });
});

describe('a Guitar Pro file', () => {
  const open = async (data: Uint8Array, part?: number, names = { title: '', artist: '' }): Promise<Score> => {
    const r = await openOwn({ id: 'a1', kind: 'gp', ...names }, data, part);
    if (!('score' in r)) throw new Error('not a score');
    return r.score;
  };
  const xml = gpif([{ bars: [[v('5.3', '4.1')], [v('0.5')]] }], [track('Guitar'), track('Bass', [TUNED('28 33 38 43')])]);
  const bassed = [{ name: 'Guitar', tuning: GUITAR, bars: [[[one(1, 3), one(2, 1)]]] }, { name: 'Bass', tuning: [43, 38, 33, 28], bars: [[[one(4, 5)]]] }];
  const files: [string, string, Uint8Array][] = [
    ...VERSIONS.map((n): [string, string, Uint8Array] => [n, `tin_boats.gp${n[0]}`, gp(n, [{ sig: [4, 4] }], bassed)]),
    ['6', 'tin_boats.gpx', squeeze(disk({ 'score.gpif': bytes(xml) }))],
    ['6, not squeezed', 'tin_boats.gpx', disk({ 'score.gpif': bytes(xml) })],
    ['7', 'tin_boats.gp', zip({ VERSION: '7.0', 'Content/score.gpif': xml })],
  ];

  it.each(files)('of version %s opens as a full tab, with its parts to choose from', async (_, name, data) => {
    const read = await readOwn({ name, bytes: data });
    expect(read).toMatchObject({ kind: 'gp', view: 'tab', artist: 'The Made Up Band', data });
    expect(read.title).toMatch(/^Tin Boats/);
    const s = await open(data);
    expect(s).toMatchObject({ id: 'own-a1-0', part: 0, bpm: 96, tuning: [38, 45, 50, 55, 59, 64], tracks: [{ index: 0, name: 'Guitar' }, { index: 1, name: 'Bass' }] });
    expect(s.measures[0].events.map((e) => e.notes.map((n) => `${n.string}:${n.fret}`).join())).toEqual(['5:3', '4:1']);
    const bass = await open(data, 1, { title: 'Kettles', artist: 'Me' });
    expect(bass).toMatchObject({ id: 'own-a1-1', part: 1, tuning: [28, 33, 38, 43], title: 'Kettles', artist: 'Me' });
    expect(bass.measures[0].events[0].notes[0]).toMatchObject({ string: 0, fret: 5 });
  });

  it.each(files)('of version %s cut off is refused in one plain sentence', async (_, name, data) => {
    for (const part of [0.2, 0.5, 0.8]) await expect(readOwn({ name, bytes: data.slice(0, Math.floor(data.length * part)) }), String(part)).rejects.toThrow(/^That file is damaged[^.]*\.$/);
  });

  it('is called by its file’s name when it has none, and goes by what is in it, not by its name', async () => {
    const bare = gp('5.10', [{ sig: [4, 4] }], bassed, { title: '' });
    expect((await readOwn({ name: 'my_boats.gp5', bytes: bare })).title).toBe('my boats');
    expect((await readOwn({ name: 'boats.txt', bytes: simple('4.06', [one(1, 3)]) })).kind).toBe('gp');
    expect((await readOwn({ name: 'boats.gp', bytes: bytes(TIN_BOATS) })).kind).toBe('musicxml');
  });

  it('too old to be read says what to do', async () => {
    const old = new Uint8Array(200);
    old.set(bytes('\u0019FICHIER GUITARE PRO v1.04'));
    await expect(readOwn({ name: 'a.gtp', bytes: old })).rejects.toThrow('That Guitar Pro file is too old to be read here. Save it from a later version.');
  });
});

describe('a file with a name of millions of letters', () => {
  const long = 'boat '.repeat(400_000);
  const kettles = 'Tin Boats & Kettles';
  const guitarPro = gpif([{ bars: [[v('5.3')]] }], [track('Guitar', undefined, `<InstrumentSet><Name>${long}</Name></InstrumentSet>`)]);
  it.each<[string, Uint8Array]>([
    ['MusicXML', bytes(TIN_BOATS.replaceAll('Tin Boats &amp; Kettles', long).replaceAll('The Made Up Band', long).replaceAll('<part-name>', `<part-name>${long}`))],
    ['Guitar Pro 7', zip({ 'Content/score.gpif': guitarPro.replace(kettles, long).replace('The Made Up Band', long) })],
    ['Guitar Pro 5', gp('5.10', [{ sig: [4, 4] }], [{ name: 'G', tuning: GUITAR, bars: [[[one(1, 1)]]] }], { title: 'boat '.repeat(50) })],
  ])('%s is opened with the first of them', async (_, data) => {
    const read = await readOwn({ name: 'x', bytes: data });
    expect(read.title).toMatch(/^boat boat .*t$/);
    // (One kept before is cut when it is opened, too.)
    const r = await openOwn({ id: 'a1', kind: read.kind, title: long, artist: long }, data);
    if (!('score' in r)) throw new Error('not a score');
    const { title, artist, subtitle, arranger, instrument, tracks } = r.score;
    for (const s of [read.title, read.artist, title, artist, subtitle, arranger, instrument!, ...tracks!.map((t) => t.name)]) expect(s.length).toBeLessThanOrEqual(MAX_NAME);
  });
});

describe('what a file is', () => {
  it('goes by what is in it, and one that can’t be read says what to do', () => {
    expect(kindOf(bytes(PAPER_BOATS))).toBe('text');
    expect(kindOf(bytes(TIN_BOATS))).toBe('musicxml');
    expect(kindOf(bytes('\uFEFF' + TIN_BOATS))).toBe('musicxml');
    for (const old of ['BCFZ....', 'BCFS....', '\u0018FICHIER GUITAR PRO v5.10', '\u0019FICHIER GUITARE PRO v1.04']) expect(kindOf(bytes(old))).toBe('gp');
    expect(kindOf(zip({ 'Content/score.gpif': '<GPIF/>' }))).toBe('gp');
    expect(FILES).toContain('Guitar Pro');
    for (const x of ['.gp', '.gpx', '.gp5', '.gp4', '.gp3', '.mxl', '.txt']) expect(ACCEPT.split(',')).toContain(x);
    expect(() => kindOf(bytes('%PDF-1.7'))).toThrow('A PDF is a picture of a tab.');
    expect(() => kindOf(bytes('MThd\u0000\u0000'))).toThrow('no strings and frets');
    expect(() => kindOf(new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0, 0, 0, 13]))).toThrow('isn’t a tab');
    expect(() => kindOf(zip({ 'photo.jpg': 'x' }))).toThrow('isn’t a tab');
    expect(() => kindOf(new Uint8Array())).toThrow('empty');
  });
  it('an old Windows text file reads right', () => {
    expect(decodeText(new Uint8Array([0x43, 0x61, 0x66, 0xe9]))).toBe('Café');
    expect(decodeText(bytes('Café'))).toBe('Café');
  });
});

describe('a zip', () => {
  it('gives its files back, packed or not', async () => {
    const z = zip({ a: 'plain', 'b/c.txt': 'packed '.repeat(500) }, ['a']);
    expect(zipNames(z)).toEqual(['a', 'b/c.txt']);
    expect(decodeText(await unzip(z, 'a', 100))).toBe('plain');
    expect(decodeText(await unzip(z, 'b/c.txt', 5000))).toBe('packed '.repeat(500));
  });
  it('stops at the limit whatever its list says, and says when it is damaged', async () => {
    const z = zip({ big: 'x'.repeat(3 * 1024 * 1024) });
    await expect(unzip(z, 'big', 1024 * 1024)).rejects.toThrow('more than 1 MB');
    expect(() => zipNames(z.slice(0, z.length - 30))).toThrow('damaged');
    const bad = z.slice();
    bad.fill(0xff, 40, 60);
    await expect(unzip(bad, 'big', 9e9)).rejects.toThrow('damaged');
  });
});

describe('XML', () => {
  it('reads elements, attributes, text, entities and CDATA', () => {
    const x = parseXml(`<?xml version="1.0"?><!-- c --><!DOCTYPE a [<!ENTITY e "x">]><a b='1 &amp; 2' c="&#x41;"><d/><e>1 &lt; 2 &#233; &unknown;<![CDATA[<raw>]]></e></a>`);
    expect(x).toMatchObject({ name: 'a', attrs: { b: '1 & 2', c: 'A' } });
    expect(kid(x, 'e')?.text).toBe('1 < 2 é &unknown;<raw>');
  });
  it('refuses what isn’t well-formed', () => {
    for (const bad of ['', 'text', '<a>', '<a></b>', '<a/><b/>', '<a b=1/>', '<a>&lt;</a']) expect(() => parseXml(bad), bad).toThrow('not XML');
  });
});

describe('a text tab’s strings', () => {
  /** A block whose lines are called this, top line first. */
  const block = (names: string) => names.split(' ').map((n) => `${n}|--0--2--0--|`).join('\n');
  /** What its open strings sound, low string first: as TabView plays them. */
  const strings = async (text: string) => {
    const s = await sheet(text);
    const lines = s.sections.flatMap((x) => x.lines).find((l) => l.kind === 'tab');
    return lines?.kind === 'tab' ? blockTuning(parseTab(lines.lines).labels, s.tuning) : null;
  };

  it('are the ones its lines name: a bass’s, a ukulele’s, a seventh', async () => {
    expect(await strings(block('G D A E'))).toEqual([28, 33, 38, 43]);
    expect(await strings(block('A E C G'))).toEqual([67, 60, 64, 69]);
    expect(await strings(block('G D A E B'))).toEqual([23, 28, 33, 38, 43]);
    expect(await strings(block('e B G D A E B'))).toEqual([35, 40, 45, 50, 55, 59, 64]);
    expect(await strings(block('e B G D A E B F#'))).toEqual([30, 35, 40, 45, 50, 55, 59, 64]);
    expect(await strings(block('e B G D A E'))).toEqual([40, 45, 50, 55, 59, 64]);
    // One string down, said by its line alone; some of a guitar's strings; a slip in a name.
    expect(await strings(block('e B G D A D'))).toEqual([38, 45, 50, 55, 59, 64]);
    expect(await strings(block('e B G D'))).toEqual([50, 55, 59, 64]);
    expect(await strings(block('B B G D A E'))).toEqual([40, 45, 50, 55, 59, 64]);
  });

  it('or the ones its first lines say, whatever its lines are called', async () => {
    expect(await strings(`Tuning: B E A D G B E\n\n${block('e B G D A E B')}`)).toEqual([35, 40, 45, 50, 55, 59, 64]);
    expect(await strings(`Tuning: D A D G B E\n\n${block('e B G D A E')}`)).toEqual([38, 45, 50, 55, 59, 64]);
    expect(await strings(`Tuning: Eb Ab Db Gb\n\n${block('G D A E')}`)).toEqual([27, 32, 37, 42]);
  });

  it('without names, are a guitar’s from the top, and more below them', async () => {
    const bare = (n: number) => Array(n).fill('|--0--2--0--|').join('\n');
    expect(await strings(bare(6))).toEqual([40, 45, 50, 55, 59, 64]);
    expect(await strings(bare(7))).toEqual([35, 40, 45, 50, 55, 59, 64]);
  });

  it('are said on the page, and make it a bass’s or a ukulele’s', async () => {
    expect(await sheet(block('G D A E'))).toMatchObject({ instrument: 'bass', tuningName: 'E A D G' });
    expect(await sheet(block('A E C G'))).toMatchObject({ instrument: 'ukulele', tuningName: 'G C E A' });
    expect(await sheet(block('e B G D A E'))).toMatchObject({ instrument: 'guitar', tuningName: 'E A D G B E' });
  });

  it('in a chord sheet, are the riff’s own: its chords stay a guitar’s', async () => {
    const text = `[Verse]\nEm       C\nPaper boats\n\n[Riff]\n${block('G D A E')}\n`;
    expect(await strings(text)).toEqual([28, 33, 38, 43]);
    expect(await sheet(text)).toMatchObject({ instrument: 'guitar', tuning: [40, 45, 50, 55, 59, 64] });
  });
});

describe('a file no program would write', () => {
  const file = (inside: string) => ({ name: 'odd.musicxml', bytes: bytes(musicXml([{ name: 'Guitar', measures: [`<attributes><divisions>1</divisions><time><beats>4</beats><beat-type>4</beat-type></time></attributes>${inside}`] }])) });
  const time = (beats: string, type: string) => ({ name: 'odd.musicxml', bytes: bytes(musicXml([{ name: 'Guitar', measures: [`<attributes><divisions>1</divisions><time><beats>${beats}</beats><beat-type>${type}</beat-type></time></attributes>${note({ s: 1, f: 0, d: 4 })}`] }])) });

  it('with a note or a bar of no possible length is refused, not kept: drawn, it would hang the page', async () => {
    for (const d of ['1e999', '1000000000', '-4']) await expect(readOwn(file(note({ s: 1, f: 0, d: d as unknown as number }))), d).rejects.toThrow('That file is damaged: bar 1 has a note of no possible length.');
    for (const [b, t] of [['100000000', '4'], ['4', '1e999'], ['1e999', '4']]) await expect(readOwn(time(b, t)), `${b}/${t}`).rejects.toThrow('That file is damaged: bar 1 has a time signature that can’t be.');
    await expect(readOwn(file(note({ s: 1, f: 0, d: 200 }) + note({ s: 1, f: 0, d: 200 })))).rejects.toThrow('That file is damaged: bar 1 has no possible length.');
    await expect(readOwn(file(`<attributes><divisions>1e999</divisions></attributes>${note({ s: 1, f: 0, d: 4 })}`))).rejects.toThrow('That file is damaged');
    await expect(readOwn({ name: 'long.musicxml', bytes: bytes(musicXml([{ name: 'Guitar', measures: Array(4001).fill(note({ s: 1, f: 0, d: 1 })) }])) })).rejects.toThrow('over 4,000 bars');
  });
  it('a long bar without a beat, and an odd signature, are still music', async () => {
    expect((await score(file(note({ s: 1, f: 0, d: 64 })).bytes)).totalBeats).toBe(64);
    expect((await score(time('3+2', '8').bytes)).measures[0].beats).toBe(4);
  });
  it('with strings that can’t be gets a guitar’s', async () => {
    const odd = tuningXml([['H', 2], ['A', 2], ['D', 3], ['G', 3], ['B', 3], ['E', 4]]);
    expect((await score(file(`<attributes>${odd}</attributes>${note({ s: 1, f: 0, d: 4 })}`).bytes)).tuning).toEqual([40, 45, 50, 55, 59, 64]);
  });
});

describe('a text too long to be one song', () => {
  it('is refused in a plain sentence, before anything is read or drawn', async () => {
    const verse = 'Em           C\nPaper boats go down the drain\n\n';
    await expect(readOwn(verse.repeat(Math.ceil(MAX_TEXT / verse.length) + 1))).rejects.toThrow('That is over 120,000 characters, too long for one song.');
    await expect(readOwn({ name: 'dashes.txt', bytes: bytes('-'.repeat(9.9 * 1024 * 1024)) })).rejects.toThrow('too long for one song');
    // One line of it takes as long as the square of its length to look through.
    const before = performance.now();
    await expect(readOwn(`G${' '.repeat(110_000)}x`)).rejects.toThrow('That is one line with no end. Paste it with its line breaks.');
    expect(performance.now() - before).toBeLessThan(1000);
    expect((await readOwn(verse.repeat(1200))).view).toBe('chords');
  });
});
