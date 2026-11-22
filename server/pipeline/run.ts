/**
 * Running the tools: shell commands, the Python probes (scripts/probe.py) and the app's aligner
 * (scripts/sync.py), with results cached by everything that can change them.
 */
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { appAlignerStems, CACHE, contentKeyOf, envKey, fileSha256, PY, run, syncWithStems, type AlignerStems } from '../audio';
import { join, resolve } from 'node:path';

export const ROOT = resolve('.');
export { CACHE };
export const AUDIO = join(CACHE, 'audio');
export const SYNC = join(CACHE, 'sync');
export const STEMS4 = join(CACHE, 'stems', 'htdemucs');
export const STEMS6 = join(CACHE, 'stems', 'htdemucs_6s');
export const PROBES = join(CACHE, 'pipeline');

export { BIN_PATH, DEMUCS_ENV, PY, run } from '../audio';

export const sha256File = fileSha256;

export const sha256 = (s: string | Buffer) => createHash('sha256').update(s).digest('hex');


/**
 * A probe (scripts/probe.py), cached in .cache/pipeline/<id>/ by the request with every file it
 * names replaced by its content's sha256, the probe's and the aligner's code, and the pinned
 * Python environment: never by a path, so a checkout elsewhere (or a fresh cache) gets the same keys.
 */
export async function probe<T>(id: string, req: Record<string, unknown>, audioSha: string): Promise<{ result: T; cached: boolean }> {
  const dir = join(PROBES, id);
  mkdirSync(dir, { recursive: true });
  const h = createHash('sha1').update(JSON.stringify(await contentKeyOf(req))).update(audioSha);
  for (const x of envKey('probe.py', 'sync.py')) h.update(x);
  const key = h.digest('hex').slice(0, 16);
  const file = join(dir, `${req.kind}-${key}.json`);
  if (existsSync(file)) return { result: JSON.parse(readFileSync(file, 'utf8')), cached: true };
  const out = await run('uv', [...PY, 'scripts/probe.py'], JSON.stringify(req));
  writeFileSync(file, out);
  return { result: JSON.parse(out), cached: false };
}

/**
 * The app's aligner (server/audio.ts's syncWithStems: same cache, same key), except that which
 * stems it reads is decided by the recipe, not by which files happen to be on disk.
 */
export async function runSync<T>(id: string, body: Record<string, unknown>, stems: 'htdemucs' | 'none', audio?: string): Promise<{ result: T; cached: boolean; stemsUsed: string[] }> {
  const files: AlignerStems = {};
  // A candidate file (audio given) has no stems of its own: the track's would be another recording's.
  if (body.kind === 'notes' && stems === 'htdemucs' && !audio) Object.assign(files, appAlignerStems(id));
  const { result, cached } = await syncWithStems<T>({ ...body, track: id }, files, audio);
  return { result, cached, stemsUsed: Object.keys(files) };
}

/** Seconds since `t0` (ms), to one decimal. */
export const since = (t0: number) => Math.round((Date.now() - t0) / 100) / 10;
