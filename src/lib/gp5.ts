/**
 * Reads the binary Guitar Pro files (.gp3, .gp4, .gp5) into the same timed tab as a MusicXML one.
 *
 * Such a file is one run of fields with no index and no sizes: what comes next depends on the version
 * and on the flags just read, so everything is read in order, also what is thrown away. First the whole
 * song (`readGp5`), then one part of it as a Score (`scoreFromGp5`).
 *
 * Repeats and their endings are played out, as in the later versions (src/lib/repeats.ts). Read and not
 * kept, as a Score has no place for it: D.C./D.S. jumps, grace notes, hammer-ons, vibrato, let ring,
 * palm mutes, harmonics, trills, tremolo picking, the whammy bar, slides from or to nowhere, strokes,
 * tapping, ghost notes, accents, dynamics, fingerings, chord diagrams, text, lyrics, keys, swing, and
 * the time a tempo takes to change (it changes at once). A bend is its highest point, not its shape.
 */
import { prevailingSignature, type Score, type ScoreEvent, type ScoreMeasure, type ScoreNote } from './flat';
import { NO_FRETS, NO_NOTES } from './musicxml';
import { playedBars } from './repeats';

/** More than any song has: past these a file is damaged or made to hurt. A bar in quarter notes. */
const MAX_BAR = 256;
const MAX_BARS = 4000;
const MAX_PARTS = 256;
/** A fret past these is a slip in the file, as in MusicXML. */
const MAX_FRET = 36;
const MAX_BEATS = 250_000;
/** Beats and notes of one part, once its repeats are played. */
const MAX_NOTES = 200_000;

const DAMAGED = 'That file is damaged or cut short, so it can’t be read.';
const damaged = () => new Error(DAMAGED);
const tooManyBars = () => new Error(`That file has over ${MAX_BARS.toLocaleString('en')} bars, too many for one song.`);
const tooManyNotes = () => new Error('That file has too many notes for one song.');

/** Ticks in a quarter note: every note value down to a dotted 128th, in every tuplet up to 13, is a whole number of them. */
const Q = 64 * 45045;
/** Note values as the file numbers them, from -2. */
const TYPES = ['whole', 'half', 'quarter', 'eighth', '16th', '32nd', '64th', '128th'];

export interface GpBeat {
  /** Ticks: its length with its dot and its tuplet. */
  length: number;
  type: string;
  dots: number;
  /** An empty place in the bar: nothing was written there, not even a rest. */
  empty: boolean;
  /** `string` 0 is the lowest. */
  notes: ScoreNote[];
  bpm?: number;
}
export interface GpBar {
  signature: [number, number];
  marker: string;
  repeatStart: boolean;
  /** How often the repeat that ends here is played in all; 0 where none ends. */
  plays: number;
  /** The endings (1, 2 …) this bar belongs to. */
  endings: number[];
}
export interface GpTrack {
  name: string;
  drums: boolean;
  /** MIDI numbers, low string first. */
  tuning: number[];
  capo: number;
  /** By bar, then by voice. */
  bars: GpBeat[][][];
}
export interface GpSong {
  version: string;
  title: string;
  subtitle: string;
  artist: string;
  tabbedBy: string;
  bpm: number;
  /** It has a D.C., a D.S. or a way to a coda. (3 and 4 have no place for one.) */
  jumps: boolean;
  bars: GpBar[];
  tracks: GpTrack[];
}

/** The strings are in the 8-bit alphabet of the computer that wrote them, and nothing says which: UTF-8 where they are that, else Windows' own. */
function decode(d: Uint8Array): string {
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(d);
  } catch {
    return new TextDecoder('windows-1252').decode(d);
  }
}

