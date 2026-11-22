/**
 * Running the tools: shell commands, the Python probes (scripts/probe.py) and the app's aligner
 * (scripts/sync.py), with results cached by everything that can change them.
 */
import { createHash } from 'node:crypto';
import { createReadStream, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { appAlignerStems, PY, run, syncWithStems, type AlignerStems } from '../audio';
import { join, resolve } from 'node:path';

export const ROOT = resolve('.');
export const CACHE = join(ROOT, '.cache');
export const AUDIO = join(CACHE, 'audio');
export const SYNC = join(CACHE, 'sync');
export const STEMS4 = join(CACHE, 'stems', 'htdemucs');
export const STEMS6 = join(CACHE, 'stems', 'htdemucs_6s');
export const PROBES = join(CACHE, 'pipeline');

export { BIN_PATH, DEMUCS_ENV, PY, run } from '../audio';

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
 * The app's aligner (server/audio.ts's syncWithStems: same cache, same key), except that which
 * stems it reads is decided by the recipe, not by which files happen to be on disk.
 */
export async function runSync<T>(id: string, body: Record<string, unknown>, stems: 'htdemucs' | 'none'): Promise<{ result: T; cached: boolean; stemsUsed: string[] }> {
  const files: AlignerStems = {};
  if (body.kind === 'notes' && stems === 'htdemucs') Object.assign(files, appAlignerStems(id));
  const { result, cached } = await syncWithStems<T>({ ...body, track: id }, files);
  return { result, cached, stemsUsed: Object.keys(files) };
}

/** Seconds since `t0` (ms), to one decimal. */
export const since = (t0: number) => Math.round((Date.now() - t0) / 100) / 10;
