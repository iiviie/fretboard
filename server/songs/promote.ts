/**
 * Making a request's scratch result the live song (server/pipeline/scratch.ts promoteSong) takes a
 * moment of renames: while it runs, nothing serves that song's audio or alignments (a half-moved
 * state). The worker holds a lock file for the length of the move; the routes ask `promoting(id)`.
 */
import { existsSync, mkdirSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { CACHE } from '../audio';
import { promoteSong, type Scratch } from '../pipeline/scratch';
import { jobsDir } from './jobs';

const lockFile = (id: string) => join(jobsDir(CACHE), `promote-${id}.lock`);

/** A move into the live cache is under way for this song (a lock older than a minute is a dead worker's). */
export function promoting(id: string, now = Date.now()): boolean {
  const f = lockFile(id);
  try {
    return existsSync(f) && now - statSync(f).mtimeMs < 60_000;
  } catch {
    return false;
  }
}

/** promoteSong, with the song's lock held for the length of the move. */
export function promoteLocked(scratch: Scratch) {
  mkdirSync(jobsDir(CACHE), { recursive: true });
  writeFileSync(lockFile(scratch.id), String(process.pid));
  try {
    return promoteSong(scratch);
  } finally {
    rmSync(lockFile(scratch.id), { force: true });
  }
}
