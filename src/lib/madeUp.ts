/** Files for the tests: a song nobody wrote ("Tin Boats"), as programs save it. Not part of the app. */
import { deflateRawSync } from 'node:zlib';

/** A zip as programs write one. `store`: these files are kept unpacked in it. */
export function zip(files: Record<string, string | Uint8Array>, store: string[] = []): Uint8Array {
  const body: Buffer[] = [];
  const list: Buffer[] = [];
  let at = 0;
  for (const [name, text] of Object.entries(files)) {
    const raw = Buffer.from(text as string);
    const method = store.includes(name) ? 0 : 8;
    const data = method ? deflateRawSync(raw) : raw;
    const head = Buffer.alloc(30);
    head.writeUInt32LE(0x04034b50, 0);
    head.writeUInt16LE(method, 8);
    head.writeUInt32LE(data.length, 18);
    head.writeUInt32LE(raw.length, 22);
    head.writeUInt16LE(Buffer.byteLength(name), 26);
    const entry = Buffer.alloc(46);
    entry.writeUInt32LE(0x02014b50, 0);
    entry.writeUInt16LE(method, 10);
    entry.writeUInt32LE(data.length, 20);
    entry.writeUInt32LE(raw.length, 24);
    entry.writeUInt16LE(Buffer.byteLength(name), 28);
    entry.writeUInt32LE(at, 42);
    body.push(head, Buffer.from(name), data);
    list.push(entry, Buffer.from(name));
    at += 30 + Buffer.byteLength(name) + data.length;
  }
  const dir = Buffer.concat(list);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0);
  end.writeUInt16LE(Object.keys(files).length, 8);
  end.writeUInt16LE(Object.keys(files).length, 10);
  end.writeUInt32LE(dir.length, 12);
  end.writeUInt32LE(at, 16);
  return new Uint8Array(Buffer.concat([...body, dir, end]));
}

export interface N {
  s?: number;
  f?: number;
  d: number;
  chord?: boolean;
  staff?: number;
  extra?: string;
  tech?: string;
  notations?: string;
  type?: string;
}
/** One <note>: on a string and a fret, or (without them) a rest. */
export const note = (n: N) =>
  `<note>${n.chord ? '<chord/>' : ''}${n.f === undefined ? '<rest/>' : '<pitch><step>E</step><octave>3</octave></pitch>'}<duration>${n.d}</duration>${n.extra ?? ''}<voice>1</voice>${n.type === undefined ? '<type>quarter</type>' : n.type}${n.staff ? `<staff>${n.staff}</staff>` : ''}${
    n.f === undefined ? '' : `<notations><technical><string>${n.s}</string><fret>${n.f}</fret>${n.tech ?? ''}</technical>${n.notations ?? ''}</notations>`
  }</note>`;

const DROP_D = [
  ['D', 2],
  ['A', 2],
  ['D', 3],
  ['G', 3],
  ['B', 3],
  ['E', 4],
];
export const tuningXml = (strings = DROP_D, more = '') =>
  `<staff-details${more}><staff-lines>6</staff-lines>${strings.map(([step, octave], i) => `<staff-tuning line="${i + 1}"><tuning-step>${step}</tuning-step><tuning-octave>${octave}</tuning-octave></staff-tuning>`).join('')}</staff-details>`;

/** A score of these parts, each a list of its measures' insides. */
export const musicXml = (parts: { name: string; measures: (string | { attrs: string; xml: string })[] }[], head = '<work><work-title>Tin Boats &amp; Kettles</work-title></work><identification><creator type="composer">The Made Up Band</creator></identification>') =>
  `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE score-partwise PUBLIC "-//Recordare//DTD MusicXML 3.1 Partwise//EN" "http://www.musicxml.org/dtds/partwise.dtd">
<score-partwise version="3.1">${head}
<part-list>${parts.map((p, i) => `<score-part id="P${i + 1}"><part-name>${p.name}</part-name></score-part>`).join('')}</part-list>
${parts.map((p, i) => `<part id="P${i + 1}">${p.measures.map((m, k) => (typeof m === 'string' ? `<measure number="${k + 1}">${m}</measure>` : `<measure number="${k + 1}" ${m.attrs}>${m.xml}</measure>`)).join('\n')}</part>`).join('\n')}
</score-partwise>`;

const FIRST = `<attributes><divisions>2</divisions><time><beats>4</beats><beat-type>4</beat-type></time>${tuningXml()}</attributes>`;
/** Two bars in drop D at 96: a chord, a long note over an open low string that enters on beat 3, then a whole note. */
export const TIN_BOATS = musicXml([
  { name: 'Guitar', measures: [`${FIRST}<sound tempo="96"/>${note({ s: 1, f: 3, d: 2 })}${note({ s: 2, f: 1, d: 2, chord: true })}${note({ s: 1, f: 5, d: 6 })}<backup><duration>8</duration></backup><forward><duration>4</duration></forward>${note({ s: 6, f: 0, d: 4 })}`, note({ s: 3, f: 2, d: 8 })] },
]);

/** A sheet somebody typed. */
export const PAPER_BOATS = `Title: Paper Boats
Artist: The Made Up Band
Tuning: Eb Ab Db Gb Bb Eb
Key: Em
Capo: 2nd fret
Tempo: 104

[Verse 1]
Em           C
Paper boats go down the drain
G            D
Nobody taught them rain

[Chorus]
C  D  Em
`;

export const PAPER_TAB = `Drop D

[Riff]
e|----------------|
B|----------------|
G|----------------|
D|--0-0-3-0-5-----|
A|--0-0-3-0-5-----|
D|--0-0-3-0-5-----|
`;
