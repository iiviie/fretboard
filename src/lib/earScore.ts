/**
 * The tab of a song made by ear alone, as the Score the tab page draws (./flat.ts), with its times in the recording. Bars where the guitar was surely
 * heard hold what it was heard to play; every other bar that has a chord holds an arrangement: the chord's shape, struck in the rhythm heard in that part
 * of the song. An arrangement is not what the guitarist plays, and each bar says which of the two it is (`made`), so that the page can.
 * Pure and fixed: the same in, the same out.
 */
import { EAR_SURE, type Ear, type EarTab } from './ear';
import { behindCapo } from './earSheet';
import type { Score, ScoreEvent, ScoreNote } from './flat';
import type { NoteSync } from './track';
import { voicingsFor, type Shape } from './voicings';

const STANDARD = [40, 45, 50, 55, 59, 64];
/** A moment this little before a beat is on it, s. */
const NEAR = 0.05;
/** Strikes nearer to each other than this, s, with a change of chord between them, are more than hands do for long. */
const HASTE = 0.25;

export type Made = 'heard' | 'arranged' | 'empty';
export interface EarScore {
  score: Score;
  sync: NoteSync;
  made: Made[];
}

/** The song's bars, and the beats each has. Where the listener couldn't tell them, four beats stand for one (`known` false), counted from the first chord. */
export function earBars(ear: Pick<Ear, 'bar' | 'bars' | 'beats' | 'chords' | 'bpm'>): { per: number; bars: number[]; known: boolean } | null {
  if (ear.beats.length < 2) return null;
  if (ear.bar && ear.bars.length > 1) {
    // (Beats counted far too fast before the music begins are no bar of it.)
    const rushed = (i: number) => (ear.bars[i + 1] - ear.bars[i]) / Math.max(1, ear.beats.filter((b) => b > ear.bars[i] - 0.01 && b < ear.bars[i + 1] - 0.01).length) < 30 / ear.bpm;
    let skip = 0;
    while (skip < ear.bars.length - 2 && rushed(skip)) skip++;
    return { per: ear.bar.beats, bars: ear.bars.slice(skip), known: true };
  }
  const first = ear.chords.find((c) => c.chord !== 'N' && c.sure >= EAR_SURE)?.t ?? 0;
  const at = ear.beats.reduce((best, b, i) => (Math.abs(b - first) < Math.abs(ear.beats[best] - first) ? i : best), 0);
  const bars = ear.beats.filter((_, i) => i >= at % 4 && (i - at) % 4 === 0);
  return bars.length > 1 ? { per: 4, bars, known: false } : null;
}

const VALUES: [number, string, number][] = [[4, 'whole', 0], [3, 'half', 1], [2, 'half', 0], [1.5, 'quarter', 1], [1, 'quarter', 0], [0.75, 'eighth', 1], [0.5, 'eighth', 0], [0.25, '16th', 0]];
/** The longest written value that fits in this many beats. */
const named = (dur: number) => VALUES.find(([v]) => v <= dur + 1e-6) ?? VALUES[VALUES.length - 1];

/** Seconds to beats of the recording, and back, on the beats that were heard; on past the last, as fast as those before it. */
function beatAt(beats: number[], t: number) {
  const next = beats.findIndex((b) => b > t);
  const i = next < 0 ? beats.length - 2 : Math.max(0, next - 1);
  return i + (t - beats[i]) / (beats[i + 1] - beats[i]);
}
function timeAt(beats: number[], b: number) {
  const i = Math.max(0, Math.min(beats.length - 2, Math.floor(b)));
  return beats[i] + (b - i) * (beats[i + 1] - beats[i]);
}

const PLAIN: EarTab['rhythm'][number] = { kind: null, grid: 2, hits: [0, 2, 4, 6, 8, 10, 12, 14, 16, 18, 20, 22], way: 'strum' };

/** Which string is struck at place `k` of a picked bar: the one the pattern says, else the bass first, then those above it up and down. */
function picked(shape: Shape, strings: number[] | undefined, k: number) {
  const on = shape.frets.flatMap((f, i) => (f < 0 ? [] : [i]));
  const top = on.slice(1);
  const way = [...top, ...top.slice(1, -1).reverse()];
  return strings ? on[Math.min(strings[k] ?? 0, on.length - 1)] : k === 0 || !way.length ? on[0] : way[(k - 1) % way.length];
}

const note = (string: number, fret: number): ScoreNote => ({ string, fret, tied: false, slide: false });
interface Struck {
  /** Beats into the bar, and the moment in the recording. */
  at: number;
  time: number;
  notes: ScoreNote[];
  /** Of an arranged one: the first of its chord, and whether only the chord's coming puts it there, not the rhythm. */
  first?: boolean;
  change?: boolean;
}

