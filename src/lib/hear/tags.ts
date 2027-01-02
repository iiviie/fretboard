/**
 * What a sound file says it is: its title and artist, from its tags (ID3 in mp3, wav and aiff; iTunes' in m4a; comments in flac and ogg; wav's own), else from its name.
 * Only as much of the file is read as that takes. A file that says nothing, or nonsense, has names of nothing: the visitor writes them.
 */
import { tidyNames, type Names } from '../guess';
import { sameName, wordsOf } from '../spelling';

const TAG_MOST = 4 * 1024 * 1024;
const NAME_MOST = 120;
type Found = Partial<Names>;

const latin = (b: Uint8Array) => new TextDecoder('windows-1252').decode(b);
const utf8 = (b: Uint8Array) => new TextDecoder('utf-8').decode(b);
const ascii = (b: Uint8Array, at: number, n: number) => String.fromCharCode(...b.subarray(at, at + n));
const view = (b: Uint8Array) => new DataView(b.buffer, b.byteOffset, b.byteLength);
const piece = async (f: Blob, from: number, n: number) => new Uint8Array(await f.slice(from, from + n).arrayBuffer());

/** A text of ID3: its first byte says how it is written; the first of several. */
function id3Text(b: Uint8Array): string {
  const t = b.subarray(1);
  const s = b[0] === 0 ? latin(t) : b[0] === 3 ? utf8(t) : new TextDecoder(b[0] === 2 || (t[0] === 0xfe && t[1] === 0xff) ? 'utf-16be' : 'utf-16le').decode(t);
  return s.replace(/^\ufeff/, '').split('\0')[0];
}
/** Seven bits to a byte. */
const safe = (b: Uint8Array, at: number) => ((b[at] & 127) << 21) | ((b[at + 1] & 127) << 14) | ((b[at + 2] & 127) << 7) | (b[at + 3] & 127);

function id3(b: Uint8Array): Found {
  if (ascii(b, 0, 3) !== 'ID3') return {};
  const v = b[3];
  let all = b.subarray(10, Math.min(b.length, 10 + safe(b, 6)));
  // (Before the fourth version a zero may have been put after every 255, all through.)
  if (b[5] & 128 && v < 4) all = all.filter((x, i) => !(x === 0 && all[i - 1] === 255));
  const long = v === 2 ? 3 : 4;
  const head = v === 2 ? 6 : 10;
  const size = (at: number) => (v === 4 ? safe(all, at) : v === 2 ? (all[at] << 16) | (all[at + 1] << 8) | all[at + 2] : view(all).getUint32(at));
  const out: Found = {};
  for (let at = b[5] & 64 ? (v === 4 ? safe(all, 0) : size(0) + 4) : 0; at + head < all.length && all[at]; ) {
    const name = ascii(all, at, long);
    const n = size(at + long);
    if (n <= 0 || at + head + n > all.length) break;
    const text = () => id3Text(all.subarray(at + head, at + head + n));
    if (name === 'TIT2' || name === 'TT2') out.title = text();
    if (name === 'TPE1' || name === 'TP1') out.artist = text();
    at += head + n;
  }
  return out;
}

/** "TITLE=…", as flac and ogg have them: the counts are the small end first. */
function comments(b: Uint8Array): Found {
  const d = view(b);
  const out: Found = {};
  let at = 4 + d.getUint32(0, true);
  const n = d.getUint32(at, true);
  at += 4;
  for (let i = 0; i < n && at + 4 <= b.length; i++) {
    const long = d.getUint32(at, true);
    const [, key, value] = /^([^=]*)=([\s\S]*)$/.exec(utf8(b.subarray(at + 4, at + 4 + long))) ?? [];
    if (/^title$/i.test(key ?? '')) out.title ??= value;
    if (/^artist$/i.test(key ?? '')) out.artist ??= value;
    at += 4 + long;
  }
  return out;
}

async function flac(f: Blob): Promise<Found> {
  for (let at = 4, last = false; !last; ) {
    const h = await piece(f, at, 4);
    if (h.length < 4) break;
    last = !!(h[0] & 128);
    const n = (h[1] << 16) | (h[2] << 8) | h[3];
    if ((h[0] & 127) === 4) return comments(await piece(f, at + 4, Math.min(n, TAG_MOST)));
    at += 4 + n;
  }
  return {};
}

async function ogg(f: Blob): Promise<Found> {
  const b = await piece(f, 0, 65536);
  const all = latin(b);
  const [vorbis, opus] = [all.indexOf('\x03vorbis'), all.indexOf('OpusTags')];
  return vorbis >= 0 ? comments(b.subarray(vorbis + 7)) : opus >= 0 ? comments(b.subarray(opus + 8)) : {};
}

