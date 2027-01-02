/**
 * One song of the Public Domain Song Anthology (David Berger and Chuck Israels, CC0; docs/sources.md, "Old songs"): its lead sheet in MusicXML. Read are its
 * names, its bars and the chords over them, the plainer ("traditional") set of the two it has, and its words with the moment of each syllable (./sheetWords.ts). Its tune is read in ./tune.ts. A lead sheet has no
 * times: the tempo is this file's, the same for all. Made into what the McGill annotations are read as (./annotation.ts).
 */
import { beatsOf, type Annotation, type Phrase } from './annotation';
import { linesOf, type Sung, type SungLine } from './sheetWords';

/** Beats a minute: nobody wrote any down. Beats of three eighths go slower. */
const PACE = { even: 96, threes: 66 };
/** Bars a line. */
const LINE = 4;
/** A key whose home chord has less of the song than this isn't its key. */
const SELDOM = 0.1;

export interface El {
  name: string;
  is: Record<string, string>;
  text: string;
  in: El[];
}
const plain = (s: string) => s.replace(/&#(x?)([0-9a-f]+);/gi, (_, x, n) => String.fromCodePoint(parseInt(n, x ? 16 : 10))).replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&amp;/g, '&');
/** The elements of a MusicXML file: no more of XML than these files have. */
export function elements(xml: string): El {
  const top: El = { name: '', is: {}, text: '', in: [] };
  const open = [top];
  for (const m of xml.matchAll(/<!--[\s\S]*?-->|<[!?][^>]*>|<(\/?)([\w-]+)((?:\s+[\w:-]+\s*=\s*(?:"[^"]*"|'[^']*'))*)\s*(\/?)>|([^<]+)/g)) {
    const here = open[open.length - 1];
    if (m[5] !== undefined) here.text += plain(m[5]);
    else if (m[1]) {
      if (open.pop()!.name !== m[2]) throw new Error(`no end of ${here.name}`);
    } else if (m[2]) {
      const el: El = { name: m[2], is: Object.fromEntries([...m[3].matchAll(/([\w:-]+)\s*=\s*(?:"([^"]*)"|'([^']*)')/g)].map((a) => [a[1], plain(a[2] ?? a[3])])), text: '', in: [] };
      here.in.push(el);
      if (!m[4]) open.push(el);
    }
  }
  if (open.length !== 1) throw new Error('the file breaks off');
  return top;
}
export const all = (e: El | undefined, name: string) => (e?.in ?? []).filter((x) => x.name === name);
export const one = (e: El | undefined, ...path: string[]): El | undefined => path.reduce<El | undefined>((at, name) => at?.in.find((x) => x.name === name), e);
export const said = (e: El | undefined, ...path: string[]) => one(e, ...path)?.text.trim() ?? '';

/** MusicXML's kinds as Harte's. */
const KINDS: Record<string, string> = {
  major: 'maj', minor: 'min', augmented: 'aug', diminished: 'dim', dominant: '7', 'major-seventh': 'maj7', 'minor-seventh': 'min7', 'diminished-seventh': 'dim7', 'half-diminished': 'hdim7',
  'augmented-seventh': 'aug(b7)', 'major-minor': 'minmaj7', 'major-sixth': 'maj6', 'minor-sixth': 'min6', 'dominant-ninth': '9', 'major-ninth': 'maj9', 'minor-ninth': 'min9', 'dominant-11th': '11',
  'major-11th': 'maj11', 'minor-11th': 'min11', 'dominant-13th': '13', 'major-13th': 'maj13', 'minor-13th': 'min13', 'suspended-second': 'sus2', 'suspended-fourth': 'sus4', power: '5', none: 'N',
};
const FLAT = ['', '#', '##'];
const note = (e: El | undefined, of: string) => {
  const by = Number(said(e, `${of}-alter`) || 0);
  return said(e, `${of}-step`) + (by < 0 ? 'b'.repeat(-by) : FLAT[by]);
};
export const SEMI: Record<string, number> = { C: 0, D: 2, E: 4, F: 5, G: 7, A: 9, B: 11 };
const semi = (n: string) => (SEMI[n[0]] + [...n.slice(1)].reduce((s, c) => s + (c === '#' ? 1 : -1), 0) + 24) % 12;
const SIMPLE = ['C', 'C#', 'D', 'Eb', 'E', 'F', 'F#', 'G', 'Ab', 'A', 'Bb', 'B'];
const OVER = ['1', 'b9', '9', 'b3', '3', '11', 'b5', '5', 'b13', '13', 'b7', '7'];

/** A chord over the staff in Harte's words: "D:7(b9)/3". */
export function harteIn(h: El): string {
  const kind = KINDS[said(h, 'kind')];
  if (kind === undefined) throw new Error(`no kind of chord: ${said(h, 'kind')}`);
  if (kind === 'N') return 'N';
  const root = note(one(h, 'root'), 'root');
  const bass = one(h, 'bass') && note(one(h, 'bass'), 'bass');
  let [base, more] = [kind.replace(/\(.*/, ''), [...(/\((.*)\)/.exec(kind)?.[1].split(',') ?? [])]];
  for (const d of all(h, 'degree')) {
    const n = Number(said(d, 'degree-value'));
    const by = Number(said(d, 'degree-alter') || 0);
    const name = (by < 0 ? 'b' : by > 0 ? '#' : '') + n;
    const how = said(d, 'degree-type');
    if (how === 'subtract') continue;
    if (n === 5 && by && (base === '7' || base === 'maj' || base === 'min7')) {
      // (Another fifth in the place of its own.)
      if (by > 0 && base !== 'min7') (base = 'aug'), base === 'aug' && kind === '7' && more.push('b7');
      else more.push(...(base === 'min7' ? (by < 0 ? ['b3', 'b5', 'b7'] : ['b3', '#5', 'b7']) : base === '7' ? ['3', 'b5', 'b7'] : ['3', 'b5'])), (base = '1');
    } else more.push(name === 'b7' || name === '7' ? 'b7' : name);
  }
  const up = bass ? (semi(bass) - semi(root) + 12) % 12 : 0;
  return `${SIMPLE[semi(root)]}:${base}${more.length ? `(${more.join(',')})` : ''}${up ? `/${OVER[up]}` : ''}`;
}

interface Measure {
  metre: string;
  /** Quarter notes it lasts: less than its metre says where the tune begins before the first bar. */
  long: number;
  chords: { at: number; name: string }[];
  /** The syllables under its notes, by verse: in quarters, as `long`. */
  sung: (Sung & { verse: number })[];
  /** Notes without one: a syllable before goes on through them. */
  held: { at: number; end: number }[];
  again: boolean;
  back: boolean;
  /** The times round that it is played in, where it isn't all. */
  only: number[] | null;
  /** The first notes, before the first whole bar. */
  short?: boolean;
  /** The signs of a way back: where it goes back from here ("D.C.", "D.S."), and whether "al Fine"; where "D.S." leads to, where the song then ends, and the sign of a coda. */
  jump?: 'start' | 'segno';
  al?: boolean;
  segno?: boolean;
  fine?: boolean;
  coda?: boolean;
}

/**
 * As often as the signs say: once more from ":" on, each ending in its turn; then back from "D.C." or "D.S.", once, without repeats, as far as "Fine" where it says so. An ending is then the one
 * with the Fine in it, or else the last. (A coda's sign on the last bar leads to the other one, and that to the Fine.)
 */
export function played(bars: Pick<Measure, 'again' | 'back' | 'only' | 'short' | 'jump' | 'al' | 'segno' | 'fine' | 'coda'>[]): number[] {
  const out: number[] = [];
  let from = 0;
  let round = 1;
  /** Back to a bar: to the one after the first notes, where the bar we come from has them already. */
  const to = (i: number, last: (typeof bars)[number]) => (i === 0 && bars[0].short && !last.short ? 1 : i) - 1;
  let gone = false;
  let ends = false;
  /** Of the endings side by side around a bar, the one taken after going back. */
  const taken = (i: number) => {
    let [a, b] = [i, i];
    while (a > 0 && bars[a - 1].only) a--;
    while (bars[b + 1]?.only) b++;
    const side = bars.slice(a, b + 1);
    return (side.find((x) => x.fine) ?? side[side.length - 1]).only;
  };
  for (let i = 0; i < bars.length; i++) {
    const b = bars[i];
    if (gone) {
      if (b.only && b.only.join() !== taken(i)!.join()) continue;
      out.push(i);
      if (b.fine && ends) break;
      const coda = i === bars.length - 1 && b.coda ? bars.findIndex((x) => x.coda) : -1;
      if (coda >= 0 && coda < i) (i = coda - 1), (ends = true);
      continue;
    }
    if (b.again && i !== from) (from = i), (round = 1);
    if (!b.only || b.only.includes(round)) out.push(i);
    else continue;
    if (b.jump) {
      gone = true;
      ends = !!b.al;
      i = to(b.jump === 'segno' ? Math.max(0, bars.findIndex((x) => x.segno)) : 0, b);
      continue;
    }
    if (!b.back) continue;
    if (round === 1 || (b.only && bars.slice(i + 1).some((x) => x.only?.includes(round + 1)) && round < 4)) (round++), (i = to(from, b));
    else (from = i + 1), (round = 1);
  }
  return out;
}

/**
 * What is sung in a bar the n-th time it is played: its n-th verse. Where the verses part and come together again the sheet has the others' only under the notes where they differ:
 * before the first of them, and after the last, it is the first verse that goes on.
 */
function sungIn(bars: Measure[], i: number, round: number) {
  const of = (k: number, v: number) => bars[k]?.sung.filter((s) => s.verse === v) ?? [];
  const [first, own] = [of(i, 1), round > 1 ? of(i, round) : []];
  const [before, after] = [of(i - 1, round).length > 0, of(i + 1, round).length > 0];
  // (A bar without the verse, between two that have it, is a rest in it.)
  if (round === 1 || !own.length) return round > 1 && before && after ? [] : first;
  const signed = (x?: Sung) => !!x && /[.,;:!?]["')]*$/.test(x.text);
  const [early, late] = [first.filter((s) => !before && s.t < own[0].t - 1e-6), first.filter((s) => !after && s.t > own[own.length - 1].t + 1e-6)];
  // (Only whole phrases: not the end of a word of the other verse.)
  return [...(signed(early[early.length - 1]) ? early : []), ...own, ...(signed(own[own.length - 1]) && !late[0]?.joins ? late : [])];
}

export interface Sheet extends Annotation {
  /** Its name as a whole, and the part of it in brackets. */
  by: string;
  sung: SungLine[];
  /** Its written bars in the order they are played, one for each bar of `phrases`. */
  order: number[];
  /** Quarter notes in one of its beats. */
  unit: number;
}

/** `common`: words that are no names (./sheetWords.ts, smallIn). */
export function readSheet(xml: string, common?: Set<string>): Sheet {
  const score = one(elements(xml), 'score-partwise');
  const part = one(score, 'part');
  if (!part) throw new Error('no score');
  let divisions = 1;
  let metre = '4/4';
  let fifths = 0;
  let small = false;
  let open: number[] | null = null;
  const measures: Measure[] = all(part, 'measure').map((m) => {
    const bar: Measure = { metre, long: 0, chords: [], sung: [], held: [], again: false, back: false, only: open };
    let at = 0;
    for (const e of m.in) {
      if (e.name === 'attributes') {
        divisions = Number(said(e, 'divisions')) || divisions;
        if (one(e, 'time')) bar.metre = metre = `${said(e, 'time', 'beats')}/${said(e, 'time', 'beat-type')}`;
        if (one(e, 'key') && !bar.chords.length) [fifths, small] = [Number(said(e, 'key', 'fifths')), said(e, 'key', 'mode') === 'minor'];
      } else if (e.name === 'harmony') bar.chords.push({ at: at + Number(said(e, 'offset') || 0) / divisions, name: harteIn(e) });
      else if (e.name === 'note' && !one(e, 'chord') && !one(e, 'grace')) {
        const end = at + Number(said(e, 'duration')) / divisions;
        const under = all(e, 'lyric').filter((l) => said(l, 'text'));
        for (const l of under) {
          const verse = Number(/(\d+)$/.exec(l.is.number ?? '')?.[1] ?? 1);
          const how = said(l, 'syllabic');
          // (The same note in two voices has its syllable twice.)
          if (!bar.sung.some((s) => s.verse === verse && Math.abs(s.t - at) < 1e-6))
            bar.sung.push({ verse, t: at, end, text: all(l, 'text').map((x) => x.text).join('').replace(/_+$/, '').trim(), joins: how === 'middle' || how === 'end', goes: how === 'begin' || how === 'middle' });
        }
        if (!under.length && !one(e, 'rest')) bar.held.push({ at, end });
        at = end;
      } else if (e.name === 'direction') {
        const signs = all(e, 'direction-type').flatMap((d) => d.in);
        const says = signs.filter((x) => x.name === 'words').map((x) => x.text.trim());
        const how = one(e, 'sound')?.is ?? {};
        if (signs.some((x) => x.name === 'segno')) bar.segno = true;
        if (signs.some((x) => x.name === 'coda')) bar.coda = true;
        if (says.some((x) => /^fine$/i.test(x))) bar.fine = true;
        // (What is written is believed before what the file has for a player: one says "fine" where "DS al Fine" stands.)
        const back = says.find((x) => /^D\.? ?[CS]\.?( al .*)?$/i.test(x));
        if (back || how.dacapo || how.dalsegno) (bar.jump = (back ? /^D\.? ?S/i.test(back) : how.dalsegno) ? 'segno' : 'start'), (bar.al = /fine/i.test(back ?? ''));
      }
      else if (e.name === 'backup') at -= Number(said(e, 'duration')) / divisions;
      else if (e.name === 'forward') at += Number(said(e, 'duration')) / divisions;
      else if (e.name === 'barline') {
        const ending = one(e, 'ending');
        if (ending?.is.type === 'start') bar.only = open = ending.is.number.split(/[ ,]+/).filter(Boolean).map(Number);
        else if (ending) open = null;
        const way = one(e, 'repeat')?.is.direction;
        if (way === 'forward') bar.again = true;
        if (way === 'backward') bar.back = true;
      }
      bar.long = Math.max(bar.long, at);
    }
    bar.short = bar.long > 0 && bar.long < beatsOf(bar.metre, '4/4') - 0.01;
    return bar;
  });
  const many = new Map<string, number>();
  for (const b of measures) many.set(b.metre, (many.get(b.metre) ?? 0) + 1);
  const written = [...many].sort((a, b) => b[1] - a[1])[0][0];
  // (Three eighths are counted as three.)
  const eighths = written === '3/8';
  const most = eighths ? '3/4' : written;
  const beats = beatsOf(most, most);
  const threes = most.endsWith('/8') && Number(most.split('/')[0]) % 3 === 0;
  /** Quarters in one of the song's beats. */
  const unit = eighths ? 0.5 : threes && beats !== Number(most.split('/')[0]) / 2 ? 1.5 : 1;
  const second = 60 / (threes ? PACE.threes : PACE.even);
  const phrases: Phrase[] = [];
  let t = 0;
  let before = 'N';
  let room = 0;
  const sung: Sung[] = [];
  const times = new Map<number, number>();
  let was = -1;
  const order = played(measures);
  for (const i of order) {
    const b = measures[i];
    // (Gone back: another line.)
    const back = i <= was;
    if (back && b.jump === undefined && measures[was].jump) room = 0;
    was = i;
    const whole = beatsOf(eighths && b.metre === written ? most : b.metre, most);
    // (Shorter than its metre: the tune's first notes, or what they leave of the last bar.)
    // (The last one rings out: whole.)
    const has = b.long / unit;
    const first = i === 0 && has > 0 && has < whole - 0.01 && measures.length > 1;
    // (Half a beat before the first bar is the end of a beat: what is missing of it comes before. One sheet has a beat too many in its first bar.)
    const long = first ? Math.ceil(has - 0.01) : has > whole + 0.01 ? Math.ceil(has - 0.01) : i < measures.length - 1 && has > 0 && has < whole - 0.01 ? Math.max(1, Math.round(has)) : whole;
    const lead = first ? long - has : 0;
    const count = Math.max(1, Math.round(long));
    const chords = Array.from({ length: count }, (_, k) => {
      // The chord a beat has: the last one written before its middle.
      for (const c of b.chords) if (lead + c.at / unit < k + 0.5 - 1e-6) before = c.name;
      return before;
    });
    for (const c of b.chords) before = c.name;
    if (room <= 0) phrases.push({ t, end: t, kind: phrases.length ? null : 'A', name: null, bars: [], voice: null }), (room = LINE);
    const p = phrases[phrases.length - 1];
    p.bars.push({ beats: long, chords: chords.every((c) => c === chords[0]) ? [chords[0]] : chords });
    const verse = (times.get(i) ?? 0) + 1;
    times.set(i, verse);
    const at = (x: number) => t + (lead + Math.min(x, b.long || Infinity) / unit) * second;
    const mine = sungIn(measures, i, verse).map((s) => ({ ...s, t: at(s.t), end: at(s.end) }));
    const before0 = sung[sung.length - 1];
    if (mine.length && back) mine[0].anew = true;
    for (const h of b.held) {
      const on = [...mine].reverse().find((s) => s.t < at(h.at)) ?? before0;
      if (on && at(h.at) - on.end < 1e-3) on.end = at(h.end);
    }
    sung.push(...mine);
    // (The first notes before a bar don't count as one.)
    if (!(t === 0 && long < whole)) room--;
    t += long * second;
    p.end = t;
  }
  // The home note is the signature's; or the sixth or second above it, where the song ends on that one's minor chord. (What the files say of major and minor
  // is often wrong; it is believed only where the song ends on the minor's home note.)
  const major = (((fifths * 7) % 12) + 12) % 12;
  const end = /^([A-G][b#]?):(min)?/.exec([...phrases].reverse().flatMap((p) => p.bars.flatMap((b) => b.chords).reverse()).find((c) => c !== 'N') ?? '');
  const above = end ? (semi(end[1]) - major + 12) % 12 : 0;
  const beatsOn = (pc: number) => phrases.flatMap((p) => p.bars).reduce((n, b) => n + (b.beats! * b.chords.filter((c) => c !== 'N' && semi(c.split(':')[0]) === pc).length) / b.chords.length, 0);
  const on = phrases.flatMap((p) => p.bars).reduce((n, b) => n + b.beats!, 0);
  // (A few have the signature of another key: its home chord hardly comes. There it is where the song ends.)
  const strange = end && above !== 0 && beatsOn(major) < on * SELDOM;
  const home = SIMPLE[(major + (strange || (above === 9 && (end![2] || small)) || (above === 2 && end![2]) ? above : 0)) % 12];
  const title = nameOf(said(score, 'work', 'work-title') || said(score, 'movement-title'));
  const by = all(one(score, 'identification'), 'creator').find((c) => c.is.type === 'composer')?.text.trim().replace(/\s+/g, ' ') ?? '';
  return { title, artist: '', by, sung: linesOf(sung, second, common), order, unit, seconds: t, metre: most, beats, tonics: [[home, t]], phrases, barred: true };
}

/** The name on one line: what stands under it, of its own accord, in brackets. */
function nameOf(s: string): string {
  const [first, ...rest] = s.split(/\r?\n/).map((x) => x.replace(/\s+/g, ' ').trim()).filter(Boolean);
  const more = rest.join(' ');
  return !more ? first : /[()]/.test(first + more) ? `${first} ${more}` : `${first} (${more})`;
}

const SMALL = new Set(['a', 'an', 'the', 'and', 'but', 'or', 'of', 'in', 'on', 'at', 'to', 'by', 'for', 'with', 'from', 'o’', "o'", 'de', 'la', 'al', "'til", "'round", "'neath"]);
/** "WHEN THE SAINTS GO MARCHING IN" → "When the Saints Go Marching In". */
export function titleCase(s: string): string {
  const words = s.replace(/['‘’](?=YA\b)/g, '').toLowerCase().split(' ');
  return words
    .map((w, i) => (i && i < words.length - 1 && SMALL.has(w) && !/[(:!?.]$/.test(words[i - 1]) ? w : w.replace(/(^|[-(/])(['‘’]?)(\p{L})/gu, (_, a, b, c) => a + b + c.toUpperCase())))
    .join(' ')
    .replace(/\bst\b/gi, 'St.').replace(/\bSt\.\./g, 'St.');
}

/** Who nobody is: where a tune is from. */
const NOBODY = /\b(folk|song|songs|carol|hymn|spiritual|trad|traditional|anon|anonymous|air|ballad|tune|chanty|shanty|melody|round|dance|unknown|rhyme|reel|lullaby|game|march)\b/i;
const NATION = /^(african|american|british|english|irish|scottish|scotch|welsh|canadian|french|german|russian|mexican|italian|spanish|australian)$/i;
/** Who made it: "British Hymn/John Newton" → "John Newton"; "Creamer/Layton" → "Creamer & Layton"; nobody known → "Traditional". */
export function makersOf(by: string): string {
  const names = by.replace(/\b([A-Z]\.)(?=[A-Z]\.)/g, '$1 ').split(/\s*\/\s*|,\s*(?!\s*(?:Jr|Sr))/).map((x) => x.trim()).filter((x) => x && !NOBODY.test(x) && !NATION.test(x));
  return names.length ? [...new Set(names)].join(' & ').replace(/ and /g, ' & ') : 'Traditional';
}
