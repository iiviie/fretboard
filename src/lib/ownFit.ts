/**
 * Whether a chord sheet the visitor added can follow its song's recording: it can when it has as many chords
 * as the sheet that was lined up with it, and they are heard in the recording at that sheet's times
 * (src/lib/fits.ts). Listened to once, here in the browser, and remembered with the tab; nothing is sent.
 */
import { fits, notesAt, RATE } from './fits';
import { mod12 } from './music';
import { apiFetch } from './session';
import type { Play } from './songs';
import { load, save } from './storage';
import { audioUrl, rememberTrack, type ChordSync } from './track';

/** How the visitor's sheet goes with the recording. */
export interface Goes {
  follows: boolean;
  /** How far above the written chords the recording sounds (Fit.shift). */
  shift: number | null;
}
/** Semitones the recording sounds above a sheet played as it says, with this capo: −6…5. */
export const pitchAbove = (g: Goes, capo: number) => (g.follows && g.shift !== null ? mod12(g.shift - capo + 6) - 6 : 0);
const NOT: Goes = { follows: false, shift: null };

/** A visitor's sheet, as far as this goes: its id, and its chords in playing order. */
export interface OwnSheet {
  id: string;
  chords: string[];
}

/** The chord times it may follow by; null when there are none, or not as many as it has chords. */
export function timesFor(sheet: OwnSheet, play: Play | null): (number | null)[] | null {
  const times = (play?.sync as Partial<ChordSync> | null)?.changes;
  return play?.track && play.follow !== 'none' && !play.preparing && Array.isArray(times) && times.length === sheet.chords.length ? times : null;
}

/** (Beside how the page was left: src/lib/storage.ts forgets both with the tab.) */
const keyOf = (id: string) => `song:own-${id}-fit`;
/** What the answer was for: this recording, these times and these chords, listened to this way. */
function stamp(sheet: OwnSheet, play: Play, times: (number | null)[]): string {
  let h = 5381;
  for (const c of `${play.track!.id}|${play.track!.duration}|${times.join()}|${sheet.chords.join()}`) h = (Math.imul(h, 33) ^ c.codePointAt(0)!) >>> 0;
  return `1.${h.toString(36)}`;
}

/** The answer, when it needs no listening: remembered, or no by its count alone. */
export function knownFit(sheet: OwnSheet, play: Play | null): Goes | null {
  const times = timesFor(sheet, play);
  if (!times) return NOT;
  const was = load<(Goes & { of: string }) | null>(keyOf(sheet.id), null);
  return was?.of === stamp(sheet, play!, times) ? { follows: was.follows, shift: was.shift } : null;
}

/** The recording as one channel of `RATE` samples a second. */
async function hear(url: string, signal: AbortSignal): Promise<Float32Array> {
  const res = await apiFetch(url, { signal });
  if (!res.ok) throw new Error(`the recording answered ${res.status}`);
  return samplesOf(await res.arrayBuffer());
}
export async function samplesOf(bytes: ArrayBuffer): Promise<Float32Array> {
  const all = await new OfflineAudioContext(1, 1, RATE).decodeAudioData(bytes);
  if (all.sampleRate !== RATE) throw new Error('this browser can’t listen to it');
  const x = all.getChannelData(0).slice();
  for (let c = 1; c < all.numberOfChannels; c++) all.getChannelData(c).forEach((v, i) => (x[i] += v));
  return x;
}

/** Find out by listening. A recording that can't be had, or read, says nothing: by hand, and asked again the next time. */
export async function listenFor(sheet: OwnSheet, play: Play, signal: AbortSignal, listen = hear): Promise<Goes> {
  const times = timesFor(sheet, play);
  if (!times) return NOT;
  try {
    rememberTrack(play.track!);
    const { ok, shift } = fits(sheet.chords, await notesAt(await listen(audioUrl(play.track!.id), signal), times));
    const goes = { follows: ok, shift: ok ? shift : null };
    save(keyOf(sheet.id), { of: stamp(sheet, play, times), ...goes });
    return goes;
  } catch {
    return NOT;
  }
}
