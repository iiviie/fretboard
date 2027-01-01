/**
 * Old hits: 739 songs of the charts from 1958 to 1991 whose chords people at McGill University wrote down (the Billboard set, CC0; docs/sources.md, "Old hits").
 * They come with the site as plain files, public/old-hits/<song>.json and index.json (made by scripts/old-hits.ts), so no server has a part in them.
 * A file is made into what the page of a song by ear has (./ear.ts) here, in the page. Nothing of the words is in them, only which of LRCLIB's versions go with the song, and when.
 */
import { readEar, type Ear, type EarWords } from './ear';
import { apart, alike, sound, wordsOf } from './spelling';
import type { CatalogEntry } from './songs';
import { hrefFor } from './routes';

/** One song as its file has it. */
export interface OldHit {
  v: 1;
  title: string;
  artist: string;
  year: number;
  /** As long as the recording that was written down. */
  seconds: number;
  key: string | null;
  metre: string;
  /** Beats of an ordinary bar. */
  beats: number;
  bpm: number;
  capo: { fret: number; shapes: Record<string, string> } | null;
  /**
   * Line by line: when it begins and ends, its bars ("Am7|G . . D7|(2)C": one chord for the bar, or one a beat, "." the same again; a bar of other than `beats` beats says how many),
   * and where a part of the song begins, its letter and its name.
   */
  lines: [t: number, end: number, bars: string, kind?: string, name?: string][];
  words: EarWords | null;
}

/** As slow as this, an even strum goes in eighths: one a beat would leave holes. */
const SLOW = 84;
/** The plain rhythm of a metre: each beat, or its halves too where the song is slow. (Of a beat of three eighths only the beat.) */
export function plainRhythm(metre: string, beats: number, bpm: number) {
  const threes = /\/8$/.test(metre);
  const each = !threes && bpm <= SLOW ? 1 : 2;
  return threes
    ? { kind: null, grid: 3 as const, hits: Array.from({ length: beats }, (_, i) => i * 3), way: 'strum' as const }
    : { kind: null, grid: 2 as const, hits: Array.from({ length: (beats * 2) / each }, (_, i) => i * each), way: 'strum' as const };
}

/** One bar as it is written: how many of the song's beats it lasts, and its chords. */
export function barOf(text: string, beats: number): { long: number; count: number; chords: string[] } {
  const own = /^\(([\d.]+)\)/.exec(text);
  const long = own ? Number(own[1]) : beats;
  // (A bar of 3/8 among quarter notes lasts a beat and a half: it is as long as it is, and its beats are two shorter ones.)
  return { long, count: Math.max(1, Math.round(long)), chords: text.slice(own?.[0].length ?? 0).split(' ') };
}

const ms = (t: number) => Math.round(t * 1000) / 1000;

/** The song as its page takes it, checked like any other. */
export function hitEar(hit: OldHit): Ear {
  const beats: number[] = [];
  const bars: number[] = [];
  const chords: Ear['chords'] = [];
  const sections: Ear['sections'] = [];
  const play = (t: number, end: number, chord: string) => {
    const last = chords[chords.length - 1];
    if (last && last.chord === chord && t - last.end < 0.002) last.end = end;
    else chords.push({ t, end, chord, sure: 1 });
  };
  /** A bar from `t` on, its beats evenly in it. */
  const bar = (t: number, end: number, count: number, names: string[]) => {
    bars.push(ms(t));
    const at = (i: number) => ms(t + ((end - t) * i) / count);
    for (let i = 0; i < count; i++) beats.push(at(i));
    let before = 'N';
    for (let i = 0; i < count; i++) {
      // (As many names as beats; or one for all of it.)
      const name = names.length === 1 ? names[0] : (names[i] ?? '.');
      if (name !== '.') before = name;
      play(at(i), at(i + 1), before);
    }
  };
  hit.lines.forEach(([t, end, text, kind, name], k) => {
    const list = text.split('|').map((b) => barOf(b, hit.beats));
    const beat = (end - t) / list.reduce((n, b) => n + b.long, 0);
    if (kind) sections.push({ kind, t, end, size: 4, times: 1, lines: [], ...(name ? { name } : {}) });
    const part = sections[sections.length - 1];
    part.lines!.push(t);
    let from = t;
    for (const b of list) {
      bar(from, from + b.long * beat, b.count, b.chords);
      from += b.long * beat;
    }
    part.end = end;
    part.size = Math.max(part.size, list.length);
    // Until the next line nothing was written down: talk, noise, silence. It is counted on, in bars of rest.
    const next = hit.lines[k + 1]?.[0];
    const rest = next === undefined ? 0 : (next - end) / beat;
    if (rest < 1) return;
    const n = Math.max(1, Math.round(rest / hit.beats));
    for (let i = 0; i < n; i++) bar(end + ((next! - end) * i) / n, end + ((next! - end) * (i + 1)) / n, rest < hit.beats / 2 ? Math.round(rest) : hit.beats, ['N']);
  });
  // (A last bar that is shorter or longer than the others says so by the one after it.)
  const last = hit.lines[hit.lines.length - 1];
  if (barOf(last[2].split('|').pop()!, hit.beats).count !== hit.beats) {
    const beat = 60 / hit.bpm;
    bar(last[1], last[1] + beat * hit.beats, hit.beats, ['N']);
  }
  beats.push(ms(Math.max(beats[beats.length - 1] + 60 / hit.bpm, chords[chords.length - 1].end)));
  const seconds = Math.max(hit.seconds, beats[beats.length - 1]);
  const ear = readEar(
    {
      v: 1,
      by: 'ear',
      listener: 'McGill Billboard 2.0',
      audio: '',
      seconds,
      key: hit.key,
      capo: hit.capo,
      bpm: hit.bpm,
      beats,
      bar: { beats: hit.beats, sure: 1 },
      bars,
      chords,
      sections,
      words: hit.words,
      tab: { v: 1, by: 'plain rhythm', capo: hit.capo?.fret ?? 0, from: 'band', heard: [], rhythm: [plainRhythm(hit.metre, hit.beats, hit.bpm)] },
    },
    { metre: hit.metre },
  );
  return ear;
}
