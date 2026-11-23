/**
 * Retune's API on the dev / preview server (chained before ./ug's in vite.config.ts):
 *
 *   GET  /api/retune/methods              → { methods: [{ name, label }], default, lab, labError? }
 *   POST /api/retune?semitones=-2&method= → the take (a WAV body) shifted, as a WAV of the same length
 *
 * The shift methods live in lab/retune (a uv project, built and A/B tested there):
 * `python -m retune_lab.shift --list` names them and `--method <m> --semitones <s> in.wav out.wav` runs
 * one. Until that CLI exists (or if it fails to list), the stand-in `ffmpeg` method moves the pitch with
 * asetrate + aresample and puts the length back with atempo, trimmed or padded to the exact frame count.
 */
import { spawn } from 'node:child_process';
import { existsSync } from 'node:fs';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import type { IncomingMessage, ServerResponse } from 'node:http';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { parseWav } from '../src/lib/retuneWav';
import { refuse } from './songs/routes';

export const RETUNE = {
  /** A 10-minute mono take at 48 kHz in 32-bit float is 115 MB. */
  maxBytes: 128 * 1024 * 1024,
  maxSeconds: 10 * 60,
  maxSemitones: 12,
  /** One shift may take this long before it's stopped. */
  timeoutMs: 5 * 60_000,
  /** The first --list may have uv set the lab's environment up. */
  listTimeoutMs: 3 * 60_000,
  listTtlMs: 30_000,
} as const;

const LAB = resolve('lab/retune');
const SHIFT_PY = join(LAB, 'retune_lab', 'shift.py');
const PATH = `/opt/homebrew/bin:/usr/local/bin:${process.env.PATH ?? ''}`;

export interface Method {
  name: string;
  label: string;
}

/** The stand-in: always there, so the page works end to end before (and beside) the lab's methods. */
export const FFMPEG: Method = { name: 'ffmpeg', label: 'ffmpeg · resample + atempo (stand-in)' };

const NAME = /^[A-Za-z0-9][A-Za-z0-9_.-]{0,47}$/;

class RetuneError extends Error {
  constructor(public status: number, message: string) {
    super(message);
  }
}

/* ---------- running a command ---------- */

/**
 * Run a command in its own process group; resolve with stdout, or fail with the useful part of
 * stderr (a Python traceback's last line). `signal` stops it (the page went on to something else).
 */
function run(cmd: string, args: string[], opts: { cwd?: string; timeoutMs: number; signal?: AbortSignal }): Promise<string> {
  return new Promise((ok, fail) => {
    if (opts.signal?.aborted) return fail(new RetuneError(499, 'cancelled'));
    const p = spawn(cmd, args, { cwd: opts.cwd ?? resolve('.'), env: { ...process.env, PATH }, detached: true, stdio: ['ignore', 'pipe', 'pipe'] });
    let out = '';
    let err = '';
    let why: RetuneError | null = null;
    const kill = (e: RetuneError) => {
      why ??= e;
      try {
        if (p.pid) process.kill(-p.pid, 'SIGKILL');
      } catch {
        /* already gone */
      }
    };
    const timer = setTimeout(() => kill(new RetuneError(504, `${cmd} took over ${Math.round(opts.timeoutMs / 1000)} s and was stopped`)), opts.timeoutMs);
    const onAbort = () => kill(new RetuneError(499, 'cancelled'));
    opts.signal?.addEventListener('abort', onAbort);
    p.stdout.on('data', (d) => (out += d));
    p.stderr.on('data', (d) => {
      err += d;
      if (err.length > 100_000) err = err.slice(-50_000);
    });
    p.on('error', (e) => {
      clearTimeout(timer);
      opts.signal?.removeEventListener('abort', onAbort);
      fail(new RetuneError(500, `${cmd} couldn’t be started: ${e.message}`));
    });
    p.on('close', (code) => {
      clearTimeout(timer);
      opts.signal?.removeEventListener('abort', onAbort);
      if (why) return fail(why);
      if (code === 0) return ok(out);
      fail(new RetuneError(500, `${cmd} failed: ${lastLine(err) || `exit ${code}`}`));
    });
  });
}

/** The line of stderr that says what went wrong (a traceback's last, ffmpeg's last). */
export function lastLine(stderr: string): string {
  const lines = stderr
    .split('\n')
    .map((l) => l.trim())
    .filter(Boolean);
  return (lines[lines.length - 1] ?? '').slice(0, 300);
}

/* ---------- the methods ---------- */

let listed: { at: number; lab: boolean; value: Promise<{ methods: Method[]; labError?: string }> } | null = null;

/** The lab's methods (when its CLI exists) and the ffmpeg stand-in, cached for a little while. */
export function methods(): Promise<{ methods: Method[]; lab: boolean; labError?: string }> {
  const lab = existsSync(SHIFT_PY);
  if (!listed || listed.lab !== lab || Date.now() - listed.at > RETUNE.listTtlMs) {
    const value: Promise<{ methods: Method[]; labError?: string }> = lab ? listLab() : Promise.resolve({ methods: [FFMPEG] });
    listed = { at: Date.now(), lab, value };
    // A failed listing isn't kept: the next call tries again.
    void value.then((v) => {
      if (v.labError && listed?.value === value) listed = null;
    });
  }
  return listed.value.then((v) => ({ ...v, lab }));
}

