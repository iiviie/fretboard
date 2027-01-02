/**
 * The tabs made from songs' chords by ear (src/lib/ear.ts EarTab), for songs whose chords are online already, and nothing
 * else of those songs, their chords neither (docs/deploy.md, "Tabs from chords by ear"):
 *   npm run runner -- ear-tabs <folder | song.json>… [--dry]     put them there; a file is what `npm run song -- tab` wrote
 *   npm run runner -- ear-tabs --off <song>… | --all [--dry]     take the tabs back, and leave the chords
 *
 * A song is left alone unless its chords online are, field by field, the very ones its tab was made from.
 */
import { isDeepStrictEqual } from 'node:util';
import { basename } from 'node:path';
import { readFileSync } from 'node:fs';
import { readEar, type Ear } from '../../src/lib/ear';
import { plainError } from '../songs/common';
import type { RunnerClient } from './client';
import { earFiles } from './ear';
import type { Log } from './publish';

type Client = Pick<RunnerClient, 'ear' | 'putEar' | 'state' | 'takesTabs'>;

/** The chords as they are without their tab. */
export function bare(ear: Ear): Ear {
  const { tab: _, ...chords } = ear;
  return chords;
}

/** What two songs' chords differ in, by name; the tab isn't one of them. */
export function differ(a: Ear, b: Ear): string[] {
  const [x, y] = [bare(a), bare(b)] as unknown as Record<string, unknown>[];
  return [...new Set([...Object.keys(x), ...Object.keys(y)])].filter((k) => !isDeepStrictEqual(x[k], y[k]));
}

async function chordsOf(id: string, client: Client): Promise<Ear> {
  const online = await client.ear(id);
  if (!online) throw new Error('that song isn’t online');
  if (!online.ear) throw new Error('the song online has no chords by ear');
  return online.ear;
}

/** Stored, and looked at again: an older site takes the chords, drops the tab without a word and says "ok". */
async function store(id: string, want: Ear, client: Client): Promise<void> {
  await client.putEar(id, want);
  const now = await chordsOf(id, client);
  const other = differ(now, want);
  if (other.length) throw new Error(`what is online now isn’t what was sent (${other.join(', ')}) · look at it at once`);
  if (want.tab && !now.tab) throw new Error('the site is older than these tabs and dropped this one; its chords are as they were · deploy the site first');
  if (!isDeepStrictEqual(now.tab, want.tab)) throw new Error('the tab online now isn’t the one that was sent');
}

async function put(file: string, dry: boolean, client: Client): Promise<string> {
  const id = basename(file, '.json');
  const made = readEar(JSON.parse(readFileSync(file, 'utf8')));
  if (!made.tab) throw new Error('there is no tab in this file');
  const online = await chordsOf(id, client);
  const other = differ(online, made);
  if (other.length) throw new Error(`the chords online aren’t those the tab was made from (${other.join(', ')}) · make it again from them`);
  if (isDeepStrictEqual(online.tab, made.tab)) return 'online already, the very same';
  // (The chords as they are online, not as the file has them: nothing of them is written anew.)
  if (!dry) await store(id, { ...online, tab: made.tab }, client);
  return `tab ${dry ? 'would be ' : ''}${online.tab ? 'put in place of the one there' : 'added'} (${made.tab.by}); the chords stay as they are`;
}

async function off(id: string, dry: boolean, client: Client): Promise<string> {
  const online = await chordsOf(id, client);
  if (!online.tab) return 'has no tab made from its chords';
  if (!dry) await store(id, bare(online), client);
  return `tab ${dry ? 'would be ' : ''}taken back; the chords stay as they are`;
}

/** The command; true when every song went well. */
export async function earTabsCmd(args: string[], log: Log, client: () => Client): Promise<boolean> {
  const [dry, back, all] = ['--dry', '--off', '--all'].map((f) => args.includes(f));
  const unknown = args.find((a) => a.startsWith('--') && !['--dry', '--off', '--all'].includes(a));
  const names = args.filter((a) => !a.startsWith('--'));
  if (unknown || (all ? !back || names.length : !names.length)) throw new Error('ear-tabs <folder | song.json>… [--dry], or ear-tabs --off <song>… | --all [--dry]');
  const c = client();
  if (!back && !(await c.takesTabs())) {
    log('the site is older than these tabs and would drop them · deploy it first; nothing was changed');
    return false;
  }
  let todo: [string, () => Promise<string>][];
  if (!back) todo = earFiles(names).map((f) => [basename(f, '.json'), () => put(f, dry, c)]);
  else todo = (all ? (await c.state()).songs.map((s) => s.id) : names).map((id) => [id, () => off(id, dry, c)]);
  let well = true;
  for (const [id, go] of todo) {
    try {
      log(`${id}: ${await go()}`);
    } catch (e) {
      well = false;
      log(`${id}: left alone: ${plainError(e)}`);
    }
  }
  if (dry) log('dry run: nothing was changed');
  return well;
}
