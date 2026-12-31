/**
 * What a visitor pastes or drops, read in the browser: a chord sheet or tab as text, a MusicXML file
 * (.musicxml, .xml, .mxl), a Guitar Pro file (.gp3, .gp4, .gp5, .gpx, .gp). Everything a file can be
 * instead is said in one plain sentence.
 */
import type { Score } from './flat';
import { scoreFromMusicXml } from './musicxml';
import { songFromText, sheetView, type Song } from './song';
import { isZip, unzip, zipNames } from './zip';
import { kid, kidsOf, parseXml } from './xml';

export const MAX_FILE = 10 * 1024 * 1024;
export const MAX_UNZIPPED = 30 * 1024 * 1024;
/** A long song's whole tab as text is some 80,000 characters. A page of many times that takes seconds to draw. */
export const MAX_TEXT = 120_000;
export const MAX_LINE = 4000;
/** A title, a name: a file can hold one of millions of letters, and a page that shows it never comes back. */
export const MAX_NAME = 120;
export const short = (s: string) => (s.length > MAX_NAME ? s.slice(0, MAX_NAME).trim() : s);
/** What the file picker offers. */
export const ACCEPT = '.txt,.text,.tab,.crd,.cho,.chopro,.chordpro,.pro,.xml,.musicxml,.mxl,.gp,.gpx,.gp5,.gp4,.gp3,text/plain';
export const FILES = '.txt, .musicxml, .mxl or Guitar Pro';
const READS = `text, ${FILES}`;

export type OwnKind = 'text' | 'musicxml' | 'gp';
/** A tab as it is kept: `text` for a sheet, the file's own bytes for the others. */
export type OwnData = string | Uint8Array;

export const NO_MUSIC = 'There are no chords or tab lines in that text.';

/** A file's text whatever it was saved as: UTF-8 or UTF-16 with a mark, else UTF-8, else Windows' own. */
export function decodeText(d: Uint8Array): string {
  if (d[0] === 0xff && d[1] === 0xfe) return new TextDecoder('utf-16le').decode(d);
  if (d[0] === 0xfe && d[1] === 0xff) return new TextDecoder('utf-16be').decode(d);
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(d);
  } catch {
    return new TextDecoder('windows-1252').decode(d);
  }
}

const starts = (d: Uint8Array, s: string, at = 0) => [...s].every((c, i) => d[at + i] === c.charCodeAt(0));

/** What a file is, by what is in it (its name can say anything). Throws the sentence for one that can't be read. */
export function kindOf(d: Uint8Array): OwnKind {
  if (!d.length) throw new Error('That file is empty.');
  if (isZip(d)) {
    const names = zipNames(d);
    if (names.includes('Content/score.gpif')) return 'gp';
    if (names.some((n) => n === 'META-INF/container.xml' || /\.(musicxml|xml)$/i.test(n))) return 'musicxml';
    throw new Error(`That file isn’t a tab. Fretboard reads ${READS}.`);
  }
  // Guitar Pro 3, 4 and 5 open with their own name; 6 with its packer's.
  if (starts(d, 'BCFZ') || starts(d, 'BCFS') || starts(d, 'FICHIER GUITAR', 1)) return 'gp';
  if (starts(d, '%PDF')) throw new Error(`A PDF is a picture of a tab. Fretboard reads ${READS}.`);
  if (starts(d, 'MThd')) throw new Error(`A MIDI file has notes but no strings and frets. Fretboard reads ${READS}.`);
  const text = decodeText(d.subarray(0, 4000));
  if (/^\s*<(\?xml|!DOCTYPE|score-)/.test(text.replace(/^\uFEFF/, ''))) return 'musicxml';
  // eslint-disable-next-line no-control-regex
  if (/[\u0000-\u0008]/.test(text)) throw new Error(`That file isn’t a tab. Fretboard reads ${READS}.`);
  return 'text';
}

/** The score inside an .mxl: the one its container names, else its first XML file. */
async function packedXml(d: Uint8Array): Promise<string> {
  const names = zipNames(d);
  let file: string | undefined;
  if (names.includes('META-INF/container.xml')) {
    try {
      file = kidsOf(kid(parseXml(decodeText(await unzip(d, 'META-INF/container.xml', 1024 * 1024))), 'rootfiles'), 'rootfile')[0]?.attrs['full-path'];
    } catch {
      /* the first file, then */
    }
  }
  if (!file || !names.includes(file)) file = names.find((n) => /\.(musicxml|xml)$/i.test(n) && !n.startsWith('META-INF/'));
  if (!file) throw new Error('That file is damaged: there is no score in it.');
  return decodeText(await unzip(d, file, MAX_UNZIPPED));
}

