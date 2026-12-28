/**
 * A tab read from a video (docs/video-tabs.md, "The result"): what the page draws and saves. The
 * pure part: the server's answer read with care, notes gathered into chords, where everything goes
 * on the tape, and the tab as text, JSON and MIDI. Times are seconds in the video, never bars.
 */
import { pcName } from './music';
import { saidWords, stringsOf, type Said } from './strung';

export type How = 'pick' | 'hammer' | 'pull' | 'slide' | 'bend' | 'tap';
const HOWS: readonly How[] = ['pick', 'hammer', 'pull', 'slide', 'bend', 'tap'];

export interface VideoNote {
  /** Seconds in the video: struck, and gone quiet. */
  t: number;
  off: number;
  /** 0 = the lowest string, as in ScoreNote. */
  string: number;
  fret: number;
  midi: number;
  how: How;
  /** A bend's highest pitch (MIDI). */
  peak?: number;
  /** The pitch swings up and down while it sounds, however it began. Never false: a small one isn't found. */
  vibrato?: true;
  /** How sure the reader is of it, 0..1. */
  conf?: number;
  /** Which guitar (index in `guitars`). */
  g: number;
}

/** How far the strings and frets can be trusted. */
export type Trust = 'sure' | 'partly' | 'unsure' | 'sound';

export interface VideoTab {
  version: number;
  seconds: number;
  /** MIDI, low string first. */
  tuning: number[];
  tuningName: string;
  /** Where a capo sits, when whoever sent it said so or a tab in the picture shows it; the frets are counted from the nut all the same. */
  capo?: number;
  frets: Trust;
  fretsWords: string;
  /** How good the reader expects its notes to be, 0..1; null when it doesn't say. */
  expect: number | null;
  bpm: number | null;
  /** Seconds of the beats, when they were found. */
  beats: number[];
  guitars: string[];
  notes: VideoNote[];
}

const STANDARD = [40, 45, 50, 55, 59, 64];
const num = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);

function readNote(v: unknown, strings: number, guitars: number): VideoNote | null {
  const n = (v ?? {}) as Partial<VideoNote>;
  if (!num(n.t) || n.t < 0 || !num(n.string) || !num(n.fret) || !num(n.midi)) return null;
  if (n.string < 0 || n.string >= strings || n.fret < 0) return null;
  return {
    t: n.t,
    off: num(n.off) && n.off > n.t ? n.off : n.t + 0.12,
    string: n.string,
    fret: n.fret,
    midi: n.midi,
    how: HOWS.includes(n.how as How) ? (n.how as How) : 'pick',
    ...(num(n.peak) ? { peak: n.peak } : {}),
    ...(n.vibrato === true ? { vibrato: true as const } : {}),
    ...(num(n.conf) ? { conf: n.conf } : {}),
    g: num(n.g) && n.g >= 0 && n.g < guitars ? n.g : 0,
  };
}

/** The server's `tab`, with anything missing filled in and any note that can't be drawn left out. */
export function readTab(body: unknown): VideoTab | null {
  const b = (body ?? {}) as Partial<VideoTab>;
  if (!Array.isArray(b.notes)) return null;
  const tuning = Array.isArray(b.tuning) && b.tuning.length >= 4 && b.tuning.every(num) ? b.tuning : STANDARD;
  const guitars = Array.isArray(b.guitars) && b.guitars.length ? b.guitars.map(String) : [''];
  const notes = b.notes
    .map((n) => readNote(n, tuning.length, guitars.length))
    .filter((n): n is VideoNote => !!n)
    .sort((x, y) => x.t - y.t);
  const end = notes.reduce((m, n) => Math.max(m, n.off), 0);
  return {
    version: num(b.version) ? b.version : 1,
    seconds: num(b.seconds) && b.seconds > 0 ? b.seconds : end,
    tuning,
    tuningName: typeof b.tuningName === 'string' && b.tuningName ? b.tuningName : 'standard',
    ...(num(b.capo) && b.capo > 0 ? { capo: b.capo } : {}),
    frets: (['sure', 'partly', 'unsure', 'sound'] as const).find((f) => f === b.frets) ?? 'unsure',
    fretsWords: typeof b.fretsWords === 'string' ? b.fretsWords : '',
    expect: num(b.expect) && b.expect > 0 && b.expect <= 1 ? b.expect : null,
    bpm: num(b.bpm) && b.bpm > 0 ? b.bpm : null,
    beats: Array.isArray(b.beats) ? b.beats.filter(num) : [],
    guitars,
    notes,
  };
}

