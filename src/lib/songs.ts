/**
 * The song catalog as the app sees it (server/songs): which songs are checked, what a page may
 * claim about following the recording, and song requests. `shownFor` is the one place a verdict
 * becomes behaviour and words on a page.
 */
import { isAudio } from './pasted';
import { apiFetch, needHuman, session, wantsHuman } from './session';
import { hrefFor, parseRoute, siteOf } from './routes';
import type { Site } from './sites';
import { load, save } from './storage';
import type { Track } from './track';
import type { Goes } from './ownFit';

export type SyncVerdict = 'synced' | 'synced-beats-unreliable' | 'synced-approx' | 'unsynced' | 'none';
export type RecordingVerdict = 'ok' | 'ok-unlisted-cut' | 'ok-other-cut' | 'unverified' | 'fail' | 'none';
export interface Verdicts {
  chords: SyncVerdict;
  tab: SyncVerdict;
  recording: RecordingVerdict;
  stems: 'ok' | 'none';
}
export interface SongView {
  label: 'chords' | 'tab' | 'strum';
  href: string;
  from: string;
}
export interface CatalogEntry {
  id: string;
  artist: string;
  title: string;
  views: SongView[];
  /** The song's other lined-up tabs: their pages follow the recording as the tab's does. */
  alsoTabs?: SongView[];
  /** It has chords by ear (src/lib/ear.ts): they stand at its chords' address while their site can't be read, and at their own where it has no other view. */
  ear?: boolean;
  /** …and a tab made from them (src/lib/earScore.ts), at an address of its own. */
  earTab?: boolean;
  /** Made from a visitor's own recording, and nothing tells that it is this song: in nobody's list but theirs. */
  unproved?: boolean;
  verdicts: Verdicts;
  note: string | null;
  /** When it was added (ISO). */
  addedAt: string;
  /** A job working on this song now. */
  job: string | null;
}
export interface PartInfo {
  index: number;
  name: string;
  instrument: string;
  vocal: boolean;
  checked: boolean;
}
export interface Fix {
  stage: 'recording' | 'chords' | 'tab';
  text: string;
  needs: 'audio' | 'chords' | 'tab';
}
export interface SongDetail extends CatalogEntry {
  builtAt: string | null;
  reasons: { recording: string; chords: string; tab: string; stems: string };
  chosen: {
    recording: { title: string; uploader: string; url: string; durationSec: number | null; why: string; origin: string } | null;
    chords: { url: string; version: number | null; capo: number; soundingShift: number; why: string } | null;
    tab: { source: 'songsterr' | 'flat'; id: string; partIndex: number; partName: string; url: string; tempoScale: number; why: string; parts: PartInfo[] } | null;
  };
  fixes: Fix[];
  offPitch?: boolean;
  /** Requests measured but kept out of the song: what they tried and found. */
  checks?: { chordsUrl: string | null; tabUrl: string | null; note: string; at: number }[];
}

export const STAGES = ['reference', 'recording', 'stems', 'chords', 'tab'] as const;
/** Those of a song made by ear: its tab is made from its chords, and its words are placed on the recording. */
export const EAR_STAGES = ['reference', 'recording', 'stems', 'chords', 'tab', 'words'] as const;
export type StageName = (typeof STAGES)[number] | 'words';
export interface Stage {
  state: 'waiting' | 'active' | 'done' | 'failed' | 'skipped';
  line: string;
  hint?: string;
}
export interface JobView {
  id: string;
  kind: 'request' | 'build';
  songId: string;
  artist: string;
  title: string;
  state: 'queued' | 'running' | 'done' | 'failed';
  createdAt: number;
  stages: Record<(typeof STAGES)[number], Stage> & { words?: Stage };
  /** The song is made by ear: chords worked out from its recording, a tab made from those, nobody's sheet or tab. */
  ear?: true;
  /** Asked for from here (of a song by ear): its recording can still be given while it waits. */
  yours?: true;
  text: string;
  position: number;
  verdicts?: Verdicts;
  fixes?: Fix[];
  error?: string;
  notes?: string[];
  /** The song's id once it is in the catalog. */
  song: string | null;
  request?: { chordsUrl?: string; tabUrl?: string; audioUrl?: string; audioUpload: boolean; refresh: string[] };
}

