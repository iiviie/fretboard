import { describe, expect, it } from 'vitest';
import { encodeWav, parseWav, readWavMono } from './retuneWav';

const tone = (n: number) => Float32Array.from({ length: n }, (_, i) => 0.5 * Math.sin(i / 10));

describe('retune WAV files', () => {
  it('writes and reads back a float take exactly', () => {
    const x = tone(1000);
    const bytes = encodeWav(x, 48000, 'f32');
    expect(bytes.length).toBe(44 + 4000);
    const w = parseWav(bytes);
    expect(w).toMatchObject({ sampleRate: 48000, channels: 1, format: 3, bitsPerSample: 32, frames: 1000, dataOffset: 44 });
    expect(readWavMono(bytes).samples).toEqual(x);
  });

  it('writes 16-bit within one step', () => {
    const x = tone(500);
    const back = readWavMono(encodeWav(x, 44100, 's16')).samples;
    expect(parseWav(encodeWav(x, 44100, 's16'))).toMatchObject({ format: 1, bitsPerSample: 16, frames: 500 });
    for (let i = 0; i < x.length; i++) expect(Math.abs(back[i] - x[i])).toBeLessThan(1 / 32000);
  });

  it('skips chunks it does not need and mixes stereo to mono', () => {
    // RIFF, a LIST chunk (odd size, padded), fmt (stereo 16-bit), data.
    const frames = [
      [0.5, -0.5],
      [0.25, 0.25],
    ];
    const list = 5;
    const size = 12 + (8 + list + 1) + (8 + 16) + (8 + frames.length * 4);
    const b = new Uint8Array(size);
    const v = new DataView(b.buffer);
    const tag = (at: number, s: string) => [...s].forEach((c, i) => (b[at + i] = c.charCodeAt(0)));
    tag(0, 'RIFF');
    v.setUint32(4, size - 8, true);
    tag(8, 'WAVE');
    tag(12, 'LIST');
    v.setUint32(16, list, true);
    let at = 20 + list + 1;
    tag(at, 'fmt ');
    v.setUint32(at + 4, 16, true);
    v.setUint16(at + 8, 1, true);
    v.setUint16(at + 10, 2, true);
    v.setUint32(at + 12, 22050, true);
    v.setUint32(at + 16, 22050 * 4, true);
    v.setUint16(at + 20, 4, true);
    v.setUint16(at + 22, 16, true);
    at += 24;
    tag(at, 'data');
    v.setUint32(at + 4, frames.length * 4, true);
    frames.flat().forEach((x, i) => v.setInt16(at + 8 + i * 2, Math.round(x * 32768), true));
    const r = readWavMono(b);
    expect(r.sampleRate).toBe(22050);
    expect([...r.samples]).toEqual([0, 0.25]);
  });

  it('says what is wrong with a file that is not a WAV', () => {
    expect(() => parseWav(new TextEncoder().encode('hello there, not audio'))).toThrow(/not a WAV/);
    const noData = encodeWav(tone(10), 8000).slice(0, 36);
    expect(() => parseWav(noData)).toThrow(/no samples/);
  });
});