/** The file's bytes, taken in order. Asking for more than there are is how a damaged file shows. */
class Bytes {
  private at = 0;
  private readonly view: DataView;
  constructor(private readonly d: Uint8Array) {
    this.view = new DataView(d.buffer, d.byteOffset, d.byteLength);
  }
  get left() {
    return this.d.length - this.at;
  }
  /** Steps over `n` bytes and says where they began. */
  skip(n: number): number {
    if (n < 0 || n > this.left) throw damaged();
    this.at += n;
    return this.at - n;
  }
  u8 = () => this.view.getUint8(this.skip(1));
  i8 = () => this.view.getInt8(this.skip(1));
  i16 = () => this.view.getInt16(this.skip(2), true);
  i32 = () => this.view.getInt32(this.skip(4), true);
  /** A string in a box of `box` bytes, with its own length before it. */
  boxed(box: number): string {
    const n = Math.min(this.u8(), box);
    const from = this.skip(box);
    return decode(this.d.subarray(from, from + n)).replace(/\0/g, '').trim();
  }
  /** A string whose box is as long as the number before it says, that number counting the length byte too. */
  text(): string {
    return this.boxed(Math.max(0, this.i32() - 1));
  }
}

/** What differs from version to version: 3, 4 or 5, and whether a 5 is later than 5.00. */
interface Version {
  v: number;
  late: boolean;
}

/** A chord diagram over a beat. */
function skipChord(r: Bytes, { v }: Version) {
  const drawn = r.u8();
  if (!drawn) {
    r.text();
    // From fret 0 there is nothing more to it.
    if (r.i32()) r.skip(6 * 4);
  } else if (v === 3) r.skip(124);
  else r.skip(106);
}

/** A bend, or the whammy bar, which is written alike: how far it goes up in whole steps, and whether it comes down again. */
function readBend(r: Bytes): { bend?: number; bendBack?: boolean } {
  r.u8();
  const height = r.i32();
  const points = r.i32();
  if (points < 0 || points * 9 > r.left) throw damaged();
  let up = points ? 0 : height;
  let last = up;
  for (let i = 0; i < points; i++) {
    r.i32();
    last = r.i32();
    r.u8();
    up = Math.max(up, last);
  }
  return up > 0 ? { bend: Math.min(1200, up) / 100, ...(last < up ? { bendBack: true } : {}) } : {};
}

function skipBeatEffects(r: Bytes, { v }: Version) {
  const flags = r.u8();
  const more = v > 3 ? r.u8() : 0;
  if (flags & 0x20) r.skip(v > 3 ? 1 : 5);
  if (more & 0x04) readBend(r);
  if (flags & 0x40) r.skip(2);
  if (more & 0x02) r.skip(1);
}

/** A change on the mixing desk: the tempo is the only one of use here. */
function readMix(r: Bytes, { v, late }: Version): number | undefined {
  r.i8();
  if (v > 4) r.skip(16);
  let timed = 0;
  // Volume, balance, chorus, reverb, phaser, tremolo: each that changes says later how long it takes.
  for (let i = 0; i < 6; i++) if (r.i8() >= 0) timed++;
  if (v > 4) r.text();
  const bpm = r.i32();
  r.skip(timed);
  if (bpm >= 0) r.skip(late ? 2 : 1);
  if (v > 3) r.skip(1);
  if (v > 4) r.skip(1);
  if (late) {
    r.text();
    r.text();
  }
  return bpm > 0 ? bpm : undefined;
}

function readNoteEffects(r: Bytes, { v }: Version): Pick<ScoreNote, 'slide' | 'bend' | 'bendBack'> {
  const flags = r.u8();
  const more = v > 3 ? r.u8() : 0;
  const bend = flags & 0x01 ? readBend(r) : {};
  if (flags & 0x10) r.skip(v > 4 ? 5 : 4);
  if (more & 0x04) r.skip(1);
  let slide = v === 3 && !!(flags & 0x04);
  if (more & 0x08) {
    // To the next note: 1 and 2, in version 5 as bits. The others come from nowhere or go there.
    const kind = r.i8();
    slide = v > 4 ? !!(kind & 0x03) : kind === 1 || kind === 2;
  }
  if (more & 0x10) {
    const kind = r.i8();
    if (v > 4) r.skip(kind === 2 ? 3 : kind === 3 ? 1 : 0);
  }
  if (more & 0x20) r.skip(2);
  return { slide, ...bend };
}