export type Follow = 'synced' | 'beats-unreliable' | 'approx' | 'none';
export interface LyricSyncInfo {
  status: 'matched' | 'cover-aligned' | 'instrumental' | 'mismatched';
  offsetSec: number;
  scale: number;
  overlap: number;
  lift: number;
  vocalDuty: number;
  note: string;
  /** Which words it was measured with (LRCLIB's): how many lines, and when the first begins. */
  words?: { lines: number; first: number };
}

export interface Play {
  track: Track | null;
  sync: unknown | null;
  follow: Follow;
  why: string | null;
  /** The same in two or three words, where the page that made this up has them. */
  whyShort?: string;
  unchecked?: boolean;
  preparing?: JobView;
  recording: RecordingVerdict;
  offPitch?: boolean;
  provenance?: { kind: 'artist' | 'label' | 'requester' | 'third-party'; uploader: string; file: boolean; channel?: { name: string; provenance: string } };
  displayTranspose?: number;
  recordingWhy?: string;
  /** Vocal-stem reconciliation against LRCLIB (intro offset, cover tempo scale, or mismatch). */
  lyricSync?: LyricSyncInfo;
  /** Of the chords: the ones a program worked out from this very recording (src/lib/ear.ts readEar). */
  ear?: unknown;
}

/** Whose upload the recording is, in a few dim words; nothing for the artist's or label's own. */
export function provenanceWords(p: Play['provenance']): string | null {
  if (!p) return null;
  // A long name is cut (the hint and the link say whose): the line never wraps.
  // The setup's column holds about 28 characters: "uploaded by" up to a 16-letter name, then "by <name>" (whole up to 26).
  if (p.kind === 'third-party') {
    const n = p.uploader;
    if (!n) return 'someone else’s upload';
    if (n.length <= 16) return `uploaded by ${n}`;
    return `by ${n.length > 26 ? `${n.slice(0, 25).trimEnd()}…` : n}`;
  }
  // A link's channel (YouTube) or uploader, cut like an uploader's name so the line never wraps.
  if (p.kind === 'requester') return p.file ? 'your file' : p.uploader ? `your link · ${p.uploader.length > 16 ? `${p.uploader.slice(0, 15).trimEnd()}…` : p.uploader}` : 'your link';
  return null;
}

/* ---------------- requests to the server ---------------- */

async function json<T>(res: Response): Promise<T> {
  const body = await res.json().catch(() => ({ error: 'Bad response from server' }));
  if (!res.ok) throw Object.assign(new Error(body.error || `Request failed (${res.status})`), { field: body.field as string | undefined, errors: body.errors as { field: string; error: string }[] | undefined, status: res.status });
  return body as T;
}

let catalogP: Promise<{ songs: CatalogEntry[]; jobs: JobView[] }> | null = null;
let catalogNow: { songs: CatalogEntry[]; jobs: JobView[] } | null = null;
let jobsKnown = false;

/** What a song has by ear besides its other views: its chords, where it has no chord sheet (#/chords/<song>), and the tab made from them (#/tab/<song>), after the tab of a site. */
export function withEar(e: CatalogEntry): CatalogEntry {
  const chords: SongView[] = e.ear && !e.views.some((v) => v.label === 'chords') ? [{ label: 'chords', href: hrefFor.ear(e.id), from: 'ear' }] : [];
  const tab: SongView[] = e.ear && e.earTab && !e.views.some((v) => v.href === hrefFor.earTab(e.id)) ? [{ label: 'tab', href: hrefFor.earTab(e.id), from: 'ear' }] : [];
  return chords.length || tab.length ? { ...e, views: [...chords, ...e.views, ...tab] } : e;
}

/** The catalog as last answered (its songs from an earlier visit too), to draw a list at once while it's asked again. */
export function lastCatalog() {
  if (!catalogNow) {
    const songs = load<CatalogEntry[] | null>('catalog', null);
    if (Array.isArray(songs)) catalogNow = { songs, jobs: [] };
  }
  return catalogNow;
}

