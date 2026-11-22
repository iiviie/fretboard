/**
 * Running the tools: shell commands, the Python probes (scripts/probe.py) and the app's aligner
 * (scripts/sync.py), with results cached by everything that can change them.
 */
import { spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { createReadStream, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';

export const ROOT = resolve('.');
export const CACHE = join(ROOT, '.cache');
export const AUDIO = join(CACHE, 'audio');
export const SYNC = join(CACHE, 'sync');
export const STEMS4 = join(CACHE, 'stems', 'htdemucs');
export const STEMS6 = join(CACHE, 'stems', 'htdemucs_6s');
export const PROBES = join(CACHE, 'pipeline');

// TODO(pipeline): the same as server/audio.ts's PY / DEMUCS / BIN_PATH (not exported there).
export const PY = ['run', '--quiet', '--python', '3.11', '--with', 'librosa==0.10.2.post1', '--with', 'numpy', 'python'];
export const DEMUCS_ENV = ['run', '--quiet', '--python', '3.11', '--with', 'demucs==4.0.1', '--with', 'torch==2.2.2', '--with', 'torchaudio==2.2.2', '--with', 'numpy<2', '--with', 'soundfile', 'python'];
const BIN_PATH = `/opt/homebrew/bin:/usr/local/bin:${process.env.PATH ?? ''}`;

/** Run a command; its stdout, or an Error carrying the end of stderr (the real message). */
// TODO(pipeline): a copy of server/audio.ts's run(), which isn't exported.
export function run(cmd: string, args: string[], input?: string, timeout = 15 * 60_000): Promise<string> {
  return new Promise((ok, fail) => {
    const p = spawn(cmd, args, { env: { ...process.env, PATH: BIN_PATH }, cwd: ROOT });
    let out = '';
    let err = '';
    const timer = setTimeout(() => p.kill('SIGKILL'), timeout);
    p.stdout.on('data', (d) => (out += d));
    p.stderr.on('data', (d) => {
      err += d;
      if (err.length > 200_000) err = err.slice(-100_000);
    });
    p.on('error', fail);
    p.on('close', (code) => {
      clearTimeout(timer);
      if (code === 0) ok(out);
      else {
        // A Python traceback's last line is the real message ("TypeError: cannot unpack …").
        const lines = err.trim().split('\n').filter(Boolean);
        const last = lines.filter((l) => /error|exception/i.test(l)).slice(-1)[0] ?? lines.slice(-1)[0] ?? `exit ${code}`;
        fail(new Error(`${cmd} ${args.includes('scripts/sync.py') ? 'sync.py' : args.includes('scripts/probe.py') ? 'probe.py' : ''} failed: ${last.trim()}`));
      }
    });
    if (input !== undefined) p.stdin.end(input);
  });
}

export function sha256File(path: string): Promise<string> {
  return new Promise((ok, fail) => {
    const h = createHash('sha256');
    createReadStream(path)
      .on('data', (d) => h.update(d))
      .on('end', () => ok(h.digest('hex')))
      .on('error', fail);
  });
}

export const sha256 = (s: string | Buffer) => createHash('sha256').update(s).digest('hex');

const scriptBytes = (name: string) => readFileSync(join(ROOT, 'scripts', name));

/**
 * A probe (scripts/probe.py), cached in .cache/pipeline/<id>/ by the request, the probe's and the
 * aligner's code, and the audio file's hash. `withs`: extra Python packages (soundfile).
 */
export async function probe<T>(id: string, req: Record<string, unknown>, audioSha: string, withs: string[] = []): Promise<{ result: T; cached: boolean }> {
  const dir = join(PROBES, id);
  mkdirSync(dir, { recursive: true });
  const key = createHash('sha1').update(JSON.stringify(req)).update(audioSha).update(scriptBytes('probe.py')).update(scriptBytes('sync.py')).update(withs.join(',')).digest('hex').slice(0, 16);
  const file = join(dir, `${req.kind}-${key}.json`);
  if (existsSync(file)) return { result: JSON.parse(readFileSync(file, 'utf8')), cached: true };
  const args = [...PY.slice(0, -1), ...withs.flatMap((w) => ['--with', w]), 'python', 'scripts/probe.py'];
  const out = await run('uv', args, JSON.stringify(req));
  writeFileSync(file, out);
  return { result: JSON.parse(out), cached: false };
}

/**
 * The app's aligner, exactly as server/audio.ts's sync() runs it and sharing its cache (same file
 * name, same key), except that which stems it reads is decided by the recipe, not by which files
 * happen to be on disk.
 * TODO(pipeline): server/audio.ts's sync() picks the stems itself; export a variant that takes them.
 */
export async function runSync<T>(id: string, body: Record<string, unknown>, stems: 'htdemucs' | 'none'): Promise<{ result: T; cached: boolean; stemsUsed: string[] }> {
  const req: Record<string, unknown> = { ...body, audio: join(AUDIO, `${id}.m4a`) };
  const stemsUsed: string[] = [];
  if (body.kind === 'notes' && stems === 'htdemucs') {
    for (const s of ['vocals', 'other', 'bass']) {
      const f = join(STEMS4, id, `${s}.mp3`);
      if (existsSync(f)) {
        req[s] = f;
        stemsUsed.push(s);
      }
    }
  }
  mkdirSync(SYNC, { recursive: true });
  const key = createHash('sha1').update(JSON.stringify(req)).update(scriptBytes('sync.py')).digest('hex').slice(0, 16);
  const file = join(SYNC, `${id}-${body.kind}-${key}.json`);
  if (existsSync(file)) return { result: JSON.parse(readFileSync(file, 'utf8')), cached: true, stemsUsed };
  const out = await run('uv', [...PY, 'scripts/sync.py'], JSON.stringify(req));
  writeFileSync(file, out);
  return { result: JSON.parse(out), cached: false, stemsUsed };
}

/** Seconds since `t0` (ms), to one decimal. */
export const since = (t0: number) => Math.round((Date.now() - t0) / 100) / 10;
