/** A chord's pitch classes as the aligner weights them (scripts/sync.py chord_template), normalised. */
export interface SheetChord {
  pcs: number[];
  bass: number | null;
}

export function chordTemplate(c: SheetChord): number[] {
  const t = new Array(12).fill(0);
  c.pcs.forEach((p, i) => (t[((p % 12) + 12) % 12] += i < 3 ? 1 : 0.6));
  if (c.bass !== null) t[((c.bass % 12) + 12) % 12] += 0.5;
  const n = Math.hypot(...t) || 1;
  return t.map((x) => x / n);
}
