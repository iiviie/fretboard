/**
 * Chords by ear (src/lib/ear.ts) for songs that are online already, and nothing else of those songs
 * (docs/deploy.md, "Chords by ear"):
 *   npm run runner -- ear <folder | song.json>… [--dry] [--out <folder>]   put them there; --dry says what would change and writes it down
 *   npm run runner -- ear <folder | song.json>… --here                     for this machine's own server only
 *   npm run runner -- ear --off <song>… | --all [--dry]                    take them back
 *
 * A file is what the listener wrote for one song (lab/ear-chords), named after the song's id. Beside a
 * SHA256.txt, only the files it lists as they are.
 */
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { basename, dirname, join } from 'node:path';
import { EAR_SURE, earFrom, type Ear } from '../../src/lib/ear';
import { audioFile, CACHE, fileSha256, run } from '../audio';
import { plainError } from '../songs/common';
import { EAR_HERE } from '../songs/ear';
import type { RunnerClient } from './client';
import { mediaKey, type Log } from './publish';

/**
 * New songs get no chords by ear. Before this is turned on, a listener must have reached every mark that was
 * written down beforehand, on songs nobody had opened until then (lab/ear-chords/judge/MARKS.txt). None has yet.
 */
export const NEW_SONGS_BY_EAR = false;

/** While that is off: the songs whose chords by ear were checked one by one (lab/ear-chords/judge/catalogue.py). */
export const CHECKED: readonly string[] = [
  'arijit-singh-ilahi',
  'billie-eilish-wildflower',
  'chris-isaak-wicked-game',
  'mitski-first-love-late-spring',
  'nirvana-the-man-who-sold-the-world',
  'oasis-wonderwall',
  'three-days-grace-never-too-late',
];

/** Who heard them: lab/ear-chords/recogniser on the branch ear-chords-b, as `listen.py --without lvc`. */
export const LISTENER = 'ear-chords-b deb608a, ChordMini and Beat This!';

/** The files named, or a folder's. */
export function earFiles(args: string[]): string[] {
  return args.flatMap((a) => (statSync(a).isDirectory() ? readdirSync(a).filter((f) => f.endsWith('.json')).sort().map((f) => join(a, f)) : [a]));
}

/** Is this the file its folder's SHA256.txt lists? (Without such a list: yes.) */
function asListed(file: string, bytes: Buffer): boolean {
  const list = join(dirname(file), 'SHA256.txt');
  if (!existsSync(list)) return true;
  const sha = createHash('sha256').update(bytes).digest('hex');
  return readFileSync(list, 'utf8').split('\n').some((l) => l.startsWith(sha) && basename(l.trim()) === basename(file));
}

/** How long a recording is, measured. (What is kept beside it is often a rounded figure.) */
const secondsOf = async (file: string) => Number((await run('ffprobe', ['-v', 'error', '-show_entries', 'format=duration', '-of', 'default=nw=1:nk=1', file])).trim());

/** What would be stored for a song: its file, checked, and tied to the recording it was heard on, which has to be here. */
export async function earOf(file: string, may: (id: string) => boolean = (id) => NEW_SONGS_BY_EAR || CHECKED.includes(id)): Promise<{ id: string; ear: Ear }> {
  const id = basename(file, '.json');
  if (!may(id)) throw new Error('its chords weren’t checked one by one, and new songs get none yet (CHECKED and NEW_SONGS_BY_EAR, server/cloud/ear.ts)');
  const bytes = readFileSync(file);
  if (!asListed(file, bytes)) throw new Error('it isn’t the file that SHA256.txt lists');
  const heard = JSON.parse(bytes.toString('utf8')) as { seconds?: unknown };
  const { file: audio } = audioFile(id);
  if (!existsSync(audio)) throw new Error('its recording isn’t on this machine, so nothing says it is the one that was heard');
  const long = await secondsOf(audio);
  if (typeof heard.seconds !== 'number' || !(Math.abs(heard.seconds - long) <= 0.1)) throw new Error(`it was heard on ${String(heard.seconds)} s of sound, and the recording here has ${long}`);
  return { id, ear: earFrom(heard, mediaKey('audio', id, await fileSha256(audio)), LISTENER) };
}

