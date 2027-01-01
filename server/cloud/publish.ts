/**
 * Putting a catalog song online: exactly what the local API answers for it, computed here and
 * uploaded (docs/deploy.md). The Worker serves these answers as they are and never re-derives them.
 *
 *   entry  = entryOf(recipe, report)              (GET /api/songs, one song)
 *   detail = detailOf(recipe, report)             (GET /api/songs/:id, without job / checks)
 *   plays  = play() for chords, tab and tab:<n>, and tab@<tab>[:<n>] for each other tab   (GET /api/songs/:id/play?view=…[&part=n][&tab=…])
 *   ear    = the chords by ear of a song that has neither sheet nor tab, with its recording (src/lib/ear.ts)
 *
 * A play that says `preparing` means the song's cache has to be filled first: that build job runs
 * through the local supervisor (server/songs/routes.ts starts it in this process), and the play is
 * computed again when it ends. A play with `preparing` is never uploaded.
 *
 * Media go up under content-hashed keys (immutable on the CDN), skipped when the cloud already has
 * the same key.
 */
import { existsSync, mkdirSync, statSync, writeFileSync } from 'node:fs';
import { join, relative, resolve } from 'node:path';
import { audioFile, CACHE, fileSha256, startStems, stemStatus, trackInfo, type TrackInfo } from '../audio';
import { tabKey } from '../pipeline/recipe';
import { SONGS } from '../pipeline/song';
import { detailOf, entryOf, readSong, usable, type Song } from '../songs/catalog';
import { IN_A_ROOM, LOCAL_ROOTS } from '../songs/common';
import type { Ear } from '../../src/lib/ear';
import type { Track } from '../../src/lib/track';
import { jobsDir, JobStore, pump, spawnWorker, type Job } from '../songs/jobs';
import { pinnedTrackReady, gatedChords, gatedTab, partOnGrid } from '../songs/pinned';
import { promoting } from '../songs/promote';
import { jobView, play, prepareWith, type Play, type PlayDeps } from '../songs/routes';
import { earHere } from '../songs/ear';
import type { CloudState, JobClaim, RunnerClient, SongPut, TrackPut } from './client';
import { newer } from './restore';

export type Log = (line: string) => void;

/* ---------------- pure parts ---------------- */

export interface PlayKey {
  key: string;
  view: 'chords' | 'tab';
  part: number | undefined;
  /** One of the song's other tabs (tabKey): stored as `tab@<tab>` / `tab@<tab>:<n>`. */
  tab?: string;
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
  // Each other tab the song keeps: its own play, and one per part it lists.
  for (const a of recipe.alsoTabs ?? []) {
    const k = tabKey(a);
    out.push({ key: `tab@${k}`, view: 'tab', part: undefined, tab: k });
    for (const n of [...new Set(a.parts ? a.parts.map((p) => p.index) : [a.partIndex])].sort((x, y) => x - y)) out.push({ key: `tab@${k}:${n}`, view: 'tab', part: n, tab: k });
  }
  return out;
}

/** `audio/<track>.<first 16 hex of sha256>.m4a`, `multi/<track>.<…>.webm`. */
export function mediaKey(kind: 'audio' | 'multi', track: string, sha256: string): string {
  if (!/^[0-9a-f]{16,}$/.test(sha256)) throw new Error(`not a sha256: ${sha256}`);
  return `${kind}/${track}.${sha256.slice(0, 16)}.${kind === 'audio' ? 'm4a' : 'webm'}`;
}

/** An absolute local path inside a string (not a URL's path: nothing word-like right before the slash). */
const LOCAL_PATH = new RegExp(`(?<![\\w.:/-])/(?:${LOCAL_ROOTS})/[^\\s"'\`)\\]]*`, 'g');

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

/**
 * The mixer's 6-stem file for a track, split here if it isn't yet (Demucs: minutes). Ok, or why not.
 */
export async function ensureMixer(track: string, onProgress: (p: number) => void = () => {}, everyMs = 1000): Promise<{ ok: true } | { ok: false; error: string }> {
  if (!trackInfo(track)) return { ok: false, error: 'the recording isn’t on this machine' };
  let st = stemStatus(track);
  if (st.state === 'ready') return { ok: true };
  try {
    st = startStems(track);
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : String(e) };
  }
  for (;;) {
    if (st.state === 'ready') return { ok: true };
    if (st.state === 'error') return { ok: false, error: stripLocalPaths(st.error ?? 'splitting failed').value };
    onProgress(st.progress);
    await sleep(everyMs);
    st = stemStatus(track);
  }
}

export interface Media {
  key: string;
  file: string;
  bytes: number;
  contentType: string;
}

/** The track's m4a, and its multi webm when the mixer's split is ready. */
export async function mediaOf(track: string): Promise<{ audio: Media | null; multi: Media | null }> {
  const a = audioFile(track);
  const m = audioFile(track, 'multi');
  const one = async (kind: 'audio' | 'multi', f: { file: string; type: string }): Promise<Media | null> =>
    existsSync(f.file) ? { key: mediaKey(kind, track, await fileSha256(f.file)), file: f.file, bytes: statSync(f.file).size, contentType: f.type } : null;
  return { audio: await one('audio', a), multi: stemStatus(track).state === 'ready' ? await one('multi', m) : null };
}

