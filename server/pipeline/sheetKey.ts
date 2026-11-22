/**
 * Whether two chord sheets of a song SOUND in the same key: each one's chords moved by its own
 * declared shift (capo + tuning), as pitch-class profiles (the aligner's chord templates summed),
 * compared at every rotation. Comparing shift numbers instead is unsound: one sheet may be written
 * in G shapes with capo 1 and another in Ab shapes with no capo, and they sound the same.
 */
import { chordTemplate, type SheetChord } from './chordTemplate';

export function soundingProfile(chords: SheetChord[], shift: number): number[] {
  const p = new Array(12).fill(0);
  for (const c of chords) {
    if (!c.pcs.length) continue;
    const t = chordTemplate(c);
    for (let i = 0; i < 12; i++) p[(((i + shift) % 12) + 12) % 12] += t[i];
  }
  const n = Math.hypot(...p) || 1;
  return p.map((x) => x / n);
}

/** The rotation of `b` that best matches `a` (0: same key), and by how much it beats the next. */
export function keyAgreement(a: number[], b: number[]): { offset: number; margin: number } {
  const cos = (r: number) => a.reduce((s, x, i) => s + x * b[(i - r + 12) % 12], 0);
  const scores = Array.from({ length: 12 }, (_, r) => ({ r, c: cos(r) })).sort((x, y) => y.c - x.c);
  const off = scores[0].r > 6 ? scores[0].r - 12 : scores[0].r;
  return { offset: off, margin: Math.round((scores[0].c - scores[1].c) * 1000) / 1000 };
}