const ends = (s: string) => s.trim().replace(/\.$/, '');

/** The quiet line over the tab: it's a draft, how many notes to expect right, and how sure the frets are. */
export function trustWords(tab: Pick<VideoTab, 'expect' | 'fretsWords' | 'frets'>): string {
  const plain: Record<Trust, string> = {
    sure: 'the frets were read from the picture',
    partly: 'most frets were read from the picture, some are a guess',
    unsure: 'the hand may be a few frets off',
    sound: 'the neck couldn’t be read: the frets are a guess from the sound',
  };
  return [...draftWords(tab), ends(tab.fretsWords) || plain[tab.frets]].join(' · ');
}

function draftWords(tab: Pick<VideoTab, 'expect'>): string[] {
  // Rounded down: a draft promises no more than it can keep.
  const tens = tab.expect === null ? null : Math.min(9, Math.floor(tab.expect * 10 + 1e-9));
  return ['a draft', ...(tens ? [`about ${tens} notes in 10 right`] : [])];
}

/**
 * The reader's doubt about the tuning, in its own words: the sentences of `fretsWords` that speak of
 * it (docs/video-tabs.md, "The result"). With the wrong tuning every fret is wrong, so it is said
 * before the rest (`trust`). Null: it has none.
 */
export function tuningDoubt(tab: Pick<VideoTab, 'expect' | 'fretsWords'>): { doubt: string; trust: string } | null {
  const sentences = tab.fretsWords.match(/\S.*?(?:[.!?](?=\s|$)|$)/g) ?? [];
  // A tab printed in the picture shows its capo: that is read, not doubted.
  const about = (s: string) => /\b(tuned|tuning|capo)\b/i.test(s) && !/^It is written for a capo\b/.test(s);
  if (!sentences.some(about)) return null;
  return { doubt: ends(sentences.filter(about).join(' ')), trust: [...draftWords(tab), ends(sentences.filter((s) => !about(s)).join(' '))].filter(Boolean).join(' · ') };
}

/** What was said of the strings, when the tab doesn't go by it: a reader from before it could be told. Null: it does, or nobody said. */
export function notHeeded(said: Said, tab: Pick<VideoTab, 'tuning' | 'capo'>): string | null {
  const tuned = !said.tuning || stringsOf(said.tuning).join() === tab.tuning.join();
  return tuned && (said.capo ?? tab.capo ?? 0) === (tab.capo ?? 0) ? null : `you said ${saidWords(said)}, but it was read without knowing that`;
}

/** A tuning's name, or its strings when it has none ("otherwise" is what the reader calls such a one). */
const tuningCalled = (tab: Pick<VideoTab, 'tuning' | 'tuningName'>) => (['standard', 'otherwise'].includes(tab.tuningName) ? stringNames(tab.tuning).join(' ') : tab.tuningName);

/** The tuning when it isn't the usual one, and a capo: whoever plays along has to know. Null: neither. */
export function tuningWords(tab: Pick<VideoTab, 'tuning' | 'tuningName' | 'capo'>): string | null {
  const usual = tab.tuning.length === STANDARD.length && tab.tuning.every((m, i) => m === STANDARD[i]);
  const words = saidWords({ tuning: usual ? undefined : tuningCalled(tab), capo: tab.capo });
  return usual ? words || null : `tuning: ${words}`;
}

/** The strings' names, low to high, the highest in lower case ("E A D G B e"), as elsewhere in the app. */
export const stringNames = (tuning: readonly number[]) => tuning.map((m, i) => (i === tuning.length - 1 ? pcName(m, true).toLowerCase() : pcName(m, true)));

/* ---------------- chords ---------------- */

/** Notes struck together: a strum's strings follow each other by a few hundredths of a second. */
export interface Strike {
  t: number;
  notes: VideoNote[];
}

