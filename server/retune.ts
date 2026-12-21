/**
 * Retune's API on the dev / preview server (chained before ./ug's in vite.config.ts):
 *
 *   GET  /api/retune/methods              → { methods: [{ name, label }], default, lab, labError?, settingUp?,
 *                                             stringMethods: [{ name, label }], stringDefault?, stringError? }
 *   POST /api/retune?semitones=-2&method= → the take (a WAV body) shifted, as a WAV of the same length
 *   POST /api/retune?strings=-2,0,0,0,0,0&open=E2,A2,D3,G3,B3,E4&method=
 *                                         → each string moved by its own amount (low to high; `open` is
 *                                           the tuning the take is in, so a method knows each string's range)
 *
 * The shift methods live in lab/retune (a uv project, built and A/B tested there):
 * `python -m retune_lab.shift --list` names them and `--method <m> --semitones <s> in.wav out.wav` runs
 * one; `--list-strings` names the per-string methods and `--strings=… --open=… --method <m> in.wav out.wav`
 * runs one (strings all moved alike are just a uniform shift). Until that CLI exists (or if it fails to list), the stand-in `ffmpeg` method moves the pitch with
 * asetrate + aresample and puts the length back with atempo, trimmed or padded to the exact frame count.
 *
 * On a fresh checkout the first --list makes uv build the lab's Python environment, which takes from half a
 * minute to a few. Nobody waits for that: until it's there the answer is the stand-in with `settingUp: true`
 * (the page asks again), and a request that names the stand-in never asks the lab at all.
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
  /** How long an answer waits for the lab's list (about 2 s once its environment is there). */
  listWaitMs: 3500,
} as const;

// FRETBOARD_RETUNE_LAB points the server at another copy of the lab (one on another branch, or a stub).
const LAB = resolve(process.env.FRETBOARD_RETUNE_LAB || 'lab/retune');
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

interface Listing {
  methods: Method[];
  labError?: string;
  /** Methods that move each string by its own amount: none until the lab has them. */
  stringMethods: Method[];
  stringError?: string;
  /** The lab's environment is still being built (a fresh checkout): its methods come in a minute or so. */
  settingUp?: boolean;
}

/** What's offered while the lab's environment is still being built. */
const SETTING_UP: Listing = { methods: [FFMPEG], stringMethods: [], settingUp: true };

/** `value`, or `meanwhile` when it takes longer than `ms` (it goes on; the next ask finds it done). */
export async function soon<T>(value: Promise<T>, ms: number, meanwhile: T): Promise<T> {
  let timer: NodeJS.Timeout | undefined;
  const late = new Promise<T>((ok) => (timer = setTimeout(() => ok(meanwhile), ms)));
  return Promise.race([value, late]).finally(() => clearTimeout(timer));
}

/** `at`: when the list came (null while it's still being asked for: never asked twice at once). */
let listed: { at: number | null; lab: boolean; value: Promise<Listing> } | null = null;

/** The lab's methods (when its CLI exists) and the ffmpeg stand-in, cached for a little while. */
export function methods(): Promise<Listing & { lab: boolean }> {
  const lab = existsSync(SHIFT_PY);
  if (!listed || listed.lab !== lab || (listed.at !== null && Date.now() - listed.at > RETUNE.listTtlMs)) {
    const value: Promise<Listing> = lab
      ? Promise.all([listLab(), listStrings()]).then(([u, s]) => ({ ...u, ...s }))
      : Promise.resolve({ methods: [FFMPEG], stringMethods: [], stringError: 'the lab isn’t there' });
    listed = { at: null, lab, value };
    void value.then((v) => {
      if (listed?.value !== value) return;
      // A failed listing isn't kept: the next call tries again.
      if (v.labError) listed = null;
      else listed.at = Date.now();
    });
  }
  return soon(listed.value, RETUNE.listWaitMs, SETTING_UP).then((v) => ({ ...v, lab }));
}

async function listLab(): Promise<{ methods: Method[]; labError?: string }> {
  try {
    const out = await run('uv', ['run', '--project', LAB, 'python', '-m', 'retune_lab.shift', '--list'], { cwd: LAB, timeoutMs: RETUNE.listTimeoutMs });
    const found = parseMethodList(out);
    // The stand-in stays last, as a baseline to compare by ear ("ffmpeg" always means it).
    return { methods: [...found.filter((m) => m.name !== FFMPEG.name), FFMPEG] };
  } catch (e) {
    console.warn('[retune] the lab’s method list failed; only ffmpeg is offered:', (e as Error).message);
    return { methods: [FFMPEG], labError: (e as Error).message };
  }
}