/** The score inside a Guitar Pro file. Its two readers are fetched when such a file is opened, not with the page. */
async function guitarPro(id: string, d: Uint8Array, part?: number): Promise<Score> {
  const reader = <T>(asked: Promise<T>) =>
    asked.catch(() => {
      throw new Error('The part of Fretboard that reads Guitar Pro files didn’t load. Reload the page and try again.');
    });
  if (starts(d, 'FICHIER GUITAR', 1)) return (await reader(import('./gp5'))).scoreFromGp5(id, d, part);
  return (await reader(import('./gpif'))).scoreFromGp(id, d, part);
}

export interface OwnTab {
  id: string;
  title: string;
  artist: string;
  kind: OwnKind;
}

export type Opened = { song: Song } | { score: Score };

/** A kept tab, read again from what was kept. `part`: which of its parts, where it has several. */
export async function openOwn(own: OwnTab, data: OwnData, part?: number): Promise<Opened> {
  const { id } = own;
  const [title, artist] = [short(own.title), short(own.artist)];
  if (own.kind === 'text') {
    const text = typeof data === 'string' ? data : decodeText(data);
    if (text.length > MAX_TEXT) throw new Error(`That is over ${MAX_TEXT.toLocaleString('en')} characters, too long for one song.`);
    if (text.split(/\r\n?|\n/).some((l) => l.length > MAX_LINE)) throw new Error('That is one line with no end. Paste it with its line breaks.');
    const song = songFromText({ id, title, artist, text });
    if (!sheetView(song.sections)) throw new Error(NO_MUSIC);
    return { song: { ...song, title: short(song.title), artist: short(song.artist) } };
  }
  const bytes = typeof data === 'string' ? new TextEncoder().encode(data) : data;
  const score = own.kind === 'gp' ? await guitarPro(`own-${id}`, bytes, part) : scoreFromMusicXml(`own-${id}`, isZip(bytes) ? await packedXml(bytes) : decodeText(bytes), part);
  // Named as a Songsterr part is ("songsterr-5-2"): what a page keeps is by song, or by part of it.
  const { subtitle, arranger, instrument, tracks } = score;
  return {
    score: {
      ...score,
      id: `own-${id}-${score.part}`,
      title: title || short(score.title),
      artist: artist || short(score.artist),
      subtitle: short(subtitle),
      arranger: short(arranger),
      ...(instrument ? { instrument: short(instrument) } : {}),
      ...(tracks ? { tracks: tracks.map((t) => ({ ...t, name: short(t.name) })) } : {}),
    },
  };
}

export interface Read {
  kind: OwnKind;
  view: 'chords' | 'tab';
  title: string;
  artist: string;
  data: OwnData;
}

/** What was just pasted or chosen: read once, so it is refused here and not when it is opened. */
export async function readOwn(input: string | { name: string; bytes: Uint8Array }): Promise<Read> {
  const text = typeof input === 'string';
  if ((text ? input.length : input.bytes.length) > MAX_FILE) throw new Error(`That is over ${MAX_FILE / 1024 / 1024} MB.`);
  if (text && !input.trim()) throw new Error('Paste a tab or choose a file.');
  // Pasted MusicXML is a file's text.
  const kind = text ? kindOf(new TextEncoder().encode(input)) : kindOf(input.bytes);
  const data: OwnData = kind === 'text' ? (text ? input : decodeText(input.bytes)) : text ? new TextEncoder().encode(input) : input.bytes;
  const named = text ? '' : input.name.replace(/\.[^.]{1,9}$/, '').replace(/_/g, ' ').trim().slice(0, MAX_NAME);
  const open = await openOwn({ id: '0', title: '', artist: '', kind }, data).catch((e: unknown) => {
    // Something in it that nobody thought of: said plainly, not in the browser's words.
    throw e instanceof RangeError || e instanceof TypeError ? new Error(`That ${text ? 'text' : 'file'} couldn’t be read.`) : e;
  });
  const [it, view] = 'song' in open ? [open.song, sheetView(open.song.sections)!] : [open.score, 'tab' as const];
  return { kind, view, title: it.title && it.title !== 'Untitled' ? it.title : named, artist: it.artist, data };
}
