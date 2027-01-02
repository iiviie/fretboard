/**
 * Words with times: a chord sheet's lyrics, placed on the recording using the
 * times its chords were found at. Each word is timed from the chords around it
 * (chords sit on syllables), so it's close enough to tell where in the song you are.
 */
import type { Section } from './sheet';

export interface TimedWord {
  text: string;
  t: number;
  /** Where each of its syllables begins, its letter and its moment, where a sheet says so (an old song's: src/lib/oldHits.ts). */
  parts?: [letter: number, t: number][];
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

/* ---------------- LRCLIB & sheet lyric reconciliation ---------------- */

export interface RawSyncedLine {
  start: number;
  end: number;
  text: string;
}

const normLine = (s: string) =>
  s
    .toLowerCase()
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim();

/** Convert raw `[start, end, text]` LRCLIB lines into Fretboard's word-timed `LyricLine[]`. */
export function lrcToLyricLines(
  raw: RawSyncedLine[],
  opts: { offsetSec?: number; scale?: number; sectionAt?: (t: number) => string } = {},
): LyricLine[] {
  const offset = opts.offsetSec ?? 0;
  const scale = opts.scale ?? 1;
  const out: LyricLine[] = [];
  for (const r of raw) {
    const text = r.text.trim();
    if (!text) continue;
    const start = Math.max(0, r.start * scale + offset);
    const end = Math.max(start + 0.35, r.end * scale + offset);
    const tokens = text.split(/\s+/).filter(Boolean);
    if (!tokens.length) continue;
    const weights = tokens.map((tok) => Math.max(2, tok.replace(/[^\p{L}\p{N}]/gu, '').length || tok.length));
    const totalW = weights.reduce((a, b) => a + b, 0);
    const span = Math.max(0.25, end - start);
    let acc = 0;
    const words: TimedWord[] = tokens.map((tok, idx) => {
      const t = start + (span * acc) / totalW;
      acc += weights[idx];
      return { text: tok, t: Math.round(t * 1000) / 1000 };
    });
    for (let k = 1; k < words.length; k++) words[k].t = Math.max(words[k].t, words[k - 1].t + 0.05);
    out.push({
      section: opts.sectionAt ? opts.sectionAt(start) : '',
      start: Math.round(start * 1000) / 1000,
      end: Math.round(end * 1000) / 1000,
      words,
    });
  }
  return out;
}

/**
 * Estimate a global offset (seconds) between LRCLIB lines and chord-synced sheet lines by
 * matching overlapping lyric text. Catches extra/trimmed intros on YouTube/SoundCloud uploads.
 */
export function estimateLyricOffset(lrc: RawSyncedLine[], sheet: LyricLine[]): { offsetSec: number; matched: number } {
  if (!lrc.length || !sheet.length) return { offsetSec: 0, matched: 0 };
  const sheetNorms = sheet.map((l) => ({
    start: l.start,
    words: new Set(normLine(l.words.map((w) => w.text).join(' ')).split(' ').filter((w) => w.length >= 2)),
  }));
  const diffs: number[] = [];
  for (const r of lrc) {
    const lw = new Set(normLine(r.text).split(' ').filter((w) => w.length >= 2));
    if (lw.size < 2) continue;
    let best: { diff: number; overlap: number } | null = null;
    for (const s of sheetNorms) {
      if (s.words.size < 2) continue;
      let hit = 0;
      for (const w of lw) if (s.words.has(w)) hit++;
      const overlap = hit / Math.max(1, new Set([...lw, ...s.words]).size);
      if (overlap < 0.55) continue;
      const diff = s.start - r.start;
      if (Math.abs(diff) > 12) continue;
      if (!best || overlap > best.overlap || (overlap === best.overlap && Math.abs(diff) < Math.abs(best.diff))) {
        best = { diff, overlap };
      }
    }
    if (best) diffs.push(best.diff);
  }
  if (diffs.length < 3) return { offsetSec: 0, matched: diffs.length };
  diffs.sort((a, b) => a - b);
  const q1 = diffs[Math.floor(diffs.length * 0.25)];
  const med = diffs[Math.floor(diffs.length * 0.5)];
  const q3 = diffs[Math.floor(diffs.length * 0.75)];
  // Only shift when matched lines tightly agree (IQR <= 1.8s) and offset is meaningful (>= 0.4s)
  if (q3 - q1 > 1.8 || Math.abs(med) < 0.4) return { offsetSec: 0, matched: diffs.length };
  return { offsetSec: Math.round(med * 100) / 100, matched: diffs.length };
}

/**
 * Whether what was measured of a song's words (`LyricSyncInfo`) was measured with these: LRCLIB can answer with another
 * version later, and a shift says nothing of that one. One measured before that was kept (no `words`) is taken as it is.
 */
export const measuredWith = (sync: { words?: { lines: number; first: number } }, lrc: { start: number }[] | null | undefined): boolean =>
  !sync.words || !lrc?.length || (lrc.length === sync.words.lines && Math.abs(lrc[0].start - sync.words.first) <= 0.05);

/**
 * Reconcile live LRCLIB vocal-timed lyrics with chord-sheet lyrics:
 * - Uses LRCLIB's real vocal timestamps (adjusted by vocal-measured or sheet-estimated offset)
 *   so lyrics don't drift off the voice, don't break on "[Chorus x2]", and work even on Songsterr
 *   tabs with no linked chord sheet.
 * - Inherits section names ("Verse 1", "Chorus", …) from the sheet when available.
 * - Falls back seamlessly to sheet lyrics whenever LRCLIB has no match.
 */
export function reconcileLyrics(
  lrc: RawSyncedLine[] | null | undefined,
  sheet: LyricLine[] | null | undefined,
  opts: { offsetSec?: number; scale?: number; sectionAt?: (t: number) => string } = {},
): { lines: LyricLine[]; source: 'lrclib' | 'reconciled' | 'sheet'; offsetSec: number } {
  const hasLrc = !!lrc && lrc.length >= 2;
  const hasSheet = !!sheet && sheet.length > 0;
  if (!hasLrc) return { lines: hasSheet ? sheet! : [], source: 'sheet', offsetSec: 0 };

  const offset =
    opts.offsetSec !== undefined
      ? opts.offsetSec
      : hasSheet
        ? estimateLyricOffset(lrc!, sheet!).offsetSec
        : 0;

  const sectionFromSheet = (t: number): string => {
    if (opts.sectionAt) {
      const s = opts.sectionAt(t);
      if (s) return s;
    }
    if (!hasSheet) return '';
    let label = '';
    for (const l of sheet!) {
      if (l.start <= t + 0.5 && l.section) label = l.section;
      else if (l.start > t + 0.5) break;
    }
    return label;
  };

  const lines = lrcToLyricLines(lrc!, { offsetSec: offset, scale: opts.scale ?? 1, sectionAt: sectionFromSheet });
  return { lines, source: hasSheet ? 'reconciled' : 'lrclib', offsetSec: offset };
}
