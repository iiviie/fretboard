import { describe, expect, it } from 'vitest';
import { playedBars, scoreFromGp, scoreFromGpif, type RepeatBar } from './gpif';
import { gpifFromGpx } from './gpx';
import { zip } from './madeUp';
import type { Score } from './flat';

// "Tin Boats" again (src/lib/madeUp.ts): a song nobody wrote, here as Guitar Pro keeps one.
interface B {
  /** A rhythm: "quarter", "eighth.", "eighth:3/2" (three in the time of two). */
  r: string;
  /** "string.fret", 0 the lowest string, then what is said of it: t a tie to it, x dead, s1 a slide, b0-100-0 a bend. */
  n?: string;
  grace?: boolean;
}
type Voice = B[];
interface M {
  /** Per staff, its voices, or a sign that says "the same again". */
  bars: (Voice[] | string)[];
  xml?: string;
}
const NAMES: Record<string, string> = { whole: 'Whole', half: 'Half', quarter: 'Quarter', eighth: 'Eighth' };
const TUNED = (pitches = '38 45 50 55 59 64', capo = 0) =>
  `<Property name="CapoFret"><Fret>${capo}</Fret></Property><Property name="Tuning"><Pitches>${pitches}</Pitches></Property>`;
const track = (name: string, staves = [TUNED()], more = '<InstrumentSet><Name>Steel Guitar</Name><Type>steelGuitar</Type></InstrumentSet>') =>
  `<Name><![CDATA[${name}]]></Name>${more}<Staves>${staves.map((s) => `<Staff><Properties>${s}</Properties></Staff>`).join('')}</Staves>`;
const tempo = (bar: number, position: number, value: string) => `<Automation><Type>Tempo</Type><Linear>false</Linear><Bar>${bar}</Bar><Position>${position}</Position><Value>${value}</Value></Automation>`;
const v = (...n: string[]): Voice => n.map((x) => ({ r: 'quarter', n: x }));

