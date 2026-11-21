/**
 * Real recordings: find and cache a song's audio, serve it with seeking, and run
 * scripts/sync.py to line the chords / notes up with it. Everything lives in .cache/.
 */
import { spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { createReadStream, existsSync, mkdirSync, readdirSync, readFileSync, renameSync, rmSync, statSync, utimesSync, writeFileSync } from 'node:fs';
import type { IncomingMessage, ServerResponse } from 'node:http';
import { join, resolve } from 'node:path';
import { formatLevels, isTrackId, mixFileName, STEMS as MIX_STEMS, STEMS_VERSION, type Levels, type MixFormat, type StemStatus } from '../src/lib/stems';

const CACHE = resolve('.cache');
const AUDIO = join(CACHE, 'audio');
const STEMS = join(CACHE, 'stems', 'htdemucs');
/** The mixer's stems: separate from STEMS so cached sync results (made from those) stay valid. */
const STEMS6 = join(CACHE, 'stems', 'htdemucs_6s');
const MIXES = join(CACHE, 'mix');
const TMP = join(CACHE, 'tmp');
const SYNC = join(CACHE, 'sync');
for (const d of [AUDIO, SYNC]) mkdirSync(d, { recursive: true });

const PY = ['run', '--quiet', '--python', '3.11', '--with', 'librosa==0.10.2.post1', '--with', 'numpy', 'python'];
const DEMUCS = ['run', '--quiet', '--python', '3.11', '--with', 'demucs==4.0.1', '--with', 'torch==2.2.2', '--with', 'torchaudio==2.2.2', '--with', 'numpy<2', '--with', 'soundfile', 'python', '-m', 'demucs'];
const BIN_PATH = `/opt/homebrew/bin:/usr/local/bin:${process.env.PATH ?? ''}`;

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
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-|-$/g, '')
    .slice(0, 80);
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

function run(cmd: string, args: string[], input?: string, timeout = 15 * 60_000, opts: RunOpts = {}): Promise<string> {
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
      else fail(new Error(`${cmd} failed: ${err.split('\n').filter((l) => /error/i.test(l)).slice(-2).join(' ') || err.slice(-300)}`));
    });
    if (input !== undefined) p.stdin.end(input);
  });
}

const REJECT = /remix|cover|slowed|sped|speed|reverb|nightcore|instrumental|karaoke|live|edit|rework|8d|lofi|lo-fi|acoustic version|mashup/i;

/** Pick the most likely original recording from a SoundCloud search. YouTube blocks yt-dlp here. */
async function findSource(artist: string, title: string) {
  const out = await run('yt-dlp', ['--no-update', '--flat-playlist', '-j', `scsearch15:${artist} ${title}`], undefined, 120_000);
  const norm = (s: string) => s.toLowerCase().replace(/[^a-z0-9]/g, '');
  const a = norm(artist);
  const words = title.toLowerCase().split(/[^a-z0-9]+/).filter((w) => w.length > 2);
  const hits = out
    .trim()
    .split('\n')
    .filter(Boolean)
    .map((l) => JSON.parse(l))
    .filter((h) => (h.duration ?? 0) > 90 && !REJECT.test(h.title ?? ''))
    .map((h) => {
      const t = (h.title ?? '').toLowerCase();
      let score = words.filter((w) => t.includes(w)).length / Math.max(1, words.length);
      const up = norm(h.uploader ?? '');
      if (up.includes(a) || a.includes(up)) score += 1;
      else if (norm(t).includes(a)) score += 0.5;
      return { h, score };
    })
    .sort((x, y) => y.score - x.score);
  if (!hits.length || hits[0].score < 0.8) throw new AudioError(404, 'Couldn’t find a full recording of this song');
  return hits[0].h;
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

/** Audio for a song: from the cache, or found and downloaded once. */
export function ensureTrack(artist: string, title: string): Promise<TrackInfo> {
  const id = slug(artist, title);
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
    const h = await findSource(artist, title);
    const tmp = join(AUDIO, `${id}.part`);
    await run('yt-dlp', ['--no-update', '-q', '-x', '--audio-format', 'm4a', '-o', `${tmp}.%(ext)s`, h.url ?? h.webpage_url], undefined, 300_000);
    renameSync(`${tmp}.m4a`, join(AUDIO, `${id}.m4a`));
    writeFileSync(join(AUDIO, `${id}.json`), JSON.stringify({ duration: h.duration, artist, title, source: { title: h.title, uploader: h.uploader, url: h.webpage_url ?? h.url } }));
    return trackInfo(id)!;
  });
}