/** The requests as last answered this visit; null: not asked yet (the songs kept from an earlier visit say nothing of them). */
export const lastJobs = (): JobView[] | null => (jobsKnown ? catalogNow?.jobs ?? null : null);
/** The catalog (fetched once; `fresh` asks again, after a request finishes). */
export function loadCatalog(fresh = false) {
  if (!catalogP || fresh) {
    catalogP = apiFetch('/api/songs').then((r) => json<{ songs: CatalogEntry[]; jobs: JobView[] }>(r)).then((c) => ({ ...c, songs: c.songs.map(withEar) }));
    catalogP.then(
      (c) => {
        catalogNow = c;
        jobsKnown = true;
        save('catalog', c.songs);
      },
      () => (catalogP = null),
    );
  }
  return catalogP;
}
export const songDetail = (id: string, signal?: AbortSignal) => apiFetch(`/api/songs/${id}`, { signal }).then((r) => json<SongDetail & { job: string | null }>(r));
/** `tab`: which of the song's tabs the page shows (tabKeyOf), so one of its other tabs follows as itself. */
export const playFor = (id: string, view: 'chords' | 'tab' | 'ear', part?: number, signal?: AbortSignal, tab?: string | null) =>
  apiFetch(`/api/songs/${id}/play?view=${view}${part !== undefined ? `&part=${part}` : ''}${view === 'tab' && tab ? `&tab=${encodeURIComponent(tab)}` : ''}`, { signal }).then((r) => json<Play>(r));
/** A tab page's transcription as the server names it (server/pipeline/recipe.ts tabKey): `songsterr:608186`, `flat:<id>`. */
export const tabKeyOf = (src: PageSource): string | null => (src.kind === 'songsterr' ? `songsterr:${src.id}` : src.kind === 'flat' ? `flat:${src.id}` : null);
/** Take a song out of your songs (its files and everything cached for it). */
export const removeSongById = (id: string) => apiFetch(`/api/songs/${id}`, { method: 'DELETE' }).then((r) => json<{ ok: true }>(r));
/** Take a finished request off the list. */
export const dismissJob = (id: string) => apiFetch(`/api/songs/jobs/${id}`, { method: 'DELETE' }).then((r) => json<{ ok: true }>(r));
export const jobStatus = (id: string, signal?: AbortSignal) => apiFetch(`/api/songs/jobs/${id}`, { signal }).then((r) => json<JobView>(r));

export interface RequestBody {
  artist: string;
  title: string;
  chordsUrl?: string;
  tabUrl?: string;
  audioUrl?: string;
  audioUpload?: string;
  /** The file was played to the page's microphone. */
  take?: true;
  refresh?: string[];
}
export const requestSong = (b: RequestBody) =>
  apiFetch('/api/songs', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(b) }).then((r) =>
    json<{ job?: JobView; song?: string; existing?: boolean }>(r),
  );

/** Where a request is looked at: a song made by ear has its own page from the start, one that is here already has the request's. */
export const jobHref = (j: Pick<JobView, 'id' | 'ear' | 'song' | 'songId'>) => (j.ear && !j.song ? hrefFor.ear(j.songId) : hrefFor.request({ job: j.id }));

/** Asks for a song, and says where to go: to what is made of it, or to the song when it is here already. */
export async function askFor(b: RequestBody): Promise<string> {
  const r = await requestSong(b);
  if (r.job) {
    rememberJob(r.job);
    return jobHref(r.job);
  }
  const c = await loadCatalog(true);
  return c.songs.find((s) => s.id === r.song)?.views[0]?.href ?? '#/';
}

/**
 * Send a dropped file (sound only, and only where files are taken); `progress` 0..1 as it goes up. `durationSec` is null when the server
 * can't measure the file itself (the public site: it is measured when the request runs).
 */