/** Chords by ear in a line. */
export function earWords(e: Ear): string {
  const told = e.chords.filter((c) => c.chord !== 'N' && c.sure >= EAR_SURE).length;
  return [`${told} chords`, `${e.chords.length - told} gaps`, `key ${e.key ?? '?'}`, `capo ${e.capo?.fret || 'none'}`, `${Math.round(e.bpm)} bpm`, `${e.bars.length} bars`, `${e.sections.length} sections`].join(' · ');
}

const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);

interface Todo {
  log: Log;
  /** None: what is online isn't asked, and nothing is sent. */
  client?: RunnerClient;
  dry: boolean;
  /** Where a dry run writes what would be stored. */
  out: string;
  here: boolean;
  may?: (id: string) => boolean;
}

/** One song: what changes, in words; or an error in words. Only reads, when dry. */
async function put(file: string, o: Todo): Promise<string> {
  const { id, ear } = await earOf(file, o.may);
  o.log(`${id}: ${earWords(ear)}`);
  o.log(`  heard on ${ear.audio}, by ${ear.listener}`);
  if (o.here) {
    mkdirSync(EAR_HERE, { recursive: true });
    writeFileSync(join(EAR_HERE, `${id}.json`), JSON.stringify(ear));
    return 'here, for this machine’s own server';
  }
  if (o.dry) {
    mkdirSync(o.out, { recursive: true });
    writeFileSync(join(o.out, `${id}.json`), JSON.stringify(ear));
  }
  if (!o.client) return 'would be added, if the song online plays that recording (not asked: no runner token here)';
  const online = await o.client.ear(id);
  if (!online) throw new Error('that song isn’t online');
  if (!online.chords) throw new Error('the song online has no page for its chords');
  if (online.audio !== ear.audio) throw new Error(`the song online plays another recording (${online.audio ?? 'none'})`);
  if (same(online.ear, ear)) return 'online already, the very same';
  if (!o.dry) await o.client.putEar(id, ear);
  return `${o.dry ? 'would be ' : ''}${online.ear ? `put in place of ${online.ear.chords.length} by ${online.ear.listener}` : 'added'}; nothing else of the song changes`;
}

async function off(id: string, o: Todo): Promise<string> {
  if (o.here) return rmSync(join(EAR_HERE, `${id}.json`), { force: true }), 'taken back here';
  const online = await o.client!.ear(id);
  if (!online) throw new Error('that song isn’t online');
  if (!online.ear) return 'has no chords by ear';
  if (!o.dry) await o.client!.deleteEar(id);
  return `${online.ear.chords.length} chords by ear ${o.dry ? 'would be ' : ''}taken back; nothing else of the song changes`;
}

/** The command; true when every song went well. `client` is asked for only when it is needed. */
export async function earCmd(args: string[], log: Log, client: () => RunnerClient | null, may?: (id: string) => boolean): Promise<boolean> {
  const flag = (f: string) => args.includes(f);
  const at = args.indexOf('--out');
  const names = args.filter((a, i) => !a.startsWith('--') && (at < 0 || i !== at + 1));
  const o: Todo = { log, dry: flag('--dry'), here: flag('--here'), out: at >= 0 ? args[at + 1] : join(CACHE, 'publish-dry', 'ear'), may };
  if (!names.length && !(flag('--off') && flag('--all'))) throw new Error('ear <folder | song.json>… [--dry] [--out <folder>] [--here], or ear --off <song>… | --all [--dry]');
  if (!o.here) o.client = client() ?? undefined;
  if (!o.client && !o.here && (!o.dry || flag('--off'))) throw new Error('there is no runner token here (.env.runner)');
  const todo: [string, () => Promise<string>][] = flag('--off')
    ? (flag('--all') ? (o.here ? readdirSync(EAR_HERE).map((f) => basename(f, '.json')) : (await o.client!.state()).songs.map((s) => s.id)) : names).map((id) => [id, () => off(id, o)])
    : earFiles(names).map((f) => [basename(f, '.json'), () => put(f, o)]);
  let well = true;
  for (const [id, go] of todo) {
    try {
      log(`${id}: ${await go()}`);
    } catch (e) {
      well = false;
      log(`${id}: left alone: ${plainError(e)}`);
    }
  }
  if (o.dry && !flag('--off')) log(`dry run: nothing was sent · what would be stored is in ${o.out}`);
  return well;
}
