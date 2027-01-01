import { soundingMidi, type Score } from './flat';
import { parseChord } from './music';
import { apiFetch } from './session';
import { chordSequence } from './sheet';
import type { Song } from './song';
import { STEMS_VERSION, type StemStatus } from './stems';

/**
 * The real recording of a song, and the timing that lines the sheet up with it.
 * Times are in seconds of the recording.
 */

export interface Track {
  id: string;
  duration: number;
  /** The song as the app asked for it (set by the server on first lookup). */
  artist?: string;
  title?: string;
  source: { title: string; uploader: string; url: string };
  /** The aligner's 4 Demucs stems (not the mixer's). */
  stems: string[];
  /** The mixer's stems are ready: play `multiUrl(id)`. */
  stemsReady?: boolean;
  /** The recording on the media CDN (the public site); absent locally, where /api/audio serves it. */
  audioSrc?: string | null;
  /** The mixer's multichannel stems file on the CDN, once split. */
  multiSrc?: string | null;
  /** The recording was a visitor's own and isn't online: `of` is the sha256 of the file they sent (src/lib/ownSound.ts has theirs), `take` that it was played to a microphone. */
  notKept?: { of: string; take?: true };
  /** The visitor's own file, which only this browser has: nothing of it is asked of the server. */
  own?: true;
}

/** What a page of chords follows the recording by. */
export interface ChordTimes {
  tempo: number;
  beats: number[];
  /** Start time of each chord in the sheet's playing order (null: the recording skips it). */
  changes: (number | null)[];
  /** When each bar begins, where they were heard one by one (src/lib/ear.ts); else they are counted from the beats. */
  bars?: number[];
}

export interface ChordSync extends ChordTimes {
  quality: { fit: number; evenlySpread: number; bestPossible: number; skipped: number };
}

export interface NoteSync {
  /** Start time of each note sent, in order. */
  times: number[];
  /** Start time of every bar. */
  bars: number[];
  /** The sung pitch (MIDI, null when silent) every `dt` seconds. */
  contour: { dt: number; midi: (number | null)[] };
  secondsPerBeat: number;
  quality: Record<string, number>;
}

/** Piecewise-linear map between score beats and recording seconds, through known points. */
export function beatClock(points: { beat: number; time: number }[]) {
  const p = [...points].sort((a, b) => a.beat - b.beat).filter((x, i, a) => i === 0 || (x.beat > a[i - 1].beat && x.time > a[i - 1].time));
  const lerp = (xs: number[], ys: number[], x: number) => {
    if (xs.length < 2) return ys[0] ?? 0;
    let i = 1;
    while (i < xs.length - 1 && xs[i] < x) i++;
    const [x0, x1, y0, y1] = [xs[i - 1], xs[i], ys[i - 1], ys[i]];
    return y0 + ((x - x0) * (y1 - y0)) / (x1 - x0 || 1);
  };
  const beats = p.map((x) => x.beat);
  const times = p.map((x) => x.time);
  return {
    toTime: (beat: number) => lerp(beats, times, beat),
    toBeat: (time: number) => lerp(times, beats, time),
    start: times[0] ?? 0,
    end: times[times.length - 1] ?? 0,
  };
}

/**
 * A notation's own time: the points (beat, seconds) that put its tempo, and every change of it, on a
 * clock starting at 0:00 (for beatClock). `bpm` holds until the first change, or all through.
 */
export function tempoPoints(score: { totalBeats: number; bpm: number; tempoMap?: { beat: number; bpm: number }[] }): { beat: number; time: number }[] {
  const changes = [...(score.tempoMap ?? [])].filter((m) => m.bpm > 0 && m.beat < score.totalBeats).sort((a, b) => a.beat - b.beat);
  const out = [{ beat: 0, time: 0 }];
  let bpm = score.bpm;
  const to = (beat: number) => {
    const last = out[out.length - 1];
    if (beat > last.beat) out.push({ beat, time: last.time + ((beat - last.beat) * 60) / bpm });
  };
  for (const m of changes) {
    to(m.beat);
    bpm = m.bpm;
  }
  to(score.totalBeats);
  return out;
}

async function json<T>(res: Response): Promise<T> {
  const body = await res.json().catch(() => ({ error: 'Bad response from server' }));
  if (!res.ok) throw new Error(body.error || `Request failed (${res.status})`);
  return body as T;
}