export function uploadAudio(file: File, progress: (f: number) => void): Promise<{ upload: string; name: string; durationSec: number | null }> {
  // Said here, not by the server: it would have the file by then.
  if (session().me?.uploads === false) return Promise.reject(new Error('files can’t be sent here · give a link instead'));
  if (!isAudio(file)) return Promise.reject(new Error('that isn’t an audio file'));
  return new Promise<{ status: number; body: any; text: string }>((ok, fail) => {
    const x = new XMLHttpRequest();
    x.open('POST', `/api/songs/uploads?name=${encodeURIComponent(file.name.slice(0, 200))}`);
    // The server takes audio only (and checks it with ffprobe): a file the browser can't type is sent as audio all the same.
    x.setRequestHeader('Content-Type', file.type.startsWith('audio/') ? file.type : 'audio/unknown');
    x.upload.onprogress = (e) => e.lengthComputable && progress(e.loaded / e.total);
    x.onload = () => {
      let body: any = {};
      try {
        body = JSON.parse(x.responseText);
      } catch {
        /* not JSON */
      }
      ok({ status: x.status, body, text: x.responseText });
    };
    x.onerror = () => fail(new Error('the upload was cut off'));
    x.send(file);
  }).then(async ({ status, body }) => {
    if (status >= 200 && status < 300) return { ...body, durationSec: typeof body.durationSec === 'number' ? body.durationSec : null };
    // The human check lapsed: pass it again, then send the file again.
    if (await wantsHuman(new Response(JSON.stringify(body), { status }))) {
      await needHuman();
      return uploadAudio(file, progress);
    }
    throw new Error(body.error || `upload failed (${status})`);
  });
}

/* ---------------- which catalog song a page is ---------------- */

/** Names compared loosely, any script (so "Iss Tarah" and "iss  tarah!" match, and Devanagari too). */
export const loose = (s: string) => s.normalize('NFKC').toLowerCase().replace(/[^\p{L}\p{N}]+/gu, '');

export type PageSource = { kind: 'ug'; url: string } | { kind: 'songsterr'; id: number; part?: number } | { kind: 'flat'; id: string } | { kind: 'own'; song: string | null } | { kind: 'ear'; song: string } | { kind: 'other' };

/** The catalog song a page shows, and whether it shows its checked sheet or tab (any part of it: they share one grid). */
export function matchPage(songs: CatalogEntry[], src: PageSource, artist: string, title: string): { entry: CatalogEntry; pinned: boolean } | null {
  // The visitor's own tab is a song's only where it was added to it: never by what they called it.
  if (src.kind === 'own') {
    const e = songs.find((s) => s.id === src.song);
    return e ? { entry: e, pinned: false } : null;
  }
  if (src.kind === 'ear') {
    const e = songs.find((s) => s.id === src.song);
    return e ? { entry: e, pinned: true } : null;
  }
  for (const e of songs) {
    for (const v of [...e.views, ...(e.alsoTabs ?? [])]) {
      const r = v.href;
      if (src.kind === 'ug' && v.label === 'chords' && r === `#/tab?url=${encodeURIComponent(src.url)}`) return { entry: e, pinned: true };
      if (src.kind === 'songsterr' && v.label === 'tab') {
        const m = /^#\/songsterr\/(\d+)(?:\?part=(\d+))?$/.exec(r);
        // Every part of the song's own transcription: one bar grid per tab, so they all follow as it does.
        if (m && Number(m[1]) === src.id) return { entry: e, pinned: true };
      }
      if (src.kind === 'flat' && v.label === 'tab' && (r === `#/score/${src.id}` || r.startsWith(`#/score/${src.id}?`))) return { entry: e, pinned: true };
    }
  }
  const a = loose(artist);
  const t = loose(title);
  const e = songs.find((s) => loose(s.artist) === a && loose(s.title) === t);
  return e ? { entry: e, pinned: false } : null;
}

type Viewed = { ear?: boolean; views: { label: string; href: string }[] };

/** Where a song's chords by ear stand: at the address of its chord sheet, while the site of that can't be read, or at their own when they are all it has. */
export function earPage(e: Viewed | null, refused: readonly Site[]): string | null {
  const v = e?.ear ? e.views.find((x) => x.label === 'chords') : undefined;
  if (v && parseRoute(v.href).name === 'ear') return v.href;
  const site = v && siteOf(v.href);
  return site && refused.includes(site) ? v.href : null;
}