async function listLab(): Promise<{ methods: Method[]; labError?: string }> {
  try {
    const out = await run('uv', ['run', '--project', LAB, 'python', '-m', 'retune_lab.shift', '--list'], { cwd: LAB, timeoutMs: RETUNE.listTimeoutMs });
    const found = parseMethodList(out);
    // The stand-in stays last, as a baseline to compare by ear (unless the lab has its own "ffmpeg").
    return { methods: found.some((m) => m.name === FFMPEG.name) ? found : [...found, FFMPEG] };
  } catch (e) {
    console.warn('[retune] the lab’s method list failed; only ffmpeg is offered:', (e as Error).message);
    return { methods: [FFMPEG], labError: (e as Error).message };
  }
}

/** `--list`'s JSON: `[{name, label}]` (or plain names, or `{methods: [...]}`), all of stdout or its last JSON line. */
export function parseMethodList(stdout: string): Method[] {
  const text = stdout.trim();
  let data: unknown = null;
  for (const candidate of [text, ...text.split('\n').reverse()]) {
    const c = candidate.trim();
    if (!c.startsWith('[') && !c.startsWith('{')) continue;
    try {
      data = JSON.parse(c);
      break;
    } catch {
      /* not this one */
    }
  }
  if (data && !Array.isArray(data) && Array.isArray((data as { methods?: unknown }).methods)) data = (data as { methods: unknown[] }).methods;
  if (!Array.isArray(data)) throw new Error('--list printed no JSON list');
  const out: Method[] = [];
  for (const m of data) {
    const name = typeof m === 'string' ? m : typeof m?.name === 'string' ? m.name : null;
    if (!name || !NAME.test(name) || out.some((x) => x.name === name)) continue;
    const label = typeof m === 'object' && typeof m.label === 'string' && m.label.trim() ? m.label.trim().slice(0, 80) : name;
    out.push({ name, label });
  }
  if (!out.length) throw new Error('--list named no methods');
  return out;
}

/* ---------- one shift ---------- */

/** The query's semitones: a number within ±12 (fractions allowed, for experiments). */
export function parseSemitones(v: string | null): number {
  if (v === null || v.trim() === '') throw new RetuneError(400, 'semitones is missing');
  const s = Number(v);
  if (!Number.isFinite(s)) throw new RetuneError(400, `semitones must be a number, not “${v.slice(0, 20)}”`);
  if (Math.abs(s) > RETUNE.maxSemitones) throw new RetuneError(400, `semitones must be within ±${RETUNE.maxSemitones}`);
  return Math.round(s * 1000) / 1000;
}

/** ffmpeg's arguments for the stand-in: pitch by resampling, length back by atempo, then exactly `frames`. */
export function ffmpegArgs(input: string, output: string, sampleRate: number, frames: number, semitones: number): string[] {
  // asetrate takes a whole rate: atempo undoes the ratio that rate really makes.
  const rate = Math.round(sampleRate * 2 ** (semitones / 12));
  const filters = [
    `asetrate=${rate}`,
    `aresample=${sampleRate}`,
    `atempo=${(sampleRate / rate).toFixed(6)}`,
    // atempo's length is close, not exact: pad, then cut, to the take's own frame count.
    `apad=whole_len=${frames}`,
    `atrim=end_sample=${frames}`,
  ];
  return ['-nostdin', '-hide_banner', '-loglevel', 'error', '-y', '-i', input, '-af', filters.join(','), '-ac', '1', '-c:a', 'pcm_f32le', output];
}

// One shift at a time: the lab's methods may use every core (or the GPU).
let queue: Promise<unknown> = Promise.resolve();
function oneAtATime<T>(job: () => Promise<T>): Promise<T> {
  const next = queue.then(job, job);
  queue = next.catch(() => undefined);
  return next;
}

