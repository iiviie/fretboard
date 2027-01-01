/**
 * Chords as the annotators write them (Harte's names: "A:min7/b3", "G:sus4(b7,9)") in names a guitarist reads and the app can draw. A name says no note
 * that wasn't written down, but for a fifth, which Harte's rarer names leave out; where a chord has more in it than one hand can hold, the least telling notes go
 * first: the 11th, the 9th, the 13th, then the 7th; the third, the altered fifth and the bass stay as long as there is a shape. docs/sources.md, "Old hits", has the list.
 */
import { mod12, noteToPc, qualityIntervals } from '../../src/lib/music';

const KINDS: Record<string, number[]> = {
  maj: [0, 4, 7], min: [0, 3, 7], dim: [0, 3, 6], aug: [0, 4, 8], maj7: [0, 4, 7, 11], min7: [0, 3, 7, 10], '7': [0, 4, 7, 10], dim7: [0, 3, 6, 9], hdim7: [0, 3, 6, 10],
  minmaj7: [0, 3, 7, 11], maj6: [0, 4, 7, 9], min6: [0, 3, 7, 9], '9': [0, 4, 7, 10, 2], maj9: [0, 4, 7, 11, 2], min9: [0, 3, 7, 10, 2], sus4: [0, 5, 7], sus2: [0, 2, 7],
  '11': [0, 4, 7, 10, 2, 5], maj11: [0, 4, 7, 11, 2, 5], min11: [0, 3, 7, 10, 2, 5], '13': [0, 4, 7, 10, 2, 5, 9], maj13: [0, 4, 7, 11, 2, 5, 9], min13: [0, 3, 7, 10, 2, 5, 9],
  // (A power chord, and a bass note with nothing over it.)
  '5': [0, 7], '1': [0],
};
const STEPS = [0, 2, 4, 5, 7, 9, 11];
/** "b7", "#11", "bb13" above the root. */
function degree(d: string): number {
  const m = /^([b#]*)(\d+)$/.exec(d);
  if (!m || Number(m[2]) < 1) throw new Error(`no degree: ${d}`);
  const n = Number(m[2]) - 1;
  return mod12(STEPS[n % 7] + [...m[1]].reduce((s, c) => s + (c === '#' ? 1 : -1), 0));
}

export interface Written {
  root: number;
  bass: number;
  /** What sounds, above the root. */
  tones: Set<number>;
  /** It has a second third: 7(#9). */
  sharpNine: boolean;
}

export function readHarte(name: string): Written {
  const m = /^([A-G][b#]?):([a-z]*\d*)(?:\(([^)]*)\))?(?:\/([b#]*\d+))?$/.exec(name);
  const root = m && noteToPc(m[1]);
  if (!m || root === null || !(m[2] in KINDS)) throw new Error(`no chord: ${name}`);
  const more = (m[3] ?? '').split(',').filter(Boolean);
  const tones = new Set([...KINDS[m[2]], ...more.map(degree)]);
  return { root, bass: mod12(root + (m[4] ? degree(m[4]) : 0)), tones, sharpNine: more.includes('#9') && tones.has(4) };
}

/** What a chord may be called, the plainer first among those that say as much. */
const QUALITIES = [
  '', 'm', '7', 'm7', 'maj7', 'sus4', 'sus2', '5', '6', 'm6', '7sus4', 'add9', 'madd9', '9', 'm9', 'maj9', '69', 'dim', 'dim7', 'm7b5', 'aug', '7sus2', '9sus4', '7#9', '7b9', '7#5', '7b5', '7#11', 'mmaj7',
  'm7add11', 'm11', 'add11', 'madd11', 'maj7#11', '7b13', '7add13', 'maj7add13', 'maj7#5', 'maj7b5',
].map((q) => ({ q, tones: qualityIntervals(q)! }));

/** How much each of a chord's notes tells of it. */
function worth(tone: number, w: Written): number {
  const { tones } = w;
  const third = tones.has(4) || tones.has(3);
  if (tone === 0) return 0;
  if (tone === 7) return 2;
  if (tone === 4 || (tone === 3 && !tones.has(4))) return 1000;
  if (!third && (tone === 5 || tone === 2)) return tone === 5 || !tones.has(5) ? 900 : 8;
  if ((tone === 6 || tone === 8) && !tones.has(7)) return 300;
  if (tone === 10 || tone === 11) return 60;
  if (tone === 9) return tones.has(10) || tones.has(11) ? 14 : 50;
  return tone === 2 ? 12 : tone === 5 ? 6 : 10;
}

/** The qualities this chord may be given, the one that says most of it first. */
export function qualitiesFor(w: Written): string[] {
  const out = QUALITIES.flatMap(({ q, tones }, i) => {
    const wrong = tones.filter((t) => !w.tones.has(t) && !(t === 7 && !w.tones.has(6) && !w.tones.has(8)));
    if (wrong.length) return [];
    return [{ q, score: tones.reduce((s, t) => s + (w.tones.has(t) ? worth(t, w) : 0), 0) - i / 100 }];
  })
    .filter((x, _, all) => x.score >= Math.max(...all.map((y) => y.score)) - 700 || x.q === '5')
    .sort((a, b) => b.score - a.score)
    .map((x) => x.q);
  // (A bass note with a colour no chord has: the note, as a power chord.)
  return out.length ? out : ['5'];
}

/** Every way to name it, the best first: over its bass, then without that. */
export function namesFor(w: Written, spell: (pc: number) => string): string[] {
  const qs = qualitiesFor(w);
  const over = w.bass === w.root ? [] : qs.map((q) => `${spell(w.root)}${q}/${spell(w.bass)}`);
  return [...over, ...qs.map((q) => `${spell(w.root)}${q}`)];
}
