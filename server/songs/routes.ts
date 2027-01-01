/**
 * /api/songs: the catalog, one song's detail, what a page plays and follows, song requests and
 * their jobs, and audio uploads. Mounted by server/ug.ts's middleware.
 */
import type { IncomingMessage, ServerResponse } from 'node:http';
import { CACHE, trackIdFor, type TrackInfo } from '../audio';
import { SONGS } from '../pipeline/song';
import { detailOf, entryOf, isStaleUpgradeDiff, readCatalog, readSong, usable, verdictsOf, withTab, type Song, type SyncVerdict } from './catalog';
import { UPLOADS } from './common';
import { jobsDir, JobStore, latestBySong, newJob, pendingFor, position, pump, QUEUE_CAP, spawnWorker, supervises, sweepOld, sweepScratch, waiting, type Job } from './jobs';
import { join } from 'node:path';
import { earHere } from './ear';
import { promoting } from './promote';
import { removeSong } from './remove';
import { gatedChords, gatedTab, partOnGrid, pinnedTrackReady } from './pinned';
import type { NoteSync } from '../../src/lib/track';
import { receiveUpload, UploadError } from './upload';
import { asksForChange, requestKey, shutSite, siteTrouble, validateRequest } from './validate';
import { PIPELINE, tabKey } from '../pipeline/recipe';
import { Refused } from '../sources';

const store = new JobStore(jobsDir(CACHE));

/* ---------------- the supervisor: one per server, the newest code ---------------- */

const g = globalThis as { __fretboardJobPump?: ReturnType<typeof setInterval> };
if (supervises()) {
  if (g.__fretboardJobPump) clearInterval(g.__fretboardJobPump);
  let n = 0;
  g.__fretboardJobPump = setInterval(() => {
    try {
      pump(store, spawnWorker(store));
      // Once an hour or so: old jobs, logs and uploads.
      if (n++ % 1800 === 0) {
        store.sweep();
        sweepOld(UPLOADS);
      }
      // Every minute: scratch folders a dead worker left behind.
      if (n % 30 === 0) sweepScratch(join(CACHE, 'scratch'), store.list());
    } catch (e) {
      console.error('[jobs]', e);
    }
  }, 2000);
  g.__fretboardJobPump.unref?.();
}
const kick = () => {
  if (!supervises()) return;
  try {
    pump(store, spawnWorker(store));
  } catch (e) {
    console.error('[jobs]', e);
  }
};

/* ---------------- views ---------------- */

/** A job as the page sees it (no pid, no upload token). */
export function jobView(j: Job, all: Job[]) {
  const { pid: _p, request, ...rest } = j;
  const req = request ? { chordsUrl: request.chordsUrl, tabUrl: request.tabUrl, audioUrl: request.audioUrl, audioUpload: !!request.audioUpload, refresh: request.refresh } : undefined;
  return { ...rest, request: req, position: position(j, all), song: readSong(SONGS, j.songId) ? j.songId : null };
}

/** What the list says of a song's chords by ear: that there are some, and a tab made from them. */
const earSays = (ear: ReturnType<typeof earHere>) => (ear ? { ear: true, ...(ear.tab ? { earTab: true } : {}) } : {});

function catalog() {
  const songs = readCatalog(SONGS);
  const all = store.list();
  const ids = new Set(songs.map((s) => s.recipe.canonical.id));
  const latest = latestBySong(all, 'request');
  // Requests still running, and ones that couldn't be finished for a song not in the catalog yet.
  const jobs = [...latest.values()]
    .filter((j) => j.state === 'queued' || j.state === 'running' || (j.state === 'failed' && !ids.has(j.songId)))
    .sort((a, b) => b.createdAt - a.createdAt)
    .map((j) => jobView(j, all));
  return { songs: songs.map((s) => ({ ...entryOf(s.recipe, s.report), job: pendingFor(all, s.recipe.canonical.id)?.id ?? null, ...earSays(earHere(s.recipe)) })), jobs };
}

/* ---------------- what a page plays ---------------- */