/** Split into vocals / drums / bass / other with Demucs (a minute or two the first time). */
export function ensureStems(id: string): Promise<string[]> {
  if (stemsOf(id).length === 4) return Promise.resolve(stemsOf(id));
  return once('stems:' + id, async () => {
    await run('uv', [...DEMUCS, '-n', 'htdemucs', '-o', join(CACHE, 'stems'), '--mp3', '--mp3-bitrate', '160', join(AUDIO, `${id}.m4a`)], undefined, 30 * 60_000);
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
  const job: Job = { state: 'running', progress: 0 };
  jobs.set(id, job);
  // One split at a time: Demucs takes most of the machine (and the GPU) while it runs.
  g.__fretboardStemQueue = (g.__fretboardStemQueue ?? Promise.resolve())
    .then(() => splitForMixer(id, (p) => (job.progress = Math.max(job.progress, Math.min(0.99, p)))))
    .then(
      () => jobs.delete(id),
      (e) => {
        job.state = 'error';
        job.error = humanError(e);
        console.error(`[stems] ${id}:`, e);
      },
    );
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
    await run('ffmpeg', ['-v', 'error', '-y', '-i', join(AUDIO, `${id}.m4a`), '-c:a', 'pcm_f32le', wav], undefined, 120_000);
    progress(0.02);
    const t0 = Date.now();
    let device = 'mps';
    // Flac, not mp3: lossless and no encoder delay. Clamp, not Demucs' default "rescale",
    // which would turn a whole stem down if it peaks over full scale and break the sum.
    const demucs = (dev: string) =>
      run('uv', [...DEMUCS, '-n', 'htdemucs_6s', '-d', dev, '--flac', '--clip-mode', 'clamp', '-o', join(CACHE, 'stems'), wav], undefined, 60 * 60_000, {
        env: { PYTORCH_ENABLE_MPS_FALLBACK: '1' },
        onData: (d) => {
          const p = demucsProgress(d);
          if (p !== null) progress(0.02 + 0.88 * p);
        },
      });
    try {
      // Apple GPU: ~30 s for a 5-minute song on an M1 Pro, vs ~3 min on its CPU.
      await demucs('mps');
    } catch (e) {
      console.warn(`[stems] ${id}: MPS failed, using the CPU:`, e instanceof Error ? e.message : e);
      device = 'cpu';
      await demucs('cpu');
    }
    rmSync(wav, { force: true });
    writeFileSync(join(dir, 'separated.json'), JSON.stringify({ model: 'htdemucs_6s', device, seconds: Math.round((Date.now() - t0) / 1000) }));
  }
  progress(0.9);
  const duration = trackInfo(id)?.duration || 300;
  const part = join(dir, 'multi.part.webm');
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

const MIX_KEEP = 12;
/** Keep the most recently used mixes of a track, and none from an older stems version. */
export function pruneMixes(dir: string) {
  const files = readdirSync(dir)
    .filter((f) => !f.includes('.part.'))
    .map((f) => ({ f, old: !f.startsWith(`v${STEMS_VERSION}-`), at: statSync(join(dir, f)).mtimeMs }))
    .sort((a, b) => b.at - a.at);
  const current = files.filter((x) => !x.old);
  [...files.filter((x) => x.old), ...current.slice(MIX_KEEP)].forEach((x) => rmSync(join(dir, x.f), { force: true }));
}

/**
 * One mix of the stems as a file (cached by its gains). Rendered from the lossless stems, so it
 * lines up with the original sample for sample.
 */
export async function renderMix(id: string, gains: Levels, format: MixFormat): Promise<{ file: string; type: string; name: string }> {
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
    renameSync(part, file);
    pruneMixes(join(MIXES, id));
  });
  return { file, type, name };
}

/** Run the aligner (cached by request). */
export function sync(body: any): Promise<unknown> {
  const id = String(body.track ?? '');
  if (!trackInfo(id)) throw new AudioError(404, 'Unknown track');
  const req = { ...body, audio: join(AUDIO, `${id}.m4a`) };
  if (body.kind === 'notes') {
    for (const s of ['vocals', 'other', 'bass']) if (existsSync(join(STEMS, id, `${s}.mp3`))) req[s] = join(STEMS, id, `${s}.mp3`);
  }
  const key = createHash('sha1').update(JSON.stringify(req)).update(readFileSync(resolve('scripts/sync.py'))).digest('hex').slice(0, 16);
  const file = join(SYNC, `${id}-${body.kind}-${key}.json`);
  if (existsSync(file)) return Promise.resolve(JSON.parse(readFileSync(file, 'utf8')));
  return once('sync:' + key, async () => {
    const out = await run('uv', [...PY, 'scripts/sync.py'], JSON.stringify(req));
    writeFileSync(file, out);
    return JSON.parse(out);
  });
}

/** Stream a file with HTTP Range support so <audio> can seek. */
export function serveFile(req: IncomingMessage, res: ServerResponse, file: string, type: string, download?: string) {
  if (!existsSync(file)) throw new AudioError(404, 'Not found');
  const size = statSync(file).size;
  const range = /bytes=(\d*)-(\d*)/.exec(req.headers.range ?? '');
  res.setHeader('Content-Type', type);
  if (download) res.setHeader('Content-Disposition', `attachment; filename="${download.replace(/["\\]/g, '')}"`);
  res.setHeader('Accept-Ranges', 'bytes');
  res.setHeader('Cache-Control', 'private, max-age=3600');
  if (range) {
    const start = range[1] ? Number(range[1]) : 0;
    const end = range[2] ? Math.min(Number(range[2]), size - 1) : size - 1;
    res.statusCode = 206;
    res.setHeader('Content-Range', `bytes ${start}-${end}/${size}`);
    res.setHeader('Content-Length', end - start + 1);
    createReadStream(file, { start, end }).pipe(res);
  } else {
    res.setHeader('Content-Length', size);
    createReadStream(file).pipe(res);
  }
}

export function audioFile(id: string, stem?: string) {
  if (!isTrackId(id) || (stem && !/^(vocals|drums|bass|other|multi)$/.test(stem))) throw new AudioError(400, 'Bad track');
  if (stem === 'multi') return { file: multiFile(id), type: 'audio/webm' };
  return stem ? { file: join(STEMS, id, `${stem}.mp3`), type: 'audio/mpeg' } : { file: join(AUDIO, `${id}.m4a`), type: 'audio/mp4' };
}

