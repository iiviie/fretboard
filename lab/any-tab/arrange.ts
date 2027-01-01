/**
 * A prototype: the tab of a song made by ear alone, as the Score the tab page draws (src/lib/flat.ts). Bars where the guitar was surely heard hold what
 * it was heard to play; every other bar that has a chord holds an arrangement: the chord's shape, struck in the rhythm heard in that part of the song.
 * Pure and fixed: the same in, the same out. Each bar says which of the two it is (`made`), so that the page can.
 *
 *     npx vite-node lab/any-tab/arrange.ts EAR.json TAB.json [BARS]      prints the first bars as text
 */
import { readFileSync } from 'node:fs';
import { EAR_SURE, earFrom, type Ear } from '../../src/lib/ear';
import type { Score, ScoreEvent, ScoreNote } from '../../src/lib/flat';
import { voicingsFor, type Shape } from '../../src/lib/voicings';

const STANDARD = [40, 45, 50, 55, 59, 64];

/** What the container would keep beside the chords (`Ear`): numbers, no audio, nothing of anybody's tab. */
export interface EarTab {
  v: 1;
  /** The capo of this tab: the chords' (Ear.capo), or 0 where notes were heard that lie behind that one. */
  capo: number;
  /** Stretches where the guitar was heard well enough to show: each note's start and end (s), string (0 = low E), fret from the capo, 0..1 how sure. */
  heard: { t: number; end: number; sure: number; notes: [t: number, off: number, string: number, fret: number, sure: number][] }[];
  /** The rhythm of each kind of part (Ear.sections), null for the rest of the song: the places of the bar that are struck, `grid` to a beat. */
  rhythm: { kind: string | null; grid: 2 | 3 | 4; hits: number[]; way: 'strum' | 'pick'; /** pick: which of the shape's strings, 0 its lowest. */ strings?: number[] }[];
}

export type Made = 'heard' | 'arranged' | 'empty';
export interface EarScore {
  score: Score;
  /** Seconds in the recording of each event that sounds: NoteSync's `times`. */
  times: number[];
  /** Seconds of each bar: NoteSync's `bars`. */
  bars: number[];
  made: Made[];
}

const VALUES: [number, string, number][] = [[4, 'whole', 0], [3, 'half', 1], [2, 'half', 0], [1.5, 'quarter', 1], [1, 'quarter', 0], [0.75, 'eighth', 1], [0.5, 'eighth', 0], [0.25, '16th', 0]];
const named = (dur: number) => VALUES.find(([v]) => v <= dur + 1e-6) ?? VALUES[VALUES.length - 1];

/** Seconds ⇄ beats of the recording, on the beats that were heard. */
function beatAt(beats: number[], t: number) {
  let i = beats.findIndex((b) => b > t) - 1;
  if (i < 0) i = t < beats[0] ? 0 : beats.length - 2;
  return i + (t - beats[i]) / (beats[i + 1] - beats[i]);
}
function timeAt(beats: number[], b: number) {
  const i = Math.max(0, Math.min(beats.length - 2, Math.floor(b)));
  return beats[i] + (b - i) * (beats[i + 1] - beats[i]);
}

const PLAIN: EarTab['rhythm'][number] = { kind: null, grid: 2, hits: [0, 2, 4, 6], way: 'strum' };

/** One string at a time of a shape: bass, then the strings above it up and down, where the pattern doesn't say which. */
const pickOf = (shape: Shape, strings: number[] | undefined, k: number) => {
  const on = shape.frets.map((f, i) => (f < 0 ? -1 : i)).filter((i) => i >= 0);
  const top = on.slice(1);
  const way = [...top, ...top.slice(1, -1).reverse()];
  return strings ? on[Math.min(strings[k] ?? 0, on.length - 1)] : k === 0 ? on[0] : way[(k - 1) % way.length];
};

