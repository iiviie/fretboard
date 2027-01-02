/**
 * One song of the Rock Corpus (Trevor de Clercq and David Temperley, CC BY 4.0; docs/sources.md, "Old hits"): its harmony in Roman numerals as one of the two
 * wrote it down (.har: rules that stand for bars, "Vr: I | IV V |"), when each bar begins on the record (.tim), and where somebody sings (.mel: only whether and when, never what).
 * Made into what the McGill annotations are read as (./annotation.ts), so ./build.ts makes a song of both.
 */
import { mod12, noteToPc, pcName } from '../../src/lib/music';
import { beatsOf, type Annotation, type Phrase } from './annotation';

/** What the parts are called, by how their names begin. Theirs are short: Vr, Ch, Fadeout; "A" and "BP" say nothing. */
const PARTS: [RegExp, string][] = [
  [/sol|^So(P|\d|$)/i, 'solo'],
  [/ins/i, 'instrumental'],
  [/^(In|IP)/, 'intro'],
  [/^(Pre|Prec|PrP|Pch|Pc)(\d|$)/, 'pre-chorus'],
  [/^(Vr|VP|Ven|V\d|Rap)/, 'verse'],
  [/^(Ch|CP|C\dP)/, 'chorus'],
  [/^(Break|Brk|Bk|Ln|Li)/, 'interlude'],
  [/^Br(P|\d|$)/, 'bridge'],
  [/^(Ou|Fadeout|Co)/, 'outro'],
  [/^(Rf|Re)/, 'refrain'],
  [/^Tr/, 'transition'],
];
export const partOf = (symbol: string): string | null => PARTS.find(([re]) => re.test(symbol))?.[1] ?? null;