/** Null where there is nothing to strike. */
export function earScore(ear: Ear, tab: EarTab, of: { id: string; title: string; artist: string }): EarScore | null {
  const told = earBars(ear);
  if (!told) return null;
  const { beats } = ear;
  // (A chord heard for a moment only has no shape of its own in ear.capo: it is worked out, or it would sound higher by the capo's frets.)
  const written = behindCapo(ear, tab.capo);
  const chordAt = (t: number, near: number) => ear.chords.find((c) => c.t <= t + near && t + near < c.end && c.chord !== 'N' && c.sure >= EAR_SURE);

  /** What was heard in a bar, each strike on the nearest sixteenth of it, and at its own moment. */
  const asHeard = (notes: EarTab['heard'][number]['notes'], from: number, to: number, b0: number): Struck[] => {
    const out: Struck[] = [];
    for (const [t, , string, fret] of notes) {
      if (t < from - 0.06 || t >= to - 0.06) continue;
      const at = Math.max(0, Math.round((beatAt(beats, t) - b0) * 4) / 4);
      const same = out.find((r) => r.at === at);
      if (!same) out.push({ at, time: t, notes: [note(string, fret)] });
      else if (!same.notes.some((n) => n.string === string)) same.notes.push(note(string, fret));
    }
    return out;
  };
  let last: Ear['chords'][number] | undefined;
  /** The bar's chords in the rhythm of its part. */
  const arranged = (from: number, to: number, b0: number, long: number): Struck[] => {
    const kind = ear.sections.find((s) => s.t <= (from + to) / 2 && (from + to) / 2 < s.end)?.kind ?? null;
    const r = tab.rhythm.find((x) => x.kind === kind) ?? tab.rhythm.find((x) => x.kind === null) ?? PLAIN;
    const out: Struck[] = [];
    let before = '';
    for (let k = 0; k < long * r.grid; k++) {
      const time = timeAt(beats, b0 + k / r.grid);
      // (One that comes just after this place, and well before the next, is struck here: played by a free hand, a change is seldom right on the beat.)
      const c = chordAt(time, Math.max(NEAR, 0.4 * (timeAt(beats, b0 + (k + 1) / r.grid) - time)));
      // (A new chord is struck where it comes, on a beat or halfway to the next, whatever the pattern says.)
      const turns = !!c && c.chord !== before && (k % r.grid === 0 || k % r.grid === r.grid / 2);
      const shape = c && (r.hits.includes(k) || turns) ? voicingsFor(written(c.chord))[0] : undefined;
      if (!shape) continue;
      before = c!.chord;
      const first = c !== last;
      last = c;
      const on = shape.frets.flatMap((fret, string) => (fret < 0 ? [] : [note(string, fret)]));
      const one = turns ? on[0].string : picked(shape, r.strings, Math.max(0, r.hits.indexOf(k)));
      out.push({ at: k / r.grid, time, first, change: turns && !r.hits.includes(k), notes: r.way === 'strum' ? on : on.filter((n) => n.string === one) });
    }
    return out;
  };

  const measures: Score['measures'] = [];
  const times: number[] = [];
  const made: Made[] = [];
  let start = 0;
  const filled = told.bars.map((from, index) => {
    const b0 = Math.round(beatAt(beats, from));
    const next = told.bars[index + 1];
    // (A bar is as long as the next one says: now and then one has a beat more or less.)
    const long = next === undefined ? told.per : Math.max(1, Math.round(beatAt(beats, next)) - b0);
    const to = next ?? timeAt(beats, b0 + long);
    const run = tab.heard.find((h) => h.t <= from + 0.1 && h.end >= to - 0.1);
    return { long, heard: !!run, struck: (run ? asHeard(run.notes, from, to, b0) : arranged(from, to, b0, long)).filter((r) => r.at < long).sort((a, b) => a.at - b.at) };
  });
  // In a fast song a change between two beats stands alone: the strikes of the rhythm right before and after it would leave the hands no time.
  const all = filled.flatMap((b) => b.struck);
  const hasty = new Set(all.filter((x, i) => x.first === false && [all[i - 1], all[i + 1]].some((y) => y?.change && Math.abs(y.time - x.time) < HASTE)));
  filled.forEach(({ long, heard, struck: whole }, index) => {
    const struck = whole.filter((x) => !hasty.has(x));
    const events: ScoreEvent[] = [];
    const add = (at: number, dur: number, notes: ScoreNote[]) => events.push({ t: start + at, dur, notes, rest: !notes.length, type: named(dur)[1], dots: named(dur)[2] });
    if (!struck.length) add(0, long, []);
    else if (struck[0].at > 0) add(0, struck[0].at, []);
    struck.forEach((r, i) => {
      add(r.at, (struck[i + 1]?.at ?? long) - r.at, r.notes.sort((a, b) => a.string - b.string));
      // (Times go forward, also where two strikes were heard almost at once.)
      times.push(Math.round(Math.max(r.time, (times[times.length - 1] ?? -1) + 0.01) * 1000) / 1000);
    });
    measures.push({ index, number: String(index + 1), start, beats: long, events });
    made.push(heard ? 'heard' : struck.length ? 'arranged' : 'empty');
    start += long;
  });
  if (!times.length) return null;
  // Beside bars as they were heard, the arranged ones are fainter.
  if (made.includes('heard')) measures.forEach((m, i) => made[i] === 'arranged' && m.events.forEach((e) => (e.faint = true)));
  return {
    score: {
      id: `ear-${of.id}`,
      title: of.title,
      artist: of.artist,
      subtitle: '',
      arranger: '',
      bpm: Math.round(ear.bpm),
      beatsPerBar: told.per,
      beatType: 4,
      ...(ear.written ? { metre: ear.written.metre } : {}),
      tuning: STANDARD,
      ...(tab.capo ? { capo: tab.capo } : {}),
      measures,
      totalBeats: start,
      melody: 'instrument',
    },
    sync: { times, bars: told.bars, contour: { dt: 0.1, midi: [] }, secondsPerBeat: 60 / ear.bpm, quality: {} },
    made,
  };
}