function gpif(masters: M[], tracks = [track('Guitar')], { automations = tempo(0, 0, '96 2'), master = '', version = '7' } = {}): string {
  const [bars, voices, beats, notes, rhythms]: string[][] = [[], [], [], [], []];
  const note = (s: string) => {
    const [, string, fret, tied, dead, slide, bend] = /^(\d+)\.(\d+)(t?)(x?)(?:s(\d+))?(?:b([\d-]+))?$/.exec(s)!;
    const [first, middle, last] = bend?.split('-') ?? [];
    const val = (n: string, x: string) => `<Property name="Bend${n}Value"><Float>${x}.000000</Float></Property>`;
    return `<Note id="${notes.length}">${tied ? '<Tie origin="false" destination="true" />' : ''}<Properties><Property name="Fret"><Fret>${fret}</Fret></Property><Property name="String"><String>${string}</String></Property>${
      dead ? '<Property name="Muted"><Enable /></Property>' : ''
    }${slide ? `<Property name="Slide"><Flags>${slide}</Flags></Property>` : ''}${bend ? `<Property name="Bended"><Enable /></Property>${val('Origin', first)}${val('Middle', middle)}${val('Destination', last)}` : ''}</Properties></Note>`;
  };
  const list = <T>(to: string[], xs: T[], make: (x: T) => string) => xs.map((x) => { const s = make(x); to.push(s); return to.length - 1; }).join(' ');
  const beat = (b: B) => {
    const [, name, dots, num, den] = /^(\w+?)(\.*)(?::(\d+)\/(\d+))?$/.exec(b.r)!;
    rhythms.push(`<Rhythm id="${rhythms.length}"><NoteValue>${NAMES[name] ?? name}</NoteValue>${dots ? `<AugmentationDot count="${dots.length}" />` : ''}${num ? `<PrimaryTuplet num="${num}" den="${den}" />` : ''}</Rhythm>`);
    const ref = rhythms.length - 1;
    const ns = b.n ? `<Notes>${list(notes, b.n.split('+'), note)}</Notes>` : '';
    return `<Beat id="${beats.length}">${b.grace ? '<GraceNotes>BeforeBeat</GraceNotes>' : ''}<Rhythm ref="${ref}" />${ns}</Beat>`;
  };
  const voice = (x: Voice) => { const b = list(beats, x, beat); return `<Voice id="${voices.length}"><Beats>${b}</Beats></Voice>`; };
  const bar = (x: Voice[] | string) => {
    const vs = typeof x === 'string' ? '' : list(voices, x, voice);
    return `<Bar id="${bars.length}"><Clef>G2</Clef>${typeof x === 'string' ? `<SimileMark>${x}</SimileMark>` : ''}<Voices>${`${vs} -1 -1 -1 -1`.trim()}</Voices></Bar>`;
  };
  const mbs = masters.map((m) => `<MasterBar>${m.xml ?? '<Time>4/4</Time>'}<Bars>${list(bars, m.bars, bar)}</Bars></MasterBar>`);
  return `<?xml version="1.0" encoding="utf-8"?>
<GPIF><GPVersion>${version}</GPVersion><Score><Title><![CDATA[Tin Boats & Kettles]]></Title><Artist><![CDATA[The Made Up Band]]></Artist></Score>
<MasterTrack><Tracks>${tracks.map((_, i) => i).join(' ')}</Tracks>${master}<Automations>${automations}</Automations></MasterTrack>
<Tracks>${tracks.map((t, i) => `<Track id="${i}">${t}</Track>`).join('\n')}</Tracks>
<MasterBars>${mbs.join('\n')}</MasterBars><Bars>${bars.join('')}</Bars><Voices>${voices.join('')}</Voices><Beats>${beats.join('')}</Beats><Notes>${notes.join('')}</Notes><Rhythms>${rhythms.join('')}</Rhythms></GPIF>`;
}
const bytes = (s: string) => new TextEncoder().encode(s);
const read = (xml: string, part?: number) => scoreFromGpif('x', bytes(xml), part);
const one = (...bars: Voice[]) => bars.map((b) => ({ bars: [[b]] }));
const plays = (s: Score) => s.measures.map((m) => m.events.map((e) => (e.rest ? 'r' : e.notes.map((n) => `${n.string}.${n.fret}${n.tied ? 't' : ''}`).join('+'))).join(' '));

/** The packing of version 6, written the plain way: a disk of 4 KB blocks. */
function disk(files: Record<string, Uint8Array>): Uint8Array {
  const blocks: Uint8Array[] = [new Uint8Array(4096).fill(255)];
  for (const [name, data] of Object.entries(files)) {
    const entry = new Uint8Array(4096);
    const view = new DataView(entry.buffer);
    blocks.push(entry);
    view.setUint32(0, 2, true);
    entry.set(bytes(name), 4);
    view.setUint32(0x8c, data.length, true);
    for (let i = 0; i * 4096 < data.length; i++) {
      view.setUint32(0x94 + 4 * i, blocks.length, true);
      const b = new Uint8Array(4096);
      b.set(data.subarray(i * 4096, (i + 1) * 4096));
      blocks.push(b);
    }
  }
  const out = new Uint8Array(4 + blocks.length * 4096);
  out.set(bytes('BCFS'));
  blocks.forEach((b, i) => out.set(b, 4 + i * 4096));
  return out;
}
/** The same squeezed: what was just written is pointed back to, all else is as it is. */
function squeeze(d: Uint8Array, claim = d.length): Uint8Array {
  const bits: number[] = [];
  const high = (x: number, n: number) => { for (let i = n - 1; i >= 0; i--) bits.push((x >> i) & 1); };
  const low = (x: number, n: number) => { for (let i = 0; i < n; i++) bits.push((x >> i) & 1); };
  const seen = new Map<string, number>();
  for (let i = 0; i < d.length; ) {
    const key = d.subarray(i, i + 4).join();
    const from = seen.get(key);
    seen.set(key, i);
    let n = 0;
    if (from !== undefined && i - from < 32768) while (n < 32767 && i + n < d.length && d[from + n] === d[i + n]) n++;
    if (n > 3) {
      high(1, 1); high(15, 4); low(i - from!, 15); low(n, 15);
      i += n;
    } else {
      const k = Math.min(3, d.length - i);
      high(0, 1); low(k, 2);
      for (let j = 0; j < k; j++) high(d[i++], 8);
    }
  }
  const out = new Uint8Array(8 + Math.ceil(bits.length / 8));
  out.set(bytes('BCFZ'));
  new DataView(out.buffer).setUint32(4, claim, true);
  bits.forEach((b, i) => (out[8 + (i >> 3)] |= b << (7 - (i & 7))));
  return out;
}