async function shift(body: Uint8Array, semitones: number, method: string, standIn: boolean, signal: AbortSignal): Promise<{ wav: Buffer; ms: number }> {
  let info;
  try {
    info = parseWav(body);
  } catch (e) {
    throw new RetuneError(400, `the body is ${(e as Error).message}`);
  }
  if (!info.frames) throw new RetuneError(400, 'the take is empty');
  if (info.frames / info.sampleRate > RETUNE.maxSeconds) throw new RetuneError(413, `a take can be ${RETUNE.maxSeconds / 60} minutes at most`);

  return oneAtATime(async () => {
    if (signal.aborted) throw new RetuneError(499, 'cancelled');
    const dir = await mkdtemp(join(tmpdir(), 'fretboard-retune-'));
    const input = join(dir, 'in.wav');
    const output = join(dir, 'out.wav');
    const t0 = Date.now();
    try {
      await writeFile(input, body);
      if (standIn) {
        await run('ffmpeg', ffmpegArgs(input, output, info.sampleRate, info.frames, semitones), { timeoutMs: RETUNE.timeoutMs, signal });
      } else {
        await run('uv', ['run', '--project', LAB, 'python', '-m', 'retune_lab.shift', '--method', method, '--semitones', String(semitones), input, output], {
          cwd: LAB,
          timeoutMs: RETUNE.timeoutMs,
          signal,
        });
      }
      const wav = await readFile(output).catch(() => {
        throw new RetuneError(500, `${method} wrote no file`);
      });
      let out;
      try {
        out = parseWav(wav);
      } catch (e) {
        throw new RetuneError(500, `${method} wrote ${(e as Error).message}`);
      }
      // The contract: same length, same rate. Said plainly so a method's author sees what to fix.
      if (out.frames !== info.frames || out.sampleRate !== info.sampleRate)
        throw new RetuneError(500, `${method} gave back ${out.frames} frames at ${out.sampleRate} Hz for ${info.frames} at ${info.sampleRate} Hz`);
      return { wav, ms: Date.now() - t0 };
    } finally {
      await rm(dir, { recursive: true, force: true }).catch(() => {});
    }
  });
}

/** The request body, at most `max` bytes (a bigger one is refused as soon as it's known). */
function readBody(req: IncomingMessage, max: number): Promise<Uint8Array> {
  return new Promise((ok, fail) => {
    const declared = Number(req.headers['content-length']);
    if (Number.isFinite(declared) && declared > max) {
      req.resume();
      return fail(new RetuneError(413, `a take can be ${Math.round(max / 1024 / 1024)} MB at most`));
    }
    const parts: Buffer[] = [];
    let n = 0;
    let done = false;
    req.on('data', (d: Buffer) => {
      if (done) return;
      n += d.length;
      if (n > max) {
        done = true;
        req.resume();
        return fail(new RetuneError(413, `a take can be ${Math.round(max / 1024 / 1024)} MB at most`));
      }
      parts.push(d);
    });
    req.on('end', () => !done && ((done = true), ok(new Uint8Array(Buffer.concat(parts)))));
    req.on('error', (e) => !done && ((done = true), fail(e)));
    // The page gave up while sending (another take, another tuning).
    req.on('close', () => !done && ((done = true), fail(new RetuneError(499, 'cancelled'))));
  });
}

function send(res: ServerResponse, status: number, body: unknown) {
  if (res.headersSent) return void res.destroy();
  res.statusCode = status;
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  res.setHeader('Cache-Control', 'no-store');
  res.end(JSON.stringify(body));
}

/** Connect-style middleware: handles /api/retune…, passes everything else on. */
export async function retuneMiddleware(req: IncomingMessage, res: ServerResponse, next: () => void) {
  if (!req.url?.startsWith('/api/retune')) return next();
  const u = new URL(req.url, 'http://local');
  if (u.pathname !== '/api/retune' && u.pathname !== '/api/retune/methods') return next();
  try {
    if (u.pathname === '/api/retune/methods') {
      if (req.method !== 'GET') return send(res, 405, { error: 'GET only' });
      const m = await methods();
      return send(res, 200, { methods: m.methods, default: m.methods[0].name, lab: m.lab, ...(m.labError ? { labError: m.labError } : {}) });
    }
    if (req.method !== 'POST') return send(res, 405, { error: 'POST a WAV take' });
    const no = refuse(req, 'audio');
    if (no) return req.resume(), send(res, no.status, { error: no.error });
    const semitones = parseSemitones(u.searchParams.get('semitones'));
    const listed = await methods();
    const method = u.searchParams.get('method') || listed.methods[0].name;
    if (!listed.methods.some((m) => m.name === method))
      return req.resume(), send(res, 400, { error: `no method “${method.slice(0, 48)}” · there are ${listed.methods.map((m) => m.name).join(', ')}` });
    const body = await readBody(req, RETUNE.maxBytes);
    // The page moved on (another tuning, another take): stop working on this one.
    const stop = new AbortController();
    res.on('close', () => !res.writableFinished && stop.abort());
    // The stand-in runs here; a method of the lab's own (even one it calls "ffmpeg") runs there.
    const standIn = listed.methods.find((m) => m.name === method) === FFMPEG;
    const { wav, ms } = await shift(body, semitones, method, standIn, stop.signal);
    if (res.destroyed) return;
    res.statusCode = 200;
    res.setHeader('Content-Type', 'audio/wav');
    res.setHeader('Content-Length', wav.length);
    res.setHeader('Cache-Control', 'no-store');
    res.setHeader('X-Retune-Method', method);
    res.setHeader('X-Retune-Semitones', String(semitones));
    res.setHeader('X-Retune-Ms', String(ms));
    res.end(wav);
  } catch (e) {
    const status = e instanceof RetuneError ? e.status : 500;
    if (status !== 499) console.warn('[retune]', (e as Error).message);
    return send(res, status, { error: e instanceof Error ? e.message : 'retune failed' });
  }
}
