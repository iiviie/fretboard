/**
 * Requests in a scratch space. A request for a song that is already in the catalog must not touch
 * the live song while it runs (its recording, stems, mixes, alignments): the job runner decides
 * afterwards whether to keep the result. So the request runs in a child process with its own cache
 * folder (FRETBOARD_CACHE, inside the live cache so moves are renames on one disk) and writes its
 * recipe and report to that folder (FRETBOARD_SONGS_OUT). Then exactly one of:
 * - promoteSong(scratch): the result replaces the live song (cache entries renamed into place,
 *   recipe and report written atomically, the old mixes dropped);
 * - discardSong(scratch): the scratch folder is removed; the live song is byte-identical.
 */
import { spawn } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { cpSync, existsSync, mkdirSync, readdirSync, readFileSync, renameSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { CACHE, fileSha256, STEM_FOLDERS, trackIdFor } from '../audio';
import { scriptCommand, toolEnv } from '../proc';
import type { Ear } from '../../src/lib/ear';
import type { BuildOptions } from './build';
import { earFile } from './ear';
import type { Recipe } from './recipe';
import type { Report } from './report';
import { SONGS, writeSong, type RequestOptions } from './song';

export interface Scratch {
  /** The scratch folder: <cache>/scratch/<id>-<nonce>. */
  dir: string;
  id: string;
}
const cacheOf = (s: Scratch) => join(s.dir, 'cache');
const songsOf = (s: Scratch) => join(s.dir, 'songs');

/**
 * requestSong in a scratch space (a child process): nothing of the live song is touched. Progress
 * comes through `onStage` as it does in-process. On failure the scratch folder is removed and the
 * error thrown.
 */
export async function requestSongScratch(
  artist: string,
  title: string,
  opts: RequestOptions = {},
  log: (s: string) => void = () => {},
  onStage?: BuildOptions['onStage'],
): Promise<{ scratch: Scratch; recipe: Recipe; report: Report; ear: Ear | null }> {
  const id = trackIdFor(artist, title);
  const scratch: Scratch = { dir: join(CACHE, 'scratch', `${id}-${randomBytes(6).toString('hex')}`), id };
  mkdirSync(cacheOf(scratch), { recursive: true });
  mkdirSync(songsOf(scratch), { recursive: true });
  try {
    // Keeping the pinned recording: seed the scratch cache with copies of the live song's recording,
    // splits, probes and alignments (same contents, same cache keys), so only what the request
    // changes is computed. Copies, never links: the live files are never written to.
    const refresh = opts.refresh ?? [];
    if (!opts.audio && !refresh.includes('recording') && !refresh.includes('all')) await seedScratch(scratch, CACHE);
    await new Promise<void>((ok, fail) => {
      const c = scriptCommand('scripts/song.ts', ['request-scratch']);
      const p = spawn(c.cmd, c.args, {
        env: toolEnv({ FRETBOARD_CACHE: cacheOf(scratch), FRETBOARD_SONGS_OUT: songsOf(scratch), FRETBOARD_PROGRESS: '1' }),
        stdio: ['pipe', 'ignore', 'pipe'],
      });
      let tail = '';
      let buf = '';
      p.stderr.on('data', (d) => {
        buf += d;
        const lines = buf.split('\n');
        buf = lines.pop() ?? '';
        for (const l of lines) {
          const m = /^@@stage (\w+)\t(.*)$/.exec(l);
          if (m) onStage?.(m[1] as Parameters<NonNullable<BuildOptions['onStage']>>[0], m[2]);
          else if (l.trim()) {
            log(l.trim());
            tail = l.trim();
          }
        }
      });
      p.on('error', fail);
      p.on('close', (code, signal) => {
        if (code === 0) ok();
        // Nobody else kills it: the system did, to have memory.
        else if (signal === 'SIGKILL') fail(new Error('the request was stopped by the system: out of memory'));
        else fail(new Error(tail.replace(/^Error: /, '') || `the request failed (${code})`));
      });
      p.stdin.end(JSON.stringify({ artist, title, opts }));
    });
    const recipe = JSON.parse(readFileSync(join(songsOf(scratch), `${id}.recipe.json`), 'utf8')) as Recipe;
    const report = JSON.parse(readFileSync(join(songsOf(scratch), `${id}.report.json`), 'utf8')) as Report;
    const heard = earFile(id, cacheOf(scratch));
    return { scratch, recipe, report, ear: existsSync(heard) ? (JSON.parse(readFileSync(heard, 'utf8')) as Ear) : null };
  } catch (e) {
    discardSong(scratch);
    throw e;
  }
}

/** Copy the live song's cache entries into the scratch cache when the live recording is the recipe's. */
export async function seedScratch(scratch: Scratch, live: string, songs = SONGS) {
  const id = scratch.id;
  const recipeF = join(songs, `${id}.recipe.json`);
  const audio = join(live, 'audio', `${id}.m4a`);
  if (!existsSync(recipeF) || !existsSync(audio)) return false;
  const pinned = (JSON.parse(readFileSync(recipeF, 'utf8')) as Recipe).recording?.sha256;
  if (!pinned || (await fileSha256(audio)) !== pinned) return false;
  const to = cacheOf(scratch);
  for (const ext of ['m4a', 'json']) {
    const f = join(live, 'audio', `${id}.${ext}`);
    if (existsSync(f)) cpSync(f, join(to, 'audio', `${id}.${ext}`));
  }
  for (const d of STEM_FOLDERS) {
    const f = join(live, 'stems', d, id);
    if (existsSync(f)) cpSync(f, join(to, 'stems', d, id), { recursive: true });
  }
  const probes = join(live, 'pipeline', id);
  if (existsSync(probes)) cpSync(probes, join(to, 'pipeline', id), { recursive: true, filter: (src) => !src.includes(`${id}/candidates`) });
  const sync = join(live, 'sync');
  if (existsSync(sync)) for (const f of readdirSync(sync).filter((x) => x.startsWith(`${id}-chords-`) || x.startsWith(`${id}-notes-`))) cpSync(join(sync, f), join(to, 'sync', f));
  return true;
}

/** Throw the scratch result away: the live song stays exactly as it was. */
export function discardSong(scratch: Scratch) {
  rmSync(scratch.dir, { recursive: true, force: true });
}

/** Replace a folder by another, by renames (the old one moved aside first, then removed). */
function swapDir(from: string, to: string) {
  const old = `${to}.old-${process.pid}-${Date.now()}`;
  if (existsSync(to)) renameSync(to, old);
  if (existsSync(from)) {
    mkdirSync(join(to, '..'), { recursive: true });
    renameSync(from, to);
  }
  rmSync(old, { recursive: true, force: true });
}

/**
 * Make the scratch result the live song: its recording, both splits, its alignments and probes
 * renamed into the live cache (the old ones and the old mixes dropped), then its recipe and report
 * written to data/songs. `roots`: for tests.
 */
export function promoteSong(scratch: Scratch, roots: { cache?: string; songs?: string } = {}) {
  const live = roots.cache ?? CACHE;
  const songs = roots.songs ?? SONGS;
  const from = cacheOf(scratch);
  const id = scratch.id;
  const recipe = JSON.parse(readFileSync(join(songsOf(scratch), `${id}.recipe.json`), 'utf8')) as Recipe;
  const report = JSON.parse(readFileSync(join(songsOf(scratch), `${id}.report.json`), 'utf8')) as Report;
  for (const ext of ['m4a', 'json']) {
    const f = join(from, 'audio', `${id}.${ext}`);
    const t = join(live, 'audio', `${id}.${ext}`);
    mkdirSync(join(live, 'audio'), { recursive: true });
    if (existsSync(f)) renameSync(f, t);
    else rmSync(t, { force: true });
  }
  for (const d of STEM_FOLDERS) swapDir(join(from, 'stems', d, id), join(live, 'stems', d, id));
  rmSync(join(from, 'pipeline', id, 'candidates'), { recursive: true, force: true });
  swapDir(join(from, 'pipeline', id), join(live, 'pipeline', id));
  rmSync(join(live, 'mix', id), { recursive: true, force: true });
  const mine = (f: string) => f.startsWith(`${id}-chords-`) || f.startsWith(`${id}-notes-`);
  mkdirSync(join(live, 'sync'), { recursive: true });
  for (const f of readdirSync(join(live, 'sync')).filter(mine)) rmSync(join(live, 'sync', f), { force: true });
  if (existsSync(join(from, 'sync'))) for (const f of readdirSync(join(from, 'sync')).filter(mine)) renameSync(join(from, 'sync', f), join(live, 'sync', f));
  // Its chords by ear, if it was heard. (Older ones stay: they name the recording they go with.)
  const heard = earFile(id, from);
  if (existsSync(heard)) {
    mkdirSync(join(live, 'ear'), { recursive: true });
    renameSync(heard, earFile(id, live));
  }
  writeSong(recipe, report, songs);
  discardSong(scratch);
  return { recipe, report };
}