export function earScore(ear: Ear, tab: EarTab, of: { id: string; title: string; artist: string }): EarScore | null {
  const per = ear.bar && ear.bar.sure >= EAR_SURE ? ear.bar.beats : null;
  if (!per || ear.bars.length < 2 || ear.beats.length < 2) return null; // no bars, no tab: the chords page is the honest one
  const capo = tab.capo;
  const shapes = capo && capo === ear.capo?.fret ? ear.capo.shapes : {};
  const measures: Score['measures'] = [];
  const times: number[] = [];
  const made: Made[] = [];
  let strum = 0;
  ear.bars.forEach((from, index) => {
    const b0 = Math.round(beatAt(ear.beats, from));
    const to = ear.bars[index + 1] ?? timeAt(ear.beats, b0 + per);
    const mid = (from + to) / 2;
    const raw: { at: number; notes: ScoreNote[] }[] = [];
    let how: Made = 'empty';
    const passage = tab.heard.find((h) => h.t <= from + 0.1 && h.end >= to - 0.1);
    if (passage) {
      how = 'heard';
      for (const [t, , string, fret] of passage.notes) {
        if (t < from - 0.06 || t >= to - 0.06) continue;
        const at = Math.max(0, Math.round((beatAt(ear.beats, t) - b0) * 4) / 4);
        const same = raw.find((r) => r.at === at);
        const note = { string, fret, tied: false, slide: false };
        if (!same) raw.push({ at, notes: [note] });
        else if (!same.notes.some((n) => n.string === string)) same.notes.push(note);
      }
    } else {
      const kind = ear.sections.find((s) => s.t <= mid && mid < s.end)?.kind ?? null;
      const r = tab.rhythm.find((x) => x.kind === kind) ?? tab.rhythm.find((x) => x.kind === null) ?? PLAIN;
      const chordAt = (t: number) => ear.chords.find((c) => c.t <= t + 0.05 && t + 0.05 < c.end && c.chord !== 'N' && c.sure >= EAR_SURE);
      let before = '';
      const places = Array.from({ length: per * r.grid }, (_, k) => k);
      for (const k of places) {
        const c = chordAt(timeAt(ear.beats, b0 + k / r.grid));
        const turns = !!c && c.chord !== before && k % r.grid === 0; // a new chord is struck where it comes, whatever the pattern says
        if (!c || (!r.hits.includes(k) && !turns)) continue;
        before = c.chord;
        const shape = voicingsFor(shapes[c.chord] ?? c.chord)[0];
        if (!shape) continue;
        how = 'arranged';
        const on = shape.frets.map((fret, string) => ({ string, fret, tied: false, slide: false })).filter((n) => n.fret >= 0);
        const pick = r.hits.indexOf(k);
        raw.push({ at: k / r.grid, notes: r.way === 'strum' ? on : turns ? [on[0]] : on.filter((n) => n.string === pickOf(shape, r.strings, Math.max(0, pick))) });
        strum++;
      }
    }
    raw.sort((a, b) => a.at - b.at);
    const start = index * per;
    const events: ScoreEvent[] = [];
    const rest = (at: number, dur: number) => dur > 1e-6 && events.push({ t: start + at, dur, notes: [], rest: true, type: named(dur)[1], dots: named(dur)[2] });
    rest(0, raw.length ? raw[0].at : per);
    raw.forEach((r, i) => {
      if (r.at >= per) return;
      const dur = (raw[i + 1]?.at ?? per) - r.at;
      events.push({ t: start + r.at, dur, notes: r.notes.sort((a, b) => a.string - b.string), rest: false, type: named(dur)[1], dots: named(dur)[2] });
      times.push(timeAt(ear.beats, b0 + r.at));
    });
    measures.push({ index, number: String(index + 1), start, beats: per, events });
    made.push(how);
  });
  if (!strum && !made.includes('heard')) return null;
  const bpm = Math.round(ear.bpm);
  return {
    score: { id: of.id, title: of.title, artist: of.artist, subtitle: '', arranger: '', bpm, beatsPerBar: per, beatType: 4, tuning: STANDARD, ...(capo ? { capo } : {}), measures, totalBeats: measures.length * per, melody: 'instrument' },
    times,
    bars: ear.bars,
    made,
  };
}

/** Bars as plain tab lines, for looking at. */
export function asText({ score, made }: EarScore, from = 0, to = from + 4): string {
  const rows = ['e', 'B', 'G', 'D', 'A', 'E'].map((n) => n + '|');
  for (const m of score.measures.slice(from, to)) {
    const slots = Math.round(m.beats * 4);
    for (let k = 0; k < slots; k++) {
      const e = m.events.find((x) => !x.rest && Math.round((x.t - m.start) * 4) === k);
      const wide = Math.max(1, ...(e?.notes ?? []).map((n) => String(n.fret).length));
      rows.forEach((_, i) => (rows[i] += (e?.notes.find((n) => n.string === 5 - i)?.fret.toString() ?? '').padEnd(wide + 1, '-')));
    }
    rows.forEach((_, i) => (rows[i] += '|'));
  }
  return [`${made.slice(from, to).join(' · ')}${score.capo ? ` · capo ${score.capo}` : ''}`, ...rows].join('\n');
}

if (process.argv[2]?.endsWith('.json')) {
  const ear = earFrom(JSON.parse(readFileSync(process.argv[2], 'utf8')), 'audio/x.0000000000000000.m4a', 'lab');
  const s = earScore(ear, JSON.parse(readFileSync(process.argv[3], 'utf8')) as EarTab, { id: 't', title: '', artist: '' });
  const count = (m: Made) => s?.made.filter((x) => x === m).length;
  console.log(s ? `${s.made.length} bars: ${count('heard')} heard, ${count('arranged')} arranged, ${count('empty')} empty` : 'no tab: its bars aren’t known');
  const many = Number(process.argv[4] ?? 8);
  if (s) for (let i = 0; i < many; i += 4) console.log(asText(s, i));
}