function readNote(r: Bytes, version: Version, string: number): ScoreNote | null {
  const { v } = version;
  const flags = r.u8();
  const kind = flags & 0x20 ? r.u8() : 0;
  if (v < 5 && flags & 0x01) r.skip(2);
  if (flags & 0x10) r.skip(1);
  const fret = flags & 0x20 ? r.i8() : -1;
  if (flags & 0x80) r.skip(2);
  if (v > 4) r.skip(flags & 0x01 ? 9 : 1);
  const effects = flags & 0x08 ? readNoteEffects(r, version) : { slide: false };
  const tied = kind === 2;
  if (!tied && fret < 0) return null;
  return { string, fret, tied, ...effects, ...(kind === 3 ? { dead: true } : {}) };
}

function readBeat(r: Bytes, version: Version, strings: number): GpBeat {
  const { v } = version;
  const flags = r.u8();
  const empty = flags & 0x40 ? r.u8() === 0 : false;
  const value = r.i8() + 2;
  if (!TYPES[value]) throw damaged();
  const dots = flags & 0x01;
  let length = ((Q * 4) / 2 ** value) * (dots ? 1.5 : 1);
  if (flags & 0x20) {
    // n in the time of the next lower 1, 2, 4, 8 …; those themselves are no tuplets.
    const n = r.i32();
    if (n < 0 || n > 128) throw damaged();
    if (n > 2) length = Math.round((length * 2 ** Math.floor(Math.log2(n))) / n);
  }
  if (flags & 0x02) skipChord(r, version);
  if (flags & 0x04) r.text();
  if (flags & 0x08) skipBeatEffects(r, version);
  const bpm = flags & 0x10 ? readMix(r, version) : undefined;
  const notes: ScoreNote[] = [];
  const played = r.u8();
  for (let i = 0; i < 7; i++) {
    if (!(played & (0x40 >> i))) continue;
    const note = readNote(r, version, strings - 1 - i);
    if (note && note.string >= 0) notes.push(note);
  }
  if (v > 4) {
    r.skip(1);
    if (r.u8() & 0x08) r.skip(1);
  }
  return { length, type: TYPES[value], dots, empty, notes, ...(bpm ? { bpm } : {}) };
}

function readBar(r: Bytes, { v }: Version, first: boolean, before: [number, number], given: number): GpBar {
  if (v > 4 && !first) r.skip(1);
  const flags = r.u8();
  const signature: [number, number] = [flags & 0x01 ? r.u8() : before[0], flags & 0x02 ? r.u8() : before[1]];
  const [beats, type] = signature;
  if (!beats || ![1, 2, 4, 8, 16, 32, 64].includes(type) || (beats * 4) / type > MAX_BAR) throw damaged();
  // Versions 3 and 4 count the times it goes back, 5 the times it is played.
  const plays = flags & 0x08 ? r.u8() + (v > 4 ? 0 : 1) : 0;
  let ending = v < 5 && flags & 0x10 ? r.u8() : 0;
  let marker = '';
  if (flags & 0x20) {
    marker = r.text();
    r.skip(4);
  }
  if (flags & 0x40) r.skip(2);
  if (v > 4) {
    if (flags & 0x03) r.skip(4);
    ending = r.u8();
    r.skip(1);
  }
  // Version 5 has a bit for each ending. 3 and 4 name the last one, and those before it that had no bar yet are this bar's too. (A lower one than before is another repeat's.)
  const had = flags & 0x04 || ending < given ? 0 : given;
  const endings = [1, 2, 3, 4, 5, 6, 7, 8].filter((n) => (v > 4 ? ending & (1 << (n - 1)) : n <= ending && n > had));
  return { signature, marker, repeatStart: !!(flags & 0x04), plays, endings };
}