describe('a Guitar Pro 7 or 8 file', () => {
  it('is read as a timed tab: strings, frets, where each note is, the tuning, the capo and the tempo', async () => {
    const xml = gpif(one([{ r: 'quarter', n: '5.3+4.1' }, { r: 'half.', n: '5.5' }], [{ r: 'whole', n: '3.2' }]), [track('Guitar', [TUNED(undefined, 2)])]);
    const s = await scoreFromGp('own-a1', zip({ VERSION: '7.0', 'Content/score.gpif': xml }));
    expect(s).toMatchObject({ id: 'own-a1', title: 'Tin Boats & Kettles', artist: 'The Made Up Band', bpm: 96, beatsPerBar: 4, beatType: 4, tuning: [38, 45, 50, 55, 59, 64], capo: 2, instrument: 'Steel Guitar', melody: 'instrument', part: 0, tracks: [{ index: 0, name: 'Guitar', vocal: false }] });
    expect(s.source).toBeUndefined();
    expect(s.tempoMap).toBeUndefined();
    expect(s.measures).toEqual([
      { index: 0, number: '1', start: 0, beats: 4, events: [
        { t: 0, dur: 1, type: 'quarter', dots: 0, rest: false, notes: [{ string: 5, fret: 3, tied: false, slide: false }, { string: 4, fret: 1, tied: false, slide: false }] },
        { t: 1, dur: 3, type: 'half', dots: 1, rest: false, notes: [{ string: 5, fret: 5, tied: false, slide: false }] },
      ] },
      { index: 1, number: '2', start: 4, beats: 4, events: [{ t: 4, dur: 4, type: 'whole', dots: 0, rest: false, notes: [{ string: 3, fret: 2, tied: false, slide: false }] }] },
    ]);
  });

  it('tuplets, rests and beams, in the time they take', () => {
    const third = { r: 'eighth:3/2', n: '2.5' };
    const [m] = read(gpif(one([third, third, third, { r: 'eighth..', n: '2.7' }, { r: '32nd', n: '2.8' }, { r: 'quarter' }, { r: 'eighth', n: '2.5' }, { r: 'eighth' }]))).measures;
    expect(m.events.map((e) => +e.t.toFixed(3))).toEqual([0, 0.333, 0.667, 1, 1.875, 2, 3, 3.5]);
    expect(m.events.map((e) => e.beam?.[0] ?? '-').join('')).toBe('bcebe---');
    expect(m.events[3]).toMatchObject({ dots: 2, type: 'eighth', dur: 0.875 });
    expect(m.events.filter((e) => e.rest).map((e) => e.dur)).toEqual([1, 0.5]);
    expect(m.beats).toBe(4);
  });

  it('two voices as one: a note wins over a rest, and a string is played once', () => {
    const s = read(gpif([{ bars: [[[{ r: 'half' }, { r: 'half', n: '5.3' }], [{ r: 'quarter', n: '0.0' }, { r: 'quarter' }, { r: 'half', n: '0.2+5.3' }]]] }]));
    expect(s.measures[0].events.map((e) => [e.t, e.dur, e.rest, e.notes.map((n) => `${n.string}.${n.fret}`).join('+')])).toEqual([[0, 1, false, '0.0'], [1, 1, true, ''], [2, 2, false, '5.3+0.2']]);
  });

  it('grace notes take no time; ties, dead notes, slides and bends are kept', () => {
    const s = read(gpif(one([{ r: '32nd', n: '2.4', grace: true }, ...v('2.5t', '2.5t', '3.0x', '2.5s2')], v('2.7s4', '2.7b0-100-200', '2.7b0-200-0', '2.9t'))));
    // The first tie is to the grace note, which isn't there; the last to another fret.
    expect(plays(s)).toEqual(['2.5 2.5t 3.0 2.5', '2.7 2.7 2.7 2.9']);
    const n = s.measures.flatMap((m) => m.events.map((e) => e.notes[0]));
    expect(n[2].dead).toBe(true);
    expect([n[3].slide, n[4].slide]).toEqual([true, false]);
    expect(n[5]).toEqual({ string: 2, fret: 7, tied: false, slide: false, bend: 2 });
    expect(n[6]).toMatchObject({ bend: 2, bendBack: true });
  });

  it('time signatures, a pickup, headings, and a bar with too much in it', () => {
    const s = read(
      gpif(
        [
          { bars: [[v('0.0')]], xml: '<Time>3/4</Time>' },
          { bars: [[v('0.1', '0.2', '0.3')]], xml: '<Time>3/4</Time><Section><Letter><![CDATA[A]]></Letter><Text><![CDATA[Verse]]></Text></Section>' },
          { bars: [[Array(6).fill({ r: 'eighth', n: '0.4' })]], xml: '<Time>6/8</Time>' },
          { bars: [[v('0.1', '0.1', '0.1', '0.1')]], xml: '<Time>3/4</Time>' },
        ],
        undefined,
        { master: '<Anacrusis />' },
      ),
    );
    expect(s.measures.map((m) => [m.number, m.start, m.beats])).toEqual([['0', 0, 1], ['1', 1, 3], ['2', 4, 3], ['3', 7, 4]]);
    expect(s).toMatchObject({ beatsPerBar: 3, beatType: 4, totalBeats: 11, sections: [{ measure: 1, label: 'Verse' }] });
    expect(s.measures[2].events.map((e) => e.beam)).toEqual(['begin', 'continue', 'end', 'begin', 'continue', 'end']);
  });

  it('every tempo, in the note it counts, and the one there was when a repeat goes back', () => {
    const s = read(
      gpif([{ bars: [[v('0.0')]], xml: '<Time>4/4</Time><Repeat start="true" end="false" count="0" />' }, { bars: [[v('0.1')]], xml: '<Time>4/4</Time><Repeat start="false" end="true" count="2" />' }], undefined, {
        automations: tempo(1, 0.5, '50 4') + tempo(0, 0, '80 3') + tempo(0, 0, '9999 2'),
      }),
    );
    expect(plays(s)).toEqual(['0.0', '0.1', '0.0', '0.1']);
    expect(s.bpm).toBe(120);
    expect(s.tempoMap).toEqual([{ beat: 0, bpm: 120 }, { beat: 6, bpm: 100 }, { beat: 8, bpm: 120 }, { beat: 14, bpm: 100 }]);
  });

  it('a bar that says “the same again” is what it repeats', () => {
    const s = read(gpif([{ bars: [[v('0.1')]] }, { bars: ['Simple'] }, { bars: [[v('0.2')]] }, { bars: ['FirstOfDouble'] }, { bars: ['SecondOfDouble'] }]));
    expect(plays(s)).toEqual(['0.1', '0.1', '0.2', '0.1', '0.2']);
  });

  it('several parts: those with frets, each on its own strings; no drums, no part without a tuning', () => {
    const tracks = [
      track('Voice', ['']),
      track('Two guitars', [TUNED(), TUNED('40 45 50 55 59 64')]),
      track('Kit', [TUNED('40 45 50 55 59 64')], '<InstrumentSet><Name>Drums</Name><Type>drumKit</Type></InstrumentSet>'),
      track('Bass', [TUNED('28 33 38 43')]),
      track('Silent', [TUNED()]),
    ];
    const xml = gpif([{ bars: [[v('0.1')], [v('0.2')], [v('0.3')], [v('0.4')], [v('3.5')], [[{ r: 'whole' }]]] }], tracks);
    const s = read(xml);
    expect(s.tracks!.map((t) => t.name)).toEqual(['Two guitars', 'Two guitars, staff 2', 'Bass']);
    expect(plays(s)).toEqual(['0.2']);
    expect(read(xml, 1)).toMatchObject({ part: 1, tuning: [40, 45, 50, 55, 59, 64] });
    expect(read(xml, 2)).toMatchObject({ part: 2, tuning: [28, 33, 38, 43], measures: [{ events: [{ notes: [{ string: 3, fret: 5 }] }] }] });
    expect(read(xml, 9).part).toBe(0);
  });
});