/* ---------------- what a song is online ---------------- */

/**
 * A song made by ear from a visitor's own file, or from what they played to the page's microphone: its sound doesn't go
 * online, only what was heard in it. The track says so, and which file it was, so that the visitor's browser
 * knows its own copy. Null for any other song: its recording is online beside it.
 */
export function soundOf(song: Pick<Song, 'recipe'>, ear: Ear | null): NonNullable<Track['notKept']> | null {
  const r = song.recipe.recording;
  return ear && r?.requesterFile ? { of: r.requesterFile.sha256, ...(r.title === IN_A_ROOM ? { take: true as const } : {}) } : null;
}

/** Whose word it is that a recording is the song: a visitor's, who gave a file, a take or a link that isn't the artist's own upload; or what the search went by. */
export function givenBy(song: Pick<Song, 'recipe'>): 'visitor' | 'search' {
  const r = song.recipe.recording;
  return r?.requesterFile || (r?.provenance === 'requester' && r.youtube?.channelProvenance !== 'artist') ? 'visitor' : 'search';
}

export interface Computed {
  song: Omit<SongPut, 'track'>;
  track: TrackPut | null;
  media: Media[];
  /** Said in the log and the report: what isn't as it could be. */
  notes: string[];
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
      const p = await play(song, k.view, k.part, deps, k.tab);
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

/**
 * Everything the cloud gets for a song: plays (no `preparing`), the mixer's split made first
 * (a failed split: published without one, said so), the track and its media keys.
 */
export async function computeSong(id: string, log: Log, deps: PlayDeps = playDeps): Promise<Computed> {
  const notes: string[] = [];
  let { song, plays } = await computePlays(id, log, deps);
  // (A song that has a sheet or a tab gets its chords by ear by a command of their own: ./ear.ts.)
  const ear = Object.keys(plays).length || !(await pinnedTrackReady(song.recipe)) ? null : earHere(song.recipe);
  if (!Object.keys(plays).length && !ear) throw new Error('there is nothing of this song to show: no sheet, no tab, and no chords heard in its recording');
  const notKept = soundOf(song, ear);
  const trackId = ear ? id : (Object.values(plays).find((p) => p.track)?.track?.id ?? null);
  if (trackId && !notKept) {
    if (stemStatus(trackId).state !== 'ready') {
      log(`  ${id}: splitting the recording for the mixer (Demucs, a minute or a few)`);
      let shown = -1;
      const r = await ensureMixer(trackId, (p) => {
        const pct = Math.floor(p * 10) * 10;
        if (pct !== shown) log(`  ${id}: split ${pct}%`);
        shown = pct;
      });
      if (!r.ok) notes.push(`the mixer’s split failed (${r.error}); published without it`);
      // The plays carry the track's stemsReady: computed again now that it may have changed.
      ({ song, plays } = await computePlays(id, log, deps));
    }
  } else if (song.recipe.recording && !notKept) {
    notes.push('its recording isn’t the one the recipe pins (nothing follows); published without audio');
  }
  // A view the report says follows, but whose play here doesn't: worth saying (an unsynced verdict is the report's own).
  const verdicts = detailOf(song.recipe, song.report).verdicts;
  for (const [k, p] of Object.entries(plays)) if (p.follow === 'none' && usable(verdicts[k.startsWith('tab') ? 'tab' : 'chords'])) notes.push(`${k} doesn’t follow here: ${p.why ?? 'no reason given'}`);

  let track: TrackPut | null = null;
  const media: Media[] = [];
  if (trackId) {
    const info: TrackInfo | null = trackInfo(trackId);
    const m = notKept ? { audio: null, multi: null } : await mediaOf(trackId);
    const multi = m.multi && uploadable(m.multi) ? m.multi : null;
    if (m.multi && !multi) notes.push(`the mixer’s split is ${Math.round(m.multi.bytes / 1024 / 1024)} MB, more than the cloud takes; published without it`);
    if (m.audio) media.push(m.audio);
    if (multi) media.push(multi);
    // (The key names what was heard; nothing is there.)
    track = notKept ? { info: { ...info, notKept }, audioKey: ear!.audio, multiKey: null } : { info, audioKey: m.audio?.key ?? null, multiKey: multi?.key ?? null };
    if (notKept) notes.push('its sound is the visitor’s own: not put online');
  }
  // Nothing tells that what a visitor gave is the song when none of its words were found in it: then it isn't shown in the lists (src/components/useSongs.ts).
  const unproved = ear && !ear.words && givenBy(song) === 'visitor' ? { unproved: true } : {};
  const out: Computed['song'] = { entry: { ...entryOf(song.recipe, song.report), ...unproved }, detail: detailOf(song.recipe, song.report), trackId, plays, ...(ear ? { ear } : {}), recipe: song.report ? song.recipe : null, report: song.report };
  const s = stripLocalPaths(out);
  const t = stripLocalPaths(track);
  if (s.stripped + t.stripped) notes.push(`${s.stripped + t.stripped} local path(s) taken out`);
  const text = JSON.stringify([s.value, t.value]);
  if (/\/Users\/|\/private\/var\//.test(text)) throw new Error(`${id}: a local path is still in what would be uploaded`);
  return { song: s.value, track: t.value, media, notes };
}

/** What one upload may weigh (worker/runner.ts MEDIA_MAX: Cloudflare's own limit). */
export const uploadable = (m: { bytes: number }) => m.bytes <= 100 * 1024 * 1024;
/** A split of a recording longer than this weighs more than that (0.11 MB a second): known before it is made. */
export const MIXER_MAX_SEC = 14.5 * 60;

/* ---------------- publishing ---------------- */

export interface PublishOptions {
  log: Log;
  /** Write what would be uploaded to <dry>/<songId>/ instead of calling the API. */
  dry?: string;
  client?: RunnerClient;
  /** The claimed job this is for: nothing is stored once another runner has it. */
  claim?: JobClaim;
  /** Asked before every upload; throws when there is no point in it any more. */
  check?: () => void;
  /** Put it online even over a song that was built later. */
  force?: boolean;
  /** The cloud's state, if already read (publish --all reads it once); without it only this song's track is asked for. */
  state?: CloudState;
}

export interface Published {
  id: string;
  plays: string[];
  stems: boolean;
  media: { key: string; bytes: number; uploaded: boolean }[];
  notes: string[];
  /** Nothing was sent, and why: the song online was built later than the one here. */
  skipped?: string;
}

export async function publish(id: string, o: PublishOptions): Promise<Published> {
  const { log } = o;
  const check = o.check ?? (() => {});
  log(`publish ${id}`);
  const here = readSong(SONGS, id);
  if (here && o.client && !o.dry && !o.force) {
    // Another machine may have made it anew since: this one's older copy would take its place, and its recording's.
    const online = await o.client.song(id);
    if (newer(here, online) !== 'here') {
      const skipped = `the one online was built later (${online!.builtAt}) · left as it is (--force puts this one there)`;
      log(`  ${id}: ${skipped}`);
      return { id, plays: [], stems: false, media: [], notes: [], skipped };
    }
  }
  const c = await computeSong(id, log);
  for (const n of c.notes) log(`  ${id}: ${n}`);
  const have = new Set((o.state?.tracks ?? []).flatMap((t) => [t.audioKey, t.multiKey]).filter(Boolean) as string[]);
  const media: Published['media'] = [];
  if (o.dry) {
    const dir = join(o.dry, id);
    mkdirSync(dir, { recursive: true });
    writeFileSync(join(dir, 'song.json'), JSON.stringify(c.song, null, 1));
    writeFileSync(join(dir, 'track.json'), JSON.stringify(c.track, null, 1));
    writeFileSync(join(dir, 'media.json'), JSON.stringify(c.media.map((m) => ({ key: m.key, file: relative(resolve('.'), m.file), bytes: m.bytes, contentType: m.contentType })), null, 1));
    for (const m of c.media) media.push({ key: m.key, bytes: m.bytes, uploaded: false });
    log(`  ${id}: written to ${relative(resolve('.'), dir)}`);
  } else {
    if (!o.client) throw new Error('publish needs the runner API (or --dry)');
    const online = o.state ? o.state.tracks.find((t) => t.id === c.song.trackId) : c.song.trackId ? await o.client.track(c.song.trackId) : null;
    for (const k of [online?.audioKey, online?.multiKey]) if (k) have.add(k);
    if (online?.multiKey && c.track && !c.track.multiKey && c.track.audioKey === online.audioKey) {
      log(`  ${online.multiKey}: the split online is of this very recording, and stays`);
      c.track.multiKey = online.multiKey;
    }
    for (const m of c.media) {
      if (have.has(m.key)) {
        log(`  ${m.key}: already there`);
        media.push({ key: m.key, bytes: m.bytes, uploaded: false });
        continue;
      }
      check();
      log(`  ${m.key}: uploading ${(m.bytes / 1024 / 1024).toFixed(1)} MB`);
      await o.client.putMedia(m.key, m.file, m.contentType);
      media.push({ key: m.key, bytes: m.bytes, uploaded: true });
    }
    check();
    await o.client.putSong(id, { ...c.song, track: c.track }, o.force ? undefined : o.claim ? { claim: o.claim } : { unlessBuiltAfter: here?.report?.builtAt ?? '' });
    log(`  ${id}: online (${[...Object.keys(c.song.plays), ...(c.song.ear ? ['ear'] : [])].join(', ')})`);
  }
  return { id, plays: Object.keys(c.song.plays), stems: !!c.track?.multiKey, media, notes: c.notes };
}