const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);
type Follow = 'synced' | 'beats-unreliable' | 'approx' | 'none';
const followOf = (v: SyncVerdict): Follow => (v === 'synced' ? 'synced' : v === 'synced-beats-unreliable' ? 'beats-unreliable' : v === 'synced-approx' ? 'approx' : 'none');

/** The committed result a build would fill the cache for: the same basis, the same outcome. */
export const basisOf = (song: Song) => `${song.report?.recipeHash ?? ''}|${song.report?.builtAt ?? ''}`;

/**
 * A build job for the song (one at a time) — unless one already ran for this very result: then
 * what it found, for as long as the result stays the same (a dead pinned link, a sheet edited
 * upstream: building again every few minutes would change nothing).
 */
export function prepareWith(song: Song, all: Job[], start: (job: Job) => Job): { job: Job } | { why: string } {
  const id = song.recipe.canonical.id;
  const pending = pendingFor(all, id);
  if (pending) return { job: pending };
  const basis = basisOf(song);
  const last = latestBySong(all.filter((j) => j.basis === basis), 'build').get(id);
  if (last?.state === 'failed' && !isStaleUpgradeDiff(last.error)) return { why: last.error ?? 'lining it up failed' };
  if (last?.state === 'done') return { why: 'the checked alignment can’t be made on this machine · build the song again' };
  if (waiting(all) >= QUEUE_CAP) return { why: 'too many songs are being lined up right now · try again in a few minutes' };
  return { job: start({ ...newJob('build', { id, artist: song.recipe.canonical.artist, title: song.recipe.canonical.title }, undefined, Date.now()), basis }) };
}

function prepare(song: Song, all: Job[]): { job: Job } | { why: string } {
  return prepareWith(song, all, (job) => {
    store.write(job);
    kick();
    return store.read(job.id) ?? job;
  });
}

export interface Play {
  track: TrackInfo | null;
  sync: unknown | null;
  follow: Follow;
  /** Plain words when it doesn't follow (or follows with a caveat). */
  why: string | null;
  /** The song's cache is being filled: follow this job, then ask again. */
  preparing?: ReturnType<typeof jobView>;
  recording: string;
  /** The recording sits a little off concert pitch (its tuning gate didn't pass). */
  offPitch?: boolean;
  /** Whose upload the recording is. */
  provenance?: import('./catalog').Provenance;
  /** Chords view: semitones the sheet is shown moved by, to match the recording. */
  displayTranspose?: number;
  /** An unverified recording: why, in words (a requester's that looks like another song says so). */
  recordingWhy?: string;
  /** Vocal-stem reconciliation against LRCLIB (intro offset, cover tempo scale, or mismatch). */
  lyricSync?: import('../pipeline/lyricsAlign').LyricSync;
}

/** What play() reads from the world; tests hand it their own. */
export interface PlayDeps {
  jobs: () => Job[];
  track: (recipe: Song['recipe']) => Promise<TrackInfo | null>;
  chords: typeof gatedChords;
  tab: typeof gatedTab;
  grid: typeof partOnGrid;
  prepare: (song: Song, all: Job[]) => { job: ReturnType<typeof jobView> } | { why: string };
  promoting: (id: string) => boolean;
}

const realDeps: PlayDeps = {
  jobs: () => store.list(),
  track: pinnedTrackReady,
  chords: gatedChords,
  tab: gatedTab,
  grid: partOnGrid,
  promoting,
  prepare: (song, all) => {
    const p = prepare(song, all);
    return 'job' in p ? { job: jobView(p.job, store.list()) } : p;
  },
};

/**
 * What a page plays and follows for a catalog song's view. It follows only the alignment the build
 * gated: the build's own request from the cache, with exactly the report's change / bar times.
 * `part`: another part of the tab, placed on the pinned part's grid (validated by the caller).
 *
 * Where its sheet or tab can't be read because the site refuses, this throws (`Refused`), and must: what
 * it answers is what gets published (server/cloud/publish.ts), and an answer that follows nothing would
 * take the place of times that were measured. `playHere` is the page's own way round it.
 */