const TOGETHER = 0.05;

/** Notes gathered into strikes: within 0.05 s of the first, each on a string of its own. */
export function strikes(notes: readonly VideoNote[]): Strike[] {
  const out: Strike[] = [];
  for (const n of notes) {
    const last = out[out.length - 1];
    if (last && n.t - last.t < TOGETHER && !last.notes.some((m) => m.string === n.string)) last.notes.push(n);
    else out.push({ t: n.t, notes: [n] });
  }
  return out;
}

/** The last strike at or before `t` (−1 before the first). A hair early counts, so a jump to a strike lands on it. */
export function strikeAt(list: readonly { t: number }[], t: number): number {
  let lo = 0;
  let hi = list.length;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (list[mid].t <= t + 0.005) lo = mid + 1;
    else hi = mid;
  }
  return lo - 1;
}

/** A bend's size in words: ½, full, 1½, 2. */
export function bendWord(n: Pick<VideoNote, 'midi' | 'peak'>): string {
  const semis = Math.round((n.peak ?? n.midi) - n.midi);
  if (semis <= 0) return '';
  if (semis === 1) return '½';
  if (semis === 2) return 'full';
  return `${semis >> 1}${semis % 2 ? '½' : ''}`;
}

/* ---------------- the tape ---------------- */

/** The size of a fret number, px; the width of one character of it, and the air kept between two on one string. */
export const FRET_PX = 15;
const CHAR = FRET_PX * 0.6;
const AIR = 5;
export const fretWidth = (n: Pick<VideoNote, 'fret'>) => String(n.fret).length * CHAR;

const percentile = (values: readonly number[], p: number) => {
  const v = [...values].sort((a, b) => a - b);
  const at = (v.length - 1) * p;
  const lo = Math.floor(at);
  return v[lo] + (v[Math.min(v.length - 1, lo + 1)] - v[lo]) * (at - lo);
};

/**
 * Pixels a second: enough that all but the very fastest notes stand clear of each other, and not
 * so much that hardly a second is seen ahead.
 */
export function paceOf(list: readonly Strike[], most: number, least = 90): number {
  const need: number[] = [];
  for (let i = 1; i < list.length; i++) {
    const [a, b] = [list[i - 1], list[i]];
    const same = b.notes.some((n) => a.notes.some((m) => m.string === n.string));
    const w = Math.max(...a.notes.map(fretWidth)) / 2 + Math.max(...b.notes.map(fretWidth)) / 2 + AIR;
    need.push((same ? w : w * 0.7) / Math.max(0.05, b.t - a.t));
  }
  return need.length ? Math.round(Math.min(most, Math.max(least, percentile(need, 0.9)))) : least;
}

/** How a note is reached from the one before it on its string: hammered, pulled off, or slid to. */
export interface Link {
  how: 'hammer' | 'pull' | 'slide';
  string: number;
  /** Where it starts (null: no note near enough before it, only the mark is drawn) and ends, in seconds. */
  from: number | null;
  to: number;
  /** Widths of the two numbers, px. */
  w0: number;
  w1: number;
  /** The slide goes up the neck. */
  up: boolean;
}

/** A link longer than this isn't drawn as one line: the note before has long rung out. */
const LINK_MAX = 1.2;

export function links(list: readonly Strike[]): Link[] {
  const last = new Map<number, { t: number; n: VideoNote }>();
  const out: Link[] = [];
  for (const s of list)
    for (const n of s.notes) {
      const p = last.get(n.string);
      last.set(n.string, { t: s.t, n });
      if (n.how !== 'hammer' && n.how !== 'pull' && n.how !== 'slide') continue;
      const near = p && s.t - p.t <= LINK_MAX ? p : null;
      out.push({ how: n.how, string: n.string, from: near ? near.t : null, to: s.t, w0: near ? fretWidth(near.n) : 0, w1: fretWidth(n), up: near ? n.fret >= near.n.fret : true });
    }
  return out;
}

/* ---------------- as text ---------------- */

const mmss = (s: number) => `${Math.floor(s / 60)}:${(s % 60).toFixed(1).padStart(4, '0')}`;

