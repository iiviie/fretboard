/** Pitch, chord and key utilities. Pitch classes: C=0 … B=11. */

export const SHARPS = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'];
export const FLATS = ['C', 'Db', 'D', 'Eb', 'E', 'F', 'Gb', 'G', 'Ab', 'A', 'Bb', 'B'];

const LETTER: Record<string, number> = { C: 0, D: 2, E: 4, F: 5, G: 7, A: 9, B: 11 };

export function noteToPc(note: string): number | null {
  const m = /^([A-Ga-g])(#|b|♯|♭)?$/.exec(note.trim());
  if (!m) return null;
  let pc = LETTER[m[1].toUpperCase()];
  if (m[2] === '#' || m[2] === '♯') pc += 1;
  if (m[2] === 'b' || m[2] === '♭') pc -= 1;
  return (pc + 12) % 12;
}

export const mod12 = (n: number) => ((n % 12) + 12) % 12;

export function pcName(pc: number, flats = false): string {
  return (flats ? FLATS : SHARPS)[mod12(pc)];
}

export interface Chord {
  root: number;
  /** Everything after the root and before a slash, e.g. "m7", "sus4", "". */
  quality: string;
  bass: number | null;
  /** Intervals above the root, deduplicated, root first. */
  intervals: number[];
  minor: boolean;
}

const CHORD_RE = /^([A-G])(#|b)?([^/\s]*)(?:\/([A-G])(#|b)?)?$/;

/** Parse a chord symbol. Returns null for things that are not chords ("N.C.", "x4"). */
export function parseChord(symbol: string): Chord | null {
  const s = symbol.trim().replace(/♯/g, '#').replace(/♭/g, 'b');
  const m = CHORD_RE.exec(s);
  if (!m) return null;
  const root = noteToPc(m[1] + (m[2] ?? ''))!;
  const quality = m[3] ?? '';
  const bass = m[4] ? noteToPc(m[4] + (m[5] ?? '')) : null;
  const intervals = qualityIntervals(quality);
  if (!intervals) return null;
  return { root, quality, bass, intervals, minor: intervals.includes(3) && !intervals.includes(4) };
}

/** Very forgiving chord-quality reader. Returns null when it really can't tell. */
export function qualityIntervals(q: string): number[] | null {
  let rest = q.replace(/[()]/g, '');
  let third = 4;
  let fifth = 7;
  const add: number[] = [];
  const take = (re: RegExp) => {
    const m = re.exec(rest);
    if (m && m.index === 0) {
      rest = rest.slice(m[0].length);
      return m;
    }
    return null;
  };

  if (take(/^(maj|M|Δ)(?=7|9|11|13)/)) {
    const ext = take(/^(7|9|11|13)/)!;
    add.push(11);
    if (+ext[0] >= 9) add.push(2);
    if (+ext[0] >= 11) add.push(5);
    if (+ext[0] >= 13) add.push(9);
  } else if (take(/^(m(?!aj)|min|-)/)) {
    third = 3;
  } else if (take(/^(dim|°|o)(?!\w)/) || take(/^dim/)) {
    third = 3;
    fifth = 6;
    if (take(/^7/)) add.push(9);
  } else if (take(/^(aug|\+)/)) {
    fifth = 8;
  } else if (take(/^5/)) {
    return [0, 7];
  } else if (take(/^(maj|M)$/)) {
    // plain "Cmaj"
  }

  if (third === 3 && take(/^(maj|M|Δ)7/)) add.push(11);
  const ext = take(/^(13|11|9|7|6)/);
  if (ext) {
    const n = +ext[0];
    if (n === 6) add.push(9);
    else {
      if (!add.includes(11) && !(third === 3 && fifth === 6 && add.includes(9))) add.push(10);
      if (n >= 9) add.push(2);
      if (n >= 11) add.push(5);
      if (n >= 13) add.push(9);
    }
    if (n === 6 && take(/^\/?9/)) add.push(2);
  }

  // Remaining modifiers in any order.
  let guard = 0;
  while (rest.length && guard++ < 10) {
    if (take(/^sus4|^sus(?!2)/)) third = 5;
    else if (take(/^sus2/)) third = 2;
    else if (take(/^(add|\/)?(9|2)/)) add.push(2);
    else if (take(/^(add)?11/)) add.push(5);
    else if (take(/^(add)?13/)) add.push(9);
    else if (take(/^(b5|-5)/)) fifth = 6;
    else if (take(/^(#5|\+5)/)) fifth = 8;
    else if (take(/^(b9|-9)/)) add.push(1);
    else if (take(/^#9/)) add.push(3);
    else if (take(/^#11/)) add.push(6);
    else if (take(/^b13/)) add.push(8);
    else if (take(/^m7b5|^ø7?/)) {
      third = 3;
      fifth = 6;
      add.push(10);
    } else if (take(/^(maj|M)/)) {
      // stray "maj"
    } else if (take(/^7/)) add.push(10);
    else return null;
  }
  const out = [0, third, fifth, ...add];
  return [...new Set(out.map(mod12))];
}

/** Keys whose signatures are conventionally written with flats. */
const FLAT_MAJOR = new Set([5, 10, 3, 8, 1, 6]); // F Bb Eb Ab Db Gb

export function prefersFlats(key: Key | null): boolean {
  if (!key) return false;
  const relMajor = key.minor ? mod12(key.tonic + 3) : key.tonic;
  return FLAT_MAJOR.has(relMajor);
}

export function transposeChord(symbol: string, semitones: number, flats: boolean): string {
  if (!semitones) return symbol;
  const s = symbol.trim();
  const m = CHORD_RE.exec(s.replace(/♯/g, '#').replace(/♭/g, 'b'));
  if (!m) return symbol;
  const root = pcName(noteToPc(m[1] + (m[2] ?? ''))! + semitones, flats);
  const bass = m[4] ? '/' + pcName(noteToPc(m[4] + (m[5] ?? ''))! + semitones, flats) : '';
  return root + (m[3] ?? '') + bass;
}

export interface Key {
  tonic: number;
  minor: boolean;
}

export function parseKey(name: string | undefined | null): Key | null {
  if (!name) return null;
  const m = /^([A-G][#b]?)\s*(m|min|minor)?$/i.exec(name.trim());
  if (!m) return null;
  const tonic = noteToPc(m[1][0].toUpperCase() + m[1].slice(1));
  if (tonic === null) return null;
  return { tonic, minor: !!m[2] };
}

export function keyName(k: Key, flats?: boolean): string {
  return pcName(k.tonic, flats ?? prefersFlats(k)) + (k.minor ? 'm' : '');
}

export function transposeKey(k: Key, semitones: number): Key {
  return { tonic: mod12(k.tonic + semitones), minor: k.minor };
}

const MAJOR_STEPS = [0, 2, 4, 5, 7, 9, 11];
const MINOR_STEPS = [0, 2, 3, 5, 7, 8, 10];

export function scale(k: Key): number[] {
  return (k.minor ? MINOR_STEPS : MAJOR_STEPS).map((s) => mod12(k.tonic + s));
}

/** Diatonic triad qualities, I..vii in major and i..VII in natural minor. */
const MAJOR_QUAL = ['', 'm', 'm', '', '', 'm', 'dim'];
const MINOR_QUAL = ['m', 'dim', '', 'm', 'm', '', ''];

export function diatonicChords(k: Key): string[] {
  const flats = prefersFlats(k);
  const q = k.minor ? MINOR_QUAL : MAJOR_QUAL;
  return scale(k).map((pc, i) => pcName(pc, flats) + q[i]);
}

/**
 * Guess the key from a chord list. Every chord votes for keys whose diatonic set
 * contains it; the first and last chords get extra weight as likely tonics.
 */
export function detectKey(symbols: string[]): Key | null {
  const chords = symbols.map(parseChord).filter((c): c is Chord => !!c);
  if (!chords.length) return null;
  let best: { k: Key; score: number } | null = null;
  for (let tonic = 0; tonic < 12; tonic++) {
    for (const minor of [false, true]) {
      const k = { tonic, minor };
      const sc = scale(k);
      const quals = minor ? MINOR_QUAL : MAJOR_QUAL;
      let score = 0;
      chords.forEach((c, i) => {
        const deg = sc.indexOf(c.root);
        const weight = i === 0 || i === chords.length - 1 ? 2 : 1;
        if (deg === -1) {
          score -= 1;
          return;
        }
        const wantMinor = quals[deg] === 'm';
        const isDim = quals[deg] === 'dim';
        if (c.minor === wantMinor || (isDim && c.minor)) score += weight;
        else if (minor && deg === 4 && !c.minor) score += weight * 0.8; // harmonic-minor V
        else score -= 0.5;
        if (deg === 0 && c.minor === minor) score += weight * 0.75;
      });
      if (!best || score > best.score) best = { k, score };
    }
  }
  return best?.k ?? null;
}

/** Same key signature: G and Em, or two spellings of one key. */
function sameSignature(a: Key, b: Key): boolean {
  const major = (k: Key) => (k.minor ? mod12(k.tonic + 3) : k.tonic);
  return major(a) === major(b);
}

/**
 * A sheet's key in the shapes it is written in (what Song.key holds; the capo adds on top).
 * UG's `tonality` usually names the SOUNDING key ("Bm" for Am shapes with capo 2), but some
 * uploaders give the shapes' key instead ("G" for G shapes with capo 4). With a capo, the
 * tonality is read whichever way agrees with the key the chords themselves suggest (`detected`,
 * in shape terms; a relative major/minor counts as agreeing, and the tonality's own mode is
 * kept). When neither reading agrees, the chords' key is used and marked as a guess. Without a
 * capo both readings are the same and the tonality is trusted over the guess.
 */
export function sheetKey(tonality: string | null | undefined, capo: number, detected: Key | null): { key: Key | null; fromSource: boolean } {
  const named = parseKey(tonality);
  if (!named) return { key: detected, fromSource: false };
  if (!capo) return { key: named, fromSource: true };
  const asSounding = transposeKey(named, -capo);
  if (!detected || sameSignature(asSounding, detected)) return { key: asSounding, fromSource: true };
  if (sameSignature(named, detected)) return { key: named, fromSource: true };
  return { key: detected, fromSource: false };
}

const ROMAN = ['I', 'II', 'III', 'IV', 'V', 'VI', 'VII'];

/** Roman numeral for a chord in a key, e.g. "vi", "IV", "♭VII", "V7". */
export function romanNumeral(symbol: string, k: Key): string {
  const c = parseChord(symbol);
  if (!c) return '?';
  const rel = mod12(c.root - k.tonic);
  const steps = k.minor ? MINOR_STEPS : MAJOR_STEPS;
  let deg = steps.indexOf(rel);
  let accidental = '';
  if (deg === -1) {
    deg = steps.indexOf(mod12(rel + 1));
    accidental = '♭';
    if (deg === -1) {
      deg = steps.indexOf(mod12(rel - 1));
      accidental = '♯';
    }
  }
  let r = ROMAN[deg] ?? '?';
  const dim = c.intervals.includes(6) && c.intervals.includes(3);
  if (c.minor || dim) r = r.toLowerCase();
  let suffix = '';
  if (dim) suffix = c.intervals.includes(10) ? 'ø7' : '°';
  else if (c.intervals.includes(8) && !c.intervals.includes(7)) suffix = '+';
  if (c.intervals.includes(11)) suffix += 'maj7';
  else if (c.intervals.includes(10) && !dim) suffix += '7';
  if (c.intervals.includes(5) && !c.intervals.includes(4) && !c.intervals.includes(3)) suffix += 'sus4';
  return accidental + r + suffix;
}

/** Chord shapes a beginner can play without a barre. */
export const OPEN_FRIENDLY = new Set(['C', 'A', 'G', 'E', 'D', 'Am', 'Em', 'Dm', 'A7', 'E7', 'D7', 'G7', 'C7', 'B7', 'Am7', 'Em7', 'Dm7', 'Cmaj7', 'Fmaj7', 'Asus2', 'Asus4', 'Dsus2', 'Dsus4', 'Esus4', 'Cadd9']);

/** Best capo positions: play familiar open shapes and let the capo do the transposing. */
export function capoSuggestions(symbols: string[], sounding: number = 0): { capo: number; shapes: string[]; easy: number }[] {
  const unique = [...new Set(symbols)];
  const out: { capo: number; shapes: string[]; easy: number }[] = [];
  for (let capo = 0; capo <= 7; capo++) {
    const shapes = unique.map((s) => normalizeSymbol(transposeChord(s, sounding - capo, false)));
    const easy = shapes.filter((s) => OPEN_FRIENDLY.has(s)).length / Math.max(1, shapes.length);
    out.push({ capo, shapes, easy });
  }
  return out.sort((a, b) => b.easy - a.easy || a.capo - b.capo);
}

/** Spell a chord with the "guitar-friendly" spelling used by OPEN_FRIENDLY. */
export function normalizeSymbol(s: string): string {
  return s.replace(/^A#/, 'Bb').replace(/^D#/, 'Eb').replace(/^G#/, 'Ab');
}

export type Instrument = 'guitar' | 'ukulele' | 'bass';

/** The instrument a UG type is for ("Ukulele Chords", "Bass Tabs", "Chords", …). */
export function instrumentOf(type: string | undefined): Instrument {
  const t = (type ?? '').toLowerCase();
  return t.includes('ukulele') ? 'ukulele' : t.includes('bass') ? 'bass' : 'guitar';
}

/** MIDI numbers of open strings, in string order (low string first; a ukulele's re-entrant G first). */
export function parseTuning(value: string | undefined, instrument: Instrument = 'guitar'): number[] {
  const STANDARD = { guitar: [40, 45, 50, 55, 59, 64], ukulele: [67, 60, 64, 69], bass: [28, 33, 38, 43] }[instrument];
  if (!value) return STANDARD;
  const names = value.trim().split(/\s+/);
  const pcs = names.map((n) => noteToPc(n.length > 1 ? n[0].toUpperCase() + n.slice(1) : n.toUpperCase()));
  if (pcs.length < 4 || pcs.some((p) => p === null)) return STANDARD;
  // A guitar tuning on a ukulele or bass page is UG's default, not the instrument's.
  if (instrument !== 'guitar' && pcs.length === 6) return STANDARD;
  // A ukulele's strings all sit within the octave from middle C (G C E A: G4 C4 E4 A4, re-entrant).
  if (instrument === 'ukulele') return pcs.map((pc) => 60 + pc!);
  return instrument === 'bass' ? bassStrings(pcs as number[]) : openStrings(pcs as number[]);
}

const GUITAR = [40, 45, 50, 55, 59, 64];
/** The pitch of this name nearest to `target`. */
const nearest = (target: number, pc: number) => target + ((mod12(pc - target) + 6) % 12) - 6;
/** A bass's: the lowest string nearest E1, the rest stacked upward. */
function bassStrings(pcs: number[]): number[] {
  let midi = nearest(28, pcs[0]);
  return pcs.map((pc, i) => {
    if (i) while (mod12(midi) !== pc) midi++;
    return midi;
  });
}

/**
 * Open strings (MIDI, low string first) from their names alone. Six are a guitar's, each nearest its standard
 * pitch; more than six go on down from there, a fourth each. Fewer are a guitar's own when they are some of
 * its strings side by side ("D G B E"), but for the four a bass has; else a ukulele's, a banjo's, or a bass's.
 */
export function openStrings(pcs: number[]): number[] {
  const n = pcs.length;
  const is = (strings: number[]) => strings.length === n && strings.every((m, i) => mod12(m) === pcs[i]);
  for (const known of [[67, 60, 64, 69], [67, 50, 55, 59, 62]]) if (is(known)) return known;
  if (n >= 6) return pcs.slice(0, -6).reduceRight((strings, pc) => [nearest(strings[0] - 5, pc), ...strings], pcs.slice(-6).map((pc, i) => nearest(GUITAR[i], pc)));
  for (let from = 6 - n; from >= (n === 4 ? 1 : 0); from--) if (is(GUITAR.slice(from, from + n))) return GUITAR.slice(from, from + n);
  return n < 4 ? pcs.map((pc, i) => nearest(GUITAR[i], pc)) : bassStrings(pcs);
}

export function midiToFreq(m: number): number {
  return 440 * Math.pow(2, (m - 69) / 12);
}

/** Drop extensions so beginners see plain majors and minors: "Cmaj7" → "C", "F#m7b5" → "F#dim". */
export function simplifyChord(symbol: string): string {
  const c = parseChord(symbol);
  if (!c) return symbol;
  const m = /^([A-G][#b]?)/.exec(symbol.trim())!;
  const dim = c.intervals.includes(3) && c.intervals.includes(6) && !c.intervals.includes(7);
  if (c.intervals.length === 2 && c.intervals[1] === 7) return m[1] + '5';
  return m[1] + (dim ? 'dim' : c.minor ? 'm' : '');
}
