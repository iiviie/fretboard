/**
 * Chords by ear (src/lib/ear.ts) for songs that are online already, and nothing else of those songs
 * (docs/deploy.md, "Chords by ear"):
 *   npm run runner -- ear <folder | song.json>… [--dry] [--out <folder>] [--words <folder>]   put them there; --dry says what would change and writes it down
 *   npm run runner -- ear <folder | song.json>… --here [--dry]             for this machine's own server only
 *   npm run runner -- ear --off <song>… | --all [--dry] [--here]           take them back
 *
 * --words: a folder with what was found of the songs' words before, <song>.json, as it is kept (EarWords): numbers only.
 * Without it, or without the song in it, they are placed now, which takes some minutes a song the first time.
 *
 * A file is what the listener wrote for one song (lab/ear-chords), named after the song's id. Beside a
 * SHA256.txt, only the files it lists as they are.
 */
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { basename, dirname, join } from 'node:path';
import { EAR_SURE, earFrom, type Ear } from '../../src/lib/ear';
import { audioFile, CACHE, fileSha256, run, runPython, trackInfo } from '../audio';
import { LINES_ENOUGH, measurable, wordsGo, type VoiceShift } from '../pipeline/lyricsAlign';
import { placeSong } from '../pipeline/lyricsPlace';
import { SONGS } from '../pipeline/song';
import { readSong } from '../songs/catalog';
import { plainError } from '../songs/common';
import { EAR_HERE } from '../songs/ear';
import { lrclibLyrics } from '../sources';
import type { RunnerClient } from './client';
import { mediaKey, type Log } from './publish';

/**
 * New songs get no chords by ear. Before this is turned on, a listener must have reached every mark that was
 * written down beforehand, on songs nobody had opened until then (lab/ear-chords/judge/MARKS.txt). None has yet.
 */
export const NEW_SONGS_BY_EAR = false;

/**
 * While that is off: the songs that may have chords by ear, which is the whole catalogue of 2027-01-01.
 *
 * Seven were let through by the exam (lab/ear-chords/judge/catalogue.py), as the listener first heard them. The last
 * four never passed it. The owner decided on 2027-01-01 that every song shows its chords with its words all the same, as
 * good as can be made, and says that they are by ear. All eleven were corrected after that (LISTENER); no file as it is
 * now has been through the exam.
 */
export const CHECKED: readonly string[] = [
  'arijit-singh-ilahi',
  'billie-eilish-wildflower',
  'chris-isaak-wicked-game',
  'mitski-first-love-late-spring',
  'nirvana-the-man-who-sold-the-world',
  'oasis-wonderwall',
  'three-days-grace-never-too-late',
  // Held back by the exam, shown because the owner asked for them:
  'chaar-diwaari-iss-tarah',
  'frank-ocean-american-wedding',
  'jeff-buckley-hallelujah',
  'system-of-a-down-aerials',
];

/**
 * Who heard them: lab/ear-chords/recogniser on the branch ear-chords-b, as `listen.py --without lvc`, and then Claude, a
 * language model, which went through each song part by part with measurements of its separated parts and what it knows
 * of harmony (and of the songs). No sheet was looked at, and nobody has played along.
 */
export const LISTENER = 'ear-chords-b deb608a (ChordMini, Beat This!), then corrected by an AI with measurements';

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

/**
 * The song's words on its recording. Line by line, by what is heard in its voice part, which also holds where they jump or
 * some aren't sung; where that can't be done, all moved alike, if the voice comes in at them so.
 */
async function wordsHere(id: string, log: Log): Promise<Ear['words']> {
  const [recipe, track] = [readSong(SONGS, id)?.recipe, trackInfo(id)];
  const voice = join(CACHE, 'stems/htdemucs_6s', id, 'vocals.flac');
  if (!recipe || !track || !existsSync(voice)) return log('  words: none (the recipe or the voice part isn’t here to check them with)'), null;
  const { artist, title } = recipe.canonical;
  try {
    const { words, told } = await placeSong({ id, artist, title, seconds: track.duration }, voice);
    log(`  words, line by line: ${told}`);
    if (words) return words;
  } catch (e) {
    log(`  words, line by line: not placed (${plainError(e)})`);
  }
  const found = await lrclibLyrics(artist, title, track.duration);
  if (!found || found.lines.length < 2) return log('  words: none found'), null;
  // (Lines of a longer cut that lie past the end say nothing, and the page leaves them out.)
  const starts = measurable(found.lines, track.duration);
  if (starts.length < Math.min(LINES_ENOUGH, found.lines.length)) return log('  words: too few lines before the recording ends'), null;
  const m = JSON.parse(await runPython('audio', ['scripts/words_shift.py'], JSON.stringify({ vocals: voice, starts }), 120_000)) as VoiceShift;
  const shift = wordsGo(m);
  const told = `${found.lines.length} lines, the voice rises ${m.lift} dB at them when moved by ${m.shift} s (elsewhere ${m.next} at most; the halves say ${m.halves.join(' and ')})`;
  log(`  words: ${shift === null ? 'not sure they go with this recording, so bars' : 'go with it'} · ${told}`);
  return shift === null ? null : { lines: found.lines.length, first: found.lines[0].start, shift, ...(found.id ? { id: found.id } : {}) };
}

/** How long a recording is, measured. (What is kept beside it is often a rounded figure.) */
const secondsOf = async (file: string) => Number((await run('ffprobe', ['-v', 'error', '-show_entries', 'format=duration', '-of', 'default=nw=1:nk=1', file])).trim());

/** For tests: other songs than the checked ones, and words that aren't asked for. */
interface How {
  may?: (id: string) => boolean;
  words?: (id: string, log: Log) => Promise<Ear['words']>;
}