export async function play(whole: Song, view: 'chords' | 'tab', part: number | undefined, deps: PlayDeps = realDeps, tab?: string): Promise<Play> {
  // One of the song's other tabs (its page names it): that tab, its own stage and verdict, as the tab.
  const alt = view === 'tab' && tab !== undefined && !(whole.recipe.tab && tabKey(whole.recipe.tab) === tab) ? tab : null;
  const song = alt ? withTab(whole, alt) : whole;
  if (!song) return { recording: verdictsOf(whole.recipe, whole.report).recording, track: null, sync: null, follow: 'none', why: 'this song has no such tab' };
  // Listed in the recipe but not built yet (the report predates it): built first, as an older pipeline's report is.
  const unbuilt = alt !== null && !!whole.report && !whole.report.alsoTabs?.some((a) => a.key === alt);
  const { recipe, report } = song;
  const d = detailOf(recipe, report);
  const verdict = d.verdicts[view];
  const why = d.reasons[view];
  const lyricSync = (report?.stages.recording.measurements as { lyricSync?: Play['lyricSync'] } | undefined)?.lyricSync;
  const base = {
    recording: d.verdicts.recording,
    ...(d.offPitch ? { offPitch: true } : {}),
    ...(d.provenance ? { provenance: d.provenance } : {}),
    ...(view === 'chords' && d.displayTranspose ? { displayTranspose: d.displayTranspose } : {}),
    ...(d.verdicts.recording === 'unverified' ? { recordingWhy: d.reasons.recording } : {}),
    ...(lyricSync ? { lyricSync } : {}),
  };
  if (!recipe.recording) return { ...base, track: null, sync: null, follow: 'none', why: d.reasons.recording };
  const all = deps.jobs();
  // A rebuild here disagreed with the committed result (and regressed): nothing follows until that's resolved.
  const lastBuild = latestBySong(all, 'build').get(recipe.canonical.id);
  const disagrees = lastBuild?.state === 'failed' && /result differs/.test(lastBuild.error ?? '') && !isStaleUpgradeDiff(lastBuild.error) ? lastBuild.error! : null;
  // Its request's result is being moved into place: nothing of it is served half-moved.
  if (deps.promoting(recipe.canonical.id)) {
    const p = pendingFor(all, recipe.canonical.id);
    return { ...base, track: null, sync: null, follow: 'none', why: p ? null : 'being updated · a moment', ...(p ? { preparing: jobView(p, all) } : {}) };
  }
  const track = await deps.track(recipe);
  const ask = (): Play => {
    // A build reads the sheet and the tabs again: where one can't be read there is nothing to wait for.
    const shut = shutSite(whole.recipe);
    if (shut) throw new Refused(shut);
    const p = deps.prepare(whole, all);
    return 'job' in p ? { ...base, track, sync: null, follow: 'none', why: null, preparing: p.job } : { ...base, track, sync: null, follow: 'none', why: p.why };
  };
  // Another part of the tab: placed on the pinned part's grid, following as the tab does.
  const other = view === 'tab' && part !== undefined && recipe.tab && part !== recipe.tab.partIndex ? part : null;
  if (unbuilt) return ask();
  if (!report || !usable(verdict)) return track ? { ...base, track, sync: null, follow: 'none', why } : ask();
  // Checks made by another version of the pipeline may not hold under this one's rules: rebuilt
  // under this one first (a build job; it writes the result only if no verdict is worse).
  if (report.pipeline !== PIPELINE) return ask();
  if (disagrees) return { ...base, track, sync: null, follow: 'none', why: disagrees };
  if (!track) return ask();
  const g = view === 'chords' ? await deps.chords(recipe) : await deps.tab(recipe);
  if (!g.ok) return ask();
  let sync: unknown = g.sync;
  if (other !== null) {
    const placed = await deps.grid(recipe, g.sync as NoteSync, other);
    if (!placed.ok) return { ...base, track, sync: null, follow: 'none', why: placed.why };
    sync = placed.sync;
  }
  // Exactly what the gates judged: the same change / bar times the report holds (a grid-placed part
  // shares the tab's bars), or the ones a rebuild here of this very result judged with the same
  // verdicts (an empty cache splits the stems again, and a bar can land a frame off).
  const m = report.stages[view].measurements;
  const key = view === 'chords' ? 'changeTimes' : 'barTimes';
  const times = view === 'chords' ? (sync as { changes: unknown }).changes : (sync as { bars: unknown }).bars;
  const builtHere = lastBuild?.state === 'done' && lastBuild.basis === basisOf(whole);
  const rebuilt = builtHere ? (alt ? (view === 'tab' ? lastBuild!.gated?.tabs?.[alt] : undefined) : lastBuild!.gated?.[key]) : undefined;
  const ok = same(times, m[key]) || (rebuilt !== undefined && same(times, rebuilt));
  // Not yet rebuilt here for this result: the build judges this cache's alignment (and records its times).
  if (!ok && !builtHere) return ask();
  if (!ok) return { ...base, track, sync: null, follow: 'none', why: 'the alignment here isn’t the one that was checked · build the song again' };
  return { ...base, track, sync, follow: followOf(verdict), why: verdict === 'synced' ? null : why };
}

