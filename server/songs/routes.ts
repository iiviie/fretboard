/**
 * /api/songs: the catalog, one song's detail, what a page plays and follows, song requests and
 * their jobs, and audio uploads. Mounted by server/ug.ts's middleware.
 */
import type { IncomingMessage, ServerResponse } from 'node:http';
import { CACHE, trackIdFor, type TrackInfo } from '../audio';
import { SONGS } from '../pipeline/song';
import { detailOf, entryOf, readCatalog, readSong, usable, type Song, type SyncVerdict } from './catalog';
import { UPLOADS } from './common';
import { jobsDir, JobStore, latestBySong, newJob, pendingFor, position, pump, QUEUE_CAP, spawnWorker, sweepOld, waiting, type Job } from './jobs';
import { gatedChords, gatedTab, pinnedTrackReady } from './pinned';
import { receiveUpload, UploadError } from './upload';
import { asksForChange, validateRequest } from './validate';

const store = new JobStore(jobsDir(CACHE));

/* ---------------- the supervisor: one per server, the newest code ---------------- */

const g = globalThis as { __fretboardJobPump?: ReturnType<typeof setInterval> };
if (!process.env.VITEST) {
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
    } catch (e) {
      console.error('[jobs]', e);
    }
  }, 2000);
  g.__fretboardJobPump.unref?.();
}
const kick = () => {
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
  const req = request ? { chordsUrl: request.chordsUrl, tabUrl: request.tabUrl, audioUrl: request.audioUrl ?? request.youtubeUrl, audioUpload: !!request.audioUpload, refresh: request.refresh } : undefined;
  return { ...rest, request: req, position: position(j, all), song: readSong(SONGS, j.songId) ? j.songId : null };
}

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
  return { songs: songs.map((s) => ({ ...entryOf(s.recipe, s.report), job: pendingFor(all, s.recipe.canonical.id)?.id ?? null })), jobs };
}

/* ---------------- what a page plays ---------------- */

const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);
type Follow = 'synced' | 'beats-unreliable' | 'approx' | 'none';
const followOf = (v: SyncVerdict): Follow => (v === 'synced' ? 'synced' : v === 'synced-beats-unreliable' ? 'beats-unreliable' : v === 'synced-approx' ? 'approx' : 'none');

/** A build job for the song (one at a time), unless one just finished or failed: then what it said. */
function prepare(song: Song, all: Job[]): { job: Job } | { why: string } {
  const id = song.recipe.canonical.id;
  const pending = pendingFor(all, id);
  if (pending) return { job: pending };
  const last = latestBySong(all, 'build').get(id);
  if (last && Date.now() - (last.endedAt ?? 0) < 120_000) {
    if (last.state === 'failed') return { why: last.error ?? 'lining it up failed' };
    return { why: 'the checked alignment isn’t in this cache, even after building it again' };
  }
  if (waiting(all) >= QUEUE_CAP) return { why: 'too many songs are being lined up right now · try again in a few minutes' };
  const job = newJob('build', { id, artist: song.recipe.canonical.artist, title: song.recipe.canonical.title }, undefined, Date.now());
  store.write(job);
  kick();
  return { job: store.read(job.id) ?? job };
}

export interface Play {
  track: TrackInfo | null;
  sync: unknown | null;
  follow: Follow;
  /** Plain words when it doesn't follow (or follows with a caveat). */
  why: string | null;
  /** A part or version no gate measured. */
  unchecked?: boolean;
  /** The song's cache is being filled: follow this job, then ask again. */
  preparing?: ReturnType<typeof jobView>;
  recording: string;
}

async function play(song: Song, view: 'chords' | 'tab', part: number | undefined): Promise<Play> {
  const { recipe, report } = song;
  const d = detailOf(recipe, report);
  const verdict = d.verdicts[view];
  const why = d.reasons[view];
  const base = { recording: d.verdicts.recording };
  if (!recipe.recording) return { ...base, track: null, sync: null, follow: 'none', why: d.reasons.recording };
  const all = store.list();
  // A rebuild here disagreed with the committed result: nothing follows until that's resolved.
  const lastBuild = latestBySong(all, 'build').get(recipe.canonical.id);
  const disagrees = lastBuild?.state === 'failed' && /result differs/.test(lastBuild.error ?? '') ? lastBuild.error! : null;
  const track = await pinnedTrackReady(recipe);
  const ask = (): Play => {
    const p = prepare(song, all);
    return 'job' in p ? { ...base, track, sync: null, follow: 'none', why: null, preparing: jobView(p.job, store.list()) } : { ...base, track, sync: null, follow: 'none', why: p.why };
  };
  const unchecked = view === 'tab' && part !== undefined && recipe.tab && part !== recipe.tab.partIndex;
  if (unchecked) return track ? { ...base, track, sync: null, follow: 'none', why: 'this part isn’t checked against the recording', unchecked: true } : ask();
  if (!usable(verdict)) return track ? { ...base, track, sync: null, follow: 'none', why } : ask();
  if (disagrees) return { ...base, track, sync: null, follow: 'none', why: disagrees };
  if (!track) return ask();
  const g = view === 'chords' ? await gatedChords(recipe) : await gatedTab(recipe);
  if (!g.ok) return ask();
  // Exactly what the gates judged: the same change / bar times the report holds.
  const m = report!.stages[view].measurements;
  const ok = view === 'chords' ? same((g.sync as { changes: unknown }).changes, m.changeTimes) : same((g.sync as { bars: unknown }).bars, m.barTimes);
  if (!ok) return { ...base, track, sync: null, follow: 'none', why: 'the alignment here isn’t the one that was checked · build the song again' };
  return { ...base, track, sync: g.sync, follow: followOf(verdict), why: verdict === 'synced' ? null : why };
}