/** What the last track lookup said about each track's stems, so the player can pick its source at once. */
export const stemsKnownReady = new Map<string, boolean>();
/** The tracks that are only in this browser: never split. */
export const stemsNever = new Set<string>();

/** The mixer's stems: status, or start splitting them (returns at once; poll the status). */
export const stemStatus = (id: string, signal?: AbortSignal) => apiFetch(`/api/stems/${id}`, { signal }).then((r) => json<StemStatus>(r));
export const splitStems = (id: string) => apiFetch(`/api/stems/${id}`, { method: 'POST' }).then((r) => json<StemStatus>(r));

/**
 * Where each track's media is, as its play answer said (the CDN on the public site), and its
 * title for naming a saved mix. Filled by `rememberTrack` whenever a play answer is read.
 */
const media = new Map<string, { audio: string | null; multi: string | null; title: string }>();

export function rememberTrack(t: Track) {
  const old = media.get(t.id);
  media.set(t.id, { audio: t.audioSrc || old?.audio || null, multi: t.multiSrc || old?.multi || null, title: t.title || t.source?.title || old?.title || '' });
}

/** The plain recording (or a stem of it, locally): the CDN's copy when known, else the server's. */
export const audioUrl = (id: string, stem?: string) => (!stem && media.get(id)?.audio) || (stem === 'multi' && media.get(id)?.multi) || `/api/audio/${id}${stem ? `/${stem}` : ''}`;

/**
 * The mixer's multichannel file. The server's address is versioned, so a browser never plays a
 * cached stems file from before a format change; the CDN's keys carry their content's hash.
 */
export const multiUrl = (id: string) => media.get(id)?.multi ?? `/api/audio/${id}/multi?v=${STEMS_VERSION}`;

/** The track's title as the server named it (for a saved mix's file name). */
export const trackTitle = (id: string) => media.get(id)?.title || '';

/** Is this media on another origin (the CDN)? Then Web Audio needs it fetched with CORS. */
export function crossOriginUrl(url: string): boolean {
  try {
    return new URL(url, location.href).origin !== location.origin;
  } catch {
    return false;
  }
}

/**
 * A link a person can open: http(s), and not an API address (SoundCloud search results only
 * carry `api.soundcloud.com/tracks/…`, which shows nothing in a browser).
 */
export function isPageUrl(url: string | null | undefined): url is string {
  try {
    const u = new URL(url ?? '');
    return (u.protocol === 'https:' || u.protocol === 'http:') && u.hostname !== 'api.soundcloud.com';
  } catch {
    return false;
  }
}

/** The track id of a plain recording URL from `audioUrl(id)` (the server's or the CDN's), or null. */
export function trackIdOf(url: string | null): string | null {
  if (!url) return null;
  const local = /^\/api\/audio\/([a-z0-9-]+)$/.exec(url)?.[1];
  if (local) return local;
  for (const [id, m] of media) if (m.audio === url) return id;
  // A CDN key: audio/<track>.<hash>.m4a.
  return /\/audio\/([a-z0-9-]+)\.[0-9a-f]+\.\w+$/.exec(url)?.[1] ?? null;
}

/** Index of the last time ≤ t (times in order, nulls skipped), or -1. Lists are a few hundred long. */
export function indexAt(times: (number | null)[], t: number): number {
  let best = -1;
  for (let i = 0; i < times.length; i++) {
    const x = times[i];
    if (x === null) continue;
    if (x <= t) best = i;
    else break;
  }
  return best;
}

/**
 * Where the bar lines are in the beat grid: the phase that puts the most chord
 * changes on beat one.
 */
export function downbeatPhase(beats: number[], changes: (number | null)[], beatsPerBar: number): number {
  const votes = new Array(beatsPerBar).fill(0);
  for (const c of changes) {
    if (c === null) continue;
    const i = indexAt(beats, c + 0.08);
    if (i >= 0) votes[i % beatsPerBar]++;
  }
  return votes.indexOf(Math.max(...votes));
}

export interface Pulse {
  /** Beat number in the bar, 0-based, or -1 before the first beat. */
  beat: number;
  /** 0..1 through the current beat. */
  frac: number;
}

export function pulseAt(beats: number[], phase: number, beatsPerBar: number, t: number): Pulse {
  const i = indexAt(beats, t);
  if (i < 0) return { beat: -1, frac: 0 };
  const len = (beats[i + 1] ?? beats[i] + (beats[i] - (beats[i - 1] ?? beats[i] - 0.5))) - beats[i];
  return { beat: (((i - phase) % beatsPerBar) + beatsPerBar) % beatsPerBar, frac: Math.min(0.999, (t - beats[i]) / Math.max(0.05, len)) };
}