/** What a song's row says of it. That its sheet or tab isn't lined up says nothing while neither can be read and its chords by ear follow the recording. */
export const rowNote = (e: Viewed & { note: string | null }, refused: readonly Site[]): string | null => (earPage(e, refused) && /not lined up$/.test(e.note ?? '') ? null : e.note);

/* ---------------- verdict → what the page does and says ---------------- */

export type PageState =
  /** Nothing to line up on this page (a UG tab page, a demo). */
  | { kind: 'off' }
  | { kind: 'loading' }
  /** A catalog song's checked sheet / part, with what /play said. */
  | { kind: 'checked'; play: Play; request?: JobView }
  /** A catalog song, but another sheet version or tab part than the one checked. */
  | { kind: 'unchecked'; entry: CatalogEntry; checked?: string; track?: Track | null; request?: JobView; play?: Play | null }
  /** The visitor's own sheet or tab, added to a catalog song: beside its recording. A chord sheet follows it when it `goes` with it (src/lib/ownFit.ts); null while that is found out. */
  | { kind: 'own'; entry: CatalogEntry; play: Play | null; goes?: Goes | null }
  /** Not in the catalog: the sheet and the synth, and an offer to line it up. */
  | { kind: 'new' }
  /** A request to line this song up is running. */
  | { kind: 'requesting'; job: JobView }
  | { kind: 'error'; message: string };

export interface Shown {
  /** The recording can play. */
  plays: boolean;
  /** The page follows it (chord, bar, notes move with it). */
  follows: boolean;
  /** Beat dots and the strum arrow light with the beat. */
  beats: boolean;
  /** Dim words beside the tempo. */
  meta: string | null;
  /** The status slot: short, one line. */
  status: string | null;
  /** The same, shorter still, for when the line has no room. */
  statusShort: string | null;
  /** The fuller reason, on hover. */
  statusHint: string | null;
  /** The status is work in progress (pulses). */
  pending: boolean;
  /** Beside "recording ↗" in the setup. */
  recordingNote: string | null;
  /** The same, as word groups each kept whole on its line ("your link · <channel>" is one). */
  recordingNotes?: string[];
  /** Whose upload: for the hint. */
  provenance?: Play['provenance'];
  /** An unverified recording's reason, for its hint. */
  recordingWhy?: string | null;
  /** What the setup's recording line offers. */
  offer: 'line-up' | 'check' | 'add-recording' | 'another-sheet' | null;
}

const NOTHING: Shown = { plays: false, follows: false, beats: false, meta: null, status: null, statusShort: null, statusHint: null, pending: false, recordingNote: null, offer: null };

