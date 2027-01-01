/**
 * A song's chords by ear, made here: for a song that is asked for by its names alone, with no sheet and no tab
 * (docs/song-pipeline.md, "A song by ear alone"). A listener hears them in the recording and its separated parts
 * (scripts/ear/listen.py), fixed rules tidy them up (scripts/ear/mend.py), and the song's words are placed on the
 * voice part (./lyricsPlace.ts). What comes out is what the site stores and the pages show (src/lib/ear.ts).
 *
 * Whether new songs get any is said in one place: NEW_SONGS_BY_EAR (server/cloud/ear.ts).
 */
import { randomBytes } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { EAR_SURE, earFrom, readEar, type Ear } from '../../src/lib/ear';
import { parseChord } from '../../src/lib/music';
import { audioFile, CACHE, ensureHarmonic, fileSha256, runPython, stem6File } from '../audio';
import { lrclibLyrics } from '../sources';
import type { BuildOptions } from './build';
import { LINES_ENOUGH, measurable, wordsGo, type VoiceShift } from './lyricsAlign';
import { placeSong } from './lyricsPlace';
import { tabLine, tabOf } from './tab';
import { primaryVersions, type KnownVersion } from './reference';
import { THRESHOLDS } from './thresholds';
import { loose, titleRejection, type RankedHit } from '../sourcePick';
import type { RecordingNone } from './recipe';
import { A_FILE, IN_A_ROOM } from '../songs/common';
import { anotherSong } from './recording';

/** Who hears a new song: what is stored with its chords. The number goes up when its answers may change. */
export const NEW_LISTENER = 'scripts-ear 3 (ChordMini, Beat This!), tidied by fixed rules, looked at by nobody';

/** Where scripts/ear/models.py put the listener's networks (33 MB, never committed). Without the one that hears notes a tab has the plainest rhythm (./tab.ts). */
export const earModels = (env: NodeJS.ProcessEnv = process.env) => resolve(env.FRETBOARD_EAR_MODELS || '.cache/ear-models');
/** Whether this machine has what it takes to hear a song. */
export const canHear = (folder = earModels()) => ['btc', 'two', 'beats_small0'].every((n) => existsSync(join(folder, `${n}.onnx`)));

/** A song's chords by ear in this cache: this machine's own (server/songs/ear.ts reads them), or a request's until it is kept. */
export const earFile = (id: string, cache = CACHE) => join(cache, 'ear', `${id}.json`);

/* ---------------- the recording ---------------- */