/** The lab's per-string methods (`--list-strings`); none when it can't say (not built yet, or failing). */
async function listStrings(): Promise<{ stringMethods: Method[]; stringError?: string }> {
  try {
    const out = await run('uv', ['run', '--project', LAB, 'python', '-m', 'retune_lab.shift', '--list-strings'], { cwd: LAB, timeoutMs: RETUNE.listTimeoutMs });
    return { stringMethods: parseMethodList(out) };
  } catch (e) {
    return { stringMethods: [], stringError: (e as Error).message };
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

/** The query's per-string moves: six whole semitones within ±12, low to high ("-2,0,0,0,0,0"). */
export function parseStrings(v: string | null): number[] {
  if (v === null || v.trim() === '') throw new RetuneError(400, 'strings is missing');
  const parts = v.split(',').map((x) => x.trim());
  if (parts.length !== 6) throw new RetuneError(400, `strings must be six numbers (low to high), not ${parts.length}`);
  return parts.map((p) => {
    if (!/^[+-]?\d{1,2}$/.test(p)) throw new RetuneError(400, `strings must be whole semitones, not “${p.slice(0, 12)}”`);
    const n = Number(p);
    if (Math.abs(n) > RETUNE.maxSemitones) throw new RetuneError(400, `each string’s move must be within ±${RETUNE.maxSemitones}`);
    return n + 0; // never −0
  });
}

/** The query's open strings: the six notes the take's tuning has, low to high ("E2,A2,D3,G3,B3,E4"). */
export function parseOpen(v: string | null): string[] {
  if (v === null || v.trim() === '') throw new RetuneError(400, 'open is missing: the tuning’s six notes, low to high');
  const parts = v.split(',').map((x) => x.trim());
  if (parts.length !== 6) throw new RetuneError(400, `open must be six notes (low to high), not ${parts.length}`);
  for (const p of parts) if (!/^[A-G](#|b)?-?\d$/.test(p)) throw new RetuneError(400, `open has “${p.slice(0, 12)}”, not a note like E2 or C#3`);
  return parts;
}

/** What one request asks for: one shift of the whole take, or each string its own. */
export type Job = { kind: 'uniform'; semitones: number } | { kind: 'strings'; offsets: number[]; open: string[] };

/** The query as a job: `strings` (with `open`) or `semitones`; strings all moved alike are one shift. */
export function parseJob(q: URLSearchParams): Job {
  if (q.has('strings')) {
    if (q.has('semitones')) throw new RetuneError(400, 'give semitones or strings, not both');
    const offsets = parseStrings(q.get('strings'));
    const open = parseOpen(q.get('open'));
    return offsets.every((x) => x === offsets[0]) ? { kind: 'uniform', semitones: offsets[0] } : { kind: 'strings', offsets, open };
  }
  return { kind: 'uniform', semitones: parseSemitones(q.get('semitones')) };
}

/** The lab's arguments for one job (the `=` form: argparse would read "-2,0,…" as a flag). */
export function labArgs(job: Job, method: string, input: string, output: string): string[] {
  const how = job.kind === 'uniform' ? ['--semitones', String(job.semitones)] : [`--strings=${job.offsets.join(',')}`, `--open=${job.open.join(',')}`];
  return ['run', '--project', LAB, 'python', '-m', 'retune_lab.shift', ...how, '--method', method, input, output];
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

async function shift(body: Uint8Array, job: Job, method: string, standIn: boolean, signal: AbortSignal): Promise<{ wav: Buffer; ms: number }> {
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
      if (standIn && job.kind === 'uniform') {
        await run('ffmpeg', ffmpegArgs(input, output, info.sampleRate, info.frames, job.semitones), { timeoutMs: RETUNE.timeoutMs, signal });
      } else {
        await run('uv', labArgs(job, method, input, output), { cwd: LAB, timeoutMs: RETUNE.timeoutMs, signal });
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
      return send(res, 200, {
        methods: m.methods,
        default: m.methods[0].name,
        lab: m.lab,
        ...(m.labError ? { labError: m.labError } : {}),
        ...(m.settingUp ? { settingUp: true } : {}),
        stringMethods: m.stringMethods,
        ...(m.stringMethods.length ? { stringDefault: m.stringMethods[0].name } : {}),
        ...(m.stringError ? { stringError: m.stringError } : {}),
      });
    }
    if (req.method !== 'POST') return send(res, 405, { error: 'POST a WAV take' });
    const no = refuse(req, 'audio');
    if (no) return req.resume(), send(res, no.status, { error: no.error });
    const job = parseJob(u.searchParams);
    // One shift with the stand-in runs right here, whatever state the lab is in.
    const standIn = job.kind === 'uniform' && u.searchParams.get('method') === FFMPEG.name;
    const listed = standIn ? SETTING_UP : await methods();
    // Each string its own: only the lab's per-string methods can; one shift: the usual ones.
    const offered = job.kind === 'strings' ? listed.stringMethods : listed.methods;
    if (!offered.length)
      return req.resume(), send(res, 501, { error: `moving strings by different amounts isn’t available yet: the lab ${listed.settingUp ? 'is still being set up' : 'has no per-string method'}` });
    const method = u.searchParams.get('method') || offered[0].name;
    if (!offered.some((m) => m.name === method))
      return req.resume(), send(res, 400, { error: `no ${job.kind === 'strings' ? 'per-string ' : ''}method “${method.slice(0, 48)}” · there are ${offered.map((m) => m.name).join(', ')}` });
    const body = await readBody(req, RETUNE.maxBytes);
    // The page moved on (another tuning, another take): stop working on this one.
    const stop = new AbortController();
    res.on('close', () => !res.writableFinished && stop.abort());
    const { wav, ms } = await shift(body, job, method, method === FFMPEG.name, stop.signal);
    if (res.destroyed) return;
    res.statusCode = 200;
    res.setHeader('Content-Type', 'audio/wav');
    res.setHeader('Content-Length', wav.length);
    res.setHeader('Cache-Control', 'no-store');
    res.setHeader('X-Retune-Method', method);
    if (job.kind === 'uniform') res.setHeader('X-Retune-Semitones', String(job.semitones));
    else res.setHeader('X-Retune-Strings', job.offsets.join(','));
    res.setHeader('X-Retune-Ms', String(ms));
    res.end(wav);
  } catch (e) {
    const status = e instanceof RetuneError ? e.status : 500;
    if (status !== 499) console.warn('[retune]', (e as Error).message);
    return send(res, status, { error: e instanceof Error ? e.message : 'retune failed' });
  }
}