export function shownFor(view: 'chords' | 'tab', s: PageState): Shown {
  switch (s.kind) {
    case 'off':
      return NOTHING;
    case 'loading':
      return { ...NOTHING, status: 'finding the recording…', pending: true };
    case 'error':
      return { ...NOTHING, status: s.message, statusHint: s.message };
    case 'new':
      return { ...NOTHING, offer: 'line-up' };
    case 'unchecked': {
      // Another sheet version: the song's recording plays, nothing follows it (as when not lined up),
      // and its line says whose it is as on the song's own page.
      const plays = !!s.track;
      const rw = s.play ? recordingWords(s.play) : {};
      if (s.request) return { ...NOTHING, ...rw, plays, status: requestWords(s.request), pending: true };
      if (s.checked) return { ...NOTHING, ...rw, plays, status: 'checked · didn’t line up better', statusShort: 'checked', statusHint: s.checked, offer: null };
      return view === 'chords'
        ? { ...NOTHING, ...rw, plays, status: 'not checked against the recording', statusShort: 'not checked', statusHint: "The song's own sheet is the one checked against the recording; this version isn't.", offer: 'check' }
        : { ...NOTHING, ...rw, plays, status: 'not checked against the recording', statusShort: 'not checked', statusHint: "Only the song's own tab is lined up with the recording.", offer: null };
    }
    case 'own': {
      if (!s.play?.track) return NOTHING;
      // As the song's own sheet does: its chords were heard at that sheet's times.
      if (s.goes?.follows) return shownFor(view, { kind: 'checked', play: s.play });
      const own = { ...NOTHING, ...recordingWords(s.play), plays: true };
      if (s.goes === null) return { ...own, status: 'yours · listening for its chords', statusShort: 'yours · listening', statusHint: 'It has as many chords as the sheet this recording was lined up with. If they are heard in it at the same times, the page follows it. This is done in your browser.', pending: true };
      // Nothing says where its chords and bars are in this recording.
      return { ...own, status: 'yours · scroll along by hand', statusShort: 'yours · by hand', statusHint: 'You added this one. It isn’t known to go with this recording, so the page doesn’t follow it.' };
    }
    case 'requesting':
      return { ...NOTHING, status: requestWords(s.job), pending: true };
    case 'checked': {
      const p = s.play;
      const { recordingNote, recordingNotes } = recordingWords(p);
      // Being lined up: its recording plays on its own meanwhile (going from part to part never stops it).
      if (p.preparing) return { ...NOTHING, plays: !!p.track, status: p.preparing.state === 'queued' && p.preparing.position > 0 ? `waiting to line it up · ${p.preparing.position} ahead` : p.preparing.text, pending: true, recordingNote };
      if (!p.track) {
        // A recording being added (a file dropped here): the request's words; the synth plays meanwhile.
        if (s.request) return { ...NOTHING, status: requestWords(s.request), pending: true, statusHint: 'Lining the song up with the recording you gave; the page follows it by itself when that works.' };
        if (p.recording === 'none' || p.recording === 'fail') return { ...NOTHING, statusHint: p.why, offer: 'add-recording' };
        return { ...NOTHING, status: p.why ?? 'the recording isn’t here', statusShort: p.whyShort ?? null, statusHint: p.why };
      }
      if (p.follow === 'none') {
        const status = p.unchecked
          ? 'not checked against the recording'
          : view === 'chords'
            ? 'not lined up with this recording · try another version'
            : 'not lined up with this recording · the tab won’t follow it';
        const statusShort = p.unchecked ? 'not checked' : view === 'chords' ? 'not lined up · another version?' : 'not lined up · won’t follow';
        return { ...NOTHING, plays: true, status, statusShort, statusHint: p.why, recordingNote, recordingNotes, provenance: p.provenance, recordingWhy: p.recordingWhy ?? null, offer: p.unchecked ? 'check' : view === 'chords' ? 'another-sheet' : null };
      }
      const meta = p.follow === 'beats-unreliable' ? 'beats unchecked' : p.follow === 'approx' ? 'timing approximate' : null;
      // A request for this song being worked on: a quiet word, and the page goes on following.
      const status = s.request ? requestWords(s.request) : null;
      return { ...NOTHING, plays: true, follows: true, beats: p.follow !== 'beats-unreliable', meta, status, statusHint: status ? 'A request for this song is being worked on; the page follows what was checked until it ends.' : p.why, recordingNote, recordingNotes, provenance: p.provenance, recordingWhy: p.recordingWhy ?? null };
    }
  }
}

/** The song has no recording to play here, and something can be done about it, or is being done, or is to be said (not to who chose the synth). */
export const wantsRecording = (shown: Shown, sound: 'recording' | 'synth') => !shown.plays && (shown.pending || shown.offer === 'line-up' || shown.offer === 'add-recording' || (!!shown.status && sound === 'recording'));

/**
 * Nothing follows the recording that plays: why, in a word or two for a phone's player (where the chord
 * would stand). While it's being lined up, how far that is; playing, "scroll along by hand" comes after it.
 */
export function handWords(shown: Shown, playing: boolean): string {
  if (/^yours/.test(shown.status ?? '')) return 'yours';
  if (shown.pending) return playing || !shown.status ? 'not lined up yet' : shown.status;
  return /^not checked/.test(shown.status ?? '') ? 'not checked' : 'not lined up';
}