describe('repeats', () => {
  const order = (...bars: RepeatBar[]) => playedBars(bars, 500)?.map((i) => 'ABCDEFGH'[i]).join('');
  const [plain, start]: RepeatBar[] = [{}, { start: true }];
  it('are played as often as they say, from their sign, the last repeat or the top', () => {
    expect(order(plain, start, { end: 3 }, plain)).toBe('ABCBCBCD');
    expect(order(plain, { end: 2 }, plain, { end: 2 }, plain)).toBe('ABABCDCDE');
    expect(order({ start: true, end: 4 }, plain)).toBe('AAAAB');
  });
  it('with an ending for each time round', () => {
    expect(order(start, { endings: [1], end: 2 }, { endings: [2] }, plain)).toBe('ABACD');
    expect(order(start, { endings: [1, 2], end: 2 }, { endings: [3] }, plain)).toBe('ABABACD');
    expect(order(start, { endings: [1], end: 2 }, { endings: [2], end: 2 }, { endings: [3] }, plain)).toBe('ABACADE');
    // Endings in the middle of what is repeated.
    expect(order(start, { endings: [1, 3] }, { endings: [2] }, { end: 4 }, plain)).toBe('ABDACDABDADE');
  });
  it('an ending of two bars, marked on both or on its first', () => {
    expect(order(start, { endings: [1] }, { endings: [1], end: 2 }, { endings: [2] }, plain)).toBe('ABCADE');
    expect(order(start, { endings: [1] }, { end: 2 }, { endings: [2] }, plain)).toBe('ABCADE');
  });
  it('one after another without a sign between them', () => {
    expect(order(plain, { endings: [1], end: 2 }, { endings: [2] }, plain, { endings: [1], end: 2 }, { endings: [2] })).toBe('ABACDEDF');
  });
  it('that would leave a bar out are played as written; too many bars are refused', () => {
    expect(order(plain, { endings: [2] }, plain)).toBe('ABC');
    expect(playedBars([{ start: true, end: 999_999 }], 4000)).toBeUndefined();
    expect(() => read(gpif([{ bars: [[v('0.0')]], xml: '<Repeat start="true" end="true" count="999999" />' }]))).toThrow('over 4,000 bars');
  });
});

