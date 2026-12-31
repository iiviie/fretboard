/**
 * For the tests, not part of the app: "Tin Boats" again (src/lib/madeUp.ts), a song nobody wrote, here as
 * Guitar Pro 6, 7 and 8 keep one, and the packing of version 6.
 */
export interface B {
  /** A rhythm: "quarter", "eighth.", "eighth:3/2" (three in the time of two). */
  r: string;
  /** "string.fret", 0 the lowest string, then what is said of it: t a tie to it, x dead, s1 a slide, b0-100-0 a bend. */
  n?: string;
  grace?: boolean;
}
export type Voice = B[];
export interface M {
  /** Per staff, its voices, or a sign that says "the same again". */
  bars: (Voice[] | string)[];
  xml?: string;
}
const NAMES: Record<string, string> = { whole: 'Whole', half: 'Half', quarter: 'Quarter', eighth: 'Eighth' };
export const TUNED = (pitches = '38 45 50 55 59 64', capo = 0) =>
  `<Property name="CapoFret"><Fret>${capo}</Fret></Property><Property name="Tuning"><Pitches>${pitches}</Pitches></Property>`;
export const track = (name: string, staves = [TUNED()], more = '<InstrumentSet><Name>Steel Guitar</Name><Type>steelGuitar</Type></InstrumentSet>') =>
  `<Name><![CDATA[${name}]]></Name>${more}<Staves>${staves.map((s) => `<Staff><Properties>${s}</Properties></Staff>`).join('')}</Staves>`;
export const tempo = (bar: number, position: number, value: string) => `<Automation><Type>Tempo</Type><Linear>false</Linear><Bar>${bar}</Bar><Position>${position}</Position><Value>${value}</Value></Automation>`;
export const v = (...n: string[]): Voice => n.map((x) => ({ r: 'quarter', n: x }));

export function gpif(masters: M[], tracks = [track('Guitar')], { automations = tempo(0, 0, '96 2'), master = '', version = '7' } = {}): string {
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
export const bytes = (s: string) => new TextEncoder().encode(s);

/** The packing of version 6, written the plain way: a disk of 4 KB blocks. */
export function disk(files: Record<string, Uint8Array>): Uint8Array {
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
export function squeeze(d: Uint8Array, claim = d.length): Uint8Array {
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