const ROMAN: Record<string, number> = { i: 0, ii: 2, iii: 4, iv: 5, v: 7, vi: 9, vii: 11 };
/** A numeral and what is written after it: how far above the key it is, whether it is a small one, the rest. */
function numeral(s: string): { up: number; small: boolean; rest: string } {
  const m = /^([b#]?)(VII|VI|V|IV|III|II|I|vii|vi|v|iv|iii|ii|i)(.*)$/.exec(s);
  if (!m) throw new Error(`no numeral: ${s}`);
  return { up: mod12(ROMAN[m[2].toLowerCase()] + (m[1] === 'b' ? -1 : m[1] === '#' ? 1 : 0)), small: m[2] === m[2].toLowerCase(), rest: m[3] };
}

/** "bVId42/V" in a key → Harte's way to say the same notes: "G:1(3,5,b7)/b7". By the rules on their page (harmonic_analyses.html, "Chord Symbols"). */
export function harteOf(symbol: string, key: number): string {
  const [own, of] = symbol.split('/');
  const home = of ? mod12(key + numeral(of).up) : key;
  const { up, small, rest } = numeral(own);
  const root = mod12(home + up);
  const name = pcName(root);
  const m = /^([oahxd]?)(65|64|43|42|6|7|9|11)?((?:\+\d+|[b#]\d+|s\d)*)$/.exec(rest);
  if (!m) throw new Error(`no chord: ${symbol}`);
  const [, kind, figure = '', more] = m;
  // (V11 is the chord of IV over the fifth note, as they say; of a small numeral the whole chord.)
  if (figure === '11' && !small) return `${name}:1(4,b7,9)`;
  const third = small || kind === 'o' || kind === 'h' || kind === 'x' ? 'b3' : '3';
  const fifth = kind === 'o' || kind === 'h' || kind === 'x' ? 'b5' : kind === 'a' ? '#5' : '5';
  // A large numeral's seventh is the large one, but on V and where "d" says so; diminished all through with an x.
  const seventh = kind === 'x' ? 'bb7' : small || kind === 'h' || kind === 'd' || kind === 'o' || own.startsWith('V') && !/^VI/.test(own) ? 'b7' : '7';
  const tones = [third, fifth];
  if (['7', '65', '43', '42', '9', '11'].includes(figure)) tones.push(seventh);
  if (['9', '11'].includes(figure)) tones.push('9');
  if (figure === '11') tones.push('11');
  const without = (x: string) => tones.includes(x) && tones.splice(tones.indexOf(x), 1);
  for (const [, sign, n] of more.matchAll(/([+b#s])(\d+)/g)) {
    if (sign === 's') without(third), tones.push(n);
    else if (sign === '+') tones.push(n);
    else if (n === '5') without(fifth), tones.push(sign + n);
    // (An altered ninth is one of a seventh chord.)
    else without('9'), tones.push(...(tones.includes(seventh) ? [] : ['b7']), sign + n);
  }
  const bass = { '6': third, '65': third, '64': fifth, '43': fifth, '42': seventh }[figure];
  return `${name}:1(${tones.join(',')})${bass ? `/${bass}` : ''}`;
}

export interface RockBar {
  metre: string;
  key: string;
  /** The chords at equal steps of it, Harte's names. */
  chords: string[];
  /** Where a part begins: what its rule is called. */
  begins: string | null;
}

/** The whole song, bar by bar: the rules put in the place of their names, from S on. */
export function barsOf(har: string): RockBar[] {
  const rules = new Map<string, string[]>();
  for (const line of har.split(/\r?\n/)) {
    const m = /^\s*([^\s:]+)\s*:(.*)$/.exec(line.replace(/%.*/, ''));
    if (m) rules.set(m[1], m[2].replace(/\|/g, ' |').replace(/\]/g, '] ').replace(/\[/g, ' [').trim().split(/\s+/).filter(Boolean));
  }
  const symbols = (of: string) => (rules.get(of) ?? []).filter((w) => w.startsWith('$')).map((w) => w.slice(1).split('*')[0]);
  const leads = (of: string): boolean => symbols(of).some((s) => partOf(s) !== null || leads(s));
  const out: RockBar[] = [];
  let bar: string[] = [];
  let before = 'N';
  let begins: string | null = null;
  let last = '';
  const walk = (symbol: string, key: string, metre: string, inPart: boolean) => {
    const rule = rules.get(symbol);
    if (!rule) throw new Error(`no rule called ${symbol}`);
    const end = (times: number) => {
      for (let n = 0; n < times; n++) {
        out.push({ metre, key, chords: bar.length ? bar : [before], begins });
        bar = [];
        begins = null;
      }
    };
    for (const word of rule) {
      const named = /^\$([^*]+)(?:\*(\d+))?$/.exec(word);
      const signed = /^\[(.+)\]$/.exec(word)?.[1];
      const line = /^\|(?:\*(\d+))?$/.exec(word);
      if (named) {
        for (let n = 0; n < Number(named[2] ?? 1); n++) {
          const part = inPart || (partOf(named[1]) === null && leads(named[1])) ? null : named[1];
          // (The same nameless bars again go on; a verse after a verse is another.)
          if (part && (part !== last || partOf(part))) begins = last = part;
          walk(named[1], key, metre, inPart || part !== null);
        }
      } else if (signed) /^\d/.test(signed) ? (metre = signed) : (key = signed);
      else if (line) end(Number(line[1] ?? 1));
      else {
        const pc = noteToPc(key);
        if (pc === null) throw new Error(`no key: ${key}`);
        if (word !== '.') before = word === 'R' ? 'N' : harteOf(word, pc);
        bar.push(before);
      }
    }
  };
  walk('S', '', '4/4', false);
  if (bar.length) throw new Error('a bar without an end');
  return out;
}

/** The same song with its keys so many half steps higher: the numerals stay. */
export const movedKeys = (har: string, by: number): string => (by ? har.replace(/\[([A-G][b#]?)\]/g, (_, key) => `[${pcName(mod12(noteToPc(key)! + by))}]`) : har);

/** When each of so many bars begins, and the last one ends, s. Theirs start at the first bar the recording has all of. */
export function timesIn(tim: string, bars: number): number[] {
  const at: number[] = [];
  for (const line of tim.split(/\r?\n/)) {
    const [t, n] = line.trim().split(/\s+/).map(Number);
    if (line.trim()) at[n] = t;
  }
  if (at.length !== bars + 1) throw new Error(`${at.length - 1} bars have times, ${bars} are written`);
  const first = at.findIndex((t) => t !== undefined);
  for (let i = first - 1; i >= 0; i--) at[i] = Math.max(0, at[i + 1] - (at[first + 1] - at[first]));
  for (let i = 1; i < at.length; i++) if (!(at[i] >= at[i - 1])) throw new Error(`bar ${i} has no time`);
  return at;
}

/** Where in each bar a sung note begins, 0 to 1. What is sung isn't read. */
export function sungNotes(mel: string): number[][] {
  const text = mel.replace(/%.*/g, '').replace(/\[[^\]]*\]/g, ' ');
  const bars = text.split('|');
  if (bars.pop()!.trim()) throw new Error('a bar without an end');
  return bars.flatMap((b) => {
    const rest = /R(?:\*(\d+))?/.exec(b);
    if (rest) return Array.from({ length: Number(rest[1] ?? 1) }, () => []);
    const steps = b.replace(/=/g, '......').replace(/_/g, '....').replace(/-/g, '...').replace(/[^1-7.]/g, '');
    return [[...steps].flatMap((c, i) => (c === '.' ? [] : [i / steps.length]))];
  });
}

/** Bars a line. */
const LINE = 4;
/** A bar of a line may begin so far, s, from where an even sharing of the line's time puts it: else the line is broken. */
const EVEN = 0.15;

/** The chord each beat has: of two in one beat the longer, or the first. (The page writes one a beat.) */
function onBeats(chords: string[], beats: number): string[] {
  if (chords.every((c) => c === chords[0])) return [chords[0]];
  return Array.from({ length: beats }, (_, i) => {
    const share = new Map<string, number>();
    chords.forEach((c, k) => {
      const long = Math.min((k + 1) / chords.length, (i + 1) / beats) - Math.max(k / chords.length, i / beats);
      if (long > 1e-9) share.set(c, (share.get(c) ?? 0) + long);
    });
    return [...share].reduce((best, x) => (x[1] > best[1] + 1e-9 ? x : best))[0];
  });
}

/** The song as the McGill ones are read. `notes`: when each sung note begins, s (null without a melody). */
export function readRock(har: string, tim: string, mel: string | null): Annotation & { notes: number[] | null } {
  const bars = barsOf(har);
  const at = timesIn(tim, bars.length);
  const weigh = (of: (b: RockBar) => string) => {
    const sum = new Map<string, number>();
    bars.forEach((b, i) => sum.set(of(b), (sum.get(of(b)) ?? 0) + at[i + 1] - at[i]));
    return [...sum].sort((a, b) => b[1] - a[1]);
  };
  const metre = weigh((b) => b.metre).find(([m]) => m !== '0')?.[0] ?? '4/4';
  const pace = bars.flatMap((b, i) => (b.metre === '0' ? [] : [(at[i + 1] - at[i]) / beatsOf(b.metre, metre)])).sort((a, b) => a - b);
  const beat = pace[Math.floor(pace.length / 2)];
  const sung = mel === null ? null : sungNotes(mel);
  if (sung && sung.length !== bars.length) throw new Error(`${sung.length} bars are sung, ${bars.length} written`);
  const notes = sung && sung.flatMap((b, i) => b.map((x) => at[i] + x * (at[i + 1] - at[i])));
  const letters: string[] = [];
  const phrases: Phrase[] = [];
  let room = 0;
  /** Whether the bars from `from` on go as evenly when bar `i` is one of them. */
  const long = (i: number) => (bars[i].metre === '0' ? (at[i + 1] - at[i]) / beat : beatsOf(bars[i].metre, metre));
  const even = (from: number, i: number) => {
    const each = Array.from({ length: i - from + 1 }, (_, k) => long(from + k));
    const pace = (at[i + 1] - at[from]) / each.reduce((a, b) => a + b, 0);
    let t = at[from];
    return each.every((n, k) => Math.abs((t += n * pace) - at[from + k + 1]) <= EVEN);
  };
  let from = 0;
  bars.forEach((b, i) => {
    if (!b.begins && room && at[from + 1] - at[from] >= 0.01 && !even(from, i)) room = 0;
    if (b.begins || !room) {
      from = i;
      const letter = b.begins && (letters.includes(b.begins) ? letters : (letters.push(b.begins), letters)).indexOf(b.begins);
      phrases.push({ t: at[i], end: at[i], kind: letter === null || letter === '' ? null : String.fromCharCode(65 + Math.min(24, letter)), name: b.begins && partOf(b.begins), bars: [], voice: sung && false });
      room = LINE;
    }
    const p = phrases[phrases.length - 1];
    room--;
    // (A bar nothing of which is on the record.)
    if (at[i + 1] - at[i] < 0.01) return;
    // (Without a metre: as many beats of the song as it lasts.)
    const beats = b.metre === '0' ? Math.max(1, Math.round((at[i + 1] - at[i]) / beat)) : beatsOf(b.metre, metre);
    p.bars.push({ beats, chords: onBeats(b.chords, Math.max(1, Math.round(beats))) });
    p.end = at[i + 1];
    if (sung?.[i].length) p.voice = true;
  });
  return { title: '', artist: '', seconds: at[at.length - 1], metre, beats: beatsOf(metre, metre), tonics: weigh((b) => b.key), phrases, notes, barred: true };
}