describe('a Guitar Pro 6 file', () => {
  const old = (name: string, ref: string, program: number, table = 'Instrument') => `<Name>${name}</Name><Instrument ref="${ref}" /><GeneralMidi table="${table}"><Program>${program}</Program></GeneralMidi><Properties>${TUNED()}</Properties>`;
  const xml = gpif([{ bars: [[v('0.9')], [v('0.8')], [v('0.7')], [v('0.0', '1.2')]] }], [old('Piano', 'pia-gs', 0).replace(/<Properties>.*/, ''), old('Kit', 'drmkt', 0, 'Percussion'), old('Lead', 'e-gtr6', 30)], { version: '6' });
  const files = { 'misc.xml': bytes('<nothing/>'), 'score.gpif': bytes(xml), BinaryStylesheet: new Uint8Array(9000) };

  it('is read the same, packed or squeezed', async () => {
    const plain = disk(files);
    const small = squeeze(plain);
    expect(small.length).toBeLessThan(plain.length / 4);
    for (const file of [plain, small]) {
      const s = await scoreFromGp('x', file);
      expect(s).toMatchObject({ title: 'Tin Boats & Kettles', tuning: [38, 45, 50, 55, 59, 64], instrument: 'Distortion Guitar', tracks: [{ name: 'Lead' }] });
      expect(plays(s)).toEqual(['0.0 1.2']);
    }
  });

  it('cut off anywhere or made up, it is refused in a sentence', () => {
    const [plain, small] = [disk(files), squeeze(disk(files))];
    const max = 1024 * 1024;
    expect(() => gpifFromGpx(small, 10_000)).toThrow('unpacks to more than');
    expect(() => gpifFromGpx(small.slice(0, 900), max)).toThrow('That file is damaged');
    expect(() => gpifFromGpx(plain.slice(0, 9000), max)).toThrow('That file is damaged');
    expect(() => gpifFromGpx(bytes('BCFZ'), max)).toThrow('That file is damaged');
    // It says it opens to a megabyte and holds nothing, or points back before its start.
    const claims = new Uint8Array(40);
    claims.set(squeeze(new Uint8Array(1), max).subarray(0, 8));
    expect(() => gpifFromGpx(claims, max)).toThrow('That file is damaged');
    expect(() => gpifFromGpx(claims.fill(255, 8), max)).toThrow('That file is damaged');
    // Its entry says it is longer than an entry can be, or names a block that isn't there.
    const at = plain.findIndex((_, i) => String.fromCharCode(...plain.subarray(i, i + 10)) === 'score.gpif') - 4;
    const patched = (offset: number, x: number) => {
      const d = plain.slice();
      new DataView(d.buffer).setUint32(at + offset, x, true);
      return d;
    };
    expect(() => gpifFromGpx(patched(0x8c, 0xffffffff), max)).toThrow('too long to read');
    expect(() => gpifFromGpx(patched(0x94, 0xffffffff), max)).toThrow('That file is damaged');
  });
});

