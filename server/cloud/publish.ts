/**
 * Putting a catalog song online: exactly what the local API answers for it, computed here and
 * uploaded (docs/deploy.md). The Worker serves these answers as they are and never re-derives them.
 *
 *   entry  = entryOf(recipe, report)              (GET /api/songs, one song)
 *   detail = detailOf(recipe, report)             (GET /api/songs/:id, without job / checks)
 *   plays  = play() for chords, tab and tab:<n>   (GET /api/songs/:id/play?view=…[&part=n])
 *
 * A play that says `preparing` means the song's cache has to be filled first: that build job runs
 * through the local supervisor (server/songs/routes.ts starts it in this process), and the play is
 * computed again when it ends. A play with `preparing` is never uploaded.
 *
 * No media goes up: the page plays a recording from its YouTube video, embedded, and the timing data
 * holds because it was measured on that same video's audio. A track goes up as its info alone. A
 * recording that isn't a YouTube video that can be embedded (server/embed.ts) isn't the site's: the
 * song goes up without one (it plays with the synth there) and the job's notes say why.
 */
import { mkdirSync, writeFileSync } from 'node:fs';
import { join, relative, resolve } from 'node:path';
import { CACHE, trackInfo, type TrackInfo } from '../audio';
import { checkEmbeddable, type Embed } from '../embed';
import { SONGS } from '../pipeline/song';
import { detailOf, entryOf, readSong, usable, type Song } from '../songs/catalog';
import { jobsDir, JobStore, pump, spawnWorker, type Job } from '../songs/jobs';
import { pinnedTrackReady, gatedChords, gatedTab, partOnGrid } from '../songs/pinned';
import { promoting } from '../songs/promote';
import { jobView, play, prepareWith, type Play, type PlayDeps } from '../songs/routes';
import type { CloudState, RunnerClient, SongPut, TrackPut } from './client';

export type Log = (line: string) => void;

/* ---------------- pure parts ---------------- */

export interface PlayKey {
  key: string;
  view: 'chords' | 'tab';
  part: number | undefined;
}

/**
 * Every play a page can ask for: `chords` (a chord sheet), `tab` (a tab), and `tab:<n>` for every
 * part the tab lists, the pinned one included (a tab without a list: its pinned part, as partCheck
 * accepts).
 */
export function playKeys(recipe: Song['recipe']): PlayKey[] {
  const out: PlayKey[] = [];
  if (recipe.chords) out.push({ key: 'chords', view: 'chords', part: undefined });
  const t = recipe.tab;
  if (t) {
    out.push({ key: 'tab', view: 'tab', part: undefined });
    const parts = t.parts ? t.parts.map((p) => p.index) : [t.partIndex];
    for (const n of [...new Set(parts)].sort((a, b) => a - b)) out.push({ key: `tab:${n}`, view: 'tab', part: n });
  }
  return out;
}