/** The songs' words as they were placed before, from a folder; one that isn't in it is placed now. */
export const wordsFrom = (folder: string, now: typeof wordsHere = wordsHere): typeof wordsHere => async (id, log) => {
  const file = join(folder, `${id}.json`);
  if (!existsSync(file)) return now(id, log);
  const words = JSON.parse(readFileSync(file, 'utf8')) as Ear['words'];
  log(`  words: as in ${basename(folder)}/${id}.json${words ? `, ${words.at?.length ?? words.lines} lines` : ': none'}`);
  // (Checked field by field with the rest: earFrom.)
  return words;
};

/** What would be stored for a song: its file, checked, and tied to the recording it was heard on, which has to be here. */
export async function earOf(file: string, log: Log, how: How = {}): Promise<{ id: string; ear: Ear }> {
  const id = basename(file, '.json');
  if (!(how.may ?? ((x) => NEW_SONGS_BY_EAR || CHECKED.includes(x)))(id)) throw new Error('it isn’t among the songs that may have chords by ear, and new songs get none yet (CHECKED and NEW_SONGS_BY_EAR, server/cloud/ear.ts)');
  const bytes = readFileSync(file);
  if (!asListed(file, bytes)) throw new Error('it isn’t the file that SHA256.txt lists');
  const heard = JSON.parse(bytes.toString('utf8')) as { seconds?: unknown };
  const { file: audio } = audioFile(id);
  if (!existsSync(audio)) throw new Error('its recording isn’t on this machine, so nothing says it is the one that was heard');
  const long = await secondsOf(audio);
  if (typeof heard.seconds !== 'number' || !(Math.abs(heard.seconds - long) <= 0.1)) throw new Error(`it was heard on ${String(heard.seconds)} s of sound, and the recording here has ${long}`);
  const heardOn = mediaKey('audio', id, await fileSha256(audio));
  return { id, ear: earFrom(heard, heardOn, LISTENER, await (how.words ?? wordsHere)(id, log)) };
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
  how: How;
}

/** One song: what changes, in words; or an error in words. Only reads, when dry. */
async function put(file: string, o: Todo): Promise<string> {
  const { id, ear } = await earOf(file, o.log, o.how);
  o.log(`${id}: ${earWords(ear)}`);
  o.log(`  heard on ${ear.audio}, by ${ear.listener}`);
  const write = (dir: string) => {
    mkdirSync(dir, { recursive: true });
    writeFileSync(join(dir, `${id}.json`), JSON.stringify(ear));
  };
  if (o.dry) write(o.out);
  if (o.here) {
    if (!o.dry) write(EAR_HERE);
    return `${o.dry ? 'would be ' : ''}here, for this machine’s own server`;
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
  if (o.here) {
    const file = join(EAR_HERE, `${id}.json`);
    if (!existsSync(file)) return 'has no chords by ear here';
    if (!o.dry) rmSync(file);
    return `${o.dry ? 'would be ' : ''}taken back here`;
  }
  const online = await o.client!.ear(id);
  if (!online) throw new Error('that song isn’t online');
  if (!online.ear) return 'has no chords by ear';
  if (!o.dry) await o.client!.deleteEar(id);
  return `${online.ear.chords.length} chords by ear ${o.dry ? 'would be ' : ''}taken back; nothing else of the song changes`;
}

/** The songs that have them on this machine. */
const allHere = () => (existsSync(EAR_HERE) ? readdirSync(EAR_HERE).filter((f) => f.endsWith('.json')).map((f) => basename(f, '.json')) : []);

/** The command; true when every song went well. `client` is asked for only when it is needed. */
export async function earCmd(args: string[], log: Log, client: () => RunnerClient | null, how: How = {}): Promise<boolean> {
  const flag = (f: string) => args.includes(f);
  const at = args.indexOf('--out');
  const from = args.indexOf('--words');
  const names = args.filter((a, i) => !a.startsWith('--') && (at < 0 || i !== at + 1) && (from < 0 || i !== from + 1));
  if (from >= 0) {
    if (!args[from + 1] || !existsSync(args[from + 1])) throw new Error('--words: which folder?');
    how = { ...how, words: wordsFrom(args[from + 1]) };
  }
  const o: Todo = { log, dry: flag('--dry'), here: flag('--here'), out: at >= 0 ? args[at + 1] : join(CACHE, 'publish-dry', 'ear'), how };
  const outless = at >= 0 && (!args[at + 1] || args[at + 1].startsWith('--'));
  if (outless || (!names.length && !(flag('--off') && flag('--all')))) throw new Error('ear <folder | song.json>… [--dry] [--out <folder>] [--words <folder>] [--here], or ear --off <song>… | --all [--dry] [--here]');
  if (!o.here) o.client = client() ?? undefined;
  if (!o.client && !o.here && (!o.dry || flag('--off'))) throw new Error('there is no runner token here (.env.runner)');
  const todo: [string, () => Promise<string>][] = flag('--off')
    ? (flag('--all') ? (o.here ? allHere() : (await o.client!.state()).songs.map((s) => s.id)) : names).map((id) => [id, () => off(id, o)])
    : earFiles(names).map((f) => [basename(f, '.json'), () => put(f, o)]);
  if (!todo.length) log('there is nothing to do');
  let well = true;
  for (const [id, go] of todo) {
    try {
      log(`${id}: ${await go()}`);
    } catch (e) {
      well = false;
      log(`${id}: left alone: ${plainError(e)}`);
    }
  }
  if (o.dry && !flag('--off')) log(`dry run: nothing was changed · what would be stored is in ${o.out}`);
  return well;
}
