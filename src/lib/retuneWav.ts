/**
 * The WAV files Retune sends and gets back: mono takes as 32-bit float (or 16-bit) PCM, and a
 * reader for their header that both the page and the dev server use (the server checks the body
 * is a real WAV, and that a method gave back as many frames as it was given).
 */

export type WavFormat = 'f32' | 's16';

export interface WavInfo {
  sampleRate: number;
  channels: number;
  /** 1 = integer PCM, 3 = IEEE float (WAVE_FORMAT_EXTENSIBLE is read through to its subformat). */
  format: 1 | 3;
  bitsPerSample: number;
  frames: number;
  /** Where the samples start, and how many bytes of them there are. */
  dataOffset: number;
  dataBytes: number;
}

/** A mono take as a WAV file's bytes. */
export function encodeWav(samples: Float32Array, sampleRate: number, format: WavFormat = 'f32'): Uint8Array {
  const bytesPer = format === 'f32' ? 4 : 2;
  const data = samples.length * bytesPer;
  const out = new Uint8Array(44 + data);
  const v = new DataView(out.buffer);
  const tag = (at: number, s: string) => [...s].forEach((c, i) => v.setUint8(at + i, c.charCodeAt(0)));
  tag(0, 'RIFF');
  v.setUint32(4, 36 + data, true);
  tag(8, 'WAVE');
  tag(12, 'fmt ');
  v.setUint32(16, 16, true);
  v.setUint16(20, format === 'f32' ? 3 : 1, true);
  v.setUint16(22, 1, true);
  v.setUint32(24, sampleRate, true);
  v.setUint32(28, sampleRate * bytesPer, true);
  v.setUint16(32, bytesPer, true);
  v.setUint16(34, bytesPer * 8, true);
  tag(36, 'data');
  v.setUint32(40, data, true);
  if (format === 'f32') {
    for (let i = 0; i < samples.length; i++) v.setFloat32(44 + i * 4, samples[i], true);
  } else {
    for (let i = 0; i < samples.length; i++) {
      const x = samples[i];
      v.setInt16(44 + i * 2, x >= 1 ? 32767 : x <= -1 ? -32768 : Math.round(x < 0 ? x * 32768 : x * 32767), true);
    }
  }
  return out;
}

/** A WAV file's header, or an Error saying what's wrong with it. Reads only the chunks it needs. */
export function parseWav(bytes: Uint8Array): WavInfo {
  const v = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const str = (at: number) => String.fromCharCode(bytes[at], bytes[at + 1], bytes[at + 2], bytes[at + 3]);
  if (bytes.length < 12 || str(0) !== 'RIFF' || str(8) !== 'WAVE') throw new Error('not a WAV file');
  let at = 12;
  let fmt: Omit<WavInfo, 'frames' | 'dataOffset' | 'dataBytes'> | null = null;
  while (at + 8 <= bytes.length) {
    const id = str(at);
    const size = v.getUint32(at + 4, true);
    const body = at + 8;
    if (id === 'fmt ') {
      if (size < 16 || body + 16 > bytes.length) throw new Error('a WAV file with a short format chunk');
      let format = v.getUint16(body, true);
      const channels = v.getUint16(body + 2, true);
      const sampleRate = v.getUint32(body + 4, true);
      const bitsPerSample = v.getUint16(body + 14, true);
      // WAVE_FORMAT_EXTENSIBLE: the real format is the first two bytes of its subformat GUID.
      if (format === 0xfffe && size >= 40 && body + 26 <= bytes.length) format = v.getUint16(body + 24, true);
      if (format !== 1 && format !== 3) throw new Error('a WAV file that isn’t plain PCM or float');
      if (!channels || !sampleRate) throw new Error('a WAV file with no channels or no sample rate');
      if ((format === 3 && bitsPerSample !== 32 && bitsPerSample !== 64) || (format === 1 && ![8, 16, 24, 32].includes(bitsPerSample)))
        throw new Error(`a WAV file with ${bitsPerSample}-bit samples`);
      fmt = { format, channels, sampleRate, bitsPerSample };
    } else if (id === 'data') {
      if (!fmt) throw new Error('a WAV file whose samples come before their format');
      // A streamed file may say 0 or ~4 GB: what's there counts.
      const dataBytes = Math.min(size === 0 || size === 0xffffffff ? Infinity : size, bytes.length - body);
      const frameBytes = (fmt.bitsPerSample / 8) * fmt.channels;
      return { ...fmt, frames: Math.floor(dataBytes / frameBytes), dataOffset: body, dataBytes };
    }
    at = body + size + (size & 1);
  }
  throw new Error('a WAV file with no samples');
}

/** A WAV file's samples, mixed to mono float. */
export function readWavMono(bytes: Uint8Array): { samples: Float32Array; sampleRate: number } {
  const w = parseWav(bytes);
  const v = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const step = w.bitsPerSample / 8;
  const out = new Float32Array(w.frames);
  const read = (at: number): number => {
    if (w.format === 3) return step === 4 ? v.getFloat32(at, true) : v.getFloat64(at, true);
    if (step === 1) return (v.getUint8(at) - 128) / 128;
    if (step === 2) return v.getInt16(at, true) / 32768;
    if (step === 3) return ((v.getUint8(at) | (v.getUint8(at + 1) << 8) | (v.getInt8(at + 2) << 16)) as number) / 8388608;
    return v.getInt32(at, true) / 2147483648;
  };
  for (let f = 0; f < w.frames; f++) {
    let s = 0;
    for (let c = 0; c < w.channels; c++) s += read(w.dataOffset + (f * w.channels + c) * step);
    out[f] = s / w.channels;
  }
  return { samples: out, sampleRate: w.sampleRate };
}
