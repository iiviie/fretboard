import { decodeEntities } from './entities';
import { parseChord } from './music';
import { repeatOf } from './tabs';

/** A chord placed at a character column of the line it belongs to. */
export interface ChordAt {
  chord: string;
  col: number;
  /** Sequential id of this chord occurrence in the whole song (for playback). */
  id: number;
  /** Less sure than the others (chords by ear): it is shown fainter. */
  unsure?: true;
}

export type Line =
  /** `sung`: the seconds it is sung from and until, where they are known of the line itself (src/lib/earSheet.ts). */
  | { kind: 'pair'; chords: ChordAt[]; lyric: string; sung?: [number, number] }
  /** `bars`: which of its chords begin a bar, where the bars are known (src/lib/earSheet.ts). */
  | { kind: 'chords'; chords: ChordAt[]; repeat: number; note: string; bars?: number[] }
  /** `t`: the second it is sung at, where that is known. */
  | { kind: 'lyric'; text: string; t?: number; sung?: [number, number] }
  | { kind: 'tab'; lines: string[] }
  | { kind: 'blank' };

/** The line being sung at a moment (and a second after it, if no other has begun); null where nobody sings, or the sheet doesn't say. */
export function sungAt(sections: { lines: Line[] }[], t: number): Line | null {
  let on: Line | null = null;
  for (const s of sections)
    for (const l of s.lines) {
      if ((l.kind !== 'pair' && l.kind !== 'lyric') || !l.sung) continue;
      if (l.sung[0] > t) return on;
      on = t < l.sung[1] + 1 ? l : null;
    }
  return on;
}

export interface Section {
  label: string | null;
  lines: Line[];
}

/**
 * In a chord's place where none is told: none sounds, or the program that listened isn't sure (chords by ear).
 * It has its moment like any chord, and the one before it ends there.
 */
export const REST = '–';

const HEADER_WORDS =
  /^(intro|verse|chorus|pre[- ]?chorus|post[- ]?chorus|bridge|outro|solo|interlude|instrumental|hook|refrain|riff|tag|coda|ending|break|middle 8|fill)\b/i;

const DECOR = /^(\||\|\||:\||\|:|x\d+|\d+x|\(x?\d+x?\)|\(|\)|-+|\/|%|\.+|n\.?c\.?|\*+|>)$/i;