/**
 * What the page says of how the tab came about: short (a phone's line), whole, and why. `alone`: of a song heard without separated parts (src/lib/hear), where nobody
 * knows which of the strikes are the guitar's; `bars`: whether it could be told where they begin.
 */
export function tabSaid({ made }: Pick<EarScore, 'made'>, { from, rhythm: heard }: Pick<EarTab, 'from' | 'rhythm'>, unsure = false, alone?: { bars: boolean }): { brief: string; said: string; why: string } {
  // (Every beat, or every half of one: what is written where no rhythm was plain to hear. scripts/ear/tab.py, pattern.)
  const even = heard.every(({ grid, hits, way }) => way === 'strum' && hits.every((h, i) => h === i * hits[1]) && [1, 2].includes(grid / hits[1]));
  const rhythm = even ? 'The strum is an even one, not the rhythm of the recording.' : alone ? 'The strum falls where something is struck in most bars, whoever plays it: in your file the guitar isn’t heard apart from the rest.' : from === 'band' ? 'The strum falls where the band is heard in most bars: there is hardly a guitar on the recording.' : 'The strum falls where the guitar is struck in most bars. What else it plays between those is left out.';
  if (alone)
    return {
      brief: `${even ? 'even strum' : 'a strum'}, ${unsure ? 'chords unsure' : alone.bars ? 'not the record’s' : 'bars guessed'}`,
      said: `${even ? 'an even strum' : 'a strum'} of the chords, made by a program, not what the guitarist plays${alone.bars ? '' : ' · bar lines are a guess'}${unsure ? ' · many chords may be wrong' : ''}`,
      why: `A program struck the shape of each chord it heard. ${rhythm} ${alone.bars ? '' : 'Where the bars begin couldn’t be told, so a line stands after every four beats. '}It is a way to play the song, and where a chord is wrong, so is this.`,
    };
  if (!made.includes('heard'))
    return {
      brief: unsure ? 'arranged, chords unsure' : 'arranged from chords',
      said: `arranged from the chords by a program, not what the guitarist plays${unsure ? ' · many chords may be wrong' : ''}`,
      why: `A program struck the shape of each chord it heard. ${rhythm} It is a way to play the song, not what the guitarist on the recording plays, and where a chord is wrong, so is this.`,
    };
  return {
    brief: 'heard and arranged',
    said: 'fainter bars arranged from the chords, the others as a program heard them',
    why: `In the clear bars a program wrote down what it heard the guitar play, and it may be wrong. The fainter ones are an arrangement: the shape of each chord, not what the guitarist plays. ${rhythm}`,
  };
}

/** Bars as plain tab lines, for looking at. */
export function asText({ score, made }: EarScore, from = 0, to = from + 4): string {
  const rows = ['e', 'B', 'G', 'D', 'A', 'E'].map((n) => `${n}|`);
  for (const m of score.measures.slice(from, to)) {
    // (Twelve places a beat hold sixteenths and triplets; only those in use are written.)
    const grid = m.events.every((e) => Number.isInteger(Math.round((e.t - m.start) * 4000) / 1000)) ? 4 : 3;
    for (let k = 0; k < m.beats * grid; k++) {
      const e = m.events.find((x) => !x.rest && Math.round((x.t - m.start) * grid) === k);
      const wide = Math.max(1, ...(e?.notes ?? []).map((n) => String(n.fret).length));
      rows.forEach((_, i) => (rows[i] += (e?.notes.find((n) => n.string === 5 - i)?.fret.toString() ?? '').padEnd(wide + 1, '-')));
    }
    rows.forEach((_, i) => (rows[i] += '|'));
  }
  return [`${made.slice(from, to).join(' · ')}${score.capo ? ` · capo ${score.capo}` : ''}`, ...rows].join('\n');
}