/** The boxes of an m4a: what is in `path`, one inside the other. */
function inside(b: Uint8Array, path: string[]): Uint8Array | null {
  const d = view(b);
  for (let at = 0; at + 8 <= b.length; ) {
    const n = d.getUint32(at);
    if (n < 8) return null;
    if (latin(b.subarray(at + 4, at + 8)) === path[0]) {
      const body = b.subarray(at + 8, at + n);
      return path.length === 1 ? body : inside(path[0] === 'meta' ? body.subarray(4) : body, path.slice(1));
    }
    at += n;
  }
  return null;
}
async function m4a(f: Blob): Promise<Found> {
  for (let at = 0; at + 8 <= f.size; ) {
    const h = view(await piece(f, at, 16));
    const long = h.getUint32(0);
    const n = long === 1 ? Number(h.getBigUint64(8)) : long || f.size - at;
    if (h.getUint32(4) === 0x6d6f6f76 /* moov */) {
      const list = inside(await piece(f, at + 8, Math.min(n - 8, 4 * TAG_MOST)), ['udta', 'meta', 'ilst']);
      const text = (name: string) => {
        const t = list && inside(list, [name, 'data']);
        return t ? utf8(t.subarray(8)) : undefined;
      };
      return { title: text('©nam'), artist: text('©ART') };
    }
    if (n < 8) break;
    at += n;
  }
  return {};
}

/** wav and aiff: pieces one after the other, each with its name and length. */
async function chunks(f: Blob, little: boolean): Promise<Found> {
  const out: Found = {};
  for (let at = 12; at + 8 <= f.size; ) {
    const h = await piece(f, at, 8);
    const n = view(h).getUint32(4, little);
    const name = ascii(h, 0, 4);
    if (/^id3 $/i.test(name)) return { ...out, ...id3(await piece(f, at + 8, Math.min(n, TAG_MOST))) };
    if (name === 'LIST') {
      const b = await piece(f, at + 8, Math.min(n, 65536));
      for (let i = 4; ascii(b, 0, 4) === 'INFO' && i + 8 <= b.length; ) {
        const long = view(b).getUint32(i + 4, true);
        const text = () => latin(b.subarray(i + 8, i + 8 + long)).split('\0')[0];
        if (ascii(b, i, 4) === 'INAM') out.title = text();
        if (ascii(b, i, 4) === 'IART') out.artist = text();
        i += 8 + long + (long % 2);
      }
    }
    at += 8 + n + (n % 2);
  }
  return out;
}

async function tagsIn(f: Blob): Promise<Found> {
  const b = await piece(f, 0, 16);
  const begins = ascii(b, 0, 4);
  if (begins.startsWith('ID3')) return id3(await piece(f, 0, Math.min(10 + safe(b, 6), TAG_MOST)));
  if (begins === 'fLaC') return flac(f);
  if (begins === 'OggS') return ogg(f);
  if (begins === 'RIFF') return chunks(f, true);
  if (begins === 'FORM') return chunks(f, false);
  if (ascii(b, 4, 4) === 'ftyp') return m4a(f);
  const end = await piece(f, Math.max(0, f.size - 128), 128);
  return ascii(end, 0, 3) === 'TAG' ? { title: latin(end.subarray(3, 33)).split('\0')[0], artist: latin(end.subarray(33, 63)).split('\0')[0] } : {};
}

// eslint-disable-next-line no-control-regex
const clean = (s: string | undefined) => (s ?? '').replace(/[\x00-\x1f\x7f\ufffd]+/g, ' ').replace(/\s+/g, ' ').trim().slice(0, NAME_MOST);

/** What a file's name says: "07 - The Artist - The Song.mp3". */
export function namesIn(file: string): Names {
  const s = file
    .replace(/\.[a-z0-9]{2,4}$/i, '')
    .replace(/_/g, ' ')
    // (What a download adds: the eleven letters of a video.)
    .replace(/\s*[[(-][\w-]{11}[\])]?$/, (x) => (/\d|[A-Z].*[a-z].*[A-Z]/.test(x) && /^\s*[[(]/.test(x) ? '' : x))
    .trim();
  const plain = s.replace(/^\d{1,3}(?:\s*[-.)]\s*|\s+(?=\S+\s+[-–—]\s))/, '') || s;
  const m = /^(.+?)\s+[-–—]\s+(.+)$/.exec(plain);
  return m ? { artist: clean(m[1]), title: clean(m[2]) } : { artist: '', title: clean(plain) };
}

/** A file's names. `typed`: what was looked for when it was given, for what the file doesn't say. */
export async function namesOf(f: File, typed: Partial<Names> = {}): Promise<Names> {
  const tags = await tagsIn(f).catch((): Found => ({}));
  const [title, artist] = [clean(tags.title), clean(tags.artist)];
  const name = namesIn(f.name);
  const said = title ? { title, artist: artist || name.artist } : { title: typed.title && !name.artist ? typed.title : name.title, artist: artist || name.artist };
  // (Of one that says only its title, the artist is who was looked for, where the title was too.)
  const same = !!typed.title && sameName(wordsOf(said.title), wordsOf(typed.title));
  const names = { title: said.title, artist: said.artist || (same && typed.artist) || '' };
  return names.title && names.artist ? tidyNames(names) : names;
}
