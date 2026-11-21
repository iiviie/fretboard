/**
 * The real recording of a song, and the timing that lines the sheet up with it.
 * Times are in seconds of the recording.
 */

export interface Track {
  id: string;
  duration: number;
  source: { title: string; uploader: string; url: string };
  stems: string[];
}

export interface ChordSync {
  tempo: number;
  beats: number[];
  /** Start time of each chord in the sheet's playing order (null: the recording skips it). */
  changes: (number | null)[];
  quality: { fit: number; evenlySpread: number; bestPossible: number; skipped: number };
}

export interface NoteSync {
  /** Start time of each score event, in order. */
  times: number[];
  /** Start time of every bar. */
  bars: number[];
  quality: Record<string, number>;
}

async function json<T>(res: Response): Promise<T> {
  const body = await res.json().catch(() => ({ error: 'Bad response from server' }));
  if (!res.ok) throw new Error(body.error || `Request failed (${res.status})`);
  return body as T;
}

export const findTrack = (artist: string, title: string, signal?: AbortSignal) =>
  fetch(`/api/track?artist=${encodeURIComponent(artist)}&title=${encodeURIComponent(title)}`, { signal }).then((r) => json<Track>(r));

export const syncRequest = <T>(body: object, signal?: AbortSignal) =>
  fetch('/api/sync', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body), signal }).then((r) => json<T>(r));

export const audioUrl = (id: string, stem?: string) => `/api/audio/${id}${stem ? `/${stem}` : ''}`;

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

/** Which strum slot of a pattern is sounding: patterns start on beat one. */
export function strumSlot(p: Pulse, division: number, patternLength: number): number {
  if (p.beat < 0) return -1;
  const perBeat = Math.max(1, division / 4);
  return (p.beat * perBeat + Math.floor(p.frac * perBeat)) % Math.max(1, patternLength);
}
