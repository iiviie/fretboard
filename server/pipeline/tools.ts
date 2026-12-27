/**
 * The tool versions a build ran with, and what is still not deterministic about them.
 */
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { RecipeTools } from './recipe';
import { AUDIO_REQUIREMENTS, DEMUCS_REQUIREMENTS, DEMUCS_SEED, DEMUCS_SHIFTS, ENSEMBLE_4, ENSEMBLE_CHORDS, ENSEMBLE_SHIFTS, HTDEMUCS_QUANT, KIMMEGA_FAST, OWN_GUITAR, runPython, SEPARATOR, STEM4_EXT } from '../audio';
import { run, sha256, STEMS4, STEMS6 } from './run';

const first = (s: string) => s.trim().split('\n')[0]?.trim() ?? '';

async function pyVersions(which: 'audio' | 'demucs'): Promise<Record<string, string | null>> {
  try {
    return JSON.parse(await runPython(which, ['scripts/probe.py'], '{"kind":"versions"}', 10 * 60_000));
  } catch {
    return {};
  }
}

const g = globalThis as { __pipelineTools?: Promise<RecipeTools> };
const lockOf = (f: string) => sha256(readFileSync(f)).slice(0, 12);

/**
 * Versions of everything the build calls (once per process). `id`: whose stems' devices to report.
 * Demucs' Python environment (PyTorch, over a gigabyte) is asked only when Demucs does the
 * splitting: htdemucs-rs needs none of it, so a machine without it builds songs all the same.
 */
export function toolVersions(id?: string): Promise<RecipeTools> {
  g.__pipelineTools ??= (async () => {
    const [lib, dem, ff, yt] = await Promise.all([
      pyVersions('audio'),
      SEPARATOR === 'demucs' ? pyVersions('demucs') : ({} as Record<string, string | null>),
      run('ffmpeg', ['-version']).then(first, () => null),
      run('yt-dlp', ['--version']).then(first, () => null),
    ]);
    return {
      python: lib.python ?? null,
      librosa: lib.librosa ?? null,
      numpy: lib.numpy ?? null,
      scipy: lib.scipy ?? null,
      numba: lib.numba ?? null,
      demucs: dem.demucs ?? null,
      torch: dem.torch ?? null,
      ffmpeg: ff ? ff.replace(/^ffmpeg version (\S+).*/, '$1') : null,
      ytDlp: yt,
      node: process.version,
      demucsModel:
        OWN_GUITAR
          ? `${SEPARATOR === 'htdemucs-rs-mega' ? 'mega5 (Mega 53 BS-RoFormer alone)' : 'kimmega (Kim Mel-Band RoFormer + Mega 53 BS-RoFormer)'} via htdemucs-rs${KIMMEGA_FAST ? ' --fast' : ''}${HTDEMUCS_QUANT === 'int8' ? ' --quant int8' : ''}`
          : SEPARATOR === 'htdemucs-rs-ensemble'
            ? ENSEMBLE_4 === 'htdemucs'
              ? `hybrid: one htdemucs-rs ensemble run, shifts ${ENSEMBLE_SHIFTS}; htdemucs' own stems (tab aligner, flac) + the htdemucs / htdemucs_6s ensemble (mixer${ENSEMBLE_CHORDS === '6s' ? "; chords on htdemucs_6s' own stems" : ', chords'})`
              : `ensemble of htdemucs + htdemucs_6s (both stem sets), one htdemucs-rs run, shifts ${ENSEMBLE_SHIFTS}, 4-stem as flac`
            : `htdemucs_6s (mixer, chords) + htdemucs (tab aligner)${SEPARATOR === 'htdemucs-rs' ? ', split by htdemucs-rs, 4-stem as flac' : ''}`,
      demucsDevice: SEPARATOR === 'demucs' ? 'mps' : `${OWN_GUITAR && process.platform === 'darwin' ? 'metal' : 'cpu'} (${SEPARATOR})`,
      demucsShifts: DEMUCS_SHIFTS,
      demucsSeed: DEMUCS_SEED,
      audioEnvLock: lockOf(AUDIO_REQUIREMENTS),
      demucsEnvLock: lockOf(DEMUCS_REQUIREMENTS),
    };
  })();
  return g.__pipelineTools.then((t) => ({ ...t, demucsDevice: stemsDevice(id) ?? t.demucsDevice }));
}

/** The devices the song's stems were split on (separated.json of each split), if they were. */
export function stemsDevice(id?: string): string | null {
  if (!id) return null;
  const dev = (f: string) => {
    try {
      if (!existsSync(f)) return null;
      const j = JSON.parse(readFileSync(f, 'utf8'));
      return j.device ? `${j.device}${j.separator && j.separator !== 'demucs' ? ` (${j.separator})` : ''}` : null;
    } catch {
      return null;
    }
  };
  const six = dev(join(STEMS6, id, 'separated.json'));
  const four = dev(join(STEMS4, id, 'separated.json'));
  if (!six && !four) return null;
  return six === four || !four ? six : `${six ?? '?'} (6-stem), ${four} (4-stem)`;
}

/** Fields where the build's tools differ from the recipe's (PyTorch Demucs' own only where it does the splitting). */
export function toolMismatches(pinned: RecipeTools, actual: RecipeTools): string[] {
  const unused = (k: keyof RecipeTools) => (k === 'demucs' || k === 'torch') && actual[k] === null;
  return (Object.keys(pinned) as (keyof RecipeTools)[]).filter((k) => k !== 'node' && !unused(k) && pinned[k] !== actual[k]).map((k) => `${k}: recipe ${pinned[k]}, build ${actual[k]}`);
}

/** What can still make two builds of the same recipe differ (listed in every report). */
export const NONDETERMINISM = [
  'Demucs averages 2 time-shifted passes with its random generators seeded (scripts/demucs_seeded.py), so a split repeats exactly on the same device; Apple GPU (MPS) and CPU (the fallback when MPS fails) still give slightly different stems. The device of each split is recorded (separated.json, tools.demucsDevice).',
  'Recordings are downloaded again only when missing; SoundCloud may serve a re-encoded file later, so a re-download can have another sha256 (checked against the recipe; verify says so).',
  'Songsterr and flat.io serve only their latest revision, and UG sheets can be edited: the build checks the revision and the content hash against the recipe but cannot fetch an older one.',
  `ffmpeg and yt-dlp are whatever the machine has installed (versions recorded); ffmpeg decodes every recording${STEM4_EXT === 'mp3' ? ' and encodes the 4-stem mp3s' : ''} and a requester file.`,
  'The Python environments are pinned exactly (Python 3.11.17, scripts/requirements-*.txt), but compiled wheels can still differ between CPU architectures.',
];