/** The same where the bars were heard one by one: the beats are counted from the last bar's beginning (a bar may be a beat short or long). */
export function pulseInBars(beats: number[], bars: number[], beatsPerBar: number, t: number): Pulse {
  const bar = indexAt(bars, t);
  const first = bar < 0 ? indexAt(beats, (bars[0] ?? 0) + 0.02) : indexAt(beats, bars[bar] + 0.02);
  return pulseAt(beats, Math.max(0, first), beatsPerBar, t);
}

/** Which strum slot of a pattern is sounding: patterns start on beat one. */
export function strumSlot(p: Pulse, division: number, patternLength: number): number {
  if (p.beat < 0) return -1;
  const perBeat = Math.max(1, division / 4);
  return (p.beat * perBeat + Math.floor(p.frac * perBeat)) % Math.max(1, patternLength);
}

/** What the aligner needs to line a chord sheet up: each chord's pitch classes, in playing order. */
export function chordSyncRequest(song: Song) {
  return {
    kind: 'chords',
    beatsPerBar: song.beatsPerBar,
    chords: chordSequence(song.sections).map((c) => {
      const p = parseChord(c.chord);
      return p ? { pcs: p.intervals.map((i) => (p.root + i) % 12), bass: p.bass ?? p.root } : { pcs: [], bass: null };
    }),
  };
}

/**
 * What the aligner needs to line a tab part up: every sounding event (rests left out) in score
 * beats with its MIDI pitches, the bar starts, and the transcription's tempo when it is the
 * record's (a full transcription). `tempoScale` multiplies that tempo (1 = as notated).
 */
export function notesSyncRequest(score: Score, tempoScale = 1) {
  const sounding = score.measures.flatMap((m) => m.events).filter((e) => !e.rest);
  const map = score.tempoIsReal && score.tempoMap && score.tempoMap.length > 1 ? score.tempoMap : null;
  // Only a full transcription's tempo is the record's tempo. With tempo changes, the one bpm the
  // aligner needs is the one the song spends the most time at (not the first marker: Aerials'
  // 4-bar intro is marked 74, the rest ~160), and the changes go along for the beat → time mapping.
  const bpm = !score.tempoIsReal ? undefined : (map ? mainBpm(map, score.totalBeats) : score.bpm) * tempoScale;
  return {
    kind: 'notes',
    melody: score.melody ?? 'voice',
    bpm: bpm === undefined ? undefined : Math.round(bpm * 1000) / 1000,
    ...(map ? { tempoMap: map.map((m) => ({ beat: m.beat, bpm: Math.round(m.bpm * tempoScale * 1000) / 1000 })) } : {}),
    barStarts: score.measures.map((m) => m.start),
    beatsPerBar: score.beatsPerBar,
    notes: sounding.map((e) => ({
      t: e.t,
      dur: e.dur,
      midi: e.notes.map((n) => soundingMidi(score, n)),
      tied: e.notes.every((n) => n.tied),
    })),
  };
}

/**
 * A tempo map's main tempo: the bpm the song spends the most time at over `totalBeats` quarter
 * beats, tempos within 3% of each other counted together (159, 160, 162 are one tempo), as the
 * time-weighted average of that group.
 */
export function mainBpm(map: { beat: number; bpm: number }[], totalBeats: number): number {
  const m = [...map].sort((a, b) => a.beat - b.beat);
  const spans = m.map((x, i) => {
    const from = i === 0 ? 0 : x.beat;
    const to = i + 1 < m.length ? m[i + 1].beat : totalBeats;
    return { bpm: x.bpm, secs: to > from ? ((to - from) * 60) / x.bpm : 0 };
  });
  let best = { secs: -1, bpm: m[0]?.bpm ?? 0 };
  for (const s of spans) {
    const group = spans.filter((o) => Math.abs(o.bpm / s.bpm - 1) <= 0.03);
    const secs = group.reduce((a, o) => a + o.secs, 0);
    const beats = group.reduce((a, o) => a + (o.secs * o.bpm) / 60, 0);
    if (secs > best.secs + 1e-9) best = { secs, bpm: secs > 0 ? (beats * 60) / secs : s.bpm };
  }
  return best.bpm;
}
