/**
 * The tune of an old song, from its lead sheet (./oldHits.ts; docs/sources.md): every written note, with a place on the neck a program gave it. It has a file
 * of its own, public/old-hits/tune/<song>.json, asked for when its tab is opened. Made into what the tab page draws and plays (./flat.ts) here.
 */
import type { Ear } from './ear';
import { earBars } from './earScore';
import type { Score, ScoreEvent } from './flat';
import type { NoteSync } from './track';

export interface Tune {
  v: 1;
  /** Semitones it is moved from where it is written: whole octaves. */
  by: number;
  /**
   * The sheet's bars, each once: notes and rests in turn with spaces between. A note is its length, its string and its fret: "q.B1", a dotted quarter on the B string; "e3e0", an
   * eighth of three in the time of two on the high e. "~" before it: held on from the note before. A rest is "r" and its length, or the 48ths of a quarter note in it where no one sign says it.
   */
  bars: string[];
  /** Those bars as they are played, repeats and all: one for each bar of the song. */
  order: number[];
  /** Quarter notes in one of the song's beats, where it isn't one. */
  beat?: number;
  /** Grace notes of the sheet, which have no time of their own and aren't here. */
  left?: number;
}

const VALUES: Record<string, [beats: number, type: string]> = { w: [4, 'whole'], h: [2, 'half'], q: [1, 'quarter'], e: [0.5, 'eighth'], s: [0.25, '16th'], t: [0.125, '32nd'] };
const STANDARD = [40, 45, 50, 55, 59, 64];

/** Quarter notes in a length as it is written: "h", "q.", "e3". */
export const lengthOf = (v: string): number => VALUES[v[0]][0] * (2 - 0.5 ** (v.split('.').length - 1)) * (v.includes('3') ? 2 / 3 : 1);

interface Read {
  /** In quarter notes, from where the bar's notes begin. */
  at: number;
  long: number;
  value: string;
  /** No string: a rest. */
  string: number | null;
  fret: number;
  tied: boolean;
}
/** One bar's notes, and how long the bar is with its rests. */
export function readBar(text: string): { notes: Read[]; long: number } {
  const notes: Read[] = [];
  let at = 0;
  for (const w of text.split(' ').filter(Boolean)) {
    const rest = /^r(?:(\d+)|([whqest]\.{0,3}3?))$/.exec(w);
    const m = /^(~?)([whqest]\.{0,3}3?)([EADGBe])(\d+)$/.exec(w);
    if (!rest && !m) throw new Error('that tune can’t be read');
    const long = rest?.[1] ? Number(rest[1]) / 48 : lengthOf(m?.[2] ?? rest![2]);
    notes.push(m ? { at, long, value: m[2], string: 'EADGBe'.indexOf(m[3]), fret: Number(m[4]), tied: !!m[1] } : { at, long, value: rest![2] ?? '', string: null, fret: 0, tied: false });
    at += long;
  }
  return { notes, long: at };
}

/** The value a rest is drawn as: the longest that fits. */
const RESTS: [number, string, number][] = [[4, 'whole', 0], [3, 'half', 1], [2, 'half', 0], [1.5, 'quarter', 1], [1, 'quarter', 0], [0.75, 'eighth', 1], [0.5, 'eighth', 0], [0.25, '16th', 0], [0, '32nd', 0]];

/** Notes with flags that stand in one beat are joined; three in the time of two are told so. */
function joined(events: ScoreEvent[], start: number): void {
  const flagged = (e?: ScoreEvent) => !!e && !e.rest && ['eighth', '16th', '32nd'].includes(e.type);
  const beat = (e: ScoreEvent) => Math.floor(e.t - start + 1e-6);
  events.forEach((e, i) => {
    if (!flagged(e)) return;
    const [before, next] = [events[i - 1], events[i + 1]].map((x) => flagged(x) && beat(x) === beat(e));
    if (before || next) e.beam = before ? (next ? 'continue' : 'end') : 'begin';
  });
}