function readTrack(r: Bytes, { v, late }: Version, first: boolean): GpTrack {
  if (v > 4 && (first || !late)) r.skip(1);
  const flags = r.u8();
  const name = r.boxed(40);
  const strings = r.i32();
  if (strings < 1 || strings > 7) throw damaged();
  const tuning = Array.from({ length: 7 }, r.i32).slice(0, strings).reverse();
  r.i32();
  const channel = r.i32();
  r.skip(8);
  const capo = r.i32();
  r.skip(4);
  if (v > 4) r.skip(late ? 49 : 44);
  if (late) {
    r.text();
    r.text();
  }
  const drums = !!(flags & 0x01) || channel % 16 === 10;
  if (!drums && tuning.some((m) => m < 0 || m > 127)) throw damaged();
  return { name, drums, tuning, capo: Math.min(12, Math.max(0, capo)), bars: [] };
}

/** The whole file, every part of it. */
export function readGp5(bytes: Uint8Array): GpSong {
  const r = new Bytes(bytes);
  const version = r.boxed(30);
  const said = /^FICHIER GUITAR PRO [vL](\d)\.(\d\d)$/.exec(version);
  if (!said || Number(said[1]) > 5) throw new Error(!said && /^FICHIER GUITARE? PRO/.test(version) ? 'That Guitar Pro file is too old to be read here. Save it from a later version.' : 'That file isn’t a Guitar Pro file.');
  const v = Number(said[1]);
  if (v < 3) throw new Error('That Guitar Pro file is too old to be read here. Save it from a later version.');
  const ver: Version = { v, late: v > 4 && said[2] !== '00' };

  const title = r.text();
  const subtitle = r.text();
  const artist = r.text();
  // Album, words, and in version 5 the music's author apart; copyright.
  for (let i = v > 4 ? 4 : 3; i > 0; i--) r.text();
  const tabbedBy = r.text();
  r.text();
  const notices = r.i32();
  if (notices < 0 || notices * 5 > r.left) throw damaged();
  for (let i = 0; i < notices; i++) r.text();
  if (v < 5) r.skip(1);
  if (v > 3) {
    // The words of the song, five lines of them.
    r.i32();
    for (let i = 0; i < 5; i++) {
      r.i32();
      r.skip(r.i32());
    }
  }
  if (v > 4) {
    // The master volume and its equalizer, the page, what is printed on it.
    r.skip(ver.late ? 19 : 0);
    r.skip(30);
    for (let i = 0; i < 11; i++) r.text();
  }
  const bpm = r.i32();
  // The key and the octave; whether the tempo is shown.
  r.skip(v === 3 ? 4 : ver.late ? 6 : 5);
  // 64 MIDI channels; then the bars of 5 signs (coda, segno, fine) and of 14 jumps, -1 for none; the reverb.
  r.skip(64 * 12);
  const signs = v > 4 ? Array.from({ length: 19 }, r.i16) : [];
  if (v > 4) r.skip(4);
  const barCount = r.i32();
  const trackCount = r.i32();
  if (barCount > MAX_BARS && barCount <= bytes.length) throw tooManyBars();
  if (barCount < 1 || barCount > MAX_BARS || trackCount < 1 || trackCount > MAX_PARTS) throw damaged();

  const bars: GpBar[] = [];
  let given = 0;
  for (let i = 0; i < barCount; i++) {
    const bar = readBar(r, ver, i === 0, bars[i - 1]?.signature ?? [4, 4], given);
    given = bar.endings.length ? Math.max(...bar.endings) : bar.repeatStart ? 0 : given;
    bars.push(bar);
  }
  const tracks: GpTrack[] = [];
  for (let i = 0; i < trackCount; i++) tracks.push(readTrack(r, ver, i === 0));
  if (v > 4) r.skip(ver.late ? 1 : 2);

  let beats = 0;
  for (let i = 0; i < barCount; i++)
    for (const [k, t] of tracks.entries()) {
      const voices: GpBeat[][] = [];
      for (let voice = 0; voice < (v > 4 ? 2 : 1); voice++) {
        const count = r.i32();
        beats += count;
        if (count < 0 || count * 3 > r.left) throw damaged();
        if (beats > MAX_BEATS) throw tooManyNotes();
        const list: GpBeat[] = [];
        for (let b = 0; b < count; b++) list.push(readBeat(r, ver, t.tuning.length));
        voices.push(list);
      }
      t.bars.push(voices);
      // Whether a line of the page ends here. Some programs leave it out after the last bar.
      if (v > 4 && (r.left || i < barCount - 1 || k < tracks.length - 1)) r.skip(1);
    }
  return { version, title, subtitle, artist, tabbedBy, bpm, jumps: signs.slice(5).some((bar) => bar > 0 && bar <= barCount), bars, tracks };
}

