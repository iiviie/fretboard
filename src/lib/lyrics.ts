/**
 * Words with times: a chord sheet's lyrics, placed on the recording using the
 * times its chords were found at. Each word is timed from the chords around it
 * (chords sit on syllables), so it's close enough to tell where in the song you are.
 */
import type { Section } from './sheet';

export interface TimedWord {
  text: string;
  t: number;
}

export interface LyricLine {
  section: string;
  start: number;
  end: number;
  words: TimedWord[];
}

export function lyricTimeline(sections: Section[], changeOf: (chordId: number) => number | null): LyricLine[] {
  // First pass: every line with words, timed where its chords are.
  const raw: { section: string; text: string; anchors: { col: number; t: number }[] }[] = [];
  for (const s of sections)
    for (const l of s.lines) {
      if (l.kind === 'pair' && l.lyric.trim()) {
        const anchors = l.chords.map((c) => ({ col: c.col, t: changeOf(c.id) })).filter((a): a is { col: number; t: number } => a.t !== null);
        raw.push({ section: s.label ?? '', text: l.lyric, anchors });
      } else if (l.kind === 'lyric' && l.text.trim()) raw.push({ section: s.label ?? '', text: l.text, anchors: [] });
    }

  // Line starts: from the first chord; lines without chords sit between their neighbours.
  const starts: (number | null)[] = raw.map((r) => (r.anchors.length ? Math.min(...r.anchors.map((a) => a.t)) : null));
  for (let i = 0; i < starts.length; i++) {
    if (starts[i] !== null) continue;
    let j = i;
    while (j < starts.length && starts[j] === null) j++;
    const before = i > 0 ? (starts[i - 1] as number) : null;
    const after = j < starts.length ? (starts[j] as number) : null;
    if (before === null && after === null) continue;
    for (let k = i; k < j; k++) {
      const f = (k - i + 1) / (j - i + 1);
      starts[k] = before === null ? (after as number) - (j - k) * 3 : after === null ? before + (k - i + 1) * 3 : before + f * (after - before);
    }
  }

  const out: LyricLine[] = [];
  raw.forEach((r, i) => {
    const start = starts[i];
    if (start === null) return;
    const nextStart = starts.slice(i + 1).find((x) => x !== null && x > start) ?? start + 4;
    const end = Math.min(nextStart, start + 12);
    // Anchor points along the line: (character column, time), from start to end.
    const pts = [{ col: 0, t: start }, ...r.anchors.filter((a) => a.col > 0), { col: Math.max(r.text.length, 1), t: end }].sort((a, b) => a.col - b.col);
    const timeAt = (col: number) => {
      let k = 1;
      while (k < pts.length - 1 && pts[k].col < col) k++;
      const a = pts[k - 1];
      const b = pts[k];
      return b.col === a.col ? a.t : a.t + ((col - a.col) * (b.t - a.t)) / (b.col - a.col);
    };
    const words: TimedWord[] = [];
    const re = /\S+/g;
    let m: RegExpExecArray | null;
    while ((m = re.exec(r.text))) words.push({ text: m[0], t: timeAt(m.index) });
    // Never let a word run backwards in time.
    for (let k = 1; k < words.length; k++) words[k].t = Math.max(words[k].t, words[k - 1].t + 0.05);
    out.push({ section: r.section, start, end, words });
  });
  return out;
}

/**
 * The line whose start times bracket t (the last line starting at or before it: -1 before the
 * first), and whether it is being sung (t within its span, plus the same 1.5 s grace lyricAt
 * gives) or the song has moved past it into a gap. Never throws, for any t.
 */
export function lineAt(lines: LyricLine[], t: number): { line: number; sung: boolean } {
  let line = -1;
  if (Number.isFinite(t)) for (let i = 0; i < lines.length && lines[i].start <= t; i++) line = i;
  return { line, sung: line >= 0 && t <= lines[line].end + 1.5 };
}

/** The line and word sounding at time t (-1 when before / between lines). */
export function lyricAt(lines: LyricLine[], t: number): { line: number; word: number } {
  let line = -1;
  for (let i = 0; i < lines.length; i++) if (lines[i].start <= t) line = i;
  if (line < 0 || t > lines[line].end + 1.5) return { line: -1, word: -1 };
  let word = -1;
  lines[line].words.forEach((w, k) => {
    if (w.t <= t) word = k;
  });
  return { line, word };
}