describe('a file that can’t be read says so', () => {
  const ok = gpif(one(v('0.0')));
  it('not Guitar Pro, cut off, or with no tab in it', async () => {
    expect(() => read(ok.slice(0, 800))).toThrow('That file is damaged or locked.');
    expect(() => read('<html></html>')).toThrow('isn’t a Guitar Pro tab');
    expect(() => read('<GPIF></GPIF>')).toThrow('there is no score in it');
    await expect(scoreFromGp('x', zip({ 'other.txt': 'x' }))).rejects.toThrow('there is no score in it');
    expect(() => read(gpif(one([{ r: 'whole' }])))).toThrow('There are no notes in that file.');
    expect(() => read(gpif(one(v('0.0')), [track('Voice', [''])]))).toThrow('no strings and frets');
  });
  it('bars, beats and notes that can’t be', () => {
    expect(() => read(gpif(one(v('0.0'), v('0.1'))).replace('<Rhythm ref="1" />', '<Rhythm ref="7" />'))).toThrow('bar 2 has a note of no possible length');
    expect(() => read(gpif(one(v('0.0'), v('0.1'))).replace('<Notes>1</Notes>', '<Notes>9</Notes>'))).toThrow('bar 2 has a note that isn’t there');
    expect(() => read(ok.replace('<Time>4/4</Time>', '<Time>4/0</Time>'))).toThrow('a time signature that can’t be');
    expect(() => read(ok.replace('<Bars>0</Bars>', '<Bars>0 0 0</Bars>'))).toThrow('its bars don’t match its parts');
    expect(() => read(gpif(one([{ r: 'whole', n: '0.0' }])).replace('<Beats>0</Beats>', `<Beats>${'0 '.repeat(65)}</Beats>`))).toThrow('no possible length');
  });
  it('one that names the same few notes without end is stopped', () => {
    const many = '0 '.repeat(150_000);
    expect(() => read(ok.replace('<Notes>0</Notes>', `<Notes>${many}</Notes>`).replace('<Beats>0</Beats>', '<Beats>0 0</Beats>'))).toThrow('too many notes');
    expect(() => read(ok.replace('</GPIF>', `${'<a/>'.repeat(2_000_001)}</GPIF>`))).toThrow('too many notes');
  });
});