const TAB_LINE = /^\s*([A-Ga-g][#b]?)?\s*[|:]?[-–0-9|hpbrxs/\\~*().=<>^ tvPHBRX]{6,}\|?\s*$/;

export function isTabLine(line: string): boolean {
  if (!TAB_LINE.test(line)) return false;
  const dashes = (line.match(/[-–]/g) ?? []).length;
  return dashes >= 4 && dashes / line.trim().length > 0.35;
}

interface RawToken {
  chord: string;
  col: number;
}

/** Pull UG [ch]X[/ch] markers out of a line. */
function extractMarked(line: string): { text: string; chords: RawToken[] } {
  const chords: RawToken[] = [];
  let text = '';
  const re = /\[ch\](.*?)\[\/ch\]/g;
  let last = 0;
  let m: RegExpExecArray | null;
  while ((m = re.exec(line))) {
    text += line.slice(last, m.index);
    chords.push({ chord: m[1].trim(), col: text.length });
    text += m[1];
    last = m.index + m[0].length;
  }
  text += line.slice(last);
  return { text, chords };
}

/** Find chord tokens in a plain line, or null if the line isn't a chord line. */
function detectChordLine(line: string): RawToken[] | null {
  const tokens: RawToken[] = [];
  const re = /\S+/g;
  let m: RegExpExecArray | null;
  let decor = 0;
  while ((m = re.exec(line))) {
    const tok = m[0];
    if (parseChord(tok)) tokens.push({ chord: tok, col: m.index });
    else if (DECOR.test(tok)) decor++;
    else return null;
  }
  return tokens.length && tokens.length >= decor / 2 ? tokens : null;
}

function headerLabel(line: string): string | null {
  const t = line.trim();
  const bracket = /^\[([^\]]{1,40})\]$/.exec(t);
  if (bracket && !/^\/?(ch|tab)$/i.test(bracket[1])) return bracket[1].trim();
  if (t.length <= 30 && HEADER_WORDS.test(t) && (/:$/.test(t) || t.split(/\s+/).length <= 3)) return t.replace(/:$/, '').trim();
  return null;
}

/**
 * A chord-definition line: chord names with their fingerings ("C#  x4666x", "F(b5) = 1x1211",
 * "Am: x 0 2 2 1 0"), not chords that are played. `rest`: the line with its chords blanked out.
 */
export function isChordDefinition(rest: string): boolean {
  const words = rest.replace(/[=:()[\]]/g, ' ').trim().split(/\s+/).filter(Boolean);
  if (!words.length) return false;
  const finger = /^(?:[x0-9]-?){4,6}$/i;
  if (words.every((w) => finger.test(w.replace(/-$/, '')) || DECOR.test(w))) return words.some((w) => finger.test(w.replace(/-$/, '')));
  // Fingering written one string at a time: "x 4 6 6 6 x".
  const singles = words.filter((w) => /^[x0-9]{1,2}$/i.test(w));
  return singles.length >= 4 && singles.length <= 6 && singles.length === words.length && singles.some((w) => /x/i.test(w) || /\d/.test(w));
}

/** A note set off from the music ("** play … instead **", "(… capo …)"), not a lyric. */
const isNote = (s: string) => /^\s*(\*.*\*|\(.*\))\s*$/.test(s) || /^\s*_{2,}/.test(s);

/**
 * Chord names written in a case that can only be a typo given the rest of the sheet ("AM" once
 * among 41 "Am"), mapped to the form the sheet uses: same letters, at most a tenth as often as a
 * form used at least 5 times.
 */
export function caseTypos(names: string[]): Map<string, string> {
  const count = new Map<string, number>();
  for (const n of names) count.set(n, (count.get(n) ?? 0) + 1);
  const groups = new Map<string, string[]>();
  for (const n of count.keys()) groups.set(n.toLowerCase(), [...(groups.get(n.toLowerCase()) ?? []), n]);
  const out = new Map<string, string>();
  for (const forms of groups.values()) {
    if (forms.length < 2) continue;
    const [top, ...rest] = [...forms].sort((a, b) => count.get(b)! - count.get(a)! || a.localeCompare(b));
    const n = count.get(top)!;
    if (n < 5) continue;
    for (const f of rest) if (count.get(f)! * 10 <= n) out.set(f, top);
  }
  return out;
}

/** Parse UG wiki markup or plain "chords over lyrics" text into sections. */
export function parseSheet(input: string): Section[] {
  const text = decodeEntities(input.replace(/\r\n?/g, '\n').replace(/\[\/?tab\]/g, ''));
  const raw = text.split('\n');
  const sections: Section[] = [{ label: null, lines: [] }];
  let id = 0;
  const cur = () => sections[sections.length - 1];
  const mk = (tokens: RawToken[]): ChordAt[] => tokens.map((t) => ({ ...t, id: id++ }));
  // Before the first section heading: where chord definitions and notes about the chords live.
  let inHeader = true;

  for (let i = 0; i < raw.length; i++) {
    const line = raw[i].replace(/\t/g, '    ').replace(/\s+$/, '');

    if (!line.trim()) {
      const lines = cur().lines;
      if (lines.length && lines[lines.length - 1].kind !== 'blank') lines.push({ kind: 'blank' });
      continue;
    }

    const label = headerLabel(line.replace(/\[\/?ch\]/g, ''));
    if (label) inHeader = false;
    if (label) {
      trimBlank(cur());
      sections.push({ label, lines: [] });
      continue;
    }

    if (isTabLine(line)) {
      const block = [line];
      while (i + 1 < raw.length && isTabLine(raw[i + 1].replace(/\s+$/, ''))) block.push(raw[++i].replace(/\s+$/, ''));
      if (block.length >= 2) {
        // A tab that just carries on from the previous one (only blank lines between)
        // is the same riff: join them so it can re-flow to any screen width.
        const lines = cur().lines;
        let k = lines.length - 1;
        while (k >= 0 && lines[k].kind === 'blank') k--;
        const prev = lines[k];
        // A block marked "x3" is played on its own that many times: never joined to its neighbours.
        if (prev && prev.kind === 'tab' && prev.lines.length === block.length && repeatOf(prev.lines) === 1 && repeatOf(block) === 1) {
          lines.length = k + 1;
          prev.lines = prev.lines.map((l, j) => l.replace(/\s+$/, '') + block[j].replace(/^\s*([A-Ga-g][#b]?)?\s*[|:]?/, ''));
        } else lines.push({ kind: 'tab', lines: block });
        continue;
      }
      i -= block.length - 1;
    }

    const marked = line.includes('[ch]') ? extractMarked(line) : null;
    let chordTokens: RawToken[] | null = null;
    let leftover = '';
    if (marked && isChordDefinition(removeChords(marked.text, marked.chords))) {
      // "C#  x4666x": how to play a chord, not a chord that is played.
      cur().lines.push({ kind: 'lyric', text: marked.text });
      continue;
    }
    if (marked) {
      // A marked line is a chord line if what's left (besides chords) is decoration.
      const rest = removeChords(marked.text, marked.chords);
      const words = rest.trim().split(/\s+/).filter(Boolean);
      if (words.every((w) => DECOR.test(w))) {
        chordTokens = marked.chords;
        leftover = words.join(' ');
      } else {
        // Chords written inline inside the lyric: "[ch]G[/ch]Hello [ch]C[/ch]world".
        const { lyric, chords } = inlineToPair(marked.text, marked.chords);
        cur().lines.push({ kind: 'pair', chords: mk(chords), lyric });
        continue;
      }
    } else {
      chordTokens = detectChordLine(line);
      if (chordTokens) leftover = removeChords(line, chordTokens).trim().split(/\s+/).filter(Boolean).join(' ');
    }

    if (chordTokens) {
      const next = raw[i + 1]?.replace(/\s+$/, '') ?? '';
      const nextIsLyric =
        next.trim() &&
        !next.includes('[ch]') &&
        !detectChordLine(next) &&
        !headerLabel(next) &&
        !isTabLine(next);
      if (nextIsLyric && inHeader && isNote(next.replace(/\[\/?tab\]/g, ''))) {
        // Chords named in a note before the song starts ("** play these instead of … **"): not played.
        i++;
        cur().lines.push({ kind: 'lyric', text: removeMarks(line) }, { kind: 'lyric', text: decodeEntities(next) });
        continue;
      }
      if (nextIsLyric) {
        i++;
        cur().lines.push({ kind: 'pair', chords: mk(chordTokens), lyric: next.replace(/\t/g, '    ') });
      } else {
        const rep = /(?:^|\s)\(?x\s?(\d+)\)?|(\d+)\s?x\b/i.exec(leftover);
        cur().lines.push({
          kind: 'chords',
          chords: mk(chordTokens),
          repeat: rep ? Math.min(16, Number(rep[1] ?? rep[2])) : 1,
          note: leftover.replace(/\|/g, '').trim(),
        });
      }
      continue;
    }

    cur().lines.push({ kind: 'lyric', text: line });
  }

  sections.forEach(trimBlank);
  const out = sections.filter((s) => s.lines.length || s.label);
  const typos = caseTypos(chordSequence(out).map((c) => c.chord));
  if (typos.size)
    for (const s of out) for (const l of s.lines) if (l.kind === 'pair' || l.kind === 'chords') for (const c of l.chords) c.chord = typos.get(c.chord) ?? c.chord;
  return out;
}

const removeMarks = (line: string) => line.replace(/\[\/?ch\]/g, '');

function trimBlank(s: Section) {
  while (s.lines.length && s.lines[s.lines.length - 1].kind === 'blank') s.lines.pop();
  while (s.lines.length && s.lines[0].kind === 'blank') s.lines.shift();
}

function removeChords(text: string, chords: RawToken[]): string {
  let out = text;
  for (const c of [...chords].sort((a, b) => b.col - a.col)) out = out.slice(0, c.col) + ' '.repeat(c.chord.length) + out.slice(c.col + c.chord.length);
  return out;
}

function inlineToPair(text: string, chords: RawToken[]): { lyric: string; chords: RawToken[] } {
  let lyric = '';
  const out: RawToken[] = [];
  let last = 0;
  for (const c of chords) {
    lyric += text.slice(last, c.col);
    out.push({ chord: c.chord, col: lyric.length });
    last = c.col + c.chord.length;
  }
  lyric += text.slice(last);
  return { lyric, chords: out };
}

/** Every chord occurrence, in order, for playback and chord lists. */
export function chordSequence(sections: Section[]): { chord: string; id: number; repeat: number }[] {
  const out: { chord: string; id: number; repeat: number }[] = [];
  for (const s of sections)
    for (const l of s.lines) {
      if (l.kind === 'pair') l.chords.forEach((c) => out.push({ chord: c.chord, id: c.id, repeat: 1 }));
      if (l.kind === 'chords') {
        for (let r = 0; r < l.repeat; r++) l.chords.forEach((c) => out.push({ chord: c.chord, id: c.id, repeat: r }));
      }
    }
  return out;
}

export function uniqueChords(sections: Section[]): string[] {
  return [...new Set(chordSequence(sections).map((c) => c.chord))];
}

/**
 * Split a lyric line into word groups, each made of pieces with an optional
 * chord on top. Chords past the end of the lyric become empty trailing pieces.
 */
export interface Piece {
  chord: ChordAt | null;
  text: string;
}

export function layoutPair(lyric: string, chords: ChordAt[]): Piece[][] {
  const sorted = [...chords].sort((a, b) => a.col - b.col);
  const words: Piece[][] = [];
  const re = /\s*\S+\s*|\s+/g;
  let m: RegExpExecArray | null;
  let ci = 0;
  while ((m = re.exec(lyric))) {
    const start = m.index;
    const end = start + m[0].length;
    const anchors: ChordAt[] = [];
    while (ci < sorted.length && sorted[ci].col < end) anchors.push(sorted[ci++]);
    const pieces: Piece[] = [];
    let pos = start;
    if (!anchors.length || anchors[0].col > start) {
      const to = anchors.length ? Math.max(start, anchors[0].col) : end;
      pieces.push({ chord: null, text: lyric.slice(start, to) });
      pos = to;
    }
    anchors.forEach((a, k) => {
      const to = k + 1 < anchors.length ? Math.max(pos, anchors[k + 1].col) : end;
      pieces.push({ chord: a, text: lyric.slice(Math.max(pos, a.col <= pos ? pos : a.col), to) });
      pos = to;
    });
    words.push(pieces.filter((p) => p.chord || p.text));
  }
  for (; ci < sorted.length; ci++) words.push([{ chord: sorted[ci], text: '' }]);
  return words;
}

/** Turn a section's lines back into plain text, for copy/export. */
export function sectionText(s: Section, mapChord: (c: string) => string = (c) => c): string {
  const out: string[] = [];
  if (s.label) out.push(`[${s.label}]`);
  for (const l of s.lines) {
    if (l.kind === 'blank') out.push('');
    else if (l.kind === 'lyric') out.push(l.text);
    else if (l.kind === 'tab') out.push(...l.lines);
    else {
      let row = '';
      for (const c of l.chords) {
        const name = mapChord(c.chord);
        row = row.padEnd(c.col, ' ');
        if (row.length > c.col) row += ' ';
        row += name;
      }
      if (l.kind === 'chords' && l.note) row += '  ' + l.note;
      out.push(row);
      if (l.kind === 'pair') out.push(l.lyric);
    }
  }
  return out.join('\n');
}
