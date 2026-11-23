import { execFileSync } from 'node:child_process';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { encodeWav, readWavMono } from '../src/lib/retuneWav';
import { ffmpegArgs, lastLine, parseMethodList, parseSemitones, retuneMiddleware } from './retune';

describe('retune API helpers', () => {
  it('reads the semitones within ±12', () => {
    expect(parseSemitones('-2')).toBe(-2);
    expect(parseSemitones('12')).toBe(12);
    expect(parseSemitones('-0.5')).toBe(-0.5);
    for (const bad of [null, '', 'abc', '13', '-12.5', 'Infinity']) expect(() => parseSemitones(bad)).toThrow();
  });

  it('reads the lab’s method list in its forms', () => {
    expect(parseMethodList('[{"name":"psola","label":"PSOLA"},{"name":"rb"}]')).toEqual([
      { name: 'psola', label: 'PSOLA' },
      { name: 'rb', label: 'rb' },
    ]);
    expect(parseMethodList('warming up…\n["a","b","a"]\n')).toEqual([
      { name: 'a', label: 'a' },
      { name: 'b', label: 'b' },
    ]);
    expect(parseMethodList('{"methods":[{"name":"x","label":"X"}]}')).toEqual([{ name: 'x', label: 'X' }]);
    // Names that could be flags or paths are dropped.
    expect(() => parseMethodList('["--evil","../x"]')).toThrow(/no methods/);
    expect(() => parseMethodList('nothing here')).toThrow(/no JSON/);
  });

  it('keeps the length exact in the ffmpeg stand-in', () => {
    const a = ffmpegArgs('in.wav', 'out.wav', 48000, 96000, -2);
    const af = a[a.indexOf('-af') + 1];
    expect(af).toContain('asetrate=42763');
    expect(af).toContain('aresample=48000');
    expect(af).toContain('atempo=1.122466');
    expect(af).toContain('apad=whole_len=96000');
    expect(af).toContain('atrim=end_sample=96000');
  });

  it('finds the line that says what went wrong', () => {
    expect(lastLine('Traceback (most recent call last):\n  File "x"\nValueError: bad\n\n')).toBe('ValueError: bad');
  });
});

let hasFfmpeg = true;
try {
  execFileSync('ffmpeg', ['-version'], { stdio: 'ignore', env: { ...process.env, PATH: `/opt/homebrew/bin:/usr/local/bin:${process.env.PATH}` } });
} catch {
  hasFfmpeg = false;
}

/** The strongest frequency, by autocorrelation refined with parabolic interpolation. */
function pitch(x: Float32Array, sr: number, lo = 60, hi = 400): number {
  let best = 0;
  let bestLag = 0;
  const corr = (lag: number) => {
    let s = 0;
    for (let i = 0; i + lag < x.length; i++) s += x[i] * x[i + lag];
    return s;
  };
  const minLag = Math.floor(sr / hi);
  const maxLag = Math.ceil(sr / lo);
  for (let lag = minLag; lag <= maxLag; lag++) {
    const c = corr(lag);
    if (c > best) [best, bestLag] = [c, lag];
  }
  const a = corr(bestLag - 1);
  const b = corr(bestLag);
  const c = corr(bestLag + 1);
  return sr / (bestLag + (0.5 * (a - c)) / (a - 2 * b + c));
}

describe.skipIf(!hasFfmpeg)('POST /api/retune (ffmpeg stand-in)', () => {
  let server: Server;
  let base = '';
  beforeAll(async () => {
    server = createServer((req, res) => retuneMiddleware(req, res, () => ((res.statusCode = 404), res.end())));
    await new Promise<void>((ok) => server.listen(0, '127.0.0.1', ok));
    base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  });
  afterAll(() => new Promise<void>((ok) => server.close(() => ok())));

  it('lists ffmpeg', async () => {
    const r = await fetch(`${base}/api/retune/methods`);
    const j = await r.json();
    expect(j.methods.some((m: { name: string }) => m.name === 'ffmpeg')).toBe(true);
  });

  it('gives back the same length, two semitones lower', async () => {
    const sr = 48000;
    const n = sr * 2 + 123;
    const x = Float32Array.from({ length: n }, (_, i) => 0.5 * Math.sin((2 * Math.PI * 138.59 * i) / sr));
    const r = await fetch(`${base}/api/retune?semitones=-2&method=ffmpeg`, { method: 'POST', headers: { 'Content-Type': 'audio/wav' }, body: encodeWav(x, sr) });
    expect(r.status).toBe(200);
    expect(r.headers.get('content-type')).toBe('audio/wav');
    const out = readWavMono(new Uint8Array(await r.arrayBuffer()));
    expect(out.sampleRate).toBe(sr);
    expect(out.samples.length).toBe(n);
    // The middle second (no edges): 138.59 Hz × 2^(−2/12) = 123.47 Hz.
    const f = pitch(out.samples.subarray(sr / 2, sr / 2 + sr), sr);
    expect(Math.abs(1200 * Math.log2(f / 123.47))).toBeLessThan(5);
  });

  it('refuses what it can’t use, saying why', async () => {
    const wav = encodeWav(new Float32Array(1000), 8000);
    const post = (q: string, body: BodyInit = wav, type = 'audio/wav') => fetch(`${base}/api/retune?${q}`, { method: 'POST', headers: { 'Content-Type': type }, body });
    let r = await post('semitones=-20&method=ffmpeg');
    expect(r.status).toBe(400);
    expect((await r.json()).error).toMatch(/±12/);
    r = await post('semitones=-2&method=nope');
    expect(r.status).toBe(400);
    expect((await r.json()).error).toMatch(/no method/);
    r = await post('semitones=-2&method=ffmpeg', 'not a wav at all');
    expect(r.status).toBe(400);
    expect((await r.json()).error).toMatch(/not a WAV/);
    r = await post('semitones=-2', wav, 'text/plain');
    expect(r.status).toBe(403);
    const big = await fetch(`${base}/api/retune?semitones=-2`, { method: 'POST', headers: { 'Content-Type': 'audio/wav', 'Content-Length': String(200 * 1024 * 1024) }, body: wav }).catch(() => null);
    // A body declared too big is refused before it's read (fetch may also refuse the mismatched length itself).
    if (big) expect(big.status).toBe(413);
  });
});
