/**
 * Real recordings: find and cache a song's audio, serve it with seeking, and run
 * scripts/sync.py to line the chords / notes up with it. Everything lives in .cache/.
 */
import { spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { createReadStream, existsSync, mkdirSync, readFileSync, renameSync, statSync, writeFileSync } from 'node:fs';
import type { IncomingMessage, ServerResponse } from 'node:http';
import { join, resolve } from 'node:path';

const CACHE = resolve('.cache');
const AUDIO = join(CACHE, 'audio');
const STEMS = join(CACHE, 'stems', 'htdemucs');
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
  source: { title: string; uploader: string; url: string };
  stems: string[];
}

function run(cmd: string, args: string[], input?: string, timeout = 15 * 60_000): Promise<string> {
  return new Promise((ok, fail) => {
    const p = spawn(cmd, args, { env: { ...process.env, PATH: BIN_PATH }, cwd: resolve('.') });
    let out = '';
    let err = '';
    const timer = setTimeout(() => p.kill('SIGKILL'), timeout);
    p.stdout.on('data', (d) => (out += d));
    p.stderr.on('data', (d) => (err += d));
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
  if (!existsSync(join(AUDIO, `${id}.m4a`)) || !existsSync(meta)) return null;
  return { ...JSON.parse(readFileSync(meta, 'utf8')), id, stems: stemsOf(id) };
}

/** Audio for a song: from the cache, or found and downloaded once. */
export function ensureTrack(artist: string, title: string): Promise<TrackInfo> {
  const id = slug(artist, title);
  const have = trackInfo(id);
  if (have) return Promise.resolve(have);
  return once('track:' + id, async () => {
    const h = await findSource(artist, title);
    const tmp = join(AUDIO, `${id}.part`);
    await run('yt-dlp', ['--no-update', '-q', '-x', '--audio-format', 'm4a', '-o', `${tmp}.%(ext)s`, h.url ?? h.webpage_url], undefined, 300_000);
    renameSync(`${tmp}.m4a`, join(AUDIO, `${id}.m4a`));
    writeFileSync(join(AUDIO, `${id}.json`), JSON.stringify({ duration: h.duration, source: { title: h.title, uploader: h.uploader, url: h.webpage_url ?? h.url } }));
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
export function serveFile(req: IncomingMessage, res: ServerResponse, file: string, type: string) {
  if (!existsSync(file)) throw new AudioError(404, 'Not found');
  const size = statSync(file).size;
  const range = /bytes=(\d*)-(\d*)/.exec(req.headers.range ?? '');
  res.setHeader('Content-Type', type);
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
  if (!/^[a-z0-9-]+$/.test(id) || (stem && !/^(vocals|drums|bass|other)$/.test(stem))) throw new AudioError(400, 'Bad track');
  return stem ? { file: join(STEMS, id, `${stem}.mp3`), type: 'audio/mpeg' } : { file: join(AUDIO, `${id}.m4a`), type: 'audio/mp4' };
}