/** Takes of a song beside the one everybody knows, by the same people and often as long: with a sheet its chords may still fit, or not. */
const OTHER_TAKE = /\b(?:(?:early|alternate|alternative|original|first|rough|demo|stripped|orchestral|piano|string|studio outtake|different) (?:version|take|mix|cut)|demos?|out-?takes?|take \d+|rehearsals?|re-?recorded|unreleased|soundcheck|(?<=[([])(?:[\w']+ )+mix(?=\s*[)\]]))\b/i;

/** A disc jockey's, or an account that says it puts up other things than songs as released. (A title's own "remix" is out before: server/sourcePick.ts.) */
const MIXED = /\b(?:dj|deejay|remix(?:es|er|ers)?|mashups?|covers?|karaoke|lo-?fi|slowed|reverb|nightcore|bootlegs?|edits|garage ?band)\b/i;

/** A band that plays somebody's songs under a name with theirs in it ("Echoes Pink Floyd"), when it put this up and the title says so too. Null for an account of the artist's or about them. */
function bandOf(h: { title: string; uploader?: string }, names: string): string | null {
  const by = loose(h.uploader ?? '').split(' ');
  const asked = `${loose(names)} `;
  const rest = by.length < 2 ? null : asked.startsWith(`${by.slice(1).join(' ')} `) ? by[0] : asked.startsWith(`${by.slice(0, -1).join(' ')} `) ? by[by.length - 1] : null;
  return rest && !/^(?:the|officials?|music|band|vevo|topic|channel|records?|lyrics?|videos?|songs?|fans?|tv|hd)$/.test(rest) && !asked.includes(` ${rest} `) && ` ${loose(h.title)} `.includes(` ${by.join(' ')} `) ? h.uploader! : null;
}

/**
 * Why this upload isn't surely the song, or null when it is. With a sheet or a tab, its chords tell another performance
 * from the song; here nothing will, so its names and length have to. Pure.
 *
 * (The search has sorted out covers, live takes, remixes and the like by their titles before: server/sourcePick.ts.
 * The artist's own upload is the song when it has one of its lengths, whichever, unless another of theirs has one that more sources give.)
 *
 * Somebody else's has to be as long as an upload of the artist's own that the search found too (`found`: also one that
 * can't be fetched says how long the song is), or else as the length that two at least of the song's sources agree on,
 * or its official upload has. `names`: the artist and title asked for, which may say any of this themselves.
 */
export function notSurely(h: Pick<RankedHit, 'provenance' | 'title'> & { uploader?: string; source?: RankedHit['source'] }, match: { primary?: boolean } | null, versions: KnownVersion[], names = '', found?: { seconds: number; all: RankedHit[] }): string | null {
  const other = OTHER_TAKE.exec(h.title)?.[0];
  if (other && !OTHER_TAKE.test(names)) return `its title says that it is another take of the song (“${other.toLowerCase()}”)`;
  if (h.provenance === 'artist') {
    // (A live album's take has the song's bare name too, and a length somebody gave: not before one of theirs, on the same site, at a length that more releases have. Videos don't count: they begin and end as they like.)
    const said = (s: number) => versions.reduce((n, v) => n + (v.source !== 'youtube' && Math.abs(s / v.durationSec - 1) <= THRESHOLDS.recording.versionTolerance ? v.count : 0), 0);
    const surer = match && !match.primary && found?.all.some((x) => x !== h && x.provenance === 'artist' && x.source === h.source && x.rank !== null && x.durationSec && !OTHER_TAKE.test(x.title) && said(x.durationSec) > said(found.seconds));
    return surer ? 'the artist has the song up at a length that more of its releases have' : null;
  }
  const mixed = MIXED.test(names) ? null : (MIXED.exec(h.title) ?? MIXED.exec(h.uploader ?? ''));
  if (mixed) return `somebody else’s upload, and its title or who put it up says “${mixed[0].toLowerCase()}”`;
  const band = bandOf(h, names);
  if (band) return `its title says that “${band}” plays it`;
  const own = (found?.all ?? []).filter((x) => x.provenance === 'artist' && x.rank !== null && x.durationSec && !OTHER_TAKE.test(x.title));
  if (found && own.some((x) => Math.abs(found.seconds / x.durationSec! - 1) <= THRESHOLDS.recording.versionTolerance)) return null;
  // The length only other people's uploads have, when the artist's own of just this name has another: theirs is the song's.
  const named = (found?.all ?? []).filter((x) => x.provenance === 'artist' && (x.durationSec ?? 0) > 90 && loose(x.title) && loose(names).endsWith(loose(x.title)));
  const only = versions.every((v) => v.source === 'youtube' && !/official/.test(v.kind));
  if (named.length && only) return 'somebody else’s upload, and the artist’s own is of another length';
  if (!versions.length || !match) return 'somebody else’s upload, and no known length of the song to check it by';
  if (!match.primary) return 'somebody else’s upload, as long as another edit of the song than the one its sources agree on';
  const agreed = primaryVersions(versions);
  return agreed.reduce((n, v) => n + v.count, 0) >= 2 || agreed.some((v) => v.source === 'youtube' && /official/.test(v.kind)) ? null : 'somebody else’s upload, and the song’s sources don’t agree on how long it is';
}

const clock = (s: number) => `${Math.floor(Math.round(s) / 60)}:${String(Math.round(s) % 60).padStart(2, '0')}`;
const GIVEN = 'that recording ';

/**
 * Why a recording a visitor gave can't stand for the song, or null when it may. What they give becomes this song's page
 * for everybody, so its own name may not say that it is a cover, a live take or another mix (unless that is what was asked
 * for), a link's has to name the song, and its length may not be far from every length the song is known at. Pure. (Another song of the
 * same length under the right name isn't noticed here: its page says that nobody checked, when none of the song's words are in it. server/cloud/publish.ts.)
 */
export function notAsGiven(given: { title: string; seconds: number }, versions: KnownVersion[], song: { artist: string; title: string }): string | null {
  // (Played in a room: it begins late or ends early, and has no name of its own. Its words tell whether it is the song: server/cloud/publish.ts.)
  if (given.title === IN_A_ROOM) return null;
  const said = titleRejection(given.title, song.artist, song.title);
  // ("A x B" is two artists here, and a vinyl rip is the song.)
  const other = said && !/^mashup: "x"|vinyl/.test(said) ? /"(.+)"$/.exec(said)?.[1] : OTHER_TAKE.test(`${song.artist} ${song.title}`) ? null : OTHER_TAKE.exec(given.title)?.[0].toLowerCase();
  if (other) return `${GIVEN}says “${other}” in its name · give the song as released, or ask for it under that name`;
  // (A file's name isn't kept. A name in another script than the song's can't be read here.)
  if (given.title !== A_FILE && anotherSong(given, { primary: true }, song.title)) return `${GIVEN}doesn’t name the song · give a link that does, or a file`;
  const off = Math.min(...versions.map((v) => Math.abs(given.seconds / v.durationSec - 1)));
  if (!versions.length || off <= THRESHOLDS.recording.unlistedCutMax) return null;
  // (The length to tell is the one most of its sources give, not whatever edit happens to be nearest.)
  const near = primaryVersions(versions).reduce((a, b) => (Math.abs(given.seconds - b.durationSec) < Math.abs(given.seconds - a.durationSec) ? b : a));
  return `${GIVEN}lasts ${clock(given.seconds)}, and the song ${clock(near.durationSec)} · give the song as released`;
}

/** Why no recording was taken, for the visitor who asked, and what they can do. Pure. */
export function noRecordingWords(none: RecordingNone | undefined, given: boolean): string {
  if (given && none?.message.startsWith(GIVEN)) return none.message;
  const refused = none?.sources?.youtube === 'refused' || (none?.candidatesConsidered ?? []).some((c) => /YouTube is refusing/.test(c.decision ?? ''));
  if (given) return refused ? 'YouTube doesn’t let this server fetch that video · add a SoundCloud link or an audio file' : 'that recording couldn’t be used · add another link or an audio file';
  if (refused) return 'YouTube doesn’t let this server fetch it, and nothing on SoundCloud is surely this song · add a SoundCloud link or an audio file';
  if (/^The search for a recording failed/.test(none?.message ?? '')) return 'the search for a recording didn’t get through · ask again later, or add a link or an audio file';
  if (!none?.candidatesConsidered.length) return 'no recording of it was found · check the names, or add a link or an audio file';
  return 'no recording that is surely this song was found · add a link to one or an audio file';
}

/* ---------------- the words ---------------- */

type Say = (line: string) => void;
export interface Sung {
  id: string;
  artist: string;
  title: string;
  seconds: number;
}

/**
 * A song's words on its recording. Line by line, by what is heard in its voice part, which also holds where they jump or
 * some aren't sung; where that can't be done, all moved alike, if the voice comes in at them so. Null: in bars, then.
 */
export async function wordsOn(song: Sung, voice: string, say: Say): Promise<Ear['words']> {
  const { artist, title, seconds } = song;
  try {
    const { words, told } = await placeSong(song, voice);
    say(`words, line by line: ${told}`);
    if (words) return words;
  } catch (e) {
    say(`words, line by line: not placed (${(e as Error).message.slice(0, 200)})`);
  }
  const found = await lrclibLyrics(artist, title, seconds);
  if (!found || found.lines.length < 2) return say('words: none found'), null;
  // (Lines of a longer cut that lie past the end say nothing, and the page leaves them out.)
  const starts = measurable(found.lines, seconds);
  if (starts.length < Math.min(LINES_ENOUGH, found.lines.length)) return say('words: too few lines before the recording ends'), null;
  const m = JSON.parse(await runPython('audio', ['scripts/words_shift.py'], JSON.stringify({ vocals: voice, starts }), 120_000)) as VoiceShift;
  const shift = wordsGo(m);
  const told = `${found.lines.length} lines, the voice rises ${m.lift} dB at them when moved by ${m.shift} s (elsewhere ${m.next} at most; the halves say ${m.halves.join(' and ')})`;
  say(`words: ${shift === null ? 'not sure they go with this recording, so bars' : 'go with it'} · ${told}`);
  return shift === null ? null : { lines: found.lines.length, first: found.lines[0].start, shift, ...(found.id ? { id: found.id } : {}) };
}

/* ---------------- hearing ---------------- */

/** How long the listener may take: two hours is far over what the longest song needs on a slow machine. */
const LISTEN_MS = 2 * 3600_000;

/**
 * How sure of a song, all through, its listener has to be: under HARDLY it gets no page, under SURELY its page says that many chords
 * may be wrong. Chord by chord its sureness says little, but of a whole song it does: of 268 songs and takes with known chords the 189
 * from 0.8 up have 12% of their time in chords that would sound wrong, the 77 from 0.6 to 0.8 have 25%, wherever between, and the two under it 43%
 * (docs/song-pipeline.md, "A song by ear alone").
 */
const SURELY = 0.8;
const HARDLY = 0.6;
/** How sure the listener is of a song: of each chord, for as long as it sounds. Pure. */
export function howSure(ear: Pick<Ear, 'chords'>): number {
  const told = ear.chords.filter((c) => c.chord !== 'N');
  const long = told.reduce((n, c) => n + c.end - c.t, 0);
  return long ? told.reduce((n, c) => n + (c.end - c.t) * c.sure, 0) / long : 0;
}
const UNSURE = 'its chords can’t be told surely enough from that recording, so there is no page of them';

/** The listener on one recording: its own JSON. `parts`: the folder with its separated parts. */
export async function listen(audio: string, parts: string, say: Say = () => {}): Promise<Record<string, unknown>> {
  if (!canHear()) throw new Error('what hears chords isn’t on this machine (FRETBOARD_EAR_MODELS, scripts/ear/models.py)');
  const dir = join(CACHE, 'tmp');
  mkdirSync(dir, { recursive: true });
  const out = join(dir, `heard-${randomBytes(6).toString('hex')}.json`);
  try {
    const used = await runPython('ear', ['scripts/ear/listen.py', out, '--audio', audio, '--parts', parts, '--models', earModels()], undefined, LISTEN_MS);
    say(`heard: ${used.trim().split('\n').pop()}`);
    return JSON.parse(readFileSync(out, 'utf8')) as Record<string, unknown>;
  } finally {
    rmSync(out, { force: true });
  }
}

/**
 * The song whose recording and parts are in this cache, heard: kept in `earFile`, and returned. Chords it has to find;
 * words that can't be found or placed are none, and the chords stand in bars then.
 */
export async function hearSong(song: Omit<Sung, 'seconds'>, log: Say, onStage: BuildOptions['onStage'] = () => {}): Promise<Ear> {
  const { id } = song;
  const { file } = audioFile(id);
  const voice = stem6File(id, 'vocals');
  if (!existsSync(voice)) throw new Error('the recording couldn’t be split into its parts, and its chords are heard in those');
  const say = (stage: 'chords' | 'tab' | 'words') => (line: string) => (log(line), onStage(stage, line));
  say('chords')('hearing the chords…');
  const band = await ensureHarmonic(id);
  // (Which parts of a song are alike is told well enough to break its lines, not to name them.)
  const heard = { ...(await listen(file, dirname(band), say('chords'))), unnamed: true };
  const audio = `audio/${id}.${(await fileSha256(file)).slice(0, 16)}.m4a`;
  let ear: Ear;
  try {
    ear = earFrom(heard, audio, NEW_LISTENER);
  } catch (e) {
    log((e as Error).message);
    throw new Error('no chords could be heard in that recording clearly enough to show');
  }
  const sure = howSure(ear);
  log(`sure of it: ${sure.toFixed(2)}`);
  if (sure < HARDLY) throw new Error(UNSURE);
  if (sure < SURELY) ear.unsure = true;
  say('tab')('making the tab…');
  const tab = await tabOf(ear, { guitar: stem6File(id, 'guitar'), band }, say('tab'));
  say('words')('placing the words…');
  const words = await wordsOn({ ...song, seconds: ear.seconds }, voice, say('words')).catch((e) => (log(`words: none (${(e as Error).message.slice(0, 200)})`), null));
  ear = readEar({ ...ear, words, ...(tab ? { tab } : {}) });
  const to = earFile(id);
  mkdirSync(dirname(to), { recursive: true });
  writeFileSync(`${to}.part`, JSON.stringify(ear));
  renameSync(`${to}.part`, to);
  return ear;
}

/** What the request page says of a song that was heard, in its own three lines. Pure. */
export function earLines(ear: Ear): Record<'chords' | 'tab' | 'words', { state: 'done' | 'skipped'; line: string }> {
  const told = ear.chords.filter((c) => parseChord(c.chord) && c.sure >= EAR_SURE);
  const names = new Set(told.map((c) => c.chord)).size;
  const sung = ear.words?.at?.length ?? ear.words?.lines;
  return {
    chords: { state: 'done', line: [`${names} chord${names === 1 ? '' : 's'}`, ear.key ? `key ${ear.key}` : '', ear.capo?.fret ? `capo ${ear.capo.fret}` : ''].filter(Boolean).join(' · ') },
    tab: tabLine(ear),
    words: sung ? { state: 'done', line: `${sung} lines` } : { state: 'skipped', line: 'none that go with it · the chords stand in bars' },
  };
}