/** Every note as it's written: 7, h7, p5, /9, \5, 7b9, t12, and with vibrato 7~, 7b9~. */
function signs(list: readonly Strike[]): Map<VideoNote, string> {
  const before = new Map<number, number>();
  const out = new Map<VideoNote, string>();
  for (const s of list)
    for (const n of s.notes) {
      const down = n.fret < (before.get(n.string) ?? -1);
      before.set(n.string, n.fret);
      const mark = { hammer: 'h', pull: 'p', slide: down ? '\\' : '/', tap: 't', pick: '', bend: '' }[n.how];
      const semis = Math.round((n.peak ?? n.midi) - n.midi);
      out.set(n, `${mark}${n.fret}${n.how === 'bend' ? `b${semis > 0 ? n.fret + semis : ''}` : ''}${n.vibrato ? '~' : ''}`);
    }
  return out;
}

/**
 * One guitar as plain tab, six lines to a system, spaced by time: as many columns a second as the
 * notes need (14 to 32), more only where they crowd. A chord stands in one column, and every system
 * says when it starts.
 */
function guitarText(notes: readonly VideoNote[], tuning: readonly number[], width: number): string {
  const list = strikes(notes);
  if (!list.length) return '(no notes)';
  const sign = signs(list);
  const size = (s: Strike) => Math.max(...s.notes.map((n) => sign.get(n)!.length));
  const need = list.slice(1).map((s, i) => (size(list[i]) + 1) / Math.max(0.05, s.t - list[i].t));
  const per = need.length ? Math.min(32, Math.max(14, percentile(need, 0.85))) : 14;
  const names = stringNames(tuning);
  const pad = Math.max(...names.map((n) => n.length));
  const out: string[] = [];
  for (let i = 0; i < list.length; ) {
    const t0 = list[i].t;
    const rows = names.map(() => Array<string>(width).fill('-'));
    for (let last = -2; i < list.length; i++) {
      const w = size(list[i]);
      const c = Math.max(Math.round((list[i].t - t0) * per), last + 2);
      if (c + w > width) break;
      for (const n of list[i].notes) [...sign.get(n)!].forEach((ch, k) => (rows[n.string][c + k] = ch));
      last = c + w - 1;
    }
    out.push([mmss(t0), ...rows.map((r, s) => `${names[s].padEnd(pad)}|${r.join('')}`).reverse()].join('\n'));
  }
  return out.join('\n\n');
}

/** The tab as a text file. */
export function tabText(tab: VideoTab, title: string, width = 88): string {
  const names = stringNames(tab.tuning).join(' ');
  const tuning = tab.tuningName === 'otherwise' ? names : `${tab.tuningName} (${names})`;
  const head = [title, `tuning: ${tuning}${tab.capo ? ` · capo ${tab.capo}, frets counted from the nut` : ''} · ${mmss(tab.seconds)}`, trustWords(tab)];
  const parts = tab.guitars.map((name, g) => {
    const text = guitarText(tab.notes.filter((n) => n.g === g), tab.tuning, width);
    return tab.guitars.length > 1 ? `${name || `guitar ${g + 1}`}\n\n${text}` : text;
  });
  const key = 'h hammer-on   p pull-off   / \\ slide   7b9 bend up to the 9th fret’s note   t tap   ~ vibrato\ntimes are minutes:seconds in the video';
  return `${[head.join('\n'), ...parts, key].join('\n\n')}\n`;
}

/** The tab as data: the server's own shape, with the video's name. */
export const tabJson = (tab: VideoTab, title: string) => `${JSON.stringify({ name: title, ...tab }, null, 1)}\n`;

/* ---------------- as MIDI ---------------- */

const TICKS = 480;
const BEND_RANGE = 12;

const varLen = (v: number): number[] => {
  const out = [v & 127];
  for (let r = v >> 7; r > 0; r >>= 7) out.unshift((r & 127) | 128);
  return out;
};
const bytesOf = (s: string) => [...new TextEncoder().encode(s)];
const u16 = (v: number) => [(v >> 8) & 255, v & 255];
const u32 = (v: number) => [...u16(v >>> 16), ...u16(v & 0xffff)];
const chunk = (tag: string, body: number[]) => [...bytesOf(tag), ...u32(body.length), ...body];
const text = (kind: number, s: string) => [255, kind, ...varLen(bytesOf(s).length), ...bytesOf(s)];

