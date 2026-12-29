/** For tests only: what a listener would write of a song that doesn't exist. Two bars before the singing, a part of four that comes back. */
export interface Heard {
  version: number;
  seconds: number;
  key: string;
  capo: { fret: number; shapes: Record<string, string> };
  bpm: number;
  beats: number[];
  bar: { beats: number; sure: number } | null;
  bars: { t: number }[];
  chords: { t: number; end: number; chord: string; sure: number }[];
  sections: { kind: string; t: number; end: number; bar: number; size: number; times: number }[];
}

/** 120 beats a minute, so a bar is 2 s; the first begins at 1 s. `rows`: the chords bar by bar, "A" or "A D" (half a bar each), "N" for none, "A?" for one it isn't sure of. */
export function heardOf(rows: string, sections: { kind: string; bar: number; size: number; times: number }[] = [], shapes: Record<string, string> = { A: 'G', D: 'C', E: 'D', 'F#m': 'Em' }): Heard {
  const bars = rows.split('|').map((x) => x.trim().split(/\s+/));
  const at = (b: number) => 1 + 2 * b;
  const chords: Heard['chords'] = [];
  bars.forEach((names, b) =>
    names.forEach((n, i) => {
      const [t, end] = [at(b) + (2 / names.length) * i, at(b) + (2 / names.length) * (i + 1)];
      const [chord, sure] = [n.replace('?', ''), n.endsWith('?') ? 0.3 : 0.9];
      const last = chords[chords.length - 1];
      if (last?.chord === chord && last.sure === sure) last.end = end;
      else chords.push({ t, end, chord, sure });
    }),
  );
  const seconds = at(bars.length) + 1;
  return {
    version: 1,
    seconds,
    key: 'A',
    capo: { fret: 2, shapes },
    bpm: 120,
    beats: Array.from({ length: bars.length * 4 + 1 }, (_, i) => 1 + i / 2),
    bar: { beats: 4, sure: 0.9 },
    bars: Array.from({ length: bars.length }, (_, b) => ({ t: at(b) })),
    chords,
    sections: sections.map((s) => ({ ...s, t: at(s.bar), end: at(s.bar + s.size * s.times) })),
  };
}

export const heardSong = () =>
  heardOf('A | D | A | D | E | A | A | D | E | A | F#m | F#m D | E? | N', [
    { kind: 'A', bar: 2, size: 4, times: 2 },
  ]);