/** play() for a page on this server: a song whose sheet or tab can't be read plays its recording, and nothing follows. */
export async function playHere(song: Song, view: 'chords' | 'tab', part: number | undefined, deps: PlayDeps = realDeps, tab?: string): Promise<Play> {
  try {
    return await play(song, view, part, deps, tab);
  } catch (e) {
    if (!(e instanceof Refused)) throw e;
    return { recording: verdictsOf(song.recipe, song.report).recording, track: song.recipe.recording ? await deps.track(song.recipe) : null, sync: null, follow: 'none', why: e.message };
  }
}

/* ---------------- the routes ---------------- */

type Send = (res: ServerResponse, status: number, body: unknown) => void;

export const MAX_JSON = 20_000;

/** A JSON body as text (bytes joined before decoding: a name split across chunks stays whole); 413 past `max`, the rest drained. */
function body(req: IncomingMessage, max = MAX_JSON): Promise<string> {
  return new Promise((ok, fail) => {
    const chunks: Buffer[] = [];
    let n = 0;
    let over = false;
    req.on('data', (d: Buffer) => {
      if (over) return;
      n += d.length;
      if (n > max) {
        over = true;
        chunks.length = 0;
        return fail(new UploadError(413, 'that request is too large'));
      }
      chunks.push(d);
    });
    req.on('end', () => !over && ok(Buffer.concat(chunks).toString('utf8')));
    req.on('error', fail);
  });
}

/**
 * A state-changing request may come only from this app: when the browser says where it comes from
 * (Origin), that must be this server; and a body must be of the type the route takes. Null: fine.
 */
