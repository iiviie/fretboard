/**
 * Where songs' words belong on their recordings (server/pipeline/lyricsAlign.ts), for songs that are online already, and
 * nothing else of those songs (docs/deploy.md, "Words"):
 *   npm run runner -- words <id>… | --all [--dry]   from their reports here (`npm run song -- words` measures them)
 *   npm run runner -- words --off <id>… [--dry]     take them back
 */
import type { LyricSyncInfo } from '../../src/lib/songs';
import { SONGS } from '../pipeline/song';
import type { Report } from '../pipeline/report';
import { readCatalog, readSong } from '../songs/catalog';
import { plainError } from '../songs/common';
import type { RunnerClient } from './client';
import { mediaKey, type Log } from './publish';

/** What a report says of the song's words, with the recording it was measured on; null when it says nothing certain. */
export function placedOf(id: string, report: Report | null): { audio: string; lyricSync: LyricSyncInfo } | null {
  const m = report?.stages.recording.measurements as { lyricSync?: LyricSyncInfo; sha256?: string } | undefined;
  const l = m?.lyricSync;
  // (One without `words` is from before the voice was asked.)
  if (!l?.words || !m?.sha256 || (l.status !== 'matched' && l.status !== 'cover-aligned')) return null;
  return { audio: mediaKey('audio', id, m.sha256), lyricSync: l };
}

/** The command; true when every song went well. */
export async function wordsCmd(args: string[], log: Log, client: () => Pick<RunnerClient, 'putWords' | 'deleteWords'>, read = (id: string) => readSong(SONGS, id)?.report ?? null): Promise<boolean> {
  const [dry, off, all] = ['--dry', '--off', '--all'].map((f) => args.includes(f));
  const names = args.filter((a) => !a.startsWith('--'));
  if (!names.length && (off || !all)) throw new Error('words <id>… | --all [--dry], or words --off <id>… [--dry]');
  const ids = names.length ? names : readCatalog(SONGS).map((s) => s.recipe.canonical.id);
  const c = dry ? null : client();
  let well = true;
  for (const id of ids) {
    try {
      if (off) {
        log(`${id}: ${c ? `taken out of ${await c.deleteWords(id)} plays` : 'would be taken back'}`);
        continue;
      }
      const p = placedOf(id, read(id));
      if (!p) {
        log(`${id}: left as it is: its report says nothing certain of its words`);
        continue;
      }
      log(`${id}: ${p.lyricSync.note} · ${c ? `in ${await c.putWords(id, p.audio, p.lyricSync)} plays` : `would go with ${p.audio}`}`);
    } catch (e) {
      well = false;
      log(`${id}: left alone: ${plainError(e)}`);
    }
  }
  return well;
}
