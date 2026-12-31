/**
 * Repeats and their endings, played out: what a Guitar Pro file writes once is in the tab as often as it is
 * heard, so the tab runs as long as the song (src/lib/gp5.ts, src/lib/gpif.ts). Jumps (da capo, coda) aren't followed.
 *
 * - A repeat goes back to its own start. Inside another one it is played in full each time that comes round.
 * - A repeat sign with no start of its own goes back to where the repeat before it began, or to the top.
 * - An ending runs on over the bars after it with no mark, up to the repeat sign. The other times all of it is
 *   left out; the sign counts even then, once the ending for this time has been played.
 * - A repeat whose endings would leave a bar out altogether is played as it is written.
 */

/** What a bar of the song says for every part. */
export interface RepeatBar {
  start?: boolean;
  /** How many times it is played in all, where a repeat ends here. */
  end?: number;
  /** The times round this bar is for (1, 2 …), where it is an ending. */
  endings?: number[];
}

/** Guitar Pro has eight endings; a higher one is a slip in the file. */
const MAX_ENDING = 8;

interface Repeat {
  from: number;
  /** Its last bar. */
  to: number;
  /** A repeat sign of its own was met; and one that stood under an ending, with another ending to come. */
  closed: boolean;
  ended: boolean;
  /** The last ending it has. */
  most: number;
  /** By time round: the last bar that is an ending for it. */
  last: Map<number, number>;
  time: number;
}

/** Endings marked on their first bar only, written on every bar they have. */
function spread(bars: RepeatBar[]): (number[] | null)[] {
  const said = bars.map((b) => {
    const m = b.endings?.filter((n) => n >= 1 && n <= MAX_ENDING);
    return m?.length ? m : null;
  });
  const marks = [...said];
  /** An ending since the last start has its repeat sign: an ending for the first time is then another repeat's. */
  let closed = false;
  for (let i = 0; i < bars.length; i++) {
    if (bars[i].start) closed = false;
    if (!said[i]) continue;
    if (bars[i].end) {
      closed = true;
      continue;
    }
    let e = i + 1;
    while (e < bars.length && !said[e] && !bars[e].start && !bars[e].end) e++;
    if (e < bars.length && !bars[e].start) {
      if (!said[e]) {
        marks.fill(said[i], i + 1, e + 1);
        closed = true;
      } else if (!closed || !said[e]!.includes(1)) marks.fill(said[i], i + 1, e);
      else closed = false;
    }
    i = e - 1;
  }
  return marks;
}

/** The repeats a song has, and the one each ending and each repeat sign belongs to. */
function repeatsOf(bars: RepeatBar[], marks: (number[] | null)[]): { repeats: Repeat[]; of: (Repeat | undefined)[] } {
  const repeats: Repeat[] = [];
  /** The repeats a bar is in, the innermost last; and where a sign without a start goes back to, outside of all of them. */
  const open: Repeat[] = [];
  let top = 0;
  const of: (Repeat | undefined)[] = [];
  const begin = (from: number) => {
    const r: Repeat = { from, to: bars.length - 1, closed: false, ended: false, most: 0, last: new Map(), time: 1 };
    repeats.push(r);
    open.push(r);
  };
  const finish = (to: number, next: number) => {
    open.pop()!.to = to;
    if (!open.length) top = next;
  };
  /** Whether a repeat with a sign before bar `i` goes on there: with another ending at once, or one it hasn't had yet after a few bars for every time. */
  const goesOn = (r: Repeat, i: number) => {
    let e = i;
    while (e < bars.length && !marks[e] && !bars[e].start && !bars[e].end) e++;
    const next = e < bars.length && !bars[e].start ? marks[e] : null;
    return !!next && (e === i || (!next.includes(1) && next.some((n) => !r.last.has(n))));
  };
  let looked = -1;
  bars.forEach((b, i) => {
    const now = open[open.length - 1];
    // After its last ending, which needs no sign, a repeat is over.
    if (now?.ended && (b.start || (!marks[i] && i > looked))) finish(i - 1, i);
    if (b.start) begin(i);
    const mark = marks[i];
    if (!mark && !b.end) return;
    if (!open.length) begin(top);
    const r = (of[i] = open[open.length - 1]);
    for (const n of mark ?? []) {
      r.most = Math.max(r.most, n);
      r.last.set(n, i);
    }
    if (!b.end) return;
    r.closed = true;
    if (mark && goesOn(r, i + 1)) {
      r.ended = true;
      // (The bars up to that ending are the repeat's.)
      for (looked = i; !marks[looked + 1]; ) looked++;
    } else finish(i, mark ? i + 1 : r.from);
  });
  return { repeats, of };
}

/** The bars in the order they are played, by index. `max`: how many that may be; undefined for more. */
export function playedBars(bars: RepeatBar[], max: number): number[] | undefined {
  const marks = spread(bars);
  const { repeats, of } = repeatsOf(bars, marks);
  const play = (): number[] | undefined => {
    const out: number[] = [];
    for (let i = 0; i < bars.length; i++) {
      const r = of[i];
      // (Endings that no sign ever ends are bars like any other.)
      const played = !marks[i] || !r!.closed || marks[i]!.includes(r!.time);
      if (played && out.push(i) > max) return undefined;
      const end = bars[i].end;
      if (!r?.closed || !end || r.time >= Math.max(end, r.most)) continue;
      if (!played) {
        const own = r.last.get(r.time);
        if (own === undefined ? r.most < r.time : own > i) continue;
      }
      r.time++;
      for (const x of repeats) if (x !== r && x.from >= r.from && x.to <= i) x.time = 1;
      i = r.from - 1;
    }
    return out;
  };
  const missing = (out: number[]) => {
    const heard = new Set(out);
    return bars.flatMap((_, i) => (heard.has(i) ? [] : [i]));
  };
  const out = play();
  const left = out && missing(out);
  if (!left?.length) return out;
  // As written, then: only the repeats it is about, if that is enough.
  for (const i of left) if (of[i]) of[i]!.closed = false;
  for (const r of repeats) r.time = 1;
  const again = play();
  return again && missing(again).length ? bars.map((_, i) => i) : again;
}
