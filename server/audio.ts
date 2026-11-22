/**
 * Real recordings: find and cache a song's audio, serve it with seeking, and run
 * scripts/sync.py to line the chords / notes up with it. Everything lives in .cache/.
 */
import { spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { closeSync, copyFileSync, createReadStream, existsSync, openSync, writeSync, mkdirSync, readdirSync, readFileSync, renameSync, rmSync, statSync, utimesSync, writeFileSync } from 'node:fs';
import type { IncomingMessage, ServerResponse } from 'node:http';
import { join, resolve } from 'node:path';
import { pipeline } from 'node:stream';
import { formatLevels, isTrackId, mixFileName, STEMS as MIX_STEMS, STEMS_VERSION, type Levels, type MixFormat, type StemStatus } from '../src/lib/stems';
import { isPageUrl } from '../src/lib/track';
import type { ScHit } from './sourcePick';

/** Text compared loosely for track ids (never change it: non-Latin ids are hashes of it). */
const loose = (s: string) => s.normalize('NFKC').toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim();

/** Everything made from recordings. FRETBOARD_CACHE moves it (the pipeline's verify builds into a fresh one). */
export const CACHE = resolve(process.env.FRETBOARD_CACHE || '.cache');
const AUDIO = join(CACHE, 'audio');
const STEMS = join(CACHE, 'stems', 'htdemucs');
/** The mixer's stems: separate from STEMS so cached sync results (made from those) stay valid. */
const STEMS6 = join(CACHE, 'stems', 'htdemucs_6s');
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
export const PY = ['run', '--quiet', '--python', PYTHON, '--with-requirements', AUDIO_REQUIREMENTS, 'python'];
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
export const DEMUCS_SEED = 0;
const DEMUCS = [...DEMUCS_ENV, 'scripts/demucs_seeded.py', String(DEMUCS_SEED)];
export const BIN_PATH = `/opt/homebrew/bin:/usr/local/bin:${process.env.PATH ?? ''}`;

export class AudioError extends Error {
  constructor(
    public status: number,
    message: string,
  ) {
    super(message);
  }
}

export function slug(artist: string, title: string) {
  return `${artist} ${title}`
    .toLowerCase()
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '') // "Rós" → "ros", not "ro-s"
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-|-$/g, '')
    .slice(0, 80);
}


/**
 * A track's id: its slug, or a stable hash of the name when the slug would drop letters or
 * digits (any non-Latin script: "愛 Love" and "恋 Love" must not share "love"). Latin letters,
 * accented or not, keep the slug, so existing ids never change.
 */
export function trackIdFor(artist: string, title: string) {
  const lossy = (x: string) => /[^\p{Script=Latin}0-9]/u.test(x.normalize('NFKD').replace(/[^\p{L}\p{N}]+/gu, ''));
  const s = slug(artist, title);
  return s && isTrackId(s) && !lossy(artist) && !lossy(title) ? s : 't-' + createHash('sha1').update(`${loose(artist)}|${loose(title)}`).digest('hex').slice(0, 12);
}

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
}

