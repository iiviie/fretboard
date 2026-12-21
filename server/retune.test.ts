import { execFileSync } from 'node:child_process';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { encodeWav, readWavMono } from '../src/lib/retuneWav';
import { ffmpegArgs, labArgs, lastLine, parseJob, parseMethodList, parseOpen, parseSemitones, parseStrings, retuneMiddleware, soon } from './retune';

// These test the server and its ffmpeg stand-in, not the lab: with the real lab, a fresh checkout's first
// request had uv build a Python environment (half a minute or more) inside a 5-second test.
vi.hoisted(() => {
  process.env.FRETBOARD_RETUNE_LAB = '/nonexistent/fretboard-retune-lab';
});

describe('retune API helpers', () => {
  it('reads the semitones within ±12', () => {
    expect(parseSemitones('-2')).toBe(-2);
    expect(parseSemitones('12')).toBe(12);
    expect(parseSemitones('-0.5')).toBe(-0.5);
    for (const bad of [null, '', 'abc', '13', '-12.5', 'Infinity']) expect(() => parseSemitones(bad)).toThrow();
  });

  it('reads each string’s move and the open strings', () => {
    expect(parseStrings('-2,0,0,0,0,0')).toEqual([-2, 0, 0, 0, 0, 0]);
    expect(parseStrings(' +2, 2,2,2,2,-0')).toEqual([2, 2, 2, 2, 2, 0]);
    expect(Object.is(parseStrings('-0,0,0,0,0,0')[0], 0)).toBe(true);
    for (const bad of [null, '', '1,2,3', '0,0,0,0,0,0,0', '0,0,0,0,0,13', '0,0,0,0,0,1.5', '0,0,0,0,0,x', '0,0,0,0,0,']) expect(() => parseStrings(bad)).toThrow();
    expect(parseOpen('E2,A2,D3,G3,B3,E4')).toEqual(['E2', 'A2', 'D3', 'G3', 'B3', 'E4']);
    expect(parseOpen('C#2,G#2,C#3,F#3,Bb3,D#4')).toHaveLength(6);
    for (const bad of [null, '', 'E2,A2,D3,G3,B3', 'E2,A2,D3,G3,B3,H4', 'E2,A2,D3,G3,B3,E44', 'E2,A2,D3,G3,B3,--x']) expect(() => parseOpen(bad)).toThrow();
  });

  it('reads a request as one shift or each string its own', () => {
    const q = (s: string) => parseJob(new URLSearchParams(s));
    expect(q('semitones=2')).toEqual({ kind: 'uniform', semitones: 2 });
    expect(q('strings=-2,0,0,0,0,0&open=E2,A2,D3,G3,B3,E4')).toEqual({ kind: 'strings', offsets: [-2, 0, 0, 0, 0, 0], open: ['E2', 'A2', 'D3', 'G3', 'B3', 'E4'] });
    // Every string alike is one shift.
    expect(q('strings=2,2,2,2,2,2&open=E2,A2,D3,G3,B3,E4')).toEqual({ kind: 'uniform', semitones: 2 });
    expect(() => q('strings=-2,0,0,0,0,0')).toThrow(/open/);
    expect(() => q('strings=-2,0,0,0,0,0&open=E2,A2,D3,G3,B3,E4&semitones=1')).toThrow(/not both/);
    // The lab is handed the `=` form, so "-2,…" isn't read as a flag.
    const a = labArgs({ kind: 'strings', offsets: [-2, 0, 0, 0, 0, 0], open: ['E2', 'A2', 'D3', 'G3', 'B3', 'E4'] }, 'm', 'in.wav', 'out.wav');
    expect(a).toContain('--strings=-2,0,0,0,0,0');
    expect(a).toContain('--open=E2,A2,D3,G3,B3,E4');
    expect(a.slice(-4)).toEqual(['--method', 'm', 'in.wav', 'out.wav']);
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

  it('answers with what there is while the lab is still being set up', async () => {
    let ready: (v: string) => void = () => {};
    const slow = new Promise<string>((ok) => (ready = ok));
    expect(await soon(slow, 20, 'meanwhile')).toBe('meanwhile');
    ready('the lab’s');
    expect(await soon(slow, 20, 'meanwhile')).toBe('the lab’s');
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

  it('moves up as well: every string +2 is one shift, two semitones higher', async () => {
    const sr = 48000;
    const n = sr * 2;
    const x = Float32Array.from({ length: n }, (_, i) => 0.5 * Math.sin((2 * Math.PI * 138.59 * i) / sr));
    const r = await fetch(`${base}/api/retune?strings=2,2,2,2,2,2&open=E2,A2,D3,G3,B3,E4&method=ffmpeg`, { method: 'POST', headers: { 'Content-Type': 'audio/wav' }, body: encodeWav(x, sr) });
    expect(r.status).toBe(200);
    expect(r.headers.get('x-retune-semitones')).toBe('2');
    const out = readWavMono(new Uint8Array(await r.arrayBuffer()));
    expect(out.samples.length).toBe(n);
    // 138.59 Hz × 2^(2/12) = 155.56 Hz.
    const f = pitch(out.samples.subarray(sr / 2, sr / 2 + sr), sr);
    expect(Math.abs(1200 * Math.log2(f / 155.56))).toBeLessThan(5);
  });

  it('refuses uneven moves without a per-string method', async () => {
    const j = await (await fetch(`${base}/api/retune/methods`)).json();
    expect(j.lab).toBe(false);
    expect(j.stringMethods).toEqual([]);
    const r = await fetch(`${base}/api/retune?strings=-2,0,0,0,0,0&open=E2,A2,D3,G3,B3,E4&method=ffmpeg`, {
      method: 'POST',
      headers: { 'Content-Type': 'audio/wav' },
      body: encodeWav(new Float32Array(8000), 8000),
    });
    expect(r.status).toBe(501);
    expect((await r.json()).error).toMatch(/isn’t available yet/);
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
