/**
 * The words of a lead sheet (./anthology.ts) in lines to read: the sheet has them by syllable, one under each note, and says nowhere where a line of the verse ends. That is told from
 * the signs at the ends of phrases, a capital where the next begins, and how long the last note is held.
 */
export interface Sung {
  /** When its note begins and ends, s. */
  t: number;
  end: number;
  text: string;
  /** It goes on with the word before it; the next one goes on with it. */
  joins: boolean;
  goes: boolean;
  /** The song goes back to an earlier bar here. */
  anew?: boolean;
}
/** When it begins and ends, s; its words, "·" between the syllables of one ("A·maz·ing grace!"); when each syllable begins. */
export type SungLine = [t: number, end: number, text: string, at: number[]];

interface Word {
  parts: string[];
  at: number[];
  end: number;
  anew: boolean;
}

/** Capitals inside a line, which begin none. (Names are told by never being written small: `small`.) */
const ALWAYS = /^["'(]*(I|I'[a-z]+|O|Lord|Lord's|God|God's|King|Him|His|He(?!')|Thee|Thou|Thy|Thine|Mister|Mrs|Miss|Mr)\b/;
/** Words that lead on to the next: no line ends with one, but where a sign stands. */
const ON = new Set("a an the to of in on at by for from with and but or nor as than that if when while where who whose which what how i you he she we they it my your his her our their its this these those is are was were be am will would can could shall should must may might do does did don't have has had i'm i'll i've i'd you're you'll there's it's some any no not so such very too just like through thru near into upon o' an' 'til till mister st".split(' '));
/** Letters a line: as many as it may have before it is too long for a phone, and too few for one of its own. */
const WIDE = 40;
const NARROW = 16;

/** A point that ends no sentence. */
const SHORT = /^["'(]*(St|Mr|Mrs|Dr)\.$/;
const bare = (w: Pick<Word, 'parts'>) => w.parts.join('').toLowerCase().replace(/^[^\p{L}']+|[^\p{L}]+$/gu, '');
/** The words a text has written small somewhere: in capitals they are no names. */
export const smallIn = (lines: SungLine[]): string[] => lines.flatMap((l) => l[2].split(' ').filter((w) => /^["'(]*\p{Ll}/u.test(w)).map((w) => bare({ parts: [w.replace(/·/g, '')] })));

/** What is said for an end of a line after word `i`; what is against it, below nothing. */
function ending(words: Word[], i: number, beat: number, small?: Set<string>): number {
  const [w, next] = [words[i], words[i + 1]];
  const text = w.parts.join('');
  // ("Oh," belongs to what comes after it.)
  const oh = /^["'(]*(oh|o|and|so|for),$/i.test(text);
  const large = (x: Word) => /^["'(¡¿]*\p{Lu}/u.test(x.parts[0]);
  // (A call in the middle of a sentence, "Hello! my baby", is a comma's worth.)
  const call = /[!?]["')]*$/.test(text) && !large(next);
  const sign = SHORT.test(text) ? 0 : /[.!?;:—]["')]*$/.test(text) && !call ? 3.5 : call || (/,["')]*$/.test(text) && !oh) ? 1.7 : 0;
  const name = ALWAYS.test(next.parts.join('')) || (!!small && !small.has(bare(next)));
  const capital = !large(next) ? 0 : name ? (sign ? 0.5 : 0) : 4;
  // (Two words of a name; a word that leads on.)
  const torn = sign ? 0 : large(w) && large(next) && !ALWAYS.test(text) ? 12 : oh || ON.has(bare(w)) ? 5 : 0;
  // From the last syllable to the next word: a held note, or a rest.
  const wait = (next.at[0] - w.at[w.at.length - 1]) / beat;
  const held = wait >= 3 ? 2 : wait >= 2 ? 1 : wait >= 1.5 ? 0.5 : 0;
  const rest = (next.at[0] - w.end) / beat >= 0.9 ? 1 : 0;
  return sign + capital + held + rest + (next.anew ? 4 : 0) - 3.5 - (!sign && !capital ? 2.5 : 0) - torn;
}

export function linesOf(sung: Sung[], beat: number, small?: Set<string>): SungLine[] {
  const words: Word[] = [];
  let goes = false;
  for (const s of sung) {
    if (!s.text) continue;
    const last = words[words.length - 1];
    if (last && (s.joins || (goes && s.goes)) && !/[.!?]$/.test(last.parts[last.parts.length - 1])) last.parts.push(s.text), last.at.push(s.t), (last.end = s.end);
    else words.push({ parts: [s.text], at: [s.t], end: s.end, anew: !!s.anew });
    goes = s.goes;
  }
  // Gone back and at the end: the first notes of what came next the time before aren't sung now.
  if (words.some((w) => w.anew)) {
    const over = (w?: Word) => !!w && /[.!?]["')]*$/.test(w.parts.join(''));
    const left = [1, 2, 3].find((n) => over(words[words.length - n]));
    if (left) words.length -= left - 1;
  }
  const long = words.map((w) => w.parts.join('').length);
  /** The best lines of the first k words. */
  const best: { score: number; from: number }[] = [{ score: 0, from: 0 }];
  for (let k = 1; k <= words.length; k++) {
    let top = { score: -Infinity, from: 0 };
    let wide = -1;
    for (let from = k - 1; from >= 0 && (wide += long[from] + 1) < 90; from--) {
      const score = best[from].score + (k < words.length ? ending(words, k - 1, beat, small) : 0) - Math.max(0, wide - WIDE) * 0.35 - Math.max(0, NARROW - wide) * 0.3;
      if (score > top.score) top = { score, from };
    }
    best.push(top);
  }
  const out: SungLine[] = [];
  const ms = (t: number) => Math.round(t * 1000) / 1000;
  for (let k = words.length; k > 0; k = best[k].from) {
    const line = words.slice(best[k].from, k);
    out.unshift([ms(line[0].at[0]), ms(line[line.length - 1].end), line.map((w) => w.parts.join('·')).join(' '), line.flatMap((w) => w.at.map(ms))]);
  }
  return out;
}

/** The right way of writing; where the sheet leaves syllables out, with how long after the last one before them each of them begins, s. */
export type Right = string | [string, ...number[]];
/**
 * The slips of the pen in a song's words put right (data/sheet-words.json): one way of writing for another, a syllable for a syllable. One that isn't in them is an error.
 * For "" the syllables go, and the line with them if it has no others.
 */
export function putRight(lines: SungLine[], slips: Record<string, Right>): SungLine[] {
  const cut = (x: string) => (x ? x.split(/[· ]/) : []);
  const left = new Set(Object.keys(slips));
  const out = lines.map(([t, end, text, at]): SungLine => {
    let now = ` ${text} `;
    let when = at;
    for (const [from, right] of Object.entries(slips)) {
      const [to, ...after] = typeof right === 'string' ? [right] : right;
      const [a, b] = [cut(from), cut(to)];
      if (b.length && a.length + after.length !== b.length) throw new Error(`not as many syllables: ${from}, ${to}`);
      if (b.length === a.length) {
        if (now.includes(from)) left.delete(from), (now = now.split(from).join(to));
        continue;
      }
      // (Whole syllables here, once in a line.)
      const i = now.indexOf(` ${from} `);
      if (i < 0) continue;
      left.delete(from);
      now = `${now.slice(0, i)} ${to && `${to} `}${now.slice(i + from.length + 2)}`;
      const n = cut(now.slice(1, i + 1).trim()).length;
      // (The first that differs is the first that was missing.)
      const k = b.length ? n + b.findIndex((x, j) => x !== a[j]) : n;
      when = [...when.slice(0, k), ...after.map((s) => Math.round((when[k - 1] + s) * 1000) / 1000), ...when.slice(b.length ? k : n + a.length)];
    }
    return [when[0] ?? t, end, now.trim(), when];
  });
  if (left.size) throw new Error(`not in the words: ${[...left].join(', ')}`);
  return out.filter((l) => l[3].length);
}