/** The recording line's words for a play: whose upload, which cut, how in tune (each a word group of its own). */
export function recordingWords(p: Play): Pick<Shown, 'recordingNote' | 'recordingNotes' | 'provenance' | 'recordingWhy'> {
  const notes = [provenanceWords(p.provenance), p.recording === 'ok-unlisted-cut' || p.recording === 'ok-other-cut' ? 'another cut' : p.recording === 'unverified' ? 'unverified' : null, p.offPitch ? 'a little off pitch' : null].filter((x): x is string => !!x);
  return { recordingNote: notes.length ? notes.join(' · ') : null, recordingNotes: notes, provenance: p.provenance, recordingWhy: p.recordingWhy ?? null };
}

/** A request's few words for a status slot. */
export function requestWords(j: JobView): string {
  if (j.state === 'queued') return j.position > 0 ? `request waiting · ${j.position} ahead` : 'request starting';
  return `request · ${j.text}`;
}

/** A request link prefilled for this song (and the exact sheet / tab being looked at). */
export function requestHref(o: { artist: string; title: string; chordsUrl?: string; tabUrl?: string; refresh?: string[]; focus?: 'audio' | 'chords' | 'tab' }) {
  const q = new URLSearchParams({ artist: o.artist, title: o.title });
  if (o.chordsUrl) q.set('chords', o.chordsUrl);
  if (o.tabUrl) q.set('tab', o.tabUrl);
  if (o.refresh?.length) q.set('refresh', o.refresh.join(','));
  if (o.focus) q.set('focus', o.focus);
  return `#/request?${q}`;
}

/* ---------------- jobs this browser started (re-attach after a reload) ---------------- */

const KEY = 'fretboard.jobs';
export function rememberJob(j: { id: string; artist: string; title: string; songId?: string }) {
  try {
    const all = recentJobs().filter((x) => x.id !== j.id);
    localStorage.setItem(KEY, JSON.stringify([{ id: j.id, artist: j.artist, title: j.title, songId: j.songId, at: Date.now() }, ...all].slice(0, 12)));
  } catch {
    /* storage off */
  }
}
export function recentJobs(): { id: string; artist: string; title: string; songId?: string; at: number }[] {
  try {
    const v = JSON.parse(localStorage.getItem(KEY) ?? '[]');
    return Array.isArray(v) ? v.filter((x) => x && typeof x.id === 'string' && /^[0-9a-f]{16}$/.test(x.id)) : [];
  } catch {
    return [];
  }
}
/** A job this browser started for the song with these names, if any. */
export const jobFor = (artist: string, title: string) => recentJobs().find((j) => loose(j.artist) === loose(artist) && loose(j.title) === loose(title)) ?? null;

/**
 * The list's order: requests being worked on (or that couldn't be finished) first, then songs by
 * when they were last opened here (`opened`: catalog ids, most recent first), then by when they
 * were added, newest first.
 */
export function orderSongs<T extends { id: string; addedAt: string }>(songs: T[], opened: string[]): T[] {
  const rank = (s: T) => {
    const i = opened.indexOf(s.id);
    return i < 0 ? Infinity : i;
  };
  return [...songs].sort((a, b) => rank(a) - rank(b) || b.addedAt.localeCompare(a.addedAt));
}

/** Songs whose title or artist contains what's typed (loosely, any script); everything when nothing is. */
export function filterSongs<T extends { artist: string; title: string }>(songs: T[], q: string): T[] {
  const words = q.normalize('NFKC').toLowerCase().split(/\s+/).map((w) => w.replace(/[^\p{L}\p{N}]+/gu, '')).filter(Boolean);
  if (!words.length) return songs;
  return songs.filter((s) => {
    const hay = loose(`${s.title} ${s.artist}`);
    return words.every((w) => hay.includes(w));
  });
}

/** The request a file dropped on a catalog song's page makes: that song, its recording chosen again, the upload. */
export function recordingRequest(e: { artist: string; title: string }, upload: string): RequestBody {
  return { artist: e.artist, title: e.title, audioUpload: upload, refresh: ['recording'] };
}