export function refuse(req: IncomingMessage, type: 'json' | 'audio' | null): { status: number; error: string } | null {
  const origin = req.headers.origin;
  if (origin) {
    let o: URL | null = null;
    try {
      o = new URL(origin);
    } catch {
      o = null;
    }
    if (!o || o.host !== req.headers.host) return { status: 403, error: 'requests come from this app only' };
  }
  const ct = String(req.headers['content-type'] ?? '').toLowerCase();
  if (type === 'json' && !/^application\/json\b/.test(ct)) return { status: 403, error: 'send JSON (Content-Type: application/json)' };
  if (type === 'audio' && !/^audio\//.test(ct)) return { status: 403, error: 'send the audio file itself (Content-Type: audio/…)' };
  return null;
}

/** Handles /api/songs…; false when the path isn't one of these. */
export async function songsApi(req: IncomingMessage, res: ServerResponse, u: URL, send: Send): Promise<boolean> {
  const p = u.pathname;
  if (p !== '/api/songs' && !p.startsWith('/api/songs/')) return false;
  try {
    if (p === '/api/songs' && req.method === 'GET') return send(res, 200, catalog()), true;

    if (p === '/api/songs/uploads' && req.method === 'POST') {
      const no = refuse(req, 'audio');
      if (no) return req.resume(), send(res, no.status, { error: no.error }), true;
      const name = u.searchParams.get('name') ?? undefined;
      return send(res, 200, await receiveUpload(req, name)), true;
    }

    if (p === '/api/songs' && req.method === 'POST') {
      const no = refuse(req, 'json');
      if (no) return req.resume(), send(res, no.status, { error: no.error }), true;
      let parsed: unknown;
      try {
        parsed = JSON.parse(await body(req));
      } catch (e) {
        if (e instanceof UploadError) return req.resume(), send(res, e.status, { error: e.message }), true;
        return send(res, 400, { error: 'expected a JSON body', field: 'body', errors: [{ field: 'body', error: 'expected a JSON body' }] }), true;
      }
      const v = validateRequest(parsed);
      if (!v.ok) return send(res, 400, { error: v.error, field: v.field, errors: v.errors }), true;
      const r = v.value;
      const id = trackIdFor(r.artist, r.title);
      const existing = readSong(SONGS, id);
      const all = store.list();
      if (existing && !asksForChange(r)) return send(res, 200, { song: id, existing: true }), true;
      const trouble = siteTrouble(r, existing ? existing.recipe : null);
      if (trouble) return send(res, 400, { error: trouble.error, field: trouble.field, errors: [{ field: trouble.field, error: trouble.error }] }), true;
      const { artist, title, ...request } = r;
      const pending = pendingFor(all, id, 'request');
      // The same request again joins it; a different one waits until it ends (its links are never dropped silently).
      if (pending) {
        if (pending.request && requestKey(pending.request) === requestKey(request)) return send(res, 202, { job: jobView(pending, all), joined: true }), true;
        return send(res, 409, { error: 'a request for this song is already running · try again when it ends', job: pending.id }), true;
      }
      if (waiting(all) >= QUEUE_CAP) return send(res, 429, { error: `${QUEUE_CAP} songs are already waiting · try again in a few minutes` }), true;
      // An existing song keeps the names its recipe was made with (the same id either way).
      const names = existing ? { artist: existing.recipe.requested.artist, title: existing.recipe.requested.title } : { artist, title };
      const job = newJob('request', { id, ...names }, request, Date.now());
      store.write(job);
      kick();
      return send(res, 202, { job: jobView(store.read(job.id) ?? job, store.list()) }), true;
    }

    const jm = /^\/api\/songs\/jobs\/([^/]+)$/.exec(p);
    if (jm && req.method === 'DELETE') {
      const no = refuse(req, null);
      if (no) return send(res, no.status, { error: no.error }), true;
      const j = store.read(jm[1]);
      if (!j) return send(res, 404, { error: 'no such request' }), true;
      if (!store.remove(jm[1])) return send(res, 409, { error: 'only a finished request can be dismissed' }), true;
      return send(res, 200, { ok: true }), true;
    }
    if (jm && req.method === 'GET') {
      const j = store.read(jm[1]);
      if (!j) return send(res, 404, { error: 'no such request (requests are kept 14 days)' }), true;
      return send(res, 200, jobView(j, store.list())), true;
    }

    const sm = /^\/api\/songs\/([a-z0-9-]{1,100})(\/play)?$/.exec(p);
    if (sm && !sm[2] && req.method === 'DELETE') {
      const no = refuse(req, null);
      if (no) return send(res, no.status, { error: no.error }), true;
      if (!readSong(SONGS, sm[1])) return send(res, 404, { error: 'that song isn’t in your songs' }), true;
      // Nothing may be working on it: a request, a build, or its result being moved into place.
      if (pendingFor(store.list(), sm[1]) || promoting(sm[1])) return send(res, 409, { error: 'it’s being worked on · remove it when that ends' }), true;
      removeSong(sm[1]);
      return send(res, 200, { ok: true }), true;
    }
    if (sm && req.method === 'GET') {
      const song = readSong(SONGS, sm[1]);
      if (!song) return send(res, 404, { error: 'that song isn’t in the catalog' }), true;
      if (!sm[2]) {
        const all = store.list();
        return send(res, 200, { ...detailOf(song.recipe, song.report), job: pendingFor(all, sm[1])?.id ?? null, checks: checksOf(all, sm[1]) }), true;
      }
      const view = u.searchParams.get('view');
      if (view === 'ear') {
        // The song's chords by ear (and the tab made from them) with their recording, whatever other views it has.
        const ear = earHere(song.recipe);
        if (!ear) return send(res, 404, { error: 'this song has no chords by ear' }), true;
        const { verdicts, provenance } = detailOf(song.recipe, song.report);
        return send(res, 200, { recording: verdicts.recording, ...(provenance ? { provenance } : {}), sync: null, follow: 'none', why: null, track: await pinnedTrackReady(song.recipe), ear }), true;
      }
      if (view !== 'chords' && view !== 'tab') return send(res, 400, { error: 'view is chords or tab' }), true;
      if (view === 'chords' ? !song.recipe.chords : !song.recipe.tab) return send(res, 404, { error: `this song has no ${view === 'chords' ? 'chord sheet' : 'tab'}` }), true;
      // Which of the song's tabs the page shows (tabKey: `flat:<id>`, `songsterr:<id>`); none: its own.
      const tabQ = view === 'tab' ? u.searchParams.get('tab') || undefined : undefined;
      const shown = tabQ ? withTab(song, tabQ) : song;
      if (!shown) return send(res, 404, { error: 'this song has no such tab' }), true;
      const partQ = u.searchParams.get('part');
      const pv = partCheck(shown, view, partQ);
      if (!pv.ok) return send(res, pv.status, { error: pv.error }), true;
      const ear = view === 'chords' ? earHere(song.recipe) : null;
      return send(res, 200, { ...(await playHere(song, view, pv.part, realDeps, tabQ)), ...(ear ? { ear } : {}) }), true;
    }
    return send(res, 404, { error: 'Not found' }), true;
  } catch (e) {
    const status = e instanceof UploadError ? e.status : 502;
    return send(res, status, { error: e instanceof Error ? e.message.replace(/\/(?:Users|private|tmp|var|opt)\/\S*/g, '…') : 'Request failed' }), true;
  }
}

/**
 * Requests for this song that were measured but kept out of it (keepsOld: the song keeps what it
 * had): which links they tried and what they found, newest first, so a page doesn't offer the same
 * check again.
 */
export function checksOf(all: Job[], songId: string) {
  return all
    .filter((j) => j.songId === songId && j.kind === 'request' && j.state === 'done' && (j.notes ?? []).some((n) => /the song keeps/.test(n)))
    .sort((a, b) => (b.endedAt ?? 0) - (a.endedAt ?? 0))
    .map((j) => ({ chordsUrl: j.request?.chordsUrl ?? null, tabUrl: j.request?.tabUrl ?? null, note: (j.notes ?? []).filter((n) => /the song keeps/.test(n)).pop()!, at: j.endedAt ?? 0 }));
}

/** `part` as asked: none, or a part the recipe's tab lists (the pinned one for a tab without a list). */
export function partCheck(song: Song, view: 'chords' | 'tab', q: string | null): { ok: true; part: number | undefined } | { ok: false; status: number; error: string } {
  if (q === null || q === '') return { ok: true, part: undefined };
  if (view !== 'tab') return { ok: false, status: 400, error: 'part is for the tab' };
  if (!/^\d{1,3}$/.test(q)) return { ok: false, status: 400, error: 'part is a whole number, 0 or more' };
  const n = Number(q);
  const t = song.recipe.tab!;
  const known = t.parts ? t.parts.some((x) => x.index === n) : n === t.partIndex;
  return known ? { ok: true, part: n } : { ok: false, status: 404, error: 'this tab has no such part' };
}
