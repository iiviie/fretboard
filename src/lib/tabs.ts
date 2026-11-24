/** Parse ASCII guitar tablature into timed note events. */

export interface TabNote {
  string: number; // 0 = lowest string
  fret: number;
  tech: string; // h, p, /, \, b, ~ … that follows the note
}

export interface TabEvent {
  col: number;
  notes: TabNote[];
}

export interface ParsedTab {
  /** String labels low → high, e.g. ["E","A","D","G","B","e"]. */
  labels: string[];
  /** The note area of each string, low → high, all padded to the same width. */
  rows: string[];
  events: TabEvent[];
  bars: number[];
  width: number;
  /** How many times the block is played: a repeat mark after a line ("x3", "(x3)", "3x", "×3"), else 1. */
  repeat: number;
}

/**
 * A repeat mark ending a tab line, set off from the notes by a bar line or a space: `|---| x3`,
 * `|---|x3`, `--- (x2)`, `| 3x`, `|×4`. Never `-3x` or `--x3` (notes, a muted string).
 */
const REPEAT = /(\||\s)\s*\(?\s*(?:[x×]\s*(\d{1,2})|(\d{1,2})\s*[x×])\s*\)?\s*$/i;

/** The repeat count a tab block's lines carry (1 when none): "x3" after a line's notes. */
export function repeatOf(lines: string[]): number {
  let n = 1;
  for (const l of lines) {
    const r = REPEAT.exec(l.replace(/^\s*([A-Ga-g][#b]?)?\s*[|:]?/, ''));
    if (r) n = Math.max(n, Number(r[2] ?? r[3]));
  }
  return n;
}

export function parseTab(lines: string[]): ParsedTab {
  // Tab text lists the highest string first.
  let repeat = 1;
  const parsed = lines.map((l) => {
    const m = /^\s*([A-Ga-g][#b]?)?\s*([|:])?/.exec(l)!;
    let body = l.slice(m[0].length).replace(/–/g, '-');
    // "x3" after the notes is how many times to play the block, never a fret 3.
    const r = REPEAT.exec(body);
    if (r) {
      repeat = Math.max(repeat, Number(r[2] ?? r[3]));
      body = body.slice(0, r.index + (r[1] === '|' ? 1 : 0)).trimEnd();
    }
    return { label: m[1] ?? '', body };
  });
  const width = Math.max(...parsed.map((p) => p.body.length));
  const rows = parsed.map((p) => p.body.padEnd(width, '-')).reverse();
  const labels = parsed.map((p) => p.label).reverse();

  const byCol = new Map<number, TabNote[]>();
  rows.forEach((row, string) => {
    const re = /\d+/g;
    let m: RegExpExecArray | null;
    while ((m = re.exec(row))) {
      // "12" or "10" is one note; anything bigger is two notes squashed together.
      let digits = m[0];
      let col = m.index;
      while (digits.length) {
        const take = digits.length >= 2 && Number(digits.slice(0, 2)) <= 24 ? 2 : 1;
        const fret = Number(digits.slice(0, take));
        const after = row[col + take] ?? '';
        const list = byCol.get(col) ?? [];
        list.push({ string, fret, tech: /[hpb/\\~r]/.test(after) ? after : '' });
        byCol.set(col, list);
        digits = digits.slice(take);
        col += take;
      }
    }
  });

  const bars: number[] = [];
  for (let c = 0; c < width; c++) if (rows.filter((r) => r[c] === '|').length >= Math.ceil(rows.length / 2)) bars.push(c);

  const events = [...byCol.entries()].sort((a, b) => a[0] - b[0]).map(([col, notes]) => ({ col, notes }));
  return { labels, rows, events, bars, width, repeat };
}

/** Split a tab into systems no wider than maxCols, breaking at bar lines when possible. */
export function splitSystems(tab: ParsedTab, maxCols: number): { from: number; to: number }[] {
  const out: { from: number; to: number }[] = [];
  let from = 0;
  while (from < tab.width) {
    if (tab.width - from <= maxCols) {
      out.push({ from, to: tab.width });
      break;
    }
    const limit = from + maxCols;
    const bar = [...tab.bars].reverse().find((b) => b > from + maxCols * 0.4 && b <= limit);
    let cut = bar !== undefined ? bar + 1 : limit;
    if (bar === undefined) {
      // Break where every string is just a dash, so no note is cut in half.
      for (let c = limit; c > from + maxCols * 0.5; c--) {
        if (tab.rows.every((r) => !/\d/.test(r[c] ?? '') && !/\d/.test(r[c - 1] ?? ''))) {
          cut = c;
          break;
        }
      }
    }
    out.push({ from, to: cut });
    from = cut;
  }
  return out;
}
