import { apiFetch } from './session';
import { mixFileName, STEMS, type Levels } from './stems';

/**
 * A mix of the stems as a file, made in the browser (the public site has no server to render
 * it). The multichannel stems file the mixer plays is decoded, each stem's pair of channels is
 * scaled by its gain and summed to stereo, and the result is saved as a 16-bit WAV, named as the
 * local server named its mixes ("Wicked Game - no guitar.wav").
 *
 * Stem i is channels 2i (left) and 2i + 1 (right), as in the mixer.
 */

/** Gains as the server rendered them: 3 decimals, so the name and the sound agree. */
export const roundGains = (g: Levels) => Object.fromEntries(STEMS.map((s) => [s, Math.round(g[s] * 1000) / 1000])) as Levels;

/** The 44-byte header of a PCM WAV file: `frames` sample frames of `channels` × 16 bits. */
export function wavHeader(frames: number, sampleRate: number, channels = 2): Uint8Array {
  const bytesPerFrame = channels * 2;
  const data = frames * bytesPerFrame;
  const b = new Uint8Array(44);
  const v = new DataView(b.buffer);
  const tag = (at: number, s: string) => [...s].forEach((c, i) => (b[at + i] = c.charCodeAt(0)));
  tag(0, 'RIFF');
  v.setUint32(4, 36 + data, true);
  tag(8, 'WAVE');
  tag(12, 'fmt ');
  v.setUint32(16, 16, true); // fmt chunk size
  v.setUint16(20, 1, true); // PCM
  v.setUint16(22, channels, true);
  v.setUint32(24, sampleRate, true);
  v.setUint32(28, sampleRate * bytesPerFrame, true);
  v.setUint16(32, bytesPerFrame, true);
  v.setUint16(34, 16, true);
  tag(36, 'data');
  v.setUint32(40, data, true);
  return b;
}

/** A float sample (−1..1, clipped beyond) as a 16-bit integer. */
export const toInt16 = (x: number) => (x >= 1 ? 32767 : x <= -1 ? -32768 : Math.round(x < 0 ? x * 32768 : x * 32767));

/**
 * The stereo mix of the stems, interleaved 16-bit: L = Σ gᵢ · channel 2i, R = Σ gᵢ · channel 2i+1.
 * `channels` are the multichannel file's (Float32, one per channel, equal lengths). A stem at
 * gain 0 isn't read at all.
 */
export function mixStereo(channels: Float32Array[], gains: Levels): Int16Array {
  const frames = channels[0]?.length ?? 0;
  const parts = STEMS.map((s, i) => ({ g: gains[s], l: channels[2 * i], r: channels[2 * i + 1] })).filter((p) => p.g > 0 && p.l && p.r);
  const out = new Int16Array(frames * 2);
  for (let f = 0; f < frames; f++) {
    let l = 0;
    let r = 0;
    for (const p of parts) {
      l += p.g * p.l[f];
      r += p.g * p.r[f];
    }
    out[2 * f] = toInt16(l);
    out[2 * f + 1] = toInt16(r);
  }
  return out;
}

/** A whole WAV file: header, then the samples (little-endian, as Int16Array is on every browser). */
export const wavBlob = (pcm: Int16Array, sampleRate: number) =>
  new Blob([wavHeader(pcm.length / 2, sampleRate, 2), pcm], { type: 'audio/wav' });

/**
 * Fetch and decode the stems file, mix it at `gains`, and give the WAV and its file name.
 * A 5-minute song decodes to about half a gigabyte of samples, so nothing is kept a moment
 * longer than it's needed: the download is let go once decoded, the decoded audio once mixed.
 */
export async function renderMixWav(url: string, gains: Levels, title: string, signal?: AbortSignal): Promise<{ blob: Blob; name: string }> {
  const g = roundGains(gains);
  if (STEMS.every((s) => g[s] === 0)) throw new Error('every part is off');
  const res = await apiFetch(url, { signal });
  if (!res.ok) throw new Error(`couldn’t fetch the parts (${res.status})`);
  let bytes: ArrayBuffer | null = await res.arrayBuffer();
  // Opus is 48 kHz: decode at that rate, so nothing is resampled.
  const ctx = new OfflineAudioContext({ numberOfChannels: 2, length: 1, sampleRate: 48000 });
  let buf: AudioBuffer | null = await ctx.decodeAudioData(bytes);
  bytes = null;
  if (buf.numberOfChannels < STEMS.length * 2) throw new Error('this browser couldn’t read the parts');
  const rate = buf.sampleRate;
  const pcm = mixStereo(
    Array.from({ length: STEMS.length * 2 }, (_, c) => buf!.getChannelData(c)),
    g,
  );
  buf = null;
  return { blob: wavBlob(pcm, rate), name: mixFileName(title || 'Song', g, 'wav') };
}

/** Hand a file to the browser to save. */
export function saveFile(blob: Blob, name: string) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = name;
  document.body.appendChild(a);
  a.click();
  a.remove();
  // The browser has its copy once the save starts; free ours soon after.
  setTimeout(() => URL.revokeObjectURL(url), 60_000);
}
