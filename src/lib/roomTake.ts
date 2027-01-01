/**
 * A song played in the room, as the page's microphone had it: whether it can be used, and where it begins and ends. Pure.
 * How much a room costs was measured (docs/sources.md, "Ways to a recording"): a bad one can't be told from here, so only what is surely of
 * no use is refused.
 */

/** Shorter than this is no song. */
export const LEAST_SEC = 60;
/** The microphone stops by itself: 16-bit at 48 kHz, this is as much as one upload may be (60 MB). */
export const MOST_SEC = 10 * 60;
const MOST_RATE = 48_000;
/** Some sound cards give 96 or 192 thousand samples a second, too many for a song to fit: then every two or four of them are one. */
export function plainRate(x: Float32Array, rate: number): { samples: Float32Array; rate: number } {
  const n = Math.ceil(rate / MOST_RATE);
  if (n <= 1) return { samples: x, rate };
  const samples = new Float32Array(Math.floor(x.length / n));
  for (let i = 0; i < samples.length; i++) {
    let sum = 0;
    for (let k = 0; k < n; k++) sum += x[i * n + k];
    samples[i] = sum / n;
  }
  return { samples, rate: rate / n };
}
/** Louder than this at its loud places, or nothing can be heard in it (−50 dB under the most there is). */
const QUIET = 10 ** (-50 / 20);
/** More of it than this at the ceiling crackles. */
const CRACKLES = 0.005;
/** What is this much under the song's loud places, before it and after, is the room. */
const ROOM = 10 ** (-32 / 20);
/** Kept on either side of the song. */
const AROUND_SEC = 0.5;

/** A quiet take is raised until its peak is here, by this much at most. */
const LOUD = 0.9;
const MOST_GAIN = 30;

const STEP_SEC = 0.25;

/** How loud each quarter of a second is. */
function levels(x: Float32Array, rate: number): number[] {
  const n = Math.max(1, Math.round(rate * STEP_SEC));
  const out: number[] = [];
  for (let at = 0; at + n <= x.length; at += n) {
    let sum = 0;
    for (let i = at; i < at + n; i++) sum += x[i] * x[i];
    out.push(Math.sqrt(sum / n));
  }
  return out;
}

/** The take as loud as it can be, without the quiet before and after the song, or why it can't be used. */
export function judgeTake(x: Float32Array, rate: number): { ok: true; samples: Float32Array } | { ok: false; why: string } {
  const loud = levels(x, rate);
  const high = [...loud].sort((a, b) => a - b)[Math.floor(loud.length * 0.75)] ?? 0;
  if (x.length < LEAST_SEC * rate) return { ok: false, why: 'that was under a minute · play the song from its start to its end' };
  if (high < QUIET) return { ok: false, why: 'almost nothing was heard · put this closer to the speaker, or play it louder' };
  let full = 0;
  for (let i = 0; i < x.length; i++) if (Math.abs(x[i]) >= 0.995) full++;
  if (full > CRACKLES * x.length) return { ok: false, why: 'it was too loud and crackles · play it softer, or a little further away' };
  const first = loud.findIndex((l) => l > high * ROOM);
  const last = loud.length - 1 - [...loud].reverse().findIndex((l) => l > high * ROOM);
  const from = Math.max(0, Math.round((first * STEP_SEC - AROUND_SEC) * rate));
  const to = Math.min(x.length, Math.round(((last + 1) * STEP_SEC + AROUND_SEC) * rate));
  if (to - from < LEAST_SEC * rate) return { ok: false, why: 'under a minute of it was music · play the song from its start to its end' };
  // (A quiet take is made as loud as a recording is: nothing else of it changes.)
  const samples = x.slice(from, to);
  let peak = 0;
  for (let i = 0; i < samples.length; i++) peak = Math.max(peak, Math.abs(samples[i]));
  const gain = Math.min(MOST_GAIN, LOUD / peak);
  if (gain > 1) for (let i = 0; i < samples.length; i++) samples[i] *= gain;
  return { ok: true, samples };
}
