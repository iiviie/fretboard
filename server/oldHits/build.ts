/**
 * A song of the McGill Billboard set as Fretboard keeps it (src/lib/oldHits.ts): its annotation (./annotation.ts) with the time of each line shared among its
 * bars, names a guitarist reads (./chordNames.ts), a capo by the rule songs by ear have (scripts/ear/mend.py, capo), and its key. Fixed rules, no song by name.
 */
import { detectKey, keyName, mod12, normalizeSymbol, noteToPc, OPEN_FRIENDLY, parseChord, parseKey, pcName, prefersFlats, transposeChord, transposeKey, type Key } from '../../src/lib/music';
import type { OldHit } from '../../src/lib/oldHits';
import { voicingsFor } from '../../src/lib/voicings';
import type { Annotation, Bar, Phrase } from './annotation';
import { namesFor, readHarte } from './chordNames';

/** A capo is worth it for so much more of the song in open shapes; what each fret costs. (mend.py's.) */
const WORTH = 0.2;
const HIGH = 0.02;
/** Phrases on either side whose tempo a phrase is held against. */
const NEAR = 4;

export interface Timed {
  t: number;
  end: number;
  bars: { long: number; chords: string[] }[];
}
/** What had to be done to a song's times, for the counts. */
export interface Oddities {
  /** A single chord (or none) held for another length than its bars: counted on in the song's own. */
  held: number;
  /** The end: cut off while the song fades, or rung out. */
  cut: number;
  rung: number;
  pauses: number;
  /** Lines in between that go more than a fourth slower or faster than those around them: left as they were written. */
  uneven: number;
}

const sum = (xs: number[]) => xs.reduce((a, b) => a + b, 0);
const median = (xs: number[]) => [...xs].sort((a, b) => a - b)[Math.floor(xs.length / 2)];
const same = (bars: Bar[]) => bars.every((b) => b.chords.every((c) => c === bars[0].chords[0]));

/**
 * Each line's seconds are shared among its bars. Nearly always that gives the tempo of the lines around it (98 of 100 within 3%); the rest are told apart
 * by that: a pause takes what its line's bars leave, a chord held alone is counted on, the last line stops where the song fades or rings on.
 */
export function timesOf(a: Annotation): { lines: (Timed & { from: Phrase })[]; bpm: number; odd: Oddities } {
  const odd: Oddities = { held: 0, cut: 0, rung: 0, pauses: 0, uneven: 0 };
  const beatsIn = (p: Phrase) => sum(p.bars.map((b) => b.beats ?? 0));
  const played = a.phrases.filter((p) => p.bars.length && p.end > p.t);
  const plain = (p: Phrase, i: number) => !p.bars.some((b) => b.beats === null) && !!played[i + 1] && played[i + 1].t === p.end;
  const pace = played.map((p, i) => (plain(p, i) ? (p.end - p.t) / beatsIn(p) : null));
  const whole = pace.filter((x): x is number => x !== null);
  const around = (i: number): number | null => {
    const near = pace.slice(Math.max(0, i - NEAR), i + NEAR + 1).filter((x, k): x is number => x !== null && k !== Math.min(i, NEAR));
    return near.length > 1 ? median(near) : whole.length > 1 ? median(whole) : null;
  };
  const lines = played.map((p, i) => {
    const length = p.end - p.t;
    const known = beatsIn(p);
    const beat = around(i) ?? length / (known || a.beats);
    if (a.barred) return { t: p.t, end: p.end, bars: p.bars.map((b) => ({ long: b.beats!, chords: b.chords })), from: p };
    const pauses = p.bars.filter((b) => b.beats === null).length;
    const ends = played[i + 1]?.t !== p.end;
    const rate = length / ((known || a.beats) * beat);
    const out = (bars: { long: number; chords: string[] }[], end = p.end) => ({ t: p.t, end, bars, from: p });
    if (pauses) {
      odd.pauses += pauses;
      const left = (length / beat - known) / pauses;
      // (Less than half a beat left: a breath, counted as one.)
      return out(p.bars.map((b) => ({ long: b.beats ?? (left < 0.5 ? 1 : Math.max(1, Math.round(left * 4) / 4)), chords: b.chords })));
    }
    const bars = p.bars.map((b) => ({ long: b.beats!, chords: b.chords }));
    if (same(p.bars) && (rate > 1.5 || rate < 0.67)) {
      odd.held++;
      const n = Math.round(length / (beat * a.beats));
      const chords = [p.bars[0].chords[0]];
      return out(n ? Array.from({ length: n }, () => ({ long: a.beats, chords })) : [{ long: Math.max(1, Math.round(length / beat)), chords }]);
    }
    if (ends && rate < 0.85) {
      // Faded out before the line was over: the bars that are still heard.
      odd.cut++;
      let n = 0;
      let long = 0;
      while (n < bars.length && long + bars[n].long / 2 < length / beat) long += bars[n++].long;
      return out(bars.slice(0, Math.max(1, n)));
    }
    if (ends && rate > 1.25) {
      odd.rung++;
      return out(bars, p.t + known * beat);
    }
    if (rate > 1.25 || rate < 0.8) odd.uneven++;
    return out(bars);
  });
  // (Of beats, not of lines: each weighs as long as it lasts.)
  const beats = lines.flatMap((l) => Array.from({ length: Math.round(sum(l.bars.map((b) => b.long))) }, () => (l.end - l.t) / sum(l.bars.map((b) => b.long))));
  return { lines, bpm: 60 / median(beats), odd };
}

