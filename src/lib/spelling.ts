/**
 * Names typed by ear: "zehar" for "Zeher", "sweet home albama", "केसरिया" for "Kesariya". LRCLIB forgives no letter, so what was
 * typed is compared by how it sounds, and asked for once more in the spelling it may have. Pure.
 */

/** Words compared whatever their case, accents and punctuation. (Of Devanagari the vowel signs are marks, and stay.) */
export const wordsOf = (s: string): string[] =>
  s.normalize('NFKD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/['’`]/g, '').split(/[^\p{L}\p{M}\p{N}]+/u).filter(Boolean);

/** A word's consonants as they sound; its vowels, doubled letters and silent h's are what people spell differently. Another script stays as it is. */
export function sound(word: string): string {
  if (!/^[a-z0-9]+$/.test(word)) return word;
  const w = word
    .replace(/ph/g, 'f')
    .replace(/ck|q/g, 'k')
    .replace(/c(?=[eiy])/g, 's')
    .replace(/c(?!h)/g, 'k')
    .replace(/w/g, 'v')
    .replace(/z/g, 's');
  const first = /^[aeiou]/.test(w) ? 'a' : '';
  return first + w.replace(/[aeiouyh]/g, '').replace(/(.)\1+/g, '$1') || word;
}

/** How many letters are to be put in, left out, changed or swapped with the next to make one of the other; `most` + 1 when it is more. */
export function apart(a: string, b: string, most: number): number {
  if (Math.abs(a.length - b.length) > most) return most + 1;
  let [before, row] = [[] as number[], Array.from({ length: b.length + 1 }, (_, j) => j)];
  for (let i = 1; i <= a.length; i++) {
    const next = [i];
    for (let j = 1; j <= b.length; j++) {
      next[j] = Math.min(row[j] + 1, next[j - 1] + 1, row[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
      if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) next[j] = Math.min(next[j], before[j - 2] + 1);
    }
    [before, row] = [row, next];
  }
  return Math.min(row[b.length], most + 1);
}

/** Whether these may be one word, spelt by two people: it sounds alike, and hardly a letter differs. Short words have to be the same. */
export function alike(a: string, b: string): boolean {
  if (a === b) return true;
  const most = Math.max(a.length, b.length) > 8 ? 2 : 1;
  return Math.min(a.length, b.length) > 4 && sound(a) === sound(b) && apart(a, b, most) <= most;
}

/** How many letters of a whole title may be otherwise. */
const slips = (title: string) => (title.length < 5 ? 0 : Math.min(3, Math.floor(title.length / 5)));
/** Whether these words, all of them in their order, may be one name spelt by two people: "lag ja gale", "lag jaa gale". */
export function sameName(a: string[], b: string[]): boolean {
  if (a.length !== b.length || !a.every((w, i) => w === b[i] || sound(w) === sound(b[i]))) return false;
  const [x, y] = [a.join(' '), b.join(' ')];
  return apart(x, y, slips(y)) <= slips(y);
}

/* ---------------- Devanagari, as its songs are written in Latin letters ---------------- */

const LETTERS: Record<string, string> = {
  अ: 'a', आ: 'aa', इ: 'i', ई: 'ee', उ: 'u', ऊ: 'oo', ऋ: 'ri', ए: 'e', ऐ: 'ai', ओ: 'o', औ: 'au', ऑ: 'o',
  क: 'k', ख: 'kh', ग: 'g', घ: 'gh', ङ: 'n', च: 'ch', छ: 'chh', ज: 'j', झ: 'jh', ञ: 'n', ट: 't', ठ: 'th', ड: 'd', ढ: 'dh', ण: 'n',
  त: 't', थ: 'th', द: 'd', ध: 'dh', न: 'n', प: 'p', फ: 'ph', ब: 'b', भ: 'bh', म: 'm', य: 'y', र: 'r', ल: 'l', व: 'v', श: 'sh', ष: 'sh', स: 's', ह: 'h',
};
const SIGNS: Record<string, string> = { 'ा': 'a', 'ि': 'i', 'ी': 'i', 'ु': 'u', 'ू': 'oo', 'ृ': 'ri', 'े': 'e', 'ै': 'ai', 'ो': 'o', 'ौ': 'au', 'ॉ': 'o', '्': '' };
/** With a dot under it. */
const DOTTED: Record<string, string> = { क: 'q', ख: 'kh', ग: 'g', ज: 'z', फ: 'f', ड: 'd', ढ: 'dh' };

/** Words in Devanagari, in Latin letters; null when there is none. The unwritten "a" is said after every consonant but a word's last. */
export function latin(s: string): string | null {
  if (!/[\u0904-\u0939]/.test(s)) return null;
  return s
    .normalize('NFD')
    .split(/\s+/)
    .map((word) => {
      const c = [...word];
      let out = '';
      for (let i = 0; i < c.length; i++) {
        const l = LETTERS[c[i]];
        if (l === undefined) {
          out += c[i] === 'ं' || c[i] === 'ँ' ? 'n' : (SIGNS[c[i]] ?? (/[\u0900-\u097f]/.test(c[i]) ? '' : c[i]));
          continue;
        }
        const dot = c[i + 1] === '़';
        out += dot ? (DOTTED[c[i]] ?? l) : l;
        if (dot) i++;
        const next = c[i + 1];
        if (c[i] >= 'क' || dot) if (next && !(next in SIGNS)) out += 'a';
      }
      return out;
    })
    .join(' ');
}

/** How else a word of a Hindi, Urdu or Punjabi song is written by those who write it in Latin letters, the likeliest first. */
const WAYS: [RegExp, string][] = [
  [/^(.*[^aeiou])ar$/, '$1er'],
  [/^(.*[^aeiou])er$/, '$1ar'],
  [/aaye?$/, 'aye'],
  [/aye$/, 'aaye'],
  [/aa/, 'a'],
  [/ee/, 'i'],
  [/oo/, 'u'],
];
/** What was typed, spelt as somebody else might: one word of it at a time, at most `most` of them. */
export function respelt(q: string, most = 2): string[] {
  const words = wordsOf(q);
  const out = new Set<string>();
  const from = latin(q);
  if (from) out.add(from.toLowerCase());
  for (const [re, to] of WAYS)
    words.forEach((w, i) => {
      if (w.length > 3 && re.test(w)) out.add([...words.slice(0, i), w.replace(re, to), ...words.slice(i + 1)].join(' '));
    });
  out.delete(words.join(' '));
  return [...out].slice(0, most);
}