/** The tab of the tune over the song's own bars, with its times. */
export function tuneScore(tune: Tune, ear: Ear, of: { id: string; title: string; artist: string }): { score: Score; sync: NoteSync } {
  const told = earBars(ear);
  if (!told || tune.v !== 1) throw new Error('that tune can’t be read');
  const unit = tune.beat ?? 1;
  const { beats } = ear;
  const indexOf = (t: number) => beats.reduce((best, b, i) => (Math.abs(b - t) < Math.abs(beats[best] - t) ? i : best), 0);
  const timeAt = (b: number) => {
    const i = Math.max(0, Math.min(beats.length - 2, Math.floor(b + 1e-9)));
    return beats[i] + (b - i) * (beats[i + 1] - beats[i]);
  };
  const read = tune.bars.map(readBar);
  const times: number[] = [];
  let start = 0;
  let before: { string: number; fret: number; end: number } | null = null;
  const measures = told.bars.map((from, index) => {
    const b0 = indexOf(from);
    const next = told.bars[index + 1];
    const long = next === undefined ? told.per : Math.max(1, indexOf(next) - b0);
    const which = tune.order[index];
    const bar = which === undefined ? null : read[which];
    const has = (bar?.long ?? 0) / unit;
    if (has > long + 1e-6) throw new Error('that tune isn’t this song’s');
    // (The notes before the first whole bar lead up to it.)
    const lead = which === 0 && has < long ? long - has : 0;
    const events: ScoreEvent[] = [];
    const rest = (at: number, dur: number) => {
      if (dur < 1e-6) return;
      const [, type, dots] = RESTS.find(([v]) => v <= dur * unit + 1e-6)!;
      events.push({ t: start + at, dur, notes: [], rest: true, type: dur > long - 1e-6 ? 'whole' : type, dots: dur > long - 1e-6 ? 0 : dots });
    };
    rest(0, lead);
    let at = lead;
    for (const n of bar?.notes ?? []) {
      const on = lead + n.at / unit;
      const sign = { type: VALUES[n.value[0]]?.[1], dots: n.value.split('.').length - 1, ...(n.value.includes('3') ? { three: true as const } : {}) };
      at = on + n.long / unit;
      if (n.string === null) {
        // (A rest as long as its bar is written as a whole one, whatever the bar.)
        if (n.value && n.long / unit < long - 1e-6) events.push({ t: start + on, dur: n.long / unit, notes: [], rest: true, ...sign });
        else rest(on, n.long / unit);
        continue;
      }
      // (After a repeat another note may stand before one that is held on: then it is struck.)
      const tied = n.tied && !!before && before.string === n.string && before.fret === n.fret && Math.abs(before.end - (start + on)) < 1e-6;
      events.push({ t: start + on, dur: n.long / unit, notes: [{ string: n.string, fret: n.fret, tied, slide: false }], rest: false, ...sign });
      times.push(Math.round(timeAt(b0 + on) * 1000) / 1000);
      before = { string: n.string, fret: n.fret, end: start + at };
    }
    rest(at, long - at);
    joined(events, start);
    const m = { index, number: String(index + 1), start, beats: long, events };
    start += long;
    return m;
  });
  if (tune.order.length > measures.length) throw new Error('that tune isn’t this song’s');
  return {
    score: {
      id: `ear-${of.id}-tune`,
      title: of.title,
      artist: of.artist,
      subtitle: '',
      arranger: '',
      bpm: Math.round(ear.bpm),
      beatsPerBar: told.per,
      beatType: 4,
      // (Three eighths are counted as three beats, which the chords page writes as three quarters: here the eighths are seen.)
      ...(ear.written ? { metre: unit === 0.5 ? ear.written.metre.replace(/4$/, '8') : ear.written.metre } : {}),
      tuning: STANDARD,
      measures,
      totalBeats: start,
      melody: 'instrument',
    },
    sync: { times, bars: told.bars, contour: { dt: 0.1, midi: [] }, secondsPerBeat: 60 / ear.bpm, quality: {} },
  };
}

/** A song's tune; an error where it can't be had. */
export async function loadTune(id: string): Promise<Tune> {
  const res = await fetch(`/old-hits/tune/${id}.json`);
  // (A file that isn't there is answered with the app's own page, which is no JSON.)
  const tune = res.ok ? ((await res.json().catch(() => null)) as Tune | null) : null;
  if (!tune) throw new Error('its tune couldn’t be had just now');
  return tune;
}
