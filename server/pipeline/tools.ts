/**
 * The tool versions a build ran with, and what is still not deterministic about them.
 */
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { RecipeTools } from './recipe';
import { DEMUCS_ENV, PY, run, STEMS6 } from './run';

const first = (s: string) => s.trim().split('\n')[0]?.trim() ?? '';

async function pyVersions(env: string[]): Promise<Record<string, string | null>> {
  try {
    return JSON.parse(await run('uv', [...env, 'scripts/probe.py'], '{"kind":"versions"}', 10 * 60_000));
  } catch {
    return {};
  }
}

const g = globalThis as { __pipelineTools?: Promise<RecipeTools> };

/** Versions of everything the build calls (once per process). `id`: whose stems' device to report. */
export function toolVersions(id?: string): Promise<RecipeTools> {
  g.__pipelineTools ??= (async () => {
    const [lib, dem, ff, yt] = await Promise.all([
      pyVersions(PY),
      pyVersions(DEMUCS_ENV),
      run('ffmpeg', ['-version']).then(first, () => null),
      run('yt-dlp', ['--version']).then(first, () => null),
    ]);
    return {
      python: lib.python ?? null,
      librosa: lib.librosa ?? null,
      numpy: lib.numpy ?? null,
      scipy: lib.scipy ?? null,
      demucs: dem.demucs ?? null,
      torch: dem.torch ?? null,
      ffmpeg: ff ? ff.replace(/^ffmpeg version (\S+).*/, '$1') : null,
      ytDlp: yt,
      node: process.version,
      demucsModel: 'htdemucs_6s',
      demucsDevice: 'mps',
      // server/audio.ts doesn't pass --shifts: Demucs' default, 1 random time shift.
      demucsShifts: 1,
    };
  })();
  return g.__pipelineTools.then((t) => ({ ...t, demucsDevice: stemsDevice(id) ?? t.demucsDevice }));
}

/** The device the song's mixer stems were split on (separated.json), if they were. */
export function stemsDevice(id?: string): string | null {
  const f = id ? join(STEMS6, id, 'separated.json') : '';
  if (!f || !existsSync(f)) return null;
  try {
    return JSON.parse(readFileSync(f, 'utf8')).device ?? null;
  } catch {
    return null;
  }
}

/** Fields where the build's tools differ from the recipe's. */
export function toolMismatches(pinned: RecipeTools, actual: RecipeTools): string[] {
  return (Object.keys(pinned) as (keyof RecipeTools)[]).filter((k) => k !== 'node' && pinned[k] !== actual[k]).map((k) => `${k}: recipe ${pinned[k]}, build ${actual[k]}`);
}

/** What can still make two builds of the same recipe differ (listed in every report). */
export const NONDETERMINISM = [
  'Demucs runs with --shifts 1 (its default): one random time shift per split, so stems differ slightly between splits; and stems are only re-split when missing.',
  'Demucs on Apple GPU (MPS) vs CPU (the fallback when MPS fails) gives slightly different stems; the device is recorded per split (separated.json).',
  'The uv environments pin librosa 0.10.2.post1, demucs 4.0.1 and torch 2.2.2, but numpy (librosa env), scipy, numba, soundfile and Python 3.11.x patch versions float to whatever uv resolves.',
  'Recordings are re-downloaded only when missing; SoundCloud may serve a re-encoded file later, so a re-download can have a different sha256 (checked against the recipe).',
  'Songsterr and flat.io serve the latest revision; the build checks it against the pinned revision but cannot fetch an older one. UG sheets can be edited (content hash checked).',
  'The aligner cache key includes the absolute path of the audio file, so a checkout elsewhere recomputes (same numbers, different cache files).',
  'ffmpeg and yt-dlp are whatever Homebrew has installed (versions recorded).',
];
