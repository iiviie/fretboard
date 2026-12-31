/**
 * Repeats and their endings, played out: what a Guitar Pro file writes once is in the tab as often as it is
 * heard, so the tab runs as long as the song (src/lib/gp5.ts, src/lib/gpif.ts). Jumps (da capo, coda) aren't followed.
 */

/** What a bar of the song says for every part. */
export interface RepeatBar {
  start?: boolean;
  /** How many times it is played in all, where a repeat ends here. */
  end?: number;
  /** The times round this bar is for (1, 2 …), where it is an ending. */
  endings?: number[];
}

/**
 * The bars in the order they are played, by index. `max`: how many that may be; undefined for more.
 * A song whose signs would leave a bar out altogether is played as it is written.
 */
export function playedBars(bars: RepeatBar[], max: number): number[] | undefined {
  const marks = bars.map((b) => (b.endings?.length ? b.endings : null));
  // An ending of several bars may be marked on its first only: it runs to the repeat sign when the next ending starts right after that.
  for (let i = 0; i < bars.length; i++) {
    if (!marks[i] || bars[i].end) continue;
    let e = i + 1;
    while (e < bars.length && !marks[e] && !bars[e].start && !bars[e].end) e++;
    if (e < bars.length && !marks[e] && !bars[e].start && marks[e + 1]) marks.fill(marks[i], i + 1, e + 1);
    i = e - 1;
  }
  const last = marks.map((m) => Math.max(0, ...(m ?? [])));
  const out: number[] = [];
  let [from, time, closed] = [0, 1, 0];
  const again = (i: number) => ([from, time] = [i, 1]);
  for (let i = 0; i < bars.length; i++) {
    const mark = marks[i];
    if (mark && !mark.includes(time)) continue;
    // A new repeat starts: at its sign, or after the last ending of the one before.
    if ((bars[i].start && i !== from) || (time > 1 && i > closed && !mark && marks[i - 1])) again(i);
    out.push(i);
    if (out.length > max) return undefined;
    const end = bars[i].end;
    if (!end) continue;
    let times = end;
    for (let j = from; j < bars.length && !(j > from && bars[j].start) && (j <= i || marks[j]); j++) times = Math.max(times, last[j]);
    if (time < times) {
      time++;
      closed = i;
      i = from - 1;
    } else again(i + 1);
  }
  return new Set(out).size === bars.length ? out : bars.map((_, i) => i);
}