/** Run a command; its stdout, or an Error carrying the real message (a Python traceback's last error line). */
export function run(cmd: string, args: string[], input?: string, timeout = 15 * 60_000, opts: RunOpts = {}): Promise<string> {
  return new Promise((ok, fail) => {
    const p = spawn(cmd, args, { env: { ...process.env, PATH: BIN_PATH, ...opts.env }, cwd: resolve('.') });
    let out = '';
    let err = '';
    const timer = setTimeout(() => p.kill('SIGKILL'), timeout);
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
    p.on('close', (code) => {
      clearTimeout(timer);
      if (code === 0) ok(out);
      else fail(new Error(runError(cmd, args, err, code)));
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
  return `${cmd}${script ? ` ${script}` : ''} failed: ${last.trim()}`;
}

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
 * One Demucs run at a time on this machine, across processes (the dev server's split button and a
 * song job's worker): `.cache/demucs.lock` holds the running process's pid and start time. A lock
 * whose process is gone, or older than DEMUCS_LOCK_STALE_MS, is taken over.
 */
const DEMUCS_LOCK = join(CACHE, 'demucs.lock');
export const DEMUCS_LOCK_STALE_MS = 2 * 3600_000;
const alive = (pid: number) => {
  try {
    process.kill(pid, 0);
    return true;
  } catch (e) {
    return (e as NodeJS.ErrnoException).code === 'EPERM';
  }
};
export async function withDemucsLock<T>(fn: () => Promise<T>, lockFile = DEMUCS_LOCK, waitMs = 2000): Promise<T> {
  mkdirSync(join(lockFile, '..'), { recursive: true });
  for (;;) {
    try {
      const fd = openSync(lockFile, 'wx');
      writeSync(fd, JSON.stringify({ pid: process.pid, at: Date.now() }));
      closeSync(fd);
      break;
    } catch (e) {
      if ((e as NodeJS.ErrnoException).code !== 'EEXIST') throw e;
      let held: { pid?: number; at?: number } = {};
      try {
        held = JSON.parse(readFileSync(lockFile, 'utf8'));
      } catch {
        /* being written: wait */
      }
      const stale = (held.pid !== undefined && !alive(held.pid)) || (held.at !== undefined && Date.now() - held.at > DEMUCS_LOCK_STALE_MS);
      if (stale) rmSync(lockFile, { force: true });
      else await new Promise((r) => setTimeout(r, waitMs));
    }
  }
  try {
    return await fn();
  } finally {
    try {
      if (JSON.parse(readFileSync(lockFile, 'utf8')).pid === process.pid) rmSync(lockFile, { force: true });
    } catch {
      /* already gone */
    }
  }
}

const inflight = new Map<string, Promise<unknown>>();
function once<T>(key: string, fn: () => Promise<T>): Promise<T> {
  if (!inflight.has(key)) inflight.set(key, fn().finally(() => inflight.delete(key)));
  return inflight.get(key) as Promise<T>;
}

function stemsOf(id: string) {
  const dir = join(STEMS, id);
  return ['vocals', 'drums', 'bass', 'other'].filter((s) => existsSync(join(dir, `${s}.mp3`)));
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
export async function installTrack(id: string, file: string, meta: { duration: number | null; artist?: string; title?: string; source: { title: string; uploader: string; url: string } }): Promise<TrackInfo> {
  const dest = join(AUDIO, `${id}.m4a`);
  const same = existsSync(dest) && (await fileSha256(dest)) === (await fileSha256(file));
  if (!same) {
    for (const d of [join(STEMS, id), join(STEMS6, id), join(MIXES, id)]) rmSync(d, { recursive: true, force: true });
    for (const f of readdirSync(SYNC)) if (f.startsWith(`${id}-chords-`) || f.startsWith(`${id}-notes-`)) rmSync(join(SYNC, f), { force: true });
    copyFileSync(file, `${dest}.part`);
    renameSync(`${dest}.part`, dest);
  }
  writeFileSync(join(AUDIO, `${id}.json`), JSON.stringify(meta));
  const t = trackInfo(id);
  if (!t) throw new AudioError(502, 'Couldn’t save the recording');
  return t;
}

/** A committed recipe's recording for this track (data/songs/<id>.recipe.json), if there is a recipe. */
function recipePin(id: string): { recording: { url: string; sha256: string; title: string; uploader: string; durationSec: number } | null; message?: string } | null {
  const f = resolve('data/songs', `${id}.recipe.json`);
  if (!existsSync(f)) return null;
  try {
    const r = JSON.parse(readFileSync(f, 'utf8'));
    return { recording: r.recording ?? null, message: r.recordingNone?.message };
  } catch {
    return null;
  }
}

/**
 * Audio for a song. A song with a recipe (data/songs) plays the recipe's recording, or none when
 * the recipe found none; otherwise the cached one; otherwise the song pipeline's own choice
 * (server/pipeline/recording.ts: same filter, ranking and probe), downloaded once.
 */
export function ensureTrack(artist: string, title: string): Promise<TrackInfo> {
  const id = trackIdFor(artist, title);
  const pin = recipePin(id);
  if (pin) {
    const rec = pin.recording;
    if (!rec) return Promise.reject(new AudioError(404, pin.message ?? 'No recording of this song was found'));
    return once('track:' + id, () => ensurePinnedTrack(id, rec, { artist, title }));
  }
  const have = trackInfo(id);
  title = title.replace(/\s+/g, ' ').trim(); // the tab page asks with "/" turned into spaces
  if (have && !have.title) {
    // Remember the song's real name (download file names use it); older entries lack it.
    const meta = join(AUDIO, `${id}.json`);
    writeFileSync(meta, JSON.stringify({ ...JSON.parse(readFileSync(meta, 'utf8')), artist, title }));
    return Promise.resolve({ ...have, artist, title });
  }
  if (have) return Promise.resolve(have);
  return once('track:' + id, async () => {
    const { findRecording } = await import('./pipeline/recording');
    const c = await findRecording(id, artist, title);
    if (!c) throw new AudioError(404, 'Couldn’t find a full recording of this song');
    return installTrack(id, c.file, { duration: c.durationSec, artist, title, source: { title: c.title, uploader: c.uploader, url: c.url } });
  });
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
}

export async function ensurePinnedTrack(id: string, rec: PinnedRecording, song: { artist?: string; title?: string } = {}): Promise<TrackInfo> {
  const { artist, title } = song;
  const have = trackInfo(id);
  // The pinned file, or the same link re-encoded (a build reports that drift): keep it.
  if (have && (have.source.url === rec.url || (await fileSha256(join(AUDIO, `${id}.m4a`))) === rec.sha256)) return have;
  if (/^file:/.test(rec.url)) throw new AudioError(404, 'This song’s recording was a file the requester supplied; it isn’t in the cache any more.');
  const tmp = join(TMP, 'pinned');
  const meta = { duration: rec.durationSec, artist, title, source: { title: rec.title, uploader: rec.uploader, url: rec.url } };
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
export async function downloadTrack(
  id: string,
  link: string,
  meta: { duration: number | null; artist?: string; title?: string; source: { title: string; uploader: string; url: string } },
  audioDir = AUDIO,
): Promise<TrackInfo> {
  mkdirSync(audioDir, { recursive: true });
  const tmp = join(audioDir, `${id}.part`);
  let printed = '';
  try {
    // Also print the track's own page: search results only carry its API address.
    printed = await run('yt-dlp', ['--no-update', '-q', '--no-simulate', '--print', 'after_move:webpage_url', '-x', '--audio-format', 'm4a', '-o', `${tmp}.%(ext)s`, link], undefined, 300_000);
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
export function ensureStems(id: string): Promise<string[]> {
  if (stemsOf(id).length === 4) return Promise.resolve(stemsOf(id));
  return once('stems:' + id, async () => {
    const t0 = Date.now();
    const demucs = (dev: string) =>
      run('uv', [...DEMUCS, '-n', 'htdemucs', '-d', dev, '--shifts', String(DEMUCS_SHIFTS), '-o', join(CACHE, 'stems'), '--mp3', '--mp3-bitrate', '160', join(AUDIO, `${id}.m4a`)], undefined, 30 * 60_000, { env: { PYTORCH_ENABLE_MPS_FALLBACK: '1' } });
    let device = 'mps';
    await withDemucsLock(async () => {
      try {
        await demucs('mps');
      } catch (e) {
        console.warn(`[stems] ${id}: MPS failed, using the CPU:`, e instanceof Error ? e.message : e);
        device = 'cpu';
        await demucs('cpu');
      }
    });
    writeFileSync(join(STEMS, id, 'separated.json'), JSON.stringify({ model: 'htdemucs', device, shifts: DEMUCS_SHIFTS, seed: DEMUCS_SEED, seconds: Math.round((Date.now() - t0) / 1000) }));
    return stemsOf(id);
  });
}

/* ---------- The mixer's stems: Demucs htdemucs_6s → one 10-channel Opus file ---------- */

const SIX = ['vocals', 'drums', 'bass', 'guitar', 'piano', 'other'] as const;
const stemDir = (id: string) => join(STEMS6, id);
// Versioned: v1 (multi.webm) had no residual in "other". Rebuilt from the flacs on the next split.
const multiFile = (id: string) => join(stemDir(id), `multi.v${STEMS_VERSION}.webm`);
const separated = (id: string) => SIX.every((s) => existsSync(join(stemDir(id), `${s}.flac`))) && existsSync(join(stemDir(id), 'separated.json'));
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
  if (/out of memory|MPS backend out of memory/i.test(m)) return 'Splitting ran out of memory. Close other apps and try again.';
  if (/ENOENT|not found/i.test(m) && /uv|ffmpeg/i.test(m)) return 'Splitting needs uv and ffmpeg installed on this machine.';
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
  if (!separated(id)) {
    mkdirSync(TMP, { recursive: true });
    // Decode with ffmpeg ourselves: other decoders' fallbacks can truncate or shift the audio,
    // and every sync time refers to exactly this decode of the m4a.
    const wav = join(TMP, `${id}.wav`);
    try {
      await run('ffmpeg', ['-v', 'error', '-y', '-i', join(AUDIO, `${id}.m4a`), '-c:a', 'pcm_f32le', wav], undefined, 120_000);
      progress(0.02);
      const t0 = Date.now();
      let device = 'mps';
      // Flac, not mp3: lossless and no encoder delay. Clamp, not Demucs' default "rescale",
      // which would turn a whole stem down if it peaks over full scale and break the sum.
      const demucs = (dev: string) =>
        run('uv', [...DEMUCS, '-n', 'htdemucs_6s', '-d', dev, '--shifts', String(DEMUCS_SHIFTS), '--flac', '--clip-mode', 'clamp', '-o', join(CACHE, 'stems'), wav], undefined, 60 * 60_000, {
          env: { PYTORCH_ENABLE_MPS_FALLBACK: '1' },
          onData: (d) => {
            const p = demucsProgress(d);
            if (p !== null) progress(0.02 + 0.88 * p);
          },
        });
      await withDemucsLock(async () => {
        try {
          // Apple GPU: ~30 s for a 5-minute song on an M1 Pro, vs ~3 min on its CPU.
          await demucs('mps');
        } catch (e) {
          console.warn(`[stems] ${id}: MPS failed, using the CPU:`, e instanceof Error ? e.message : e);
          device = 'cpu';
          await demucs('cpu');
        }
      });
      writeFileSync(join(dir, 'separated.json'), JSON.stringify({ model: 'htdemucs_6s', device, shifts: DEMUCS_SHIFTS, seed: DEMUCS_SEED, seconds: Math.round((Date.now() - t0) / 1000) }));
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
const mixInputs = (id: string) => [...['vocals', 'drums', 'bass', 'guitar'].flatMap((s) => ['-i', join(stemDir(id), `${s}.flac`)]), '-i', join(AUDIO, `${id}.m4a`)];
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
    await run('ffmpeg', ['-v', 'error', '-y', ...mixInputs(id), '-filter_complex', 'amerge=inputs=5,pan=stereo|c0=c8-c0-c2|c1=c9-c1-c3', '-c:a', 'flac', '-sample_fmt', 's32', part], undefined, 5 * 60_000);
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
export function sweepStale(dirs = { tmp: TMP, mix: MIXES, stems: STEMS6 }) {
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

/** The app's choice of stems for a notes request: the 4-stem split's files, when they exist. */
export function appAlignerStems(id: string): AlignerStems {
  const out: AlignerStems = {};
  for (const s of ['vocals', 'other', 'bass'] as const) if (existsSync(join(STEMS, id, `${s}.mp3`))) out[s] = join(STEMS, id, `${s}.mp3`);
  return out;
}

/** Run the aligner (cached by request). */
export async function sync(body: any): Promise<unknown> {
  const id = String(body.track ?? '');
  if (!trackInfo(id)) throw new AudioError(404, 'Unknown track');
  // Chords read their pitch from the harmonic stems once the song is split (as the song pipeline does).
  if (body.kind === 'chords' && mixerReady(id) && !body.chroma) body = { ...body, chroma: await ensureHarmonic(id) };
  // A tab part is aligned on the 4-stem split, made first if it isn't there (the song pipeline's rule).
  if (body.kind === 'notes') await ensureStems(id);
  return (await syncWithStems(body, body.kind === 'notes' ? appAlignerStems(id) : {})).result;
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
    const out = await run('uv', [...PY, 'scripts/sync.py'], JSON.stringify(req));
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
  if (!isTrackId(id) || (stem && !/^(vocals|drums|bass|other|multi)$/.test(stem))) throw new AudioError(400, 'Bad track');
  if (stem === 'multi') return { file: multiFile(id), type: 'audio/webm' };
  return stem ? { file: join(STEMS, id, `${stem}.mp3`), type: 'audio/mpeg' } : { file: join(AUDIO, `${id}.m4a`), type: 'audio/mp4' };
}