/** The key: the home note they wrote down, minor where its own chord mostly is. */
function keyOf(a: Annotation, time: Map<string, number>): Key | null {
  const tonic = a.tonics.length ? parseKey(a.tonics[0][0])?.tonic : undefined;
  const all = [...time].filter(([c]) => c !== 'N' && c !== '*').map(([c, t]) => ({ w: readHarte(c), t }));
  if (tonic === undefined) return detectKey(all.flatMap(({ w }) => namesFor(w, (p) => pcName(p)).slice(-2, -1)));
  const on = (third: number, root = tonic) => sum(all.filter(({ w }) => w.root === root && w.tones.has(third) && !(third === 3 && w.tones.has(4))).map((x) => x.t));
  const [minor, major] = [on(3), on(4)];
  // (Hardly its own chord with a third: the fourth's or the fifth's.)
  return { tonic, minor: minor + major > 0 ? minor > major : on(3, mod12(tonic + 5)) > on(4, mod12(tonic + 5)) };
}

const LETTERS = 'CDEFGAB';
/** The notes that have a name of their own on a guitar: no B#, no Cb. */
const USUAL = /^([A-G]|[CDFGA]#|[DEGAB]b)$/;
/** The steps of the scale a bass note is above its root, by how far it is. */
const STEP = [0, 1, 1, 2, 2, 3, 4, 4, 5, 5, 6, 6];
/**
 * A root and the bass under it, spelt as guitarists do: by the key, but for the chords borrowed from its minor (Bb in D, Eb in C), which have flats in every key;
 * and a bass by what it is of its chord (the third of D is F#, that of Cm is Eb).
 */
export function spelling(key: Key | null): (root: number, bass?: number, quality?: string) => string {
  const own = prefersFlats(key);
  const borrowed = (pc: number) => key !== null && (key.minor ? [1, 6] : [1, 3, 8, 10]).includes(mod12(pc - key.tonic));
  return (root, bass, quality = '') => {
    // (A diminished one leads up to the chord after it: C#dim goes to Dm.)
    const name = pcName(root, own || (borrowed(root) && !/^(dim|m7b5)/.test(quality)));
    if (bass === undefined) return name;
    const up = mod12(bass - root);
    const letter = LETTERS[(LETTERS.indexOf(name[0]) + STEP[up]) % 7];
    const spelt = [letter, `${letter}#`, `${letter}b`].find((n) => USUAL.test(n) && noteToPc(n) === bass);
    return `${name}/${spelt ?? pcName(bass, own)}`;
  };
}
/** A name in other letters, the same chord. */
const respelt = (name: string, spell: ReturnType<typeof spelling>): string => {
  const c = parseChord(name)!;
  const [root, bass] = spell(c.root, c.bass ?? undefined, c.quality).split('/');
  return root + c.quality + (bass ? `/${bass}` : '');
};

export function buildHit(a: Annotation, of: { title: string; artist: string; year: number | null; from?: OldHit['from'] }): { hit: OldHit; odd: Oddities; renamed: Map<string, { to: string; seconds: number; less: boolean }> } {
  const { lines, bpm, odd } = timesOf(a);
  if (!lines.length) throw new Error('nothing is played in it');
  const time = new Map<string, number>();
  for (const l of lines) {
    const beat = (l.end - l.t) / sum(l.bars.map((b) => b.long));
    for (const b of l.bars) for (const c of b.chords) time.set(c, (time.get(c) ?? 0) + (b.long * beat) / b.chords.length);
  }
  const key = keyOf(a, time);
  const spell = spelling(key);
  const harte = [...time].filter(([c]) => c !== 'N' && c !== '*');
  const names = new Map(harte.map(([c]) => [c, namesFor(readHarte(c), (p) => pcName(p)).map((n) => respelt(n, spell))]));

  // The capo: of 0 to 7, the one that leaves most of the song's time in open shapes, if that is plainly more than without one.
  const total = sum(harte.map(([, t]) => t)) || 1;
  const easy = Array.from({ length: 8 }, (_, at) => sum(harte.filter(([c]) => parseChord(names.get(c)![0])!.quality === '5' || OPEN_FRIENDLY.has(normalizeSymbol(transposeChord(names.get(c)![0], -at, false)))).map(([, t]) => t)) / total);
  let fret = easy.reduce((best, e, at) => (e - HIGH * at > easy[best] - HIGH * best + 1e-9 ? at : best), 0);
  if (easy[fret] - easy[0] < WORTH || 1 - easy[fret] > 0.5 * (1 - easy[0])) fret = 0;

  const low = spelling(key && transposeKey(key, -fret));
  const shapeOf = (name: string) => (fret ? respelt(transposeChord(name, -fret, false), low) : name);
  const draws = (name: string) => voicingsFor(name).length > 0 && voicingsFor(shapeOf(name)).length > 0;
  const renamed: ReturnType<typeof buildHit>['renamed'] = new Map();
  const to = new Map<string, string>([['N', 'N'], ['*', 'N']]);
  for (const [c, t] of harte) {
    const name = names.get(c)!.find(draws);
    if (!name) throw new Error(`no shape for ${c}`);
    to.set(c, name);
    const [w, got] = [readHarte(c), parseChord(name)!];
    const sounds = new Set([...got.intervals, mod12((got.bass ?? got.root) - got.root)]);
    const less = [...w.tones, mod12(w.bass - w.root)].some((x) => !sounds.has(x)) || got.intervals.some((x) => !w.tones.has(x));
    renamed.set(c, { to: name, seconds: t, less });
  }

  /** A bar as the file has it: "Am7", or a name a beat, "." where the one before goes on. */
  const written = ({ long, chords }: Timed['bars'][number]): string => {
    const count = Math.max(1, Math.round(long));
    const own = chords.map((c) => to.get(c)!);
    const one = own.every((c) => c === own[0]);
    const each = one ? [own[0]] : Array.from({ length: count }, (_, i) => own[Math.min(own.length - 1, Math.floor((i * own.length) / count + 1e-9))]);
    return (long === a.beats ? '' : `(${Math.round(long * 100) / 100})`) + each.map((c, i) => (i && c === each[i - 1] ? '.' : c)).join(' ');
  };
  const ms = (t: number) => Math.round(t * 1000) / 1000;
  let kind = 'A';
  const shown = [...new Set([...to.values()])].filter((c) => c !== 'N');
  return {
    hit: {
      v: 1,
      ...of,
      seconds: ms(a.seconds),
      key: key && keyName(key),
      metre: a.metre,
      beats: a.beats,
      bpm: Math.round(bpm * 10) / 10,
      capo: fret ? { fret, shapes: Object.fromEntries(shown.map((c) => [c, shapeOf(c)])) } : null,
      lines: lines.map((l, i) => {
        const p = l.from;
        if (p.kind && p.kind !== 'Z') kind = p.kind;
        const begins = i === 0 || p.kind || p.name;
        return [ms(l.t), ms(l.end), l.bars.map(written).join('|'), ...(begins ? [kind, ...(p.name ? [p.name] : [])] : [])] as OldHit['lines'][number];
      }),
      words: null,
    },
    odd,
    renamed,
  };
}
