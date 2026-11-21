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
}

export function parseTab(lines: string[]): ParsedTab {
  // Tab text lists the highest string first.
  const parsed = lines.map((l) => {
    const m = /^\s*([A-Ga-g][#b]?)?\s*([|:])?/.exec(l)!;
    return { label: m[1] ?? '', body: l.slice(m[0].length).replace(/–/g, '-') };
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
  return { labels, rows, events, bars, width };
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
