/** From what the networks heard to the song as it is written down (scripts/ear/listen.py's `tell`): the same numbers in give the same song out. src/lib/ear.ts (earFrom) reads it. */
import { barsOf, filled, listen, P, refine, sure, words, type Heard } from './decide';
import { capo, mended, SET } from './mend';
import { diff, mean, median, round } from './num';
import { pulse, type Pulse } from './pulse';
import { keyName, keyOf, namesIn, sections, shown, spell, type Chord, type Section } from './tidy';

const [NO_GUITAR, NO_DRUMS] = [0.25, 0.05]; // a part heard in less of the song than this is as good as not there
const FAST = 110; // without drums, a count faster than this is likely twice the song's own
const ODD = 0.1; // where more of the bars than this are longer or shorter than the others, the count isn't known

export interface Told {
  version: 1;
  seconds: number;
  key: string;
  keyAhead: number;
  centsOff: number;
  bpm: number;
  beats: number[];
  /** As they sound, no capo taken off; "N" is no chord. */
  chords: { t: number; end: number; chord: string; sure: number }[];
  bar: { beats: number; sure: number } | null;
  bars?: { t: number; chords: string[] }[];
  sections?: (Section & { t: number; end: number })[];
  kinds?: Record<string, string[][]>;
  capo?: { fret: number; easy: number; shapes: Record<string, string> };
  noGuitar?: true;
}

/** The same pulse counted half as fast: every other beat, those that more bars begin on. */
function halfTime(p: Pulse): Pick<Pulse, 'beats' | 'bpm'> {
  const odd = p.first.length && mean(p.first.map((i) => i % 2)) > 0.5 ? 1 : 0;
  return { beats: p.beats.filter((_, i) => i % 2 === odd), bpm: p.bpm / 2 };
}

/** Whether the bars go on evenly: where many are of another length than the usual one, the count was lost. */
export function counted(edge: number[], grid: number[]): boolean {
  const long = diff(edge.map((e) => grid[e])).slice(1, -1);
  const usual = median(long);
  return !long.length || long.filter((x) => Math.abs(x / usual - 1) > 0.15).length / long.length <= ODD;
}

export function tell(d: Heard): Told {
  const p = d.beat ? pulse(d.beat) : null;
  const r = listen(d, p);
  const { words: w, key, path } = mended(d, r, (path) => words(d, { ...r, path }, refine(r.joined, r.grid, path)));
  const [tonic, minor] = [key % 12, key >= 12];
  const names = namesIn(tonic, minor);
  const said = [...r.fit].sort((a, b) => b - a);
  const beats = r.grid;
  const chords: Told['chords'] = [];
  for (const o of w) {
    const chord = spell(o.chord, names);
    const s = sure(o.raw);
    const last = chords[chords.length - 1];
    if (last && last.chord === chord && last.sure >= SET.shown === s >= SET.shown) {
      const [a, b] = [last.end - last.t, o.end - o.t];
      last.end = round(o.end, 3);
      last.sure = round((last.sure * a + s * b) / (a + b), 2);
    } else chords.push({ t: round(o.t, 3), end: round(o.end, 3), chord, sure: round(s, 2) });
  }
  const out: Told = {
    version: 1,
    seconds: round(d.seconds, 2),
    key: keyName(tonic, minor),
    keyAhead: round(said[0] - said[1], 2),
    centsOff: round(100 * d.tune, 0),
    bpm: round(p ? p.bpm : 60 / median(diff(beats)), 1),
    beats: beats.slice(0, -1).map((x) => round(x, 3)),
    chords,
    bar: null,
  };
  let edge = p && p.sure >= P.trust ? barsOf(r.place) : null;
  let whole = !!p && p.sure >= P.trust && counted(edge ?? [], r.grid);
  if (p && (d.there?.drums ?? 1) < NO_DRUMS && p.bpm > FAST) {
    // Nobody beats the time: what was counted is as likely the half beats, and then the bars are half bars. No bars, and the slower count.
    const slow = halfTime(p);
    whole = false;
    out.bpm = round(slow.bpm, 1);
    out.beats = slow.beats.map((x) => round(x, 3));
  }
  if (whole) out.bar = { beats: p!.size, sure: p!.sure };
  else edge = null;
  if ((d.there?.guitar ?? 1) < NO_GUITAR) out.noGuitar = true;
  if (edge) {
    const at = edge;
    const bars = at.slice(1).map((b, i) => {
      const a = at[i];
      const n: string[] = [];
      for (const o of w) {
        const over = ((Math.min(o.end, beats[b]) - Math.max(o.t, beats[a])) / (beats[b] - beats[a])) * (b - a);
        const chord = spell(o.chord, names);
        if (over > 0.75 && n[n.length - 1] !== chord) n.push(chord); // what only hangs over from the bar before isn't of this one
      }
      return { t: round(beats[a], 3), chords: n };
    });
    const parts = sections(filled(path, r.long, at));
    out.bars = bars;
    out.sections = parts.map((s) => ({ ...s, t: round(beats[at[s.from]], 3), end: round(beats[at[s.to]], 3) }));
    out.kinds = shown(parts, bars.map((b) => b.chords));
  }
  // The capo is chosen for the chords the song is made of; one that is heard for a moment has no say in it.
  const time = new Map<string, [Chord, number]>();
  for (const o of w) if (o.chord) time.set(keyOf(o.chord), [o.chord, (time.get(keyOf(o.chord))?.[1] ?? 0) + o.end - o.t]);
  const all = [...time.values()].reduce((a, [, t]) => a + t, 0);
  const made = [...time.values()].filter(([, t]) => t >= 0.02 * all);
  const c = capo(made, key);
  if (c) out.capo = { fret: c.fret, easy: c.easy, shapes: Object.fromEntries(made.map(([x]) => [spell(x, names), c.shapes.get(keyOf(x))!])) };
  return out;
}
