/**
 * Real recordings: find and cache a song's audio, serve it with seeking, and run
 * scripts/sync.py to line the chords / notes up with it. Everything lives in .cache/.
 */
import { spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { closeSync, copyFileSync, createReadStream, existsSync, openSync, writeSync, mkdirSync, readdirSync, readFileSync, renameSync, rmSync, statSync, utimesSync, writeFileSync } from 'node:fs';
import type { IncomingMessage, ServerResponse } from 'node:http';
import { tmpdir } from 'node:os';
import { basename, join, resolve } from 'node:path';
import { pipeline } from 'node:stream';
import { formatLevels, isTrackId, mixFileName, STEMS as MIX_STEMS, STEMS_VERSION, type Levels, type MixFormat, type StemStatus } from '../src/lib/stems';
import { isPageUrl } from '../src/lib/track';
import { stopFirst, toolEnv } from './proc';
import type { ScHit } from './sourcePick';


/** Everything made from recordings. FRETBOARD_CACHE moves it (the pipeline's verify builds into a fresh one). */
export const CACHE = resolve(process.env.FRETBOARD_CACHE || '.cache');
const AUDIO = join(CACHE, 'audio');
const STEMS = join(CACHE, 'stems', 'htdemucs');
/** The mixer's stems: separate from STEMS so cached sync results (made from those) stay valid. */
const STEMS6 = join(CACHE, 'stems', 'htdemucs_6s');
/** FRETBOARD_ENSEMBLE_CHORDS=6s: htdemucs_6s' own stems from the ensemble run (htdemucs-rs --ensemble-own-6s). */
const STEMS6_OWN = join(CACHE, 'stems', 'htdemucs_6s.own');
/** Kim Mel-Band RoFormer + MVSEP Mega 53 BS-RoFormer (6 stems, MIT weights, one htdemucs-rs pass). */
const STEMS_KIMMEGA = join(CACHE, 'stems', 'kimmega');
/** Mega 53 alone, its vocal head too: one pass instead of kimmega's two, about 56% of the work (docs/song-price.md). */
const STEMS_MEGA = join(CACHE, 'stems', 'mega5');
const MIXES = join(CACHE, 'mix');
const TMP = join(CACHE, 'tmp');
const SYNC = join(CACHE, 'sync');
for (const d of [AUDIO, SYNC]) mkdirSync(d, { recursive: true });

/**
 * uv arguments for the aligner's Python (scripts/sync.py, scripts/probe.py): `uv [...PY, script]`.
 * Exact Python and every package pinned (scripts/requirements-audio.txt, from `uv pip compile`), so
 * two machines run the same numpy / scipy / numba / librosa.
 */
export const PYTHON = '3.11.17';
export const AUDIO_REQUIREMENTS = 'scripts/requirements-audio.txt';
export const DEMUCS_REQUIREMENTS = 'scripts/requirements-demucs.txt';
export const EAR_REQUIREMENTS = 'scripts/requirements-ear.txt';
export const PY = ['run', '--quiet', '--python', PYTHON, '--with-requirements', AUDIO_REQUIREMENTS, 'python'];
/** The same with what hears chords (scripts/requirements-ear.txt): one Python, so a container needs only that. */
const EAR_ENV = [...PY.slice(0, -1), '--with-requirements', EAR_REQUIREMENTS, 'python'];
/** uv arguments for Demucs' Python environment, up to `python` (scripts/requirements-demucs.txt). */
export const DEMUCS_ENV = ['run', '--quiet', '--python', PYTHON, '--with-requirements', DEMUCS_REQUIREMENTS, 'python'];
/**
 * Demucs' time shifts: the average of DEMUCS_SHIFTS passes, each with the input shifted by a random
 * offset, made repeatable by seeding its generators (scripts/demucs_seeded.py). Its default (1
 * unseeded shift) gives different stems every run; 0 shifts is repeatable but measured lower on
 * First Love's sung-pitch match (0.683 vs 0.714–0.738); 2 seeded shifts are repeatable and 0.734,
 * for ~20% more time. See docs/song-pipeline.md, Determinism.
 */
export const DEMUCS_SHIFTS = 2;
/** FRETBOARD_DEMUCS_SEED: another seed for the shifts' offsets (measuring run-to-run noise). */
export const DEMUCS_SEED = Number(process.env.FRETBOARD_DEMUCS_SEED ?? 0);
const DEMUCS = ['scripts/demucs_seeded.py', String(DEMUCS_SEED)];

/**
 * Python with one of the two pinned environments, as a command: through uv, which fetches the
 * packages the first time; or the interpreter that already has them, where one is baked in
 * (FRETBOARD_PYTHON, FRETBOARD_DEMUCS_PYTHON: container/songs/Dockerfile), with no network.
 */
export function pythonCommand(which: 'audio' | 'demucs' | 'ear', args: string[], env: NodeJS.ProcessEnv = process.env): { cmd: string; args: string[] } {
  const baked = which === 'demucs' ? env.FRETBOARD_DEMUCS_PYTHON : env.FRETBOARD_PYTHON;
  return baked ? { cmd: baked, args } : { cmd: 'uv', args: [...{ audio: PY, demucs: DEMUCS_ENV, ear: EAR_ENV }[which], ...args] };
}

let onOutOfMemory: (why: string) => void = () => {};
/**
 * Told at once when the system stops a program this process ran, to have memory. A stage that fails
 * is worked around (chords without a split, say), which is right for a song it can't be done for,
 * and wrong for a machine that is too small: a request ends there instead, before it measures on.
 */
export const whenOutOfMemory = (fn: (why: string) => void) => void (onOutOfMemory = fn);

/** `run` for one of our Python scripts. */
export function runPython(which: 'audio' | 'demucs' | 'ear', args: string[], input?: string, timeout?: number, opts?: RunOpts): Promise<string> {
  const c = pythonCommand(which, args);
  return run(c.cmd, c.args, input, timeout, opts);
}

/** Auto-detected local htdemucs-rs binary and weights folder (override with FRETBOARD_HTDEMUCS_RS / FRETBOARD_HTDEMUCS_WEIGHTS). */
export function resolveHtdemucsBin(): string {
  if (process.env.FRETBOARD_HTDEMUCS_RS) return process.env.FRETBOARD_HTDEMUCS_RS;
  const sibling = resolve('..', 'htdemucs-rs', 'target', 'release', 'htdemucs-rs');
  return existsSync(sibling) ? sibling : 'htdemucs-rs';
}

export function resolveHtdemucsWeights(): string | undefined {
  for (const p of [process.env.FRETBOARD_HTDEMUCS_WEIGHTS, process.env.HTDEMUCS_WEIGHTS, resolve('..', 'htdemucs-rs', 'weights')]) {
    if (p && existsSync(p)) return p;
  }
  return undefined;
}

function hasLocalKimmega(): boolean {
  const bin = resolveHtdemucsBin();
  const w = resolveHtdemucsWeights();
  return (
    bin !== 'htdemucs-rs' &&
    existsSync(bin) &&
    !!w &&
    existsSync(join(w, 'melroformer.json')) &&
    (existsSync(join(w, 'melroformer.safetensors')) || existsSync(join(w, 'melroformer-f16.safetensors'))) &&
    existsSync(join(w, 'mega.json')) &&
    existsSync(join(w, 'mega.safetensors'))
  );
}

/**
 * What splits the stems:
 * - `htdemucs-rs-kimmega` (FRETBOARD_SEPARATOR=kimmega, or default outside tests when local binary + weights exist):
 *   Kim Mel-Band RoFormer vocals + Mega 53 BS-RoFormer (drums, bass, guitar, keys), one Rust run (Metal/Accelerate/SIMD).
 * - `htdemucs-rs-mega` (FRETBOARD_SEPARATOR=mega; what the songs' container uses): Mega 53 for all of them.
 * - `htdemucs-rs-ensemble` (FRETBOARD_SEPARATOR=rust-ensemble): htdemucs + htdemucs_6s averaged in one Rust pass.
 * - `htdemucs-rs` (FRETBOARD_SEPARATOR=rust): htdemucs + htdemucs_6s in Rust (matching PyTorch Demucs).
 * - `demucs` (FRETBOARD_SEPARATOR=demucs): legacy Python/PyTorch Demucs via uv.
 */
export type Separator = 'demucs' | 'htdemucs-rs' | 'htdemucs-rs-ensemble' | 'htdemucs-rs-kimmega' | 'htdemucs-rs-mega';
export const SEPARATOR: Separator =
  process.env.FRETBOARD_SEPARATOR === 'kimmega' || process.env.FRETBOARD_SEPARATOR === 'rust-kimmega'
    ? 'htdemucs-rs-kimmega'
    : process.env.FRETBOARD_SEPARATOR === 'mega'
      ? 'htdemucs-rs-mega'
      : process.env.FRETBOARD_SEPARATOR === 'rust'
        ? 'htdemucs-rs'
        : process.env.FRETBOARD_SEPARATOR === 'rust-ensemble'
          ? 'htdemucs-rs-ensemble'
          : process.env.FRETBOARD_SEPARATOR === 'demucs'
            ? 'demucs'
            : !process.env.VITEST && hasLocalKimmega()
              ? 'htdemucs-rs-kimmega'
              : 'demucs';
const RUST = SEPARATOR !== 'demucs';
/** The separators that make all six stems in one run, for the mixer, the aligner and the chords alike: htdemucs-rs' name for each, and the folder it writes. */
const SIX_IN_ONE = SEPARATOR === 'htdemucs-rs-kimmega' ? { model: 'kimmega', dir: STEMS_KIMMEGA } : SEPARATOR === 'htdemucs-rs-mega' ? { model: 'mega5', dir: STEMS_MEGA } : null;
/** Whether the split has a guitar stem of its own that the aligner reads (the Demucs ones have a weak one, and leave it to "other"). */
export const OWN_GUITAR = !!SIX_IN_ONE;
/** What this separator's six stems are called in a report. */
export const SIX_NAME = SIX_IN_ONE?.model ?? 'htdemucs_6s';
/** FRETBOARD_KIMMEGA_FAST: htdemucs-rs' --fast preset, for kimmega and mega (default true; set to "0" for reference overlap). */
export const KIMMEGA_FAST = process.env.FRETBOARD_KIMMEGA_FAST !== '0';
/** FRETBOARD_HTDEMUCS_QUANT: RoFormer linear weight quantization ('f32' default, or 'int8'). */
export const HTDEMUCS_QUANT: 'f32' | 'int8' = process.env.FRETBOARD_HTDEMUCS_QUANT === 'int8' ? 'int8' : 'f32';
export const ENSEMBLE_SHIFTS = Number(process.env.FRETBOARD_ENSEMBLE_SHIFTS ?? 0);
export const ENSEMBLE_4: 'mean' | 'htdemucs' = process.env.FRETBOARD_ENSEMBLE_4 === 'htdemucs' ? 'htdemucs' : 'mean';
export const ENSEMBLE_CHORDS: 'mean' | '6s' = SEPARATOR === 'htdemucs-rs-ensemble' && process.env.FRETBOARD_ENSEMBLE_CHORDS === '6s' ? '6s' : 'mean';
export const STEM4_EXT: 'mp3' | 'flac' = RUST ? 'flac' : 'mp3';
const STEM4_TYPE = STEM4_EXT === 'flac' ? 'audio/flac' : 'audio/mpeg';
const HTDEMUCS_THREADS = process.env.FRETBOARD_HTDEMUCS_THREADS;
/** How long one split may take: an hour, or as long as the whole job may (a container's limit, server/cloud/box.ts). */
const SPLIT_MINUTES = Number(process.env.FRETBOARD_JOB_MINUTES) || 60;

/** Every folder under .cache/stems that can hold a song's split, whichever separator made it: what is copied, moved or removed with a song. */
export const STEM_FOLDERS = ['htdemucs', 'htdemucs_6s', 'htdemucs_6s.own', 'kimmega', 'mega5'] as const;

/** Active 6-stem directory root (kimmega, mega5 or htdemucs_6s). */
export const STEM6_ROOT = SIX_IN_ONE?.dir ?? STEMS6;
/** Active 4-stem directory root (kimmega, mega5 or htdemucs). */
export const STEM4_ROOT = SIX_IN_ONE?.dir ?? STEMS;

/** htdemucs-rs separating `input` into CACHE/stems/<model>/<input's name>/ (its progress is tqdm's format, as Demucs'). */
function htdemucsRs(model: string, input: string, extra: string[], child: (pid: number) => void, onData?: (d: string) => void, shifts?: number) {
  const weights = resolveHtdemucsWeights();
  if (!weights) throw new Error(`FRETBOARD_SEPARATOR=${SEPARATOR} needs FRETBOARD_HTDEMUCS_WEIGHTS (the htdemucs-rs weights folder)`);
  const threads = HTDEMUCS_THREADS ? ['--threads', HTDEMUCS_THREADS] : [];
  const shiftArgs = shifts !== undefined ? ['--shifts', String(shifts), '--seed', String(DEMUCS_SEED)] : [];
  return run(resolveHtdemucsBin(), ['separate', '-n', model, ...shiftArgs, '--weights', weights, ...threads, ...extra, '-o', join(CACHE, 'stems'), input], undefined, SPLIT_MINUTES * 60_000, {
    env: HTDEMUCS_THREADS ? { VECLIB_MAXIMUM_THREADS: HTDEMUCS_THREADS } : {},
    group: child,
    onData,
  });
}

/** Decode the recording to float WAV once (the exact ffmpeg decode every sync time refers to), removed afterwards. */
async function withDecodedWav<T>(id: string, split: string, fn: (wav: string) => Promise<T>): Promise<T> {
  const dir = join(TMP, split);
  mkdirSync(dir, { recursive: true });
  const wav = join(dir, `${id}.wav`);
  try {
    await run('ffmpeg', ['-v', 'error', '-y', '-i', join(AUDIO, `${id}.m4a`), '-c:a', 'pcm_f32le', wav], undefined, 120_000);
    return await fn(wav);
  } finally {
    rmSync(wav, { force: true });
  }
}

/** Which separator made the split in `dir` (separated.json; one without the field is Demucs'). */
function separatorOf(dir: string): string | null {
  try {
    return JSON.parse(readFileSync(join(dir, 'separated.json'), 'utf8')).separator ?? 'demucs';
  } catch {
    return existsSync(dir) ? 'demucs' : null;
  }
}
export const BIN_PATH = `/opt/homebrew/bin:/usr/local/bin:${process.env.PATH ?? ''}`;

export class AudioError extends Error {
  constructor(
    public status: number,
    message: string,
  ) {
    super(message);
  }
}

// The track id moved to ./trackId (runtime-neutral, shared with the Worker); re-exported here.
export { slug, trackIdFor } from './trackId';

export interface TrackInfo {
  id: string;
  duration: number;
  /** The song as the app asked for it (older cache entries may not have these). */
  artist?: string;
  title?: string;
  source: { title: string; uploader: string; url: string };
  stems: string[];
  /** The mixer's stems are split and ready to play (`/api/audio/<id>/multi`). */
  stemsReady: boolean;
}

interface RunOpts {
  env?: Record<string, string>;
  /** Every chunk of stdout / stderr as it arrives (for progress). */
  onData?: (chunk: string) => void;
  /** Run in its own process group (so it and its children can be killed together); told its pid. */
  group?: (pid: number) => void;
}

/** Run a command; its stdout, or an Error carrying the real message (a Python traceback's last error line). */
export function run(cmd: string, args: string[], input?: string, timeout = 15 * 60_000, opts: RunOpts = {}): Promise<string> {
  return new Promise((ok, fail) => {
    // Never a secret in it: these programs open files and pages strangers made.
    const p = spawn(cmd, args, { env: toolEnv({ PATH: BIN_PATH, ...opts.env }), cwd: resolve('.'), detached: !!opts.group });
    stopFirst(p.pid);
    if (opts.group && p.pid) opts.group(p.pid);
    let out = '';
    let err = '';
    let late = false;
    const kill = () => {
      late = true;
      try {
        if (opts.group && p.pid) process.kill(-p.pid, 'SIGKILL');
        else p.kill('SIGKILL');
      } catch {
        /* gone */
      }
    };
    const timer = setTimeout(kill, timeout);
    p.stdout.on('data', (d) => {
      out += d;
      opts.onData?.(String(d));
    });
    p.stderr.on('data', (d) => {
      err += d;
      if (err.length > 200_000) err = err.slice(-100_000); // tqdm redraws a lot
      opts.onData?.(String(d));
    });
    p.on('error', fail);
    p.on('close', (code, signal) => {
      clearTimeout(timer);
      if (code === 0) ok(out);
      // Killed, so stderr's last line says nothing about why.
      else if (late) fail(new Error(runError(cmd, args, `it took longer than ${Math.round(timeout / 60_000)} minutes`, code)));
      else if (signal === 'SIGKILL') {
        const why = runError(cmd, args, 'stopped by the system: out of memory', code);
        fail(new Error(why));
        onOutOfMemory(why);
      } else fail(new Error(runError(cmd, args, err, code)));
    });
    if (input !== undefined) p.stdin.end(input);
  });
}

/**
 * A failed command's message: the command (and which of our scripts), then the last line of stderr
 * that names an error (a Python traceback ends with the real one), else stderr's end.
 */
function runError(cmd: string, args: string[], err: string, code: number | null) {
  const lines = err.trim().split('\n').filter(Boolean);
  const last = lines.filter((l) => /error|exception/i.test(l)).slice(-1)[0] ?? lines.slice(-1)[0] ?? `exit ${code}`;
  const script = args.find((a) => /^scripts\/\w+\.py$/.test(a))?.slice(8);
  return `${basename(cmd)}${script ? ` ${script}` : ''} failed: ${last.trim()}`;
}

/** The longest recording that is downloaded at all (s). */
export const MAX_TRACK_SEC = 22 * 60;

/** SoundCloud search results for a song (metadata only). */
export async function searchSoundCloud(artist: string, title: string, n = 15): Promise<ScHit[]> {
  const out = await run('yt-dlp', ['--no-update', '--flat-playlist', '-j', `scsearch${n}:${artist} ${title}`], undefined, 120_000);
  return out
    .trim()
    .split('\n')
    .filter(Boolean)
    .map((l) => JSON.parse(l));
}

/**
 * YouTube's results for the song, metadata only, as ScHit (source 'youtube'): the plain search
 * "<artist> <title>" (10) and "<artist> <title> topic" (5), which surfaces the artist's
 * auto-generated release audio; deduplicated by video id. A result without a channel (YouTube's
 * flat search leaves it out for some release-audio videos) is looked up once on its own page, at
 * most `lookups` of them. A bot check or consent gate throws YouTubeRefused.
 */
export async function searchYouTube(artist: string, title: string, lookups = 6, queries = [`ytsearch10:${artist} ${title}`, `ytsearch5:${artist} ${title} topic`]): Promise<ScHit[]> {
  const q = async (query: string) => {
    try {
      return await run('yt-dlp', ['--no-update', '--flat-playlist', '-j', query], undefined, 120_000);
    } catch (e) {
      const m = (e as Error).message;
      if (REFUSAL.test(m)) throw new YouTubeRefused(m.replace(/^[\s\S]*ERROR: /, '').slice(0, 200));
      throw e;
    }
  };
  const rows: any[] = [];
  for (const query of queries)
    for (const l of (await q(query)).trim().split('\n').filter(Boolean)) {
      const j = JSON.parse(l);
      if (j.id && !rows.some((r) => r.id === j.id) && j.live_status !== 'is_live') rows.push(j);
    }
  let looked = 0;
  for (const r of rows) {
    if (r.channel || looked >= lookups) continue;
    looked++;
    try {
      const full = JSON.parse(await q(`https://www.youtube.com/watch?v=${r.id}`));
      Object.assign(r, { channel: full.channel ?? full.uploader, channel_id: full.channel_id, channel_is_verified: full.channel_is_verified, description: r.description ?? full.description, duration: r.duration ?? full.duration });
    } catch (e) {
      if (e instanceof YouTubeRefused) throw e;
    }
  }
  return rows.map((j) => ({
    source: 'youtube' as const,
    title: String(j.title ?? ''),
    uploader: String(j.channel ?? j.uploader ?? ''),
    duration: typeof j.duration === 'number' ? j.duration : Number(j.duration) || undefined,
    url: `https://www.youtube.com/watch?v=${j.id}`,
    webpage_url: `https://www.youtube.com/watch?v=${j.id}`,
    description: j.description ?? null,
    channel_id: String(j.channel_id ?? ''),
    channel_is_verified: j.channel_is_verified === true,
    uploader_url: j.channel_id ? `https://www.youtube.com/channel/${j.channel_id}` : undefined,
  }));
}

/**
 * One Demucs run at a time on this machine, across processes and caches (the dev server's split
 * button, a song job's worker, a verify building in a temporary cache): one lock file per user,
 * outside any cache. It holds the owner's pid, the Demucs process group's pid and the start time.
 * A lock whose owner is gone (or older than DEMUCS_LOCK_STALE_MS) is taken over: its Demucs, if
 * still running, is killed first, and the lock is moved aside by rename (atomic), never removed
 * and re-created, so two waiters can't both take it.
 */
export const DEMUCS_LOCK = process.env.FRETBOARD_DEMUCS_LOCK || join(tmpdir(), 'fretboard-demucs.lock');
/** Where Demucs runs: the Apple GPU (falling back to the CPU), or the CPU only with FRETBOARD_DEMUCS_DEVICE=cpu. */
const DEMUCS_DEVICE = process.env.FRETBOARD_DEMUCS_DEVICE === 'cpu' ? 'cpu' : 'mps';
export const DEMUCS_LOCK_STALE_MS = 2 * 3600_000;
const alive = (pid: number) => {
  try {
    process.kill(pid, 0);
    return true;
  } catch (e) {
    return (e as NodeJS.ErrnoException).code === 'EPERM';
  }
};
type LockBody = { pid?: number; child?: number; at?: number };
const readLock = (f: string): LockBody | null => {
  try {
    return JSON.parse(readFileSync(f, 'utf8'));
  } catch {
    return null;
  }
};
export async function withDemucsLock<T>(fn: (child: (pid: number) => void) => Promise<T>, lockFile = DEMUCS_LOCK, waitMs = 2000): Promise<T> {
  mkdirSync(join(lockFile, '..'), { recursive: true });
  for (;;) {
    try {
      const fd = openSync(lockFile, 'wx');
      writeSync(fd, JSON.stringify({ pid: process.pid, at: Date.now() }));
      closeSync(fd);
      break;
    } catch (e) {
      if ((e as NodeJS.ErrnoException).code !== 'EEXIST') throw e;
      const held = readLock(lockFile);
      const stale = !!held && ((held.pid !== undefined && !alive(held.pid)) || (held.at !== undefined && Date.now() - held.at > DEMUCS_LOCK_STALE_MS));
      if (stale) {
        // The owner died (or hung): stop its Demucs, then move the lock aside atomically.
        if (held!.child && alive(held!.child)) {
          try {
            process.kill(-held!.child, 'SIGKILL');
          } catch {
            /* already gone */
          }
        }
        try {
          renameSync(lockFile, `${lockFile}.stale-${process.pid}-${Date.now()}`);
        } catch {
          /* someone else moved it first */
        }
      } else await new Promise((r) => setTimeout(r, waitMs));
    }
  }
  const child = (pid: number) => {
    const held = readLock(lockFile);
    if (held?.pid === process.pid) writeFileSync(lockFile, JSON.stringify({ ...held, child: pid }));
  };
  try {
    return await fn(child);
  } finally {
    if (readLock(lockFile)?.pid === process.pid) rmSync(lockFile, { force: true });
    for (const f of readdirSync(join(lockFile, '..')).filter((x) => x.startsWith(`${lockFile.split('/').pop()}.stale-`))) rmSync(join(lockFile, '..', f), { force: true });
  }
}

/**
 * Stop the split this process started, or one whose owner is gone (a worker just killed): the
 * separator runs in a process group of its own. Another process's split is left alone: false then.
 */
export function stopSplit(lockFile = DEMUCS_LOCK): boolean {
  const held = readLock(lockFile);
  if (!held?.child) return true;
  if (held.pid !== undefined && held.pid !== process.pid && alive(held.pid)) return false;
  try {
    process.kill(-held.child, 'SIGKILL');
  } catch {
    /* gone */
  }
  return true;
}

const inflight = new Map<string, Promise<unknown>>();
function once<T>(key: string, fn: () => Promise<T>): Promise<T> {
  if (!inflight.has(key)) inflight.set(key, fn().finally(() => inflight.delete(key)));
  return inflight.get(key) as Promise<T>;
}

/** A 4-stem split file (mp3 or flac, see STEM4_EXT). */
export const stem4File = (id: string, stem: string) => join(STEM4_ROOT, id, `${stem}.${STEM4_EXT}`);
/** A 6-stem split file (flac) in the active separator's folder (STEM6_ROOT). */
export const stem6Dir = (id: string) => join(STEM6_ROOT, id);
export const stem6File = (id: string, stem: string) => join(STEM6_ROOT, id, `${stem}.flac`);

function stemsOf(id: string) {
  if (separatorOf(join(STEM4_ROOT, id)) !== SEPARATOR) return [];
  return ['vocals', 'drums', 'bass', 'other'].filter((s) => existsSync(stem4File(id, s)));
}

export function trackInfo(id: string): TrackInfo | null {
  const meta = join(AUDIO, `${id}.json`);
  if (!isTrackId(id) || !existsSync(join(AUDIO, `${id}.m4a`)) || !existsSync(meta)) return null;
  return { ...JSON.parse(readFileSync(meta, 'utf8')), id, stems: stemsOf(id), stemsReady: mixerReady(id) };
}

const shaMemo = new Map<string, { at: string; sha: Promise<string> }>();
/** sha256 of a file's bytes (remembered while the file's size and time stay the same). */
export function fileSha256(path: string): Promise<string> {
  try {
    const st = statSync(path);
    const at = `${st.size}:${st.mtimeMs}`;
    const hit = shaMemo.get(path);
    if (hit && hit.at === at) return hit.sha;
    const sha = hashFile(path);
    shaMemo.set(path, { at, sha });
    sha.catch(() => shaMemo.delete(path));
    return sha;
  } catch {
    return hashFile(path);
  }
}

/**
 * A request as a cache key: every file it names replaced by its content's sha256 (a folder by its
 * files'), so a key never depends on where the checkout is, and a replaced file is never mistaken
 * for the old one.
 */
export async function contentKeyOf(v: unknown): Promise<unknown> {
  if (Array.isArray(v)) return Promise.all(v.map(contentKeyOf));
  if (v && typeof v === 'object') return Object.fromEntries(await Promise.all(Object.entries(v).map(async ([k, x]) => [k, await contentKeyOf(x)])));
  if (typeof v === 'string' && v.startsWith('/') && existsSync(v)) {
    const st = statSync(v);
    if (st.isFile()) return `sha256:${await fileSha256(v)}`;
    if (st.isDirectory()) {
      // A stems folder: its Demucs stems (not files made from them later, like harmonic.flac).
      const files = readdirSync(v).filter((f) => /^(vocals|drums|bass|guitar|piano|other)\.(flac|mp3)$/.test(f)).sort();
      return `dir:${(await Promise.all(files.map(async (f) => `${f}=${await fileSha256(join(v, f))}`))).join(',')}`;
    }
  }
  return v;
}

/** What else a cached Python result depends on: the scripts and the pinned environment. */
export const envKey = (...scripts: string[]) => [...scripts.map((f) => readFileSync(resolve('scripts', f))), PY.join(' '), readFileSync(resolve(AUDIO_REQUIREMENTS))];

function hashFile(path: string): Promise<string> {
  return new Promise((ok, fail) => {
    const h = createHash('sha256');
    createReadStream(path)
      .on('data', (d) => h.update(d))
      .on('end', () => ok(h.digest('hex')))
      .on('error', fail);
  });
}

/**
 * Put a recording in place as the track `id` (copying `file`), and drop everything made from the
 * one it replaces: the 4- and 6-stem splits, rendered mixes and aligner results (their cache keys
 * name the track's file, not its contents). The same file again changes nothing.
 */
/** Deletes a track's sound from this machine: the recording, its parts and its mixes, also what a job that was stopped left. What was heard in it stays. */
export function forgetSound(id: string): void {
  if (!isTrackId(id)) throw new AudioError(400, 'Bad track');
  for (const d of [...STEM_FOLDERS.map((f) => join(CACHE, 'stems', f, id)), join(MIXES, id)]) rmSync(d, { recursive: true, force: true });
  for (const f of [`${id}.m4a`, `${id}.json`]) rmSync(join(AUDIO, f), { force: true });
  const scratch = join(CACHE, 'scratch');
  for (const f of existsSync(scratch) ? readdirSync(scratch) : []) if (f.length === id.length + 13 && f.startsWith(`${id}-`)) rmSync(join(scratch, f), { recursive: true, force: true });
}

export async function installTrack(id: string, file: string, meta: { duration: number | null; artist?: string; title?: string; source: { title: string; uploader: string; url: string } }): Promise<TrackInfo> {
  const dest = join(AUDIO, `${id}.m4a`);
  const same = existsSync(dest) && (await fileSha256(dest)) === (await fileSha256(file));
  if (!same) {
    for (const d of [...STEM_FOLDERS.map((f) => join(CACHE, 'stems', f, id)), join(MIXES, id)]) rmSync(d, { recursive: true, force: true });
    for (const f of readdirSync(SYNC)) if (f.startsWith(`${id}-chords-`) || f.startsWith(`${id}-notes-`) || f.startsWith(`${id}-analyze-`)) rmSync(join(SYNC, f), { force: true });
    copyFileSync(file, `${dest}.part`);
    renameSync(`${dest}.part`, dest);
  }
  writeFileSync(join(AUDIO, `${id}.json`), JSON.stringify(meta));
  const t = trackInfo(id);
  if (!t) throw new AudioError(502, 'Couldn’t save the recording');
  return t;
}

/**
 * A recipe's recording as the track: kept when the cache already holds it (the same file, or the
 * same link re-encoded, which a build reports as drift); otherwise downloaded from its pinned link
 * and installed in place of whatever was there. Never a search.
 */
export interface PinnedRecording {
  url: string;
  /** A stable address for the same file, tried when `url` fails. */
  apiUrl?: string;
  sha256: string;
  title: string;
  uploader: string;
  durationSec: number;
  /** A YouTube recording: fetched again by its video id and pinned format, then the same transcode. */
  youtube?: { videoId: string; format: { id: string } };
}

export async function ensurePinnedTrack(id: string, rec: PinnedRecording, song: { artist?: string; title?: string } = {}): Promise<TrackInfo> {
  const { artist, title } = song;
  const have = trackInfo(id);
  // The pinned file, or the same link re-encoded (a build reports that drift): keep it.
  if (have && (have.source.url === rec.url || (await fileSha256(join(AUDIO, `${id}.m4a`))) === rec.sha256)) return have;
  if (/^file:/.test(rec.url)) throw new AudioError(404, 'This song’s recording was a file the requester supplied; it isn’t in the cache any more.');
  const tmp = join(TMP, 'pinned');
  const meta = { duration: rec.durationSec, artist, title, source: { title: rec.title, uploader: rec.uploader, url: rec.url } };
  if (rec.youtube) {
    const y = await downloadYouTube(`https://www.youtube.com/watch?v=${rec.youtube.videoId}`, tmp, id, rec.youtube.format.id);
    try {
      return await installTrack(id, y.file, { duration: rec.durationSec, artist, title, source: meta.source });
    } finally {
      rmSync(y.file, { force: true });
      rmSync(y.file.replace(/\.m4a$/, '.json'), { force: true });
    }
  }
  let got: TrackInfo;
  try {
    got = await downloadTrack(id, rec.url, meta, tmp);
  } catch (e) {
    // The page may have moved (an uploader renaming their account): the same file by its stable id.
    if (!rec.apiUrl) throw new Error(`The pinned recording ${rec.url} can't be downloaded any more (${(e as Error).message.replace(/^.*ERROR: /, '').slice(0, 160)})`);
    got = await downloadTrack(id, rec.apiUrl, meta, tmp);
  }
  try {
    return await installTrack(id, join(tmp, `${id}.m4a`), { duration: got.duration, artist, title, source: got.source });
  } finally {
    rmSync(join(tmp, `${id}.m4a`), { force: true });
  }
}

/**
 * Download one recording link (anything yt-dlp reads) as the track `id`: .cache/audio/<id>.m4a and
 * its .json. `meta.source.url` is replaced by the page yt-dlp reports, when it is one a person can
 * open. `audioDir`: where to put it (the song pipeline downloads candidates to a scratch folder).
 */
/**
 * FRETBOARD_NO_DOWNLOAD=1: never download a recording (searches and metadata still run): for
 * reruns that must use only what is cached. Each refusal is logged with its link.
 */
function refuseDownload(link: string) {
  if (!process.env.FRETBOARD_NO_DOWNLOAD) return;
  console.error(`[no-download] refused: ${link}`);
  throw new Error(`download refused (FRETBOARD_NO_DOWNLOAD): ${link}`);
}

export async function downloadTrack(
  id: string,
  link: string,
  meta: { duration: number | null; artist?: string; title?: string; source: { title: string; uploader: string; url: string } },
  audioDir = AUDIO,
): Promise<TrackInfo> {
  refuseDownload(link);
  mkdirSync(audioDir, { recursive: true });
  const tmp = join(audioDir, `${id}.part`);
  let printed = '';
  try {
    // Also print the track's own page: search results only carry its API address.
    // One track only, nothing over 22 minutes or 300 MB (a mix, an hour-long loop).
    printed = await run(
      'yt-dlp',
      ['--no-update', '-q', '--no-playlist', '--match-filter', `duration < ${MAX_TRACK_SEC}`, '--max-filesize', '300M', '--no-simulate', '--print', 'after_move:webpage_url', '-x', '--audio-format', 'm4a', '-o', `${tmp}.%(ext)s`, link],
      undefined,
      300_000,
    );
    if (!existsSync(`${tmp}.m4a`)) throw new Error(`yt-dlp skipped ${link}: longer than ${Math.round(MAX_TRACK_SEC / 60)} minutes or bigger than 300 MB`);
    renameSync(`${tmp}.m4a`, join(audioDir, `${id}.m4a`));
  } catch (e) {
    for (const f of readdirSync(audioDir)) if (f.startsWith(`${id}.part`)) rmSync(join(audioDir, f), { force: true });
    throw e;
  }
  const url = pageUrl(printed, meta.source.url, link);
  writeFileSync(join(audioDir, `${id}.json`), JSON.stringify({ ...meta, source: { ...meta.source, url } }));
  if (audioDir !== AUDIO) return { ...meta, source: { ...meta.source, url }, id, duration: meta.duration ?? 0, stems: [], stemsReady: false };
  const t = trackInfo(id);
  if (!t) throw new AudioError(502, 'Couldn’t save the recording');
  return t;
}

/**
 * The recording's page, for its "recording ↗" link: the first candidate (lines of yt-dlp output,
 * or fields of a search result) a person can open. Falls back to the last one given.
 */
export function pageUrl(...candidates: (string | null | undefined)[]): string {
  const all = candidates.flatMap((c) => (c ?? '').split('\n')).map((s) => s.trim()).filter(Boolean);
  return all.find(isPageUrl) ?? all[all.length - 1] ?? '';
}

/* ---------------- YouTube ---------------- */

/** A YouTube video link (one video): youtube.com/watch?v=, youtu.be/, music.youtube.com/watch?v=, /shorts/. */
export const isYouTube = (link: string) => /(^|\/\/|\.)(youtube\.com|youtu\.be|music\.youtube\.com)\//i.test(link);

/** What the requester and the page are told when YouTube refuses this network (a bot check, a consent gate). */
export const YOUTUBE_REFUSED_MESSAGE = 'YouTube is refusing downloads from this network right now (a VPN often causes this) · try again later, or drop the audio file';

/** YouTube asked to sign in / confirm this isn't a bot, or put up a consent gate: reported, never got around. */
export class YouTubeRefused extends Error {
  constructor(public detail: string) {
    super(YOUTUBE_REFUSED_MESSAGE);
  }
}
/** yt-dlp's error text for YouTube refusing this network (not for a video that is gone or private). */
export const isYouTubeRefusal = (m: string) => REFUSAL.test(m);
const REFUSAL = /sign in to confirm|not a bot|confirm you.{0,3}re not a bot|before you continue|consent|this content isn.t available.*try again later/i;

/**
 * The audio taken from a YouTube video: format 251 (Opus in WebM, ~130–160 kbps) when the video
 * offers it, else the best audio-only format, else the best audio. The chosen format id is pinned
 * in the recipe, so a re-fetch asks for exactly that one.
 */
export const YOUTUBE_FORMAT = '251/bestaudio[vcodec=none]/bestaudio';

/**
 * How a downloaded or dropped file becomes the cache's recording: AAC 256 kbps, 44.1 kHz, no video,
 * no metadata, bit-exact (no encoder version or creation time in the file), so the same source
 * bytes and the same ffmpeg give the same sha256.
 */
export const TRANSCODE_ARGS = ['-vn', '-map_metadata', '-1', '-c:a', 'aac', '-b:a', '256k', '-ar', '44100', '-fflags', '+bitexact', '-flags:a', '+bitexact'];

export interface YouTubeSource {
  videoId: string;
  /** The page: https://www.youtube.com/watch?v=<id>. */
  url: string;
  title: string;
  channel: string;
  channelId: string;
  /** YouTube marks the channel verified (yt-dlp's channel_is_verified). */
  channelIsVerified: boolean;
  durationSec: number | null;
  format: { id: string; ext: string; acodec: string; abr: number | null };
  /** The downloaded stream's own sha256, before the transcode (names drift on a re-fetch). */
  sourceSha256: string;
}

/**
 * One YouTube video's audio, as `<dir>/<key>.m4a` (+ .json like downloadTrack's): metadata first
 * (so a refusal is seen before anything is written), then exactly that format, then the pinned
 * transcode. `formatId`: the pinned format to ask for again (verify). One video, under 22 minutes,
 * at most 300 MB. A bot check or consent gate throws YouTubeRefused; nothing tries to get around it.
 */
export async function downloadYouTube(link: string, dir: string, key: string, formatId?: string): Promise<{ file: string; sha256: string; info: YouTubeSource }> {
  refuseDownload(link);
  mkdirSync(dir, { recursive: true });
  const ytdlp = async (args: string[], timeout: number) => {
    try {
      return await run('yt-dlp', ['--no-update', '--no-playlist', ...args], undefined, timeout);
    } catch (e) {
      const m = (e as Error).message;
      if (REFUSAL.test(m)) throw new YouTubeRefused(m.replace(/^[\s\S]*ERROR: /, '').slice(0, 200));
      throw e;
    }
  };
  const j = JSON.parse(await ytdlp(['-j', '--skip-download', '-f', formatId ?? YOUTUBE_FORMAT, link], 120_000));
  const duration = typeof j.duration === 'number' ? j.duration : null;
  if (duration !== null && duration >= MAX_TRACK_SEC) throw new Error(`The video is ${Math.round(duration / 60)} minutes long: one song is under ${Math.round(MAX_TRACK_SEC / 60)}.`);
  const fmt = String(j.format_id ?? '');
  if (!fmt || /\+/.test(fmt)) throw new Error(`YouTube offered no audio-only format for ${link} (got "${fmt}")`);
  const ext = String(j.ext ?? 'webm');
  const src = join(dir, `${key}.src.${ext}`);
  const part = join(dir, `${key}.part.m4a`);
  const file = join(dir, `${key}.m4a`);
  try {
    await ytdlp(['-q', '--no-simulate', '--max-filesize', '300M', '-f', fmt, '-o', src, link], 300_000);
    if (!existsSync(src)) throw new Error(`yt-dlp skipped ${link}: bigger than 300 MB`);
    await run('ffmpeg', ['-v', 'error', '-y', '-i', src, ...TRANSCODE_ARGS, part], undefined, 300_000);
    renameSync(part, file);
  } catch (e) {
    for (const f of [part]) rmSync(f, { force: true });
    rmSync(src, { force: true });
    throw e;
  }
  const sourceSha256 = await fileSha256(src);
  rmSync(src, { force: true });
  const info: YouTubeSource = {
    videoId: String(j.id),
    url: `https://www.youtube.com/watch?v=${j.id}`,
    title: String(j.title ?? ''),
    channel: String(j.channel ?? j.uploader ?? ''),
    channelId: String(j.channel_id ?? ''),
    channelIsVerified: j.channel_is_verified === true,
    durationSec: duration,
    format: { id: fmt, ext, acodec: String(j.acodec ?? ''), abr: typeof j.abr === 'number' ? Math.round(j.abr * 10) / 10 : null },
    sourceSha256,
  };
  writeFileSync(join(dir, `${key}.json`), JSON.stringify({ duration, source: { title: info.title, uploader: info.channel, url: info.url }, youtube: info }));
  return { file, sha256: await fileSha256(file), info };
}

/**
 * Recordings saved before their page was known link to `api.soundcloud.com/tracks/…`, which a
 * browser can't show: look each one's page up once (in the background) and store it. One that
 * can't be resolved stays as it is; the app hides its link.
 */
async function repairSourceUrls() {
  let files: string[] = [];
  try {
    files = readdirSync(AUDIO).filter((f) => f.endsWith('.json'));
  } catch {
    return;
  }
  for (const f of files) {
    const path = join(AUDIO, f);
    try {
      const meta = JSON.parse(readFileSync(path, 'utf8'));
      const old = meta?.source?.url;
      if (typeof old !== 'string' || isPageUrl(old)) continue;
      const url = pageUrl(await run('yt-dlp', ['--no-update', '--print', 'webpage_url', old], undefined, 60_000));
      if (!isPageUrl(url)) continue;
      // Read again: the file may have changed while yt-dlp ran. Only the url changes.
      const now = JSON.parse(readFileSync(path, 'utf8'));
      if (now?.source?.url !== old) continue;
      writeFileSync(path, JSON.stringify({ ...now, source: { ...now.source, url } }));
      console.log(`[audio] ${f}: recording page ${url}`);
    } catch (e) {
      console.warn(`[audio] ${f}: couldn’t find the recording’s page:`, humanError(e));
    }
  }
}
// Once per server (Vite re-imports this module when a server file changes).
const gr = globalThis as { __fretboardRepairedUrls?: boolean };
if (!gr.__fretboardRepairedUrls && !process.env.VITEST) {
  gr.__fretboardRepairedUrls = true;
  // unref: never what keeps a process (a build that loads this config) alive.
  setTimeout(() => void repairSourceUrls(), 2000).unref?.();
}

/**
 * The aligner's split: vocals / drums / bass / other with Demucs htdemucs (4 stems), which the tab
 * aligner reads (its vocals are cleaner than the 6-stem model's: First Love's sung-pitch match is
 * 0.73 on these vs 0.64 on the 6-stem vocals). Apple GPU first, CPU if that fails; the device is
 * recorded in separated.json. Half a minute on the GPU, minutes on the CPU, once per recording.
 */
export function ensureStems(id: string, progress?: (p: number) => void): Promise<string[]> {
  if (stemsOf(id).length === 4) return Promise.resolve(stemsOf(id));
  if (SIX_IN_ONE) return sixInOneSplit(id, progress).then(() => stemsOf(id));
  if (SEPARATOR === 'htdemucs-rs-ensemble') return ensembleSplit(id, progress).then(() => stemsOf(id));
  return once('stems:' + id, async () => {
    const t0 = Date.now();
    const demucs = (dev: string, child: (pid: number) => void) =>
      runPython('demucs', [...DEMUCS, '-n', 'htdemucs', '-d', dev, '--shifts', String(DEMUCS_SHIFTS), '-o', join(CACHE, 'stems'), '--mp3', '--mp3-bitrate', '160', join(AUDIO, `${id}.m4a`)], undefined, 30 * 60_000, { env: { PYTORCH_ENABLE_MPS_FALLBACK: '1' }, group: child });
    let device = RUST ? 'cpu' : DEMUCS_DEVICE;
    await withDemucsLock(async (child) => {
      if (SEPARATOR === 'htdemucs-rs') return void (await withDecodedWav(id, 'htdemucs', (wav) => htdemucsRs('htdemucs', wav, ['--flac'], child, undefined, DEMUCS_SHIFTS)));
      try {
        await demucs(device, child);
      } catch (e) {
        if (device === 'cpu') throw e;
        console.warn(`[stems] ${id}: MPS failed, using the CPU:`, e instanceof Error ? e.message : e);
        device = 'cpu';
        await demucs('cpu', child);
      }
    });
    writeFileSync(join(STEMS, id, 'separated.json'), JSON.stringify({ separator: SEPARATOR, model: 'htdemucs', device, shifts: DEMUCS_SHIFTS, seed: DEMUCS_SEED, format: STEM4_EXT, seconds: Math.round((Date.now() - t0) / 1000) }));
    return stemsOf(id);
  });
}

/** Mega 53 names three of its stems its own way. */
const RENAMED = { vocal: 'vocals', keys: 'piano', rest: 'other' };

/**
 * FRETBOARD_SEPARATOR=kimmega or mega: ONE htdemucs-rs run writes all six stems (vocals, drums, bass,
 * guitar, piano, other) into STEM6_ROOT/<id>/. Used by the mixer, aligner, and audio-first analyzer.
 */
function sixInOneSplit(id: string, progress?: (p: number) => void): Promise<void> {
  const { model } = SIX_IN_ONE!;
  return once(`${model}:${id}`, async () => {
    if (separated(id)) return;
    const t0 = Date.now();
    const extra = ['--flac', '--clip-mode', 'clamp', ...(KIMMEGA_FAST ? ['--fast'] : []), ...(HTDEMUCS_QUANT === 'int8' ? ['--quant', 'int8'] : [])];
    await withDemucsLock((child) =>
      withDecodedWav(id, model, (wav) => {
        progress?.(0.02);
        return htdemucsRs(model, wav, extra, child, progress && ((d) => {
          const p = demucsProgress(d);
          if (p !== null) progress(0.02 + 0.88 * p);
        }));
      }),
    );
    if (model === 'mega5') for (const [its, ours] of Object.entries(RENAMED)) renameSync(join(stemDir(id), `${its}.flac`), join(stemDir(id), `${ours}.flac`));
    const device = process.platform === 'darwin' ? 'metal' : 'cpu';
    writeFileSync(
      join(stemDir(id), 'separated.json'),
      JSON.stringify({
        separator: SEPARATOR,
        model,
        fast: KIMMEGA_FAST,
        quant: HTDEMUCS_QUANT,
        device,
        format: 'flac',
        seconds: Math.round((Date.now() - t0) / 1000),
      }),
    );
  });
}

/**
 * FRETBOARD_SEPARATOR=rust-ensemble: both stem sets from one htdemucs-rs run on one ffmpeg decode.
 */
function ensembleSplit(id: string, progress?: (p: number) => void): Promise<void> {
  return once('ensemble:' + id, async () => {
    const t0 = Date.now();
    await withDemucsLock((child) =>
      withDecodedWav(id, 'ensemble', (wav) =>
        htdemucsRs('ensemble', wav, ['--flac', '--clip-mode', 'clamp', '--clip-mode-4', 'rescale', ...(ENSEMBLE_4 === 'mean' ? [] : ['--ensemble-4', ENSEMBLE_4]), ...(ENSEMBLE_CHORDS === '6s' ? ['--ensemble-own-6s'] : [])], child, progress && ((d) => {
          const p = demucsProgress(d);
          if (p !== null) progress(0.02 + 0.88 * p);
        }), ENSEMBLE_SHIFTS),
      ),
    );
    const meta = { separator: SEPARATOR, model: 'ensemble (htdemucs + htdemucs_6s)', device: 'cpu', shifts: ENSEMBLE_SHIFTS, seed: DEMUCS_SEED, seconds: Math.round((Date.now() - t0) / 1000) };
    writeFileSync(join(STEMS, id, 'separated.json'), JSON.stringify({ ...meta, ...(ENSEMBLE_4 === 'mean' ? {} : { model: 'htdemucs (from the ensemble run)' }), format: STEM4_EXT }));
    writeFileSync(join(STEMS6, id, 'separated.json'), JSON.stringify({ ...meta, ...(ENSEMBLE_CHORDS === '6s' ? { chords: "htdemucs_6s' own stems (htdemucs_6s.own)" } : {}) }));
  });
}

/* ---------- The mixer's stems: 6-stem split → one 10-channel Opus file ---------- */

const SIX = ['vocals', 'drums', 'bass', 'guitar', 'piano', 'other'] as const;
const stemDir = (id: string) => join(STEM6_ROOT, id);
// Versioned: v1 (multi.webm) had no residual in "other". Rebuilt from the flacs on the next split.
const multiFile = (id: string) => join(stemDir(id), `multi.v${STEMS_VERSION}.webm`);
const separated = (id: string) => SIX.every((s) => existsSync(join(stemDir(id), `${s}.flac`))) && existsSync(join(stemDir(id), 'separated.json')) && separatorOf(stemDir(id)) === SEPARATOR;
const mixerReady = (id: string) => existsSync(multiFile(id)) && separated(id);

interface Job {
  state: 'running' | 'error';
  progress: number;
  error?: string;
}
// On globalThis: Vite re-imports this module when a server file changes, and a job that is
// still running must not be forgotten (or started twice).
const g = globalThis as { __fretboardStemJobs?: Map<string, Job>; __fretboardStemQueue?: Promise<unknown> };
const jobs = (g.__fretboardStemJobs ??= new Map());

export function stemStatus(id: string): StemStatus {
  const stems = [...MIX_STEMS];
  if (mixerReady(id)) return { state: 'ready', progress: 1, stems };
  const job = jobs.get(id);
  if (!job) return { state: 'none', progress: 0, stems };
  return { state: job.state, progress: job.progress, stems, ...(job.error ? { error: job.error } : {}) };
}

/** Start splitting (once; a failed job starts again). Returns at once with the status. */
export function startStems(id: string): StemStatus {
  if (!trackInfo(id)) throw new AudioError(404, 'Unknown track');
  const st = stemStatus(id);
  if (st.state === 'ready' || st.state === 'running') return st;
  sweepStale();
  const job: Job = { state: 'running', progress: 0 };
  const fail = (e: unknown) => {
    job.state = 'error';
    job.error = humanError(e);
    console.error(`[stems] ${id}:`, e);
  };
  jobs.set(id, job);
  // Nothing may leave a job 'running' that isn't: the client would poll it forever.
  try {
    // One split at a time: Demucs takes most of the machine (and the GPU) while it runs.
    g.__fretboardStemQueue = (g.__fretboardStemQueue ?? Promise.resolve())
      .then(() => splitForMixer(id, (p) => (job.progress = Math.max(job.progress, Math.min(0.99, p)))))
      .then(() => jobs.delete(id), fail);
  } catch (e) {
    fail(e);
  }
  return stemStatus(id);
}

function humanError(e: unknown): string {
  const m = (e instanceof Error ? e.message : String(e)).replace(/\/\S*\//g, ''); // no local paths
  if (/out of memory|MPS backend out of memory/i.test(m)) return 'Splitting the song ran out of memory.';
  if (/ENOENT|not found/i.test(m) && /\buv\b|ffmpeg/i.test(m)) return 'Splitting needs uv and ffmpeg installed on this machine.';
  return `Couldn’t split the song (${m.replace(/\s+/g, ' ').slice(0, 200)})`;
}

/** tqdm writes "12.3/292.5 [00:04<…" as Demucs works through the song. */
export function demucsProgress(chunk: string): number | null {
  const all = [...chunk.matchAll(/(\d+(?:\.\d+)?)\/(\d+(?:\.\d+)?) \[/g)];
  const m = all[all.length - 1];
  return m && Number(m[2]) > 0 ? Number(m[1]) / Number(m[2]) : null;
}

/**
 * Decode → separate → build multi.webm. Progress: decode 0–2%, Demucs 2–90%, encode 90–100%.
 * Steps already done (separated.json written) are skipped, so a failed encode retries quickly.
 */
async function splitForMixer(id: string, progress: (p: number) => void) {
  const dir = stemDir(id);
  if (!separated(id) && SIX_IN_ONE) await sixInOneSplit(id, progress);
  if (!separated(id) && SEPARATOR === 'htdemucs-rs-ensemble') await ensembleSplit(id, progress);
  if (!separated(id)) {
    mkdirSync(TMP, { recursive: true });
    // Decode with ffmpeg ourselves: other decoders' fallbacks can truncate or shift the audio,
    // and every sync time refers to exactly this decode of the m4a.
    const wav = join(TMP, `${id}.wav`);
    try {
      await run('ffmpeg', ['-v', 'error', '-y', '-i', join(AUDIO, `${id}.m4a`), '-c:a', 'pcm_f32le', wav], undefined, 120_000);
      progress(0.02);
      const t0 = Date.now();
      let device = RUST ? 'cpu' : DEMUCS_DEVICE;
      // Flac, not mp3: lossless and no encoder delay. Clamp, not Demucs' default "rescale",
      // which would turn a whole stem down if it peaks over full scale and break the sum.
      const demucs = (dev: string, child: (pid: number) => void) =>
        runPython('demucs', [...DEMUCS, '-n', 'htdemucs_6s', '-d', dev, '--shifts', String(DEMUCS_SHIFTS), '--flac', '--clip-mode', 'clamp', '-o', join(CACHE, 'stems'), wav], undefined, 60 * 60_000, {
          env: { PYTORCH_ENABLE_MPS_FALLBACK: '1' },
          group: child,
          onData: (d) => {
            const p = demucsProgress(d);
            if (p !== null) progress(0.02 + 0.88 * p);
          },
        });
      await withDemucsLock(async (child) => {
        if (SEPARATOR === 'htdemucs-rs')
          return void (await htdemucsRs('htdemucs_6s', wav, ['--flac', '--clip-mode', 'clamp'], child, (d) => {
            const p = demucsProgress(d);
            if (p !== null) progress(0.02 + 0.88 * p);
          }, DEMUCS_SHIFTS));
        try {
          // Apple GPU: ~30 s for a 5-minute song on an M1 Pro, vs ~3 min on its CPU.
          await demucs(device, child);
        } catch (e) {
          if (device === 'cpu') throw e;
          console.warn(`[stems] ${id}: MPS failed, using the CPU:`, e instanceof Error ? e.message : e);
          device = 'cpu';
          await demucs('cpu', child);
        }
      });
      writeFileSync(join(dir, 'separated.json'), JSON.stringify({ separator: SEPARATOR, model: 'htdemucs_6s', device, shifts: DEMUCS_SHIFTS, seed: DEMUCS_SEED, seconds: Math.round((Date.now() - t0) / 1000) }));
    } finally {
      rmSync(wav, { force: true }); // ~100 MB of float wav, whatever happened
    }
  }
  progress(0.9);
  const duration = trackInfo(id)?.duration || 300;
  const part = join(dir, 'multi.part.webm');
  try {
    // 10 discrete channels, stem i on channels 2i / 2i+1 (vocals, drums, bass, guitar, other).
    // Mapping family 255 codes every channel on its own (no stereo coupling, no surround
    // downmix), 96 kb/s each. Opus is 48 kHz only.
    await run(
      'ffmpeg',
      [
        '-v', 'error', '-y', '-progress', 'pipe:1',
        ...mixInputs(id),
        '-filter_complex', `amerge=inputs=5,pan=10c|${[0, 1].map((c) => `c${c}=c${c}|c${2 + c}=c${2 + c}|c${4 + c}=c${4 + c}|c${6 + c}=c${6 + c}|c${8 + c}=${OTHER(c)}`).join('|')},aresample=48000:filter_size=64:phase_shift=10:cutoff=0.97`,
        '-c:a', 'libopus', '-mapping_family', '255', '-b:a', '960k', '-application', 'audio',
        '-f', 'webm', part,
      ],
      undefined,
      10 * 60_000,
      {
        onData: (d) => {
          const m = /out_time_us=(\d+)/.exec(d);
          if (m) progress(0.9 + 0.1 * Math.min(1, Number(m[1]) / 1e6 / duration));
        },
      },
    );
  } catch (e) {
    rmSync(part, { force: true });
    throw e;
  }
  renameSync(part, multiFile(id));
  rmSync(join(dir, 'multi.webm'), { force: true }); // v1
}

/**
 * Inputs for building anything from the stems: vocals, drums, bass, guitar (channels 0–7) and
 * the original recording (8, 9), all 44.1 kHz and sample-aligned (the stems were separated from
 * this very decode).
 */
const mixInputs = (id: string, dir = stemDir(id)) => [...['vocals', 'drums', 'bass', 'guitar'].flatMap((s) => ['-i', join(dir, `${s}.flac`)]), '-i', join(AUDIO, `${id}.m4a`)];
/**
 * "other" is everything that isn't the four named stems: original − vocals − drums − bass −
 * guitar, i.e. Demucs' piano + other plus whatever it left out of every stem. So all five at
 * unity are the original exactly, at the cost of some leakage into "other". `c` is 0 (L) or 1 (R).
 */
const OTHER = (c: number) => `c${8 + c}-c${c}-c${2 + c}-c${4 + c}-c${6 + c}`;

/**
 * The harmonic part of the recording, for reading pitch content (chords) without drums and
 * vocals: original − vocals − drums from the mixer's split (so guitar + bass + piano + other +
 * whatever Demucs left in no stem), lossless, sample-aligned. Made once, after the split.
 */
export async function ensureHarmonic(id: string): Promise<string> {
  const out = join(stemDir(id), 'harmonic.flac');
  if (existsSync(out)) return out;
  if (!separated(id)) throw new AudioError(409, 'Split the song into parts first');
  const part = join(stemDir(id), 'harmonic.part.flac');
  try {
    // FRETBOARD_ENSEMBLE_CHORDS=6s: vocals and drums from htdemucs_6s' own stems of the ensemble run.
    const own = join(STEMS6_OWN, id);
    if (ENSEMBLE_CHORDS === '6s' && !existsSync(join(own, 'drums.flac'))) throw new AudioError(409, `FRETBOARD_ENSEMBLE_CHORDS=6s: no ${own} (split again)`);
    await run('ffmpeg', ['-v', 'error', '-y', ...mixInputs(id, ENSEMBLE_CHORDS === '6s' ? own : stemDir(id)), '-filter_complex', 'amerge=inputs=5,pan=stereo|c0=c8-c0-c2|c1=c9-c1-c3', '-c:a', 'flac', '-sample_fmt', 's32', part], undefined, 5 * 60_000);
  } catch (e) {
    rmSync(part, { force: true });
    throw e;
  }
  renameSync(part, out);
  return out;
}

const HOUR = 3600_000;
/**
 * Leftovers of jobs that died with the server (a crash, a restart mid-render): partial mixes and
 * stems files, and decoded wavs, untouched for an hour. The running split's wav is never one.
 * Housekeeping only: it never throws (stray files like .DS_Store, races with other jobs).
 */
export function sweepStale(dirs = { tmp: TMP, mix: MIXES, stems: STEM6_ROOT }) {
  const files = (dir: string) => {
    try {
      return readdirSync(dir, { withFileTypes: true });
    } catch {
      return [];
    }
  };
  const subdirs = (dir: string) => files(dir).filter((e) => e.isDirectory()).map((e) => join(dir, e.name));
  const sweep = (dir: string, match: (f: string) => boolean) => {
    for (const e of files(dir)) {
      if (!e.isFile() || !match(e.name)) continue;
      const p = join(dir, e.name);
      try {
        if (Date.now() - statSync(p).mtimeMs > HOUR) rmSync(p, { force: true });
      } catch {
        /* gone already */
      }
    }
  };
  try {
    const running = new Set([...jobs].filter(([, j]) => j.state === 'running').map(([id]) => `${id}.wav`));
    sweep(dirs.tmp, (f) => !running.has(f));
    for (const d of [...subdirs(dirs.mix), ...subdirs(dirs.stems)]) sweep(d, (f) => f.includes('.part.'));
  } catch (e) {
    console.warn('[cache] sweep failed', e);
  }
}

const MIX_KEEP = 12;
/** Keep the most recently used mixes of a track, and none from an older stems version. */
export function pruneMixes(dir: string) {
  // Never fails a request: two renders of a track can prune at once and delete under each other.
  const at = (f: string) => {
    try {
      return statSync(join(dir, f)).mtimeMs;
    } catch {
      return null;
    }
  };
  try {
    const files = readdirSync(dir)
      .filter((f) => !f.includes('.part.'))
      .map((f) => ({ f, old: !f.startsWith(`v${STEMS_VERSION}-`), at: at(f) }))
      .filter((x): x is { f: string; old: boolean; at: number } => x.at !== null)
      .sort((a, b) => b.at - a.at);
    const current = files.filter((x) => !x.old);
    for (const x of [...files.filter((x) => x.old), ...current.slice(MIX_KEEP)]) {
      try {
        rmSync(join(dir, x.f), { force: true });
      } catch {
        /* already gone, or not a file */
      }
    }
  } catch (e) {
    console.warn('[cache] prune failed', e);
  }
}

/**
 * One mix of the stems as a file (cached by its gains). Rendered from the lossless stems, so it
 * lines up with the original sample for sample.
 */
export async function renderMix(id: string, raw: Levels, format: MixFormat): Promise<{ file: string; type: string; name: string }> {
  // The cache key is written with 3 decimals: render exactly those gains, so a key is one mix.
  const gains = roundGains(raw);
  const info = trackInfo(id);
  if (!info) throw new AudioError(404, 'Unknown track');
  if (!separated(id)) throw new AudioError(409, 'Split the song into parts first');
  if (MIX_STEMS.every((s) => gains[s] === 0)) throw new AudioError(400, 'Every part is off');
  const key = createHash('sha1').update(formatLevels(gains)).digest('hex').slice(0, 12);
  const file = join(MIXES, id, `v${STEMS_VERSION}-${key}.${format}`);
  const name = mixFileName(info.title ?? info.source.title, gains, format);
  const type = format === 'wav' ? 'audio/wav' : 'audio/mp4';
  if (existsSync(file)) {
    const now = new Date();
    utimesSync(file, now, now); // most recently used: kept by pruneMixes
    return { file, type, name };
  }
  await once('mix:' + file, async () => {
    mkdirSync(join(MIXES, id), { recursive: true });
    sweepStale();
    // Σ gain·stem with other = original − the four: g_o·original + Σ (g_s − g_o)·stem_s.
    // All at 1 is the original itself; nothing is above 1, so nothing clips that didn't before.
    const go = gains.other;
    const side = (c: number) =>
      `${go}*c${8 + c}` +
      (['vocals', 'drums', 'bass', 'guitar'] as const)
        .map((s, i) => [+(gains[s] - go).toFixed(4), i] as const)
        .filter(([k]) => k !== 0)
        .map(([k, i]) => `${k < 0 ? '-' : '+'}${Math.abs(k)}*c${2 * i + c}`)
        .join('');
    const part = file.replace(/\.(\w+)$/, '.part.$1');
    try {
      await run(
        'ffmpeg',
        [
          '-v', 'error', '-y',
          ...mixInputs(id),
          '-filter_complex', `amerge=inputs=5,pan=stereo|c0=${side(0)}|c1=${side(1)}`,
          ...(format === 'wav' ? ['-c:a', 'pcm_s16le'] : ['-c:a', 'aac', '-b:a', '256k', '-movflags', '+faststart']),
          part,
        ],
        undefined,
        5 * 60_000,
      );
    } catch (e) {
      rmSync(part, { force: true });
      console.error(`[mix] ${id}:`, e);
      throw new AudioError(502, 'Couldn’t render this mix');
    }
    renameSync(part, file);
    pruneMixes(join(MIXES, id));
  });
  return { file, type, name };
}

export const roundGains = (g: Levels) => Object.fromEntries(MIX_STEMS.map((s) => [s, Math.round(g[s] * 1000) / 1000])) as Levels;

/** The aligner's stem inputs (request field → file): which stems a notes request reads. */
export type AlignerStems = Partial<Record<'vocals' | 'other' | 'bass', string>>;

/** The app's choice of stems for a notes request: the active split's files, when they exist. */
export function appAlignerStems(id: string): AlignerStems {
  const out: AlignerStems = {};
  if (separatorOf(join(STEM4_ROOT, id)) !== SEPARATOR) return out;
  for (const s of ['vocals', 'other', 'bass'] as const) {
    // Where Mega 53 splits, guitar.flac is the isolated guitar stem (+2.5 dB over htdemucs_6s) whereas other.flac is only residual.
    const target = OWN_GUITAR && s === 'other' && existsSync(stem6File(id, 'guitar')) ? stem6File(id, 'guitar') : stem4File(id, s);
    if (existsSync(target)) out[s] = target;
  }
  return out;
}

/**
 * The aligner on the track's recording with the given stems (cached by the request, the stems and
 * scripts/sync.py). Shared by the app (sync above) and the song pipeline, which pins its stems.
 */
export async function syncWithStems<T = unknown>(body: any, stems: AlignerStems, audio?: string): Promise<{ result: T; cached: boolean }> {
  const { req, key, file } = await syncKey(body, stems, audio);
  if (existsSync(file)) return { result: JSON.parse(readFileSync(file, 'utf8')) as T, cached: true };
  return runSyncFile<T>(req, key, file);
}

/** The aligner request with its stems and audio, its cache key and its cache file. */
async function syncKey(body: any, stems: AlignerStems, audio?: string) {
  const id = String(body.track ?? '');
  const req = { ...body, audio: audio ?? join(AUDIO, `${id}.m4a`), ...stems };
  const h = createHash('sha1').update(JSON.stringify(await contentKeyOf(req)));
  for (const x of envKey('sync.py')) h.update(x);
  const key = h.digest('hex').slice(0, 16);
  return { req, key, file: join(SYNC, `${id}-${body.kind}-${key}.json`) };
}

/**
 * The cached alignment for exactly this request (same key as syncWithStems), or null when it
 * hasn't been computed: never runs the aligner.
 */
export async function syncCached<T = unknown>(body: any, stems: AlignerStems, audio?: string): Promise<T | null> {
  const { file } = await syncKey(body, stems, audio);
  return existsSync(file) ? (JSON.parse(readFileSync(file, 'utf8')) as T) : null;
}

function runSyncFile<T>(req: unknown, key: string, file: string): Promise<{ result: T; cached: boolean }> {
  mkdirSync(SYNC, { recursive: true });
  return once('sync:' + key, async () => {
    const out = await runPython('audio', ['scripts/sync.py'], JSON.stringify(req));
    writeFileSync(file, out);
    return { result: JSON.parse(out) as T, cached: false };
  });
}

/**
 * A Range header against a file of `size` bytes: the bytes to send, null for the whole file
 * (no header, or one we may ignore: malformed or multi-range), or 'unsatisfiable' (→ 416).
 */
export function parseRange(header: string | undefined, size: number): { start: number; end: number } | null | 'unsatisfiable' {
  const m = /^bytes=(\d*)-(\d*)$/i.exec((header ?? '').trim()); // the unit is case-insensitive (RFC 9110)
  if (!m || (!m[1] && !m[2])) return null;
  if (!m[1]) {
    // Suffix: the last n bytes.
    const n = Number(m[2]);
    return n > 0 && size > 0 ? { start: Math.max(0, size - n), end: size - 1 } : 'unsatisfiable';
  }
  const start = Number(m[1]);
  const end = m[2] ? Math.min(Number(m[2]), size - 1) : size - 1;
  return start >= size || start > end ? 'unsatisfiable' : { start, end };
}

/** Stream a file with HTTP Range support so <audio> can seek. Everything is checked before any header is set. */
export function serveFile(req: IncomingMessage, res: ServerResponse, file: string, type: string, download?: string) {
  let size: number;
  try {
    size = statSync(file).size;
  } catch {
    throw new AudioError(404, 'Not found');
  }
  const range = parseRange(req.headers.range, size);
  res.setHeader('Accept-Ranges', 'bytes');
  if (range === 'unsatisfiable') {
    res.statusCode = 416;
    res.setHeader('Content-Range', `bytes */${size}`);
    return res.end();
  }
  res.setHeader('Content-Type', type);
  if (download) res.setHeader('Content-Disposition', `attachment; filename="${download.replace(/["\\]/g, '')}"`);
  res.setHeader('Cache-Control', 'private, max-age=3600');
  const { start, end } = range ?? { start: 0, end: size - 1 };
  if (range) {
    res.statusCode = 206;
    res.setHeader('Content-Range', `bytes ${start}-${end}/${size}`);
  }
  res.setHeader('Content-Length', Math.max(0, end - start + 1));
  if (req.method === 'HEAD' || size === 0) return res.end();
  // pipeline closes the file when the client goes away (an <audio> seek aborts its last request)
  // and turns a read error (file deleted meanwhile) into a dropped response, not a crash.
  pipeline(createReadStream(file, { start, end }), res, (e) => {
    if (e && (e as NodeJS.ErrnoException).code !== 'ERR_STREAM_PREMATURE_CLOSE') console.warn('[audio] serve', file, e.message);
  });
}

export function audioFile(id: string, stem?: string) {
  if (!isTrackId(id) || (stem && !/^(vocals|drums|bass|guitar|piano|other|multi)$/.test(stem))) throw new AudioError(400, 'Bad track');
  if (stem === 'multi') return { file: multiFile(id), type: 'audio/webm' };
  if (stem === 'guitar' || stem === 'piano') return { file: stem6File(id, stem), type: 'audio/flac' };
  return stem ? { file: stem4File(id, stem), type: STEM4_TYPE } : { file: join(AUDIO, `${id}.m4a`), type: 'audio/mp4' };
}

