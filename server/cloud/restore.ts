/**
 * What an earlier job for a song left, brought to this machine before the next one works on it.
 *
 * A container starts with an empty disk, so the song's recipe and report (its pins, and what a
 * request is measured against) come from the cloud's D1 and its recording from R2. A machine that
 * keeps its files (a Mac with data/songs and .cache) already has them, unless another runner has
 * put a newer result online since: then the online one is taken, since that is what the pages play.
 */
import { randomBytes } from 'node:crypto';
import { existsSync, mkdirSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { audioFile, CACHE, fileSha256, installTrack } from '../audio';
import { SONGS, writeSong } from '../pipeline/song';
import { readSong, type Song } from '../songs/catalog';
import type { CloudSong, CloudTrack, RunnerClient } from './client';
import type { Log } from './publish';

/** What a request is told when the song it would change can't be read back. */
export const NO_RECIPE = 'this song was made before its workings were kept online, so it can’t be changed yet · it stays as it is';

const builtAt = (s: { report: { builtAt?: string } | null } | null) => Date.parse(s?.report?.builtAt ?? '') || 0;

/**
 * Which of the two a job should start from. Pure.
 * - `here`: this machine's files (the song isn't online, or not newer there, or online without its recipe);
 * - `online`: the cloud's recipe and report;
 * - `none`: the song is new;
 * - `lost`: it is online, but its recipe is neither there nor here: changing it blind could make it
 *   worse (nothing to keep, nothing to compare with), so it isn't.
 */
export function newer(here: Song | null, online: Pick<CloudSong, 'recipe' | 'report'> | null): 'here' | 'online' | 'none' | 'lost' {
  if (!online) return here ? 'here' : 'none';
  if (!online.recipe || !online.report) return here ? 'here' : 'lost';
  return !here || builtAt(online) > builtAt(here) ? 'online' : 'here';
}

/** The first 16 hex of a media key's sha256 (audio/<track>.<sha256-16>.m4a). */
const shaOfKey = (key: string) => /\.([0-9a-f]{16})\.(m4a|webm)$/.exec(key)?.[1] ?? null;

/**
 * This machine has the song with the recording its own recipe pins, and that isn't the one online:
 * putting the online one in its place would take the recording, its split and what follows it from
 * a song that is right here.
 */
export async function keepsAnother(t: CloudTrack): Promise<boolean> {
  const pinned = readSong(SONGS, t.id)?.recipe.recording?.sha256;
  const here = audioFile(t.id).file;
  return !!pinned && pinned.slice(0, 16) !== shaOfKey(t.audioKey) && existsSync(here) && (await fileSha256(here)) === pinned;
}

/**
 * The track's recording as it is online, in this machine's cache: left alone when it is that very
 * file, else fetched from R2, checked against the hash in its name, and put in place of whatever
 * was there (with everything made from that).
 */
export async function bringRecording(client: RunnerClient, t: CloudTrack, log: Log): Promise<void> {
  const want = shaOfKey(t.audioKey);
  const here = audioFile(t.id).file;
  if (existsSync(here) && (await fileSha256(here)).slice(0, 16) === want) return;
  const dir = join(CACHE, 'tmp');
  mkdirSync(dir, { recursive: true });
  const part = join(dir, `${randomBytes(8).toString('hex')}.m4a`);
  try {
    log(`  fetching the recording (${t.audioKey})`);
    await client.getMedia(t.audioKey, part);
    if ((await fileSha256(part)).slice(0, 16) !== want) throw new Error('the recording came back damaged');
    const { duration, artist, title, source } = t.info;
    await installTrack(t.id, part, { duration: duration ?? null, artist, title, source: { title: source?.title ?? '', uploader: source?.uploader ?? '', url: source?.url ?? '' } });
  } finally {
    rmSync(part, { force: true });
  }
}

/**
 * The song a request is for, as it is online: its recipe and report in data/songs, and, when the
 * request keeps its recording, that recording in the cache. False: it is online but can't be read
 * back (`lost`).
 */
export async function bringSong(client: RunnerClient, id: string, online: CloudSong | null, keepsRecording: boolean, log: Log): Promise<boolean> {
  const from = newer(readSong(SONGS, id), online);
  if (from === 'lost') return false;
  if (from === 'online') {
    if (online!.recipe!.canonical?.id !== id) throw new Error('the recipe that came back is another song’s');
    writeSong(online!.recipe!, online!.report!, SONGS);
    log(`  its recipe and report are the online ones (built ${online!.report!.builtAt})`);
  }
  const recording = readSong(SONGS, id)?.recipe.recording;
  if (keepsRecording && recording && online?.track && shaOfKey(online.track.audioKey) === recording.sha256.slice(0, 16)) await bringRecording(client, online.track, log);
  return true;
}