/** How far a bar's notes and rests reach, in ticks. */
const reach = (voices: GpBeat[][]) => Math.max(0, ...voices.map((beats) => beats.reduce((at, b) => at + (b.empty ? 0 : b.length), 0)));

/** The file has no beams, as Guitar Pro draws them by itself: short notes in one beat (three eighths in 6/8, 9/8, 12/8) are joined. */
function addBeams(events: ScoreEvent[], [beats, type]: [number, number]) {
  const unit = type === 8 && beats > 3 && beats % 3 === 0 ? 1.5 : 1;
  const beat = (e: ScoreEvent) => Math.floor(e.t / unit + 1e-6);
  const joins = (a: ScoreEvent | undefined, b: ScoreEvent | undefined) => !!a && !!b && [a, b].every((e) => !e.rest && TYPES.indexOf(e.type) > 2) && beat(a) === beat(b);
  events.forEach((e, i) => {
    const [before, after] = [joins(events[i - 1], e), joins(e, events[i + 1])];
    if (before || after) e.beam = !before ? 'begin' : after ? 'continue' : 'end';
  });
}

/** The tab in a Guitar Pro 3, 4 or 5 file. `part`: which of its parts with frets (drums have none); the first by default. */
export function scoreFromGp5(id: string, bytes: Uint8Array, part = 0): Score {
  const song = readGp5(bytes);
  const parts = song.tracks.filter((t) => !t.drums && t.bars.some((voices) => voices.some((beats) => beats.some((b) => b.notes.length))));
  if (!parts.length) throw new Error(song.tracks.some((t) => t.drums) ? NO_FRETS : NO_NOTES);
  const index = parts[part] ? part : 0;
  const track = parts[index];

  // What each voice last played on each string: a tied note names no fret of its own.
  const held: Map<number, number>[] = [new Map(), new Map()];
  let bpm = song.bpm >= 20 && song.bpm <= 400 ? song.bpm : 90;
  /** Every bar as it is written, its times from its own start. */
  const written = song.bars.map((bar, i) => {
    const full = (bar.signature[0] * 4 * Q) / bar.signature[1];
    // All parts share the bar. One with more in it than its time signature is that long; one with less is not cut, not even the first:
    // nothing in these versions says that it is a pickup, and the later ones, which say it, don't of such a bar.
    const most = Math.max(...song.tracks.map((t) => reach(t.bars[i])));
    if (most > MAX_BAR * Q) throw damaged();
    const length = Math.max(most, full);

    // By their moment: of two at one the later counts.
    const changes = new Map<number, number>([[0, bpm]]);
    for (const t of song.tracks)
      for (const beats of t.bars[i]) {
        let at = 0;
        for (const b of beats) {
          if (b.bpm && b.bpm >= 20 && b.bpm <= 400) changes.set(at, b.bpm);
          if (!b.empty) at += b.length;
        }
      }
    const tempos = [...changes].sort((a, b) => a[0] - b[0]).filter((c, k, all) => k === 0 || c[1] !== all[k - 1][1]);
    bpm = tempos[tempos.length - 1][1];

    const byTime = new Map<number, ScoreEvent>();
    track.bars[i].forEach((beats, voice) => {
      let at = 0;
      for (const b of beats) {
        if (b.empty) continue;
        const said = { dur: b.length / Q, type: b.type, dots: b.dots };
        let ev = byTime.get(at);
        if (!ev) byTime.set(at, (ev = { t: at / Q, ...said, notes: [], rest: true }));
        for (const n of b.notes) {
          const before = held[voice].get(n.string) ?? held[1 - voice].get(n.string);
          // One that has nothing to hold is played, if the file gives it a fret.
          const note = !n.tied ? n : before !== undefined ? { ...n, fret: before } : { ...n, tied: false };
          if (note.fret < 0 || note.fret > MAX_FRET) continue;
          held[voice].set(note.string, note.fret);
          if (ev.notes.some((x) => x.string === note.string)) continue;
          // A sounding note wins over a rest in the other voice at the same time.
          if (ev.rest) Object.assign(ev, said, { rest: false });
          ev.notes.push(note);
        }
        at += b.length;
      }
    });
    const events = [...byTime.entries()].sort((a, b) => a[0] - b[0]).map(([, e]) => e);
    if (!events.length) events.push({ t: 0, dur: length / Q, notes: [], rest: true, type: 'whole', dots: 0 });
    addBeams(events, bar.signature);
    return { events, beats: length / Q, tempos };
  });

  const order = playedBars(song.bars.map((b) => ({ start: b.repeatStart, end: b.plays, endings: b.endings })), MAX_BARS);
  if (!order) throw tooManyBars();
  const measures: ScoreMeasure[] = [];
  const tempoMap: { beat: number; bpm: number }[] = [];
  const sections: { measure: number; label: string }[] = [];
  const last = new Map<number, number>();
  let start = 0;
  let count = 0;
  order.forEach((i, k) => {
    const { events, beats, tempos } = written[i];
    count += tempos.length + events.reduce((n, e) => n + 1 + e.notes.length, 0);
    if (count > MAX_NOTES) throw tooManyNotes();
    // Going back in a repeat goes back to the tempo there.
    for (const [at, to] of tempos) if (tempoMap[tempoMap.length - 1]?.bpm !== to) tempoMap.push({ beat: start + at / Q, bpm: to });
    if (song.bars[i].marker) sections.push({ measure: k, label: song.bars[i].marker.slice(0, 40) });
    // After a jump a tie may reach back to a note that wasn't the one before: then it is played.
    const jumped = k > 0 && order[k - 1] !== i - 1;
    const met = new Set<number>();
    const played = events.map((e) => ({
      ...e,
      t: start + e.t,
      notes: e.notes.map((n) => {
        const loose = jumped && n.tied && !met.has(n.string) && last.get(n.string) !== n.fret;
        met.add(n.string);
        last.set(n.string, n.fret);
        return loose ? { ...n, tied: false } : { ...n };
      }),
    }));
    measures.push({ index: k, number: String(k + 1), start, beats, events: played });
    start += beats;
  });

  const [beatsPerBar, beatType] = prevailingSignature(order.map((i) => song.bars[i].signature));
  const names = parts.map((t, i) => t.name || `Part ${i + 1}`);
  return {
    id,
    title: song.title || 'Untitled',
    artist: song.artist,
    subtitle: song.subtitle,
    arranger: song.tabbedBy,
    bpm: tempoMap[0].bpm,
    beatsPerBar,
    beatType,
    tuning: track.tuning,
    measures,
    totalBeats: start,
    melody: 'instrument',
    instrument: names[index],
    ...(track.capo ? { capo: track.capo } : {}),
    ...(tempoMap.length > 1 ? { tempoMap } : {}),
    ...(sections.length ? { sections } : {}),
    ...(song.jumps ? { jumps: true } : {}),
    tracks: names.map((name, i) => ({ index: i, name, vocal: false })),
    part: index,
  };
}