interface MidiEvent {
  tick: number;
  /** At one tick: notes end, then the wheel, then notes start. */
  order: number;
  data: number[];
}

const track = (events: MidiEvent[]) => {
  events.sort((a, b) => a.tick - b.tick || a.order - b.order);
  const body: number[] = [];
  let at = 0;
  for (const e of events) {
    body.push(...varLen(e.tick - at), ...e.data);
    at = e.tick;
  }
  return chunk('MTrk', [...body, 0, 255, 47, 0]);
};

/** The wheel at `semis` above the note, 14 bits, low seven first. */
const wheel = (ch: number, semis: number) => {
  const v = Math.min(16383, Math.max(0, 8192 + Math.round((semis / BEND_RANGE) * 8192)));
  return [0xe0 | ch, v & 127, v >> 7];
};

/**
 * The tab as a MIDI file: a track for each guitar, a channel for each string (so a bend moves its
 * own string only), every note at its time in the video whatever the tempo written.
 */
export function tabMidi(tab: VideoTab, title: string): Uint8Array {
  const bpm = tab.bpm ?? 120;
  const tick = (s: number) => Math.round((s * bpm * TICKS) / 60);
  const tempo = Math.round(60_000_000 / bpm);
  const strings = tab.tuning.length;
  const tracks = [track([{ tick: 0, order: 0, data: text(3, title) }, { tick: 0, order: 1, data: [255, 81, 3, (tempo >> 16) & 255, ...u16(tempo & 0xffff)] }])];
  tab.guitars.forEach((name, g) => {
    const ev: MidiEvent[] = [{ tick: 0, order: 0, data: text(3, name || 'guitar') }];
    // Channel 10 is the drums'.
    const channel = (s: number) => {
      const c = (g * strings + s) % 15;
      return c >= 9 ? c + 1 : c;
    };
    for (let s = 0; s < strings; s++) {
      const c = channel(s);
      // A steel-string guitar; the wheel reaches an octave.
      ev.push({ tick: 0, order: 1, data: [0xc0 | c, 25] });
      for (const [k, v] of [[101, 0], [100, 0], [6, BEND_RANGE], [38, 0]]) ev.push({ tick: 0, order: 2, data: [0xb0 | c, k, v] });
      const own = tab.notes.filter((n) => n.g === g && n.string === s);
      own.forEach((n, i) => {
        // One string sounds one note: the next one ends this one.
        const on = tick(n.t);
        const off = Math.max(on + 1, tick(Math.min(n.off, own[i + 1]?.t ?? Infinity)));
        ev.push({ tick: on, order: 5, data: [0x90 | c, n.midi, n.how === 'hammer' || n.how === 'pull' ? 72 : 92] });
        ev.push({ tick: off, order: 3, data: [0x80 | c, n.midi, 0] });
        // How far it swings isn't known: the modulation wheel says vibrato and leaves that to the instrument.
        if (n.vibrato) ev.push({ tick: on, order: 4, data: [0xb0 | c, 1, 64] }, { tick: off, order: 3, data: [0xb0 | c, 1, 0] });
        const semis = n.how === 'bend' ? Math.max(0, (n.peak ?? n.midi) - n.midi) : 0;
        if (!semis) return;
        // Up over the first quarter of a second (or half the note), then held till it ends.
        const rise = Math.min(tick(0.25), Math.floor((off - on) / 2));
        for (let k = 1; k <= 8; k++) ev.push({ tick: on + Math.round((rise * k) / 8), order: 6, data: wheel(c, (semis * k) / 8) });
        ev.push({ tick: off, order: 4, data: wheel(c, 0) });
      });
    }
    tracks.push(track(ev));
  });
  return new Uint8Array([...chunk('MThd', [...u16(1), ...u16(tracks.length), ...u16(TICKS)]), ...tracks.flat()]);
}