/* ---------------- the routes ---------------- */

type Send = (res: ServerResponse, status: number, body: unknown) => void;

function body(req: IncomingMessage, max = 20_000): Promise<string> {
  return new Promise((ok, fail) => {
    let s = '';
    req.on('data', (d) => {
      s += d;
      if (s.length > max) {
        fail(new UploadError(413, 'request too large'));
        req.destroy();
      }
    });
    req.on('end', () => ok(s));
    req.on('error', fail);
  });
}

/** Handles /api/songs…; false when the path isn't one of these. */
export async function songsApi(req: IncomingMessage, res: ServerResponse, u: URL, send: Send): Promise<boolean> {
  const p = u.pathname;
  if (p !== '/api/songs' && !p.startsWith('/api/songs/')) return false;
  try {
    if (p === '/api/songs' && req.method === 'GET') return send(res, 200, catalog()), true;

    if (p === '/api/songs/uploads' && req.method === 'POST') {
      const name = u.searchParams.get('name') ?? undefined;
      return send(res, 200, await receiveUpload(req, name)), true;
    }

    if (p === '/api/songs' && req.method === 'POST') {
      let parsed: unknown;
      try {
        parsed = JSON.parse(await body(req));
      } catch {
        return send(res, 400, { error: 'expected a JSON body', field: 'body' }), true;
      }
      const v = validateRequest(parsed);
      if (!v.ok) return send(res, 400, { error: v.error, field: v.field }), true;
      const r = v.value;
      const id = trackIdFor(r.artist, r.title);
      const existing = readSong(SONGS, id);
      const all = store.list();
      if (existing && !asksForChange(r) && !r.youtubeUrl) return send(res, 200, { song: id, existing: true }), true;
      // Another part of the song's own transcription isn't checked on its own: alone, a part can
      // land bars away and still pass (the pipeline will place every part on the tab's one grid).
      const ss = r.tabUrl ? /-s(\d+)(?:t(\d+))?\/?$/.exec(new URL(r.tabUrl).pathname) : null;
      const pinned = existing?.recipe.tab;
      if (ss && pinned?.source === 'songsterr' && pinned.id === ss[1])
        return send(res, 400, { error: 'that is a part of the song’s own tab · parts are lined up together with it, not checked one by one', field: 'tabUrl' }), true;
      const pending = pendingFor(all, id, 'request');
      if (pending) return send(res, 202, { job: jobView(pending, all), joined: true }), true;
      if (waiting(all) >= QUEUE_CAP) return send(res, 429, { error: `${QUEUE_CAP} songs are already waiting · try again in a few minutes` }), true;
      const { artist, title, ...request } = r;
      // An existing song keeps the names its recipe was made with (the same id either way).
      const names = existing ? { artist: existing.recipe.requested.artist, title: existing.recipe.requested.title } : { artist, title };
      const job = newJob('request', { id, ...names }, request, Date.now());
      store.write(job);
      kick();
      return send(res, 202, { job: jobView(store.read(job.id) ?? job, store.list()) }), true;
    }

    const jm = /^\/api\/songs\/jobs\/([^/]+)$/.exec(p);
    if (jm && req.method === 'DELETE') {
      if (!store.remove(jm[1])) return send(res, 409, { error: 'only a finished request can be dismissed' }), true;
      return send(res, 200, { ok: true }), true;
    }
    if (jm && req.method === 'GET') {
      const j = store.read(jm[1]);
      if (!j) return send(res, 404, { error: 'no such request (requests are kept 14 days)' }), true;
      return send(res, 200, jobView(j, store.list())), true;
    }

    const sm = /^\/api\/songs\/([a-z0-9-]{1,100})(\/play)?$/.exec(p);
    if (sm && req.method === 'GET') {
      const song = readSong(SONGS, sm[1]);
      if (!song) return send(res, 404, { error: 'that song isn’t in the catalog' }), true;
      if (!sm[2]) return send(res, 200, { ...detailOf(song.recipe, song.report), job: pendingFor(store.list(), sm[1])?.id ?? null }), true;
      const view = u.searchParams.get('view');
      if (view !== 'chords' && view !== 'tab') return send(res, 400, { error: 'view is chords or tab' }), true;
      if (view === 'chords' ? !song.recipe.chords : !song.recipe.tab) return send(res, 404, { error: `this song has no ${view === 'chords' ? 'chord sheet' : 'tab'}` }), true;
      const partQ = u.searchParams.get('part');
      const part = partQ === null || partQ === '' ? undefined : Number(partQ);
      if (part !== undefined && (!Number.isInteger(part) || part < 0 || part > 99)) return send(res, 400, { error: 'part is a number' }), true;
      return send(res, 200, await play(song, view, part)), true;
    }
    return send(res, 404, { error: 'Not found' }), true;
  } catch (e) {
    const status = e instanceof UploadError ? e.status : 502;
    return send(res, status, { error: e instanceof Error ? e.message.replace(/\/(?:Users|private|tmp|var|opt)\/\S*/g, '…') : 'Request failed' }), true;
  }
}