/** An absolute local path inside a string (not a URL's path: nothing word-like right before the slash). */
const LOCAL_PATH = /(?<![\w.:/-])\/(?:Users|private|tmp|var|opt|home|Volumes)\/[^\s"'`)\]]*/g;

/** The value with every absolute local path in its strings replaced by "…"; and how many there were. Pure. */
export function stripLocalPaths<T>(value: T): { value: T; stripped: number } {
  let stripped = 0;
  const walk = (v: unknown): unknown => {
    if (typeof v === 'string')
      return v.replace(LOCAL_PATH, () => {
        stripped++;
        return '…';
      });
    if (Array.isArray(v)) return v.map(walk);
    if (v && typeof v === 'object') return Object.fromEntries(Object.entries(v).map(([k, x]) => [k, walk(x)]));
    return v;
  };
  return { value: walk(value) as T, stripped };
}

/** A job's view as the cloud stores it: the local job without its pid and request. Pure. */
export function viewOf(job: Job, cloudId?: string): Record<string, unknown> {
  const { pid: _p, request: _r, ...rest } = job;
  return stripLocalPaths({ ...rest, ...(cloudId ? { id: cloudId } : {}) }).value;
}

/* ---------------- the local world ---------------- */

const store = new JobStore(jobsDir(CACHE));
export const localJobs = () => store;

/** One supervisor pass now (the one routes.ts runs every 2 s), so a new job starts at once. */
export function kick() {
  if (process.env.VITEST) return;
  try {
    pump(store, spawnWorker(store));
  } catch (e) {
    console.error('[jobs]', e);
  }
}

/** play()'s own dependencies (routes.ts's realDeps): a build job, when one is needed, goes into the local store. */
export const playDeps: PlayDeps = {
  jobs: () => store.list(),
  track: pinnedTrackReady,
  chords: gatedChords,
  tab: gatedTab,
  grid: partOnGrid,
  promoting,
  prepare: (song, all) => {
    const p = prepareWith(song, all, (job) => {
      store.write(job);
      kick();
      return store.read(job.id) ?? job;
    });
    return 'job' in p ? { job: jobView(p.job, store.list()) } : p;
  },
};

const sleep = (ms: number) => new Promise<void>((ok) => setTimeout(ok, ms));

/** Wait for a local job to end (the supervisor runs it); its last state. */
export async function waitForJob(id: string, log: Log, everyMs = 2000): Promise<Job | null> {
  let said = '';
  for (;;) {
    const j = store.read(id);
    if (!j) return null;
    const line = `${j.state}: ${j.text}`;
    if (line !== said) log(`  job ${id} ${line}`);
    said = line;
    if (j.state === 'done' || j.state === 'failed') return j;
    await sleep(everyMs);
  }
}

/* ---------------- what a song is online ---------------- */

export interface Computed {
  song: SongPut;
  /** The track's info, when this machine has the recording (put even when the site can't play it: that takes any old media off R2). */
  track: TrackPut | null;
  /** Said in the log and the report: what isn't as it could be. */
  notes: string[];
  /** Said to the requester too (the job's notes), in plain words: why the site has no recording. */
  siteNotes: string[];
}

/** What a play says when the site has no recording for it (the page plays the synth). */
export const offSiteWhy = (why: string) => `this recording can’t be played on the site (${why}) · it plays with the synth`;

/**
 * The song as the site gets it, given whether its recording can be embedded. Embeddable: the plays
 * as computed and the song names its track. Not: no track named, and every play without a track or
 * timing ("none" follows, with the reason), as play() answers for a song with no recording. Unknown
 * (YouTube didn't answer): an error, so nothing half-decided goes up. Pure.
 */
export function forSite(song: SongPut, info: TrackInfo | null, embed: Embed | null): { song: SongPut; track: TrackPut | null; siteNotes: string[] } {
  const track: TrackPut | null = info ? { info, audioKey: null, multiKey: null } : null;
  if (!song.trackId || !embed || embed.embeddable) return { song, track, siteNotes: [] };
  if (embed.embeddable === null) throw new Error(embed.why);
  const why = offSiteWhy(embed.why);
  const plays = Object.fromEntries(Object.entries(song.plays).map(([k, p]) => [k, { ...(p as Play), track: null, sync: null, follow: 'none', why }]));
  return { song: { ...song, trackId: null, plays }, track, siteNotes: [`no recording on the site: ${embed.why} · it plays with the synth there`] };
}

/**
 * Every play of the song, none `preparing`: a build job the answer asks for is waited for and the
 * plays computed again (at most a few rounds: a finished build for this result answers with words).
 */
export async function computePlays(id: string, log: Log, deps: PlayDeps = playDeps): Promise<{ song: Song; plays: Record<string, Play> }> {
  for (let round = 0; round < 4; round++) {
    const song = readSong(SONGS, id);
    if (!song) throw new Error(`${id} isn’t in the catalog`);
    const plays: Record<string, Play> = {};
    let waitFor: string | null = null;
    for (const k of playKeys(song.recipe)) {
      const p = await play(song, k.view, k.part, deps);
      if (p.preparing) {
        waitFor = String((p.preparing as { id: string }).id);
        break;
      }
      plays[k.key] = p;
    }
    if (!waitFor) return { song, plays };
    log(`  ${id}: its cache has to be built first (job ${waitFor}, a few minutes)`);
    const j = await waitForJob(waitFor, log);
    if (j?.state === 'failed') log(`  ${id}: that build failed: ${j.error ?? 'no reason given'}`);
  }
  throw new Error(`${id}: its plays still ask for a build after several rounds`);
}

/** Whether a recording can be the site's (server/embed.ts); tests hand in their own. */
export type EmbedCheck = (link: string) => Promise<Embed>;

/**
 * Everything the cloud gets for a song: plays (no `preparing`), and the track's info. The site gets
 * the recording only when it is a YouTube video that can be embedded (forSite).
 */
export async function computeSong(id: string, log: Log, deps: PlayDeps = playDeps, embed: EmbedCheck = (l) => checkEmbeddable(l)): Promise<Computed> {
  const notes: string[] = [];
  const { song, plays } = await computePlays(id, log, deps);
  const trackId = Object.values(plays).find((p) => p.track)?.track?.id ?? null;
  if (!trackId && song.recipe.recording) notes.push('its recording isn’t the one the recipe pins (nothing follows); published without one');
  // A view the report says follows, but whose play here doesn't: worth saying (an unsynced verdict is the report's own).
  const verdicts = detailOf(song.recipe, song.report).verdicts;
  for (const [k, p] of Object.entries(plays)) if (p.follow === 'none' && usable(verdicts[k.startsWith('tab') ? 'tab' : 'chords'])) notes.push(`${k} doesn’t follow here: ${p.why ?? 'no reason given'}`);

  const info: TrackInfo | null = trackId ? trackInfo(trackId) : null;
  const link = info?.source.url || song.recipe.recording?.url || '';
  const e = trackId ? await embed(link) : null;
  if (e && !e.embeddable) log(`  ${id}: ${e.embeddable === null ? 'can’t tell whether' : 'the site can’t play'} ${link || 'its recording'}: ${e.why}`);
  const site = forSite({ entry: entryOf(song.recipe, song.report), detail: detailOf(song.recipe, song.report), trackId, plays }, info, e);
  notes.push(...site.siteNotes);
  const s = stripLocalPaths(site.song);
  const t = stripLocalPaths(site.track);
  if (s.stripped + t.stripped) notes.push(`${s.stripped + t.stripped} local path(s) taken out`);
  const text = JSON.stringify([s.value, t.value]);
  if (/\/Users\/|\/private\/var\//.test(text)) throw new Error(`${id}: a local path is still in what would be uploaded`);
  return { song: s.value, track: t.value, notes, siteNotes: site.siteNotes };
}

/* ---------------- publishing ---------------- */

export interface PublishOptions {
  log: Log;
  /** Write what would be uploaded to <dry>/<songId>/ instead of calling the API. */
  dry?: string;
  client?: RunnerClient;
  /** The cloud's state, if already read (publish --all reads it once). */
  state?: CloudState;
  /** Whether a recording can be the site's (default: server/embed.ts, asking YouTube). */
  embed?: EmbedCheck;
}

export interface Published {
  id: string;
  plays: string[];
  /** The site plays the song's recording (its YouTube video, embedded). */
  recording: boolean;
  notes: string[];
  /** For the requester (the job's notes): why the site has no recording. */
  siteNotes: string[];
}

export async function publish(id: string, o: PublishOptions): Promise<Published> {
  const { log } = o;
  log(`publish ${id}`);
  const c = await computeSong(id, log, playDeps, o.embed);
  for (const n of c.notes) log(`  ${id}: ${n}`);
  if (o.dry) {
    const dir = join(o.dry, id);
    mkdirSync(dir, { recursive: true });
    writeFileSync(join(dir, 'song.json'), JSON.stringify(c.song, null, 1));
    writeFileSync(join(dir, 'track.json'), JSON.stringify(c.track, null, 1));
    log(`  ${id}: written to ${relative(resolve('.'), dir)}`);
  } else {
    if (!o.client) throw new Error('publish needs the runner API (or --dry)');
    const trackId = (c.track?.info as TrackInfo | undefined)?.id;
    if (c.track && trackId) {
      const state = o.state ?? (await o.client.state());
      const old = state.tracks.find((t) => t.id === trackId);
      if (old?.audioKey || old?.multiKey) log(`  ${trackId}: its old copies on R2 (${[old.audioKey, old.multiKey].filter(Boolean).join(', ')}) are taken off`);
      await o.client.putTrack(trackId, c.track);
    }
    await o.client.putSong(id, c.song);
    log(`  ${id}: online (${Object.keys(c.song.plays).join(', ')})${c.song.trackId ? '' : ', no recording on the site'}`);
  }
  return { id, plays: Object.keys(c.song.plays), recording: !!c.song.trackId, notes: c.notes, siteNotes: c.siteNotes };
}
