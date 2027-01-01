/** Where songs, uploads and jobs live, and plain words for pipeline errors (shared by the routes and the worker). */
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { CACHE } from '../audio';

export const UPLOADS = join(CACHE, 'uploads');

/** What a visitor's sound is called, where it isn't kept: played to the page's microphone, or a file. */
export const IN_A_ROOM = 'played in a room';
export const A_FILE = 'a visitor’s file';

/** A display name for an uploaded file: only ever shown and stored as text, never used as a path. */
export function displayName(raw: string | undefined | null): string {
  const s = (raw ?? '')
    .normalize('NFC')
    .split(/[\\/]/)
    .pop()!
    // eslint-disable-next-line no-control-regex
    .replace(/[\u0000-\u001f\u007f"<>|*?]/g, '')
    .trim()
    .slice(0, 120);
  return s || 'uploaded recording';
}

/** An upload token's file (named by its sha256 and the container ffprobe found) and its display name. */
export function uploadFile(token: string): { file: string; name: string } | null {
  if (!/^[0-9a-f]{64}$/.test(token)) return null;
  try {
    const f = readdirSync(UPLOADS).find((x) => x.startsWith(`${token}.`) && !x.endsWith('.json') && !x.includes('.part'));
    if (!f) return null;
    let name = 'uploaded recording';
    try {
      name = displayName(JSON.parse(readFileSync(join(UPLOADS, `${token}.json`), 'utf8')).name);
    } catch {
      /* no sidecar */
    }
    return { file: join(UPLOADS, f), name };
  } catch {
    return null;
  }
}

export const TOO_BIG = 'it needed more memory than one song may use and was stopped · a shorter recording may work';

/** Where files are on the machines this runs on: a Mac, and the songs' container (/work, /app). */
export const LOCAL_ROOTS = 'Users|private|tmp|var|opt|home|Volumes|work|app';
const LOCAL_PATH = new RegExp(`(?<![\\w.])/(?:${LOCAL_ROOTS})/\\S*`, 'g');

/** Plain words for an error the pipeline threw (no paths, no stack). */
export function plainError(e: unknown): string {
  const m = (e instanceof Error ? e.message : String(e)).replace(LOCAL_PATH, '…').replace(/\s+/g, ' ').trim();
  if (/stopped by the system: out of memory/.test(m)) return TOO_BIG;
  if (/older version of the pipeline and can't be read/.test(m)) return 'this song was made by an older version of the pipeline · request it again';
  if (/pinned recording .* can't be downloaded any more|recording was a file the requester supplied/.test(m)) return 'this song’s recording can no longer be fetched · add one';
  // The pipeline's own words when YouTube refuses this network (a VPN): kept as they are.
  if (/YouTube is refusing/.test(m)) return m.replace(/^Error: /, '').slice(0, 200);
  if (/Couldn't download/.test(m)) return `that recording couldn't be downloaded · ${m.replace(/^Couldn't download \S+: /, '').slice(0, 120)}`;
  if (/Not a Songsterr or flat\.io link/.test(m)) return 'that tab link isn’t a Songsterr or flat.io song';
  if (/nothing is there\./.test(m)) return 'a linked page doesn’t exist (404)';
  if (/isn’t answering \(it said \d+\)/.test(m)) return `a source site didn’t answer (${/\d+/.exec(m)![0]})`;
  if (/no readable text/.test(m)) return 'that chord sheet has no readable text (a Pro / Official sheet)';
  return m.slice(0, 200);
}
