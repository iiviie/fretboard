/**
 * Tabs from a video: the page's side of docs/video-tabs.md. Reading a video's length before it's
 * sent, sending it (the upload goes on while you look at other pages), asking how far its tab is,
 * and the list of the videos this browser has sent.
 */
import { useSyncExternalStore } from 'react';
import { poll, QUEUED_WAIT } from './poll';
import { apiFetch, needHuman, refreshMe, wantsHuman, type VideosHere } from './session';
import { load, save } from './storage';
import { CAPO_MAX, tuningProblem, tuningSaid, type Said } from './strung';
import { dropFile, keepFile } from './videoFiles';
import { readTab, type VideoTab } from './videoTab';

/** `tuning` and `capo`: only when whoever sent it said them. */
export interface VideoJob extends Said {
  id: string;
  state: 'queued' | 'running' | 'done' | 'failed';
  name: string;
  seconds: number;
  alone: boolean;
  /** How many are ahead of it while it waits. */
  position: number;
  /** 0..1 */
  progress: number;
  text: string;
  error?: string;
  tab: VideoTab | null;
}

const JOB_ID = /^[0-9a-f]{32}$/;

function readJob(body: unknown): VideoJob {
  const b = (body ?? {}) as Partial<VideoJob>;
  if (typeof b.id !== 'string' || !JOB_ID.test(b.id)) throw new Error('the server’s answer made no sense');
  const n = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) ? v : 0);
  return {
    id: b.id,
    state: b.state === 'running' || b.state === 'done' || b.state === 'failed' ? b.state : 'queued',
    name: typeof b.name === 'string' && b.name ? b.name : 'video',
    seconds: n(b.seconds),
    alone: b.alone === true,
    ...(typeof b.tuning === 'string' && b.tuning && !tuningProblem(b.tuning) ? { tuning: tuningSaid(b.tuning) } : {}),
    ...(Number.isInteger(b.capo) && b.capo! >= 0 && b.capo! <= CAPO_MAX ? { capo: b.capo } : {}),
    position: n(b.position),
    progress: Math.min(1, Math.max(0, n(b.progress))),
    text: typeof b.text === 'string' ? b.text : '',
    ...(typeof b.error === 'string' && b.error ? { error: b.error } : {}),
    tab: b.tab ? readTab(b.tab) : null,
  };
}

/* ---------------- words ---------------- */

/** 37.2 → "0:37". */
export const clockWords = (s: number) => `${Math.floor(Math.round(s) / 60)}:${String(Math.round(s) % 60).padStart(2, '0')}`;

/** "my riff.final.MOV" → "my riff.final". */
export const plainName = (name: string) => name.replace(/\.[a-z0-9]{2,5}$/i, '') || name;

/** As the server counts them (1024 x 1024). */
const MB = 1024 * 1024;
const mb = (bytes: number) => Math.max(1, Math.round(bytes / MB));

/** Where a video is, in a few words. */
export function jobWords(j: Pick<VideoJob, 'state' | 'position' | 'text' | 'error'>): string {
  if (j.state === 'failed') return j.error || 'something went wrong while reading it';
  if (j.state === 'done') return 'ready';
  if (j.state === 'running') return j.text || 'reading it';
  return j.position > 0 ? `waiting · ${j.position} ${j.position > 1 ? 'videos' : 'video'} ahead` : j.text || 'starting';
}

/** Why a video can't be sent, in plain words; null when it can. */
export function problemWith(file: Pick<File, 'size'>, seconds: number, here: Pick<VideosHere, 'maxMb' | 'maxSec'>): string | null {
  if (seconds < 3) return 'it’s under 3 seconds long';
  if (seconds > here.maxSec + 0.5) return `it’s ${clockWords(seconds)} long · up to ${clockWords(here.maxSec)} for now, so trim it first`;
  // Rounded up: "95 MB · up to 95 MB" would make no sense.
  if (file.size > here.maxMb * MB) return `it’s ${Math.ceil(file.size / MB)} MB · up to ${here.maxMb} MB, so a smaller copy (720p is plenty)`;
  return null;
}

/** "0:37 · 12 MB". */
export const sizeWords = (seconds: number, bytes: number) => `${clockWords(seconds)} · ${mb(bytes)} MB`;

const TYPES: Record<string, string> = { mp4: 'video/mp4', m4v: 'video/mp4', mov: 'video/quicktime', webm: 'video/webm', mkv: 'video/x-matroska', avi: 'video/x-msvideo', '3gp': 'video/3gpp', mpg: 'video/mpeg', mpeg: 'video/mpeg' };
/** The file's video type: the browser's word, or by its name when the browser has none; null when it's no video. */
export function videoType(file: Pick<File, 'name' | 'type'>): string | null {
  if (file.type.startsWith('video/')) return file.type;
  return (!file.type && TYPES[/\.([a-z0-9]+)$/i.exec(file.name)?.[1].toLowerCase() ?? '']) || null;
}

/* ---------------- the file, before it's sent ---------------- */

const UNPLAYABLE = 'this browser can’t play it · it may be damaged, or in a format only some browsers know (HEVC) · an H.264 mp4 works everywhere';

/** A video's length, read by this browser (nothing is sent). */
export function lengthOf(file: Blob): Promise<number> {
  return new Promise<number>((ok, fail) => {
    const url = URL.createObjectURL(file);
    const v = document.createElement('video');
    const end = (f: () => void) => {
      clearTimeout(timer);
      v.onloadedmetadata = v.ondurationchange = v.onerror = null;
      v.removeAttribute('src');
      v.load();
      URL.revokeObjectURL(url);
      f();
    };
    const no = () => end(() => fail(new Error(UNPLAYABLE)));
    const timer = setTimeout(no, 20_000);
    const known = () => {
      const seconds = v.duration;
      if (!Number.isFinite(seconds) || seconds <= 0) return false;
      end(() => ok(seconds));
      return true;
    };
    v.preload = 'metadata';
    v.muted = true;
    v.playsInline = true;
    v.onerror = no;
    v.ondurationchange = () => void known();
    v.onloadedmetadata = () => {
      // A video recorded in a browser says its length only once its end has been looked for.
      if (!known()) v.currentTime = 1e7;
    };
    v.src = url;
    v.load();
  });
}

/* ---------------- what the pages follow ---------------- */

const subs = new Set<() => void>();
const changed = () => subs.forEach((f) => f());
const subscribe = (f: () => void) => {
  subs.add(f);
  return () => void subs.delete(f);
};

/* ---------------- my videos ---------------- */

export interface MyVideo {
  id: string;
  name: string;
  seconds: number;
  at: number;
  /** What it was sent with: whoever has it may remove the tab, for as long as the tab is there. */
  key?: string;
  /** How it ended, once it has: no need to ask again. */
  ended?: 'done' | 'failed';
  /** Its tab has been opened. */
  seen?: true;
}
const KEEP_MINE = 30;

export const myVideos = (): MyVideo[] => load<MyVideo[]>('videos', []).filter((v) => typeof v?.id === 'string' && JOB_ID.test(v.id));

function saveMine(list: MyVideo[]) {
  save('videos', list.slice(0, KEEP_MINE));
  changed();
}

export const rememberVideo = (v: MyVideo) => saveMine([v, ...myVideos().filter((x) => x.id !== v.id)]);

const note = (id: string, more: Partial<MyVideo>) => saveMine(myVideos().map((v) => (v.id === id ? { ...v, ...more } : v)));
/** How one of mine ended (nothing for someone else's). */
export const noteEnded = (id: string, ended: 'done' | 'failed') => note(id, { ended });
/** One of mine is on screen, with its tab. */
export const noteSeen = (id: string) => note(id, { ended: 'done', seen: true });

export function forgetVideo(id: string) {
  saveMine(myVideos().filter((v) => v.id !== id));
  void dropFile(id);
}

/** The list as it stands, the same array until something in it changes. */
const mine = (() => {
  let list: MyVideo[] = [];
  return () => {
    const now = myVideos();
    return JSON.stringify(now) === JSON.stringify(list) ? list : (list = now);
  };
})();
export const useMyVideos = () => useSyncExternalStore(subscribe, mine, mine);

/* ---------------- a video's key ---------------- */

const hex = (b: Uint8Array) => [...b].map((x) => x.toString(16).padStart(2, '0')).join('');

export const newKey = () => hex(crypto.getRandomValues(new Uint8Array(32)));

/** The id a video sent with this key has (docs/video-tabs.md); null on a page without https, which can't work it out. */
export async function idOfKey(key: string): Promise<string | null> {
  if (!globalThis.crypto?.subtle) return null;
  return hex(new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(key)))).slice(0, 32);
}

/* ---------------- the server ---------------- */

type Failed = Error & { status?: number };
const failure = (message: string, status?: number): Failed => Object.assign(new Error(message), { status });

export async function videoJob(id: string): Promise<VideoJob> {
  const r = await apiFetch(`/api/videos/${id}`);
  const body = await r.json().catch(() => null);
  if (!r.ok) throw failure(body?.error || `the server answered ${r.status}`, r.status);
  return readJob(body);
}

/** Take the tab off the server, and off this browser's list; it stays in the list while the server still has it. */
export async function removeVideo(id: string, key = myVideos().find((v) => v.id === id)?.key): Promise<void> {
  const r = await apiFetch(`/api/videos/${id}`, { method: 'DELETE', ...(key ? { headers: { 'X-Video-Key': key } } : {}) });
  if (!r.ok && r.status !== 404) throw failure((await r.json().catch(() => null))?.error || `the server answered ${r.status}`, r.status);
  forgetVideo(id);
}

let jobs: Readonly<Record<string, VideoJob>> = {};
const known = () => jobs;
/** How far each of my videos was when last asked about. */
export const useJobs = () => useSyncExternalStore(subscribe, known, known);

/** Asks how far these videos of mine are, until each has ended. Returns how to stop. */
export function watchVideos(ids: readonly string[], every: number): () => void {
  const ask = async (id: string) => {
    try {
      const j = await videoJob(id);
      jobs = { ...jobs, [id]: j };
      if (j.state === 'done' || j.state === 'failed') noteEnded(id, j.state);
      else changed();
      return j;
    } catch (e) {
      // Taken off the server: off the list too.
      if ((e as Failed).status === 404) forgetVideo(id);
      return null;
    }
  };
  return poll(async () => {
    const all = await Promise.all(ids.map(ask));
    const inLine = all.every((j) => j?.state === 'queued' && j.position > 0);
    return { answer: all.map((j) => (j ? `${j.state}${j.position}${j.progress}` : 'error')).join(), atLeast: inLine ? QUEUED_WAIT : 0 };
  }, every);
}

interface Going extends Said {
  file: File;
  seconds: number;
  alone: boolean;
  key: string;
}

/** The file on its way: XMLHttpRequest, for its upload progress. `gone`: its last byte has left; the answer is still to come. */
function post(it: Going, x: XMLHttpRequest, progress: (f: number) => void, gone: () => void): Promise<VideoJob> {
  return new Promise<{ status: number; body: any }>((ok, fail) => {
    const q = new URLSearchParams({ name: it.file.name.slice(0, 200), seconds: it.seconds.toFixed(2), alone: it.alone ? '1' : '0' });
    // Only what was said: left alone, the address is what it always was, and the reader looks for itself.
    if (it.tuning?.trim()) q.set('tuning', it.tuning.trim());
    if (it.capo !== undefined) q.set('capo', String(it.capo));
    x.open('POST', `/api/videos?${q}`);
    x.setRequestHeader('Content-Type', videoType(it.file) ?? 'video/mp4');
    x.setRequestHeader('X-Video-Key', it.key);
    x.upload.onprogress = (e) => e.lengthComputable && progress(e.loaded / e.total);
    x.upload.onload = gone;
    x.onload = () => {
      let body: any = null;
      try {
        body = JSON.parse(x.responseText);
      } catch {
        /* not JSON */
      }
      ok({ status: x.status, body });
    };
    x.onerror = () => fail(failure('the upload was cut off'));
    x.onabort = () => fail(failure('stopped'));
    x.send(it.file);
  }).then(async ({ status, body }) => {
    if (status >= 200 && status < 300) return readJob(body);
    // The human check lapsed: pass it again, then send the file again.
    if (await wantsHuman(new Response(JSON.stringify(body), { status }))) {
      progress(0);
      await needHuman();
      return post(it, x, progress, gone);
    }
    throw failure(body?.error || (status === 413 ? 'the video is too big' : `the server answered ${status}`), status);
  });
}

/* ---------------- one video on its way up, whatever page you're on ---------------- */

/** `tuning`: a name, or as it was typed (nothing yet: the same as not said). Never kept for the next video, which may be another guitar. */
export interface Sending extends Said {
  file: File;
  seconds: number;
  alone: boolean;
  /** 0..1; null before it's sent, or once it has stopped. */
  progress: number | null;
  error?: string;
  /** Here once more to have its tuning said. */
  ask?: true;
  /** Its key, while it's on its way or after the line broke (it may have arrived all the same). */
  key?: string;
}

let now: Sending | null = null;
let request: XMLHttpRequest | null = null;
const set = (s: Sending | null) => {
  now = s;
  changed();
};
const current = () => now;

/** The video chosen, or on its way up; null for none. */
export const useSending = () => useSyncExternalStore(subscribe, current, current);

/** "Is it only a guitar?": as answered last time. No works for any video, so it's the start. */
export const lastAlone = () => load<boolean>('videoAlone', false) === true;

export function choose(file: File, seconds: number, as: Partial<Pick<Sending, 'alone' | 'tuning' | 'capo' | 'ask'>> = {}) {
  set({ file, seconds, alone: lastAlone(), progress: null, ...as });
}
/** The same video once more, as it was sent the first time: whatever went wrong is changed before it goes. */
export function chooseAgain(file: Blob, { name, seconds, alone, tuning, capo }: VideoJob, ask?: true) {
  choose(file instanceof File ? file : new File([file], name, { type: file.type }), seconds, { alone, tuning, capo, ask });
}
/**
 * What is said of it is changed. After the line broke it may have arrived as it was said before, and
 * under its key the server would answer with that one: it's taken back, and this goes as a new video.
 */
function change(said: Said & { alone?: boolean }) {
  const it = now;
  if (!it || it.progress !== null || (Object.keys(said) as (keyof typeof said)[]).every((k) => said[k] === it[k])) return;
  set({ ...it, ...said, key: undefined });
  if (it.key) void takeBack({ ...it, key: it.key });
}
export function setAlone(alone: boolean) {
  save('videoAlone', alone);
  change({ alone });
}

/** What is known of its strings; undefined takes back what was said. */
export const say = (said: Said) => change(said);

/** In the list and in this browser's store, under its id. */
function keep(id: string, it: Going, key?: string): Promise<void> {
  rememberVideo({ id, name: it.file.name, seconds: it.seconds, at: Date.now(), ...(key ? { key } : {}) });
  return keepFile(id, it.file);
}

/** Another one, or none: one on its way is stopped. */
export function unchoose() {
  const it = now;
  const x = request;
  request = null;
  set(null);
  x?.abort();
  if (it?.key) void takeBack({ ...it, key: it.key });
}

/** Stopped, but its last byte may have arrived: the server is told too, or it would be read with nobody knowing its link. */
async function takeBack(it: Going) {
  const id = await idOfKey(it.key);
  if (id) {
    forgetVideo(id);
    // Couldn't be told: then it's in the list, where it can be removed.
    await removeVideo(id, it.key).catch(() => keep(id, it, it.key));
  }
  void refreshMe();
}

const stay = (e: BeforeUnloadEvent) => e.preventDefault();

/** Sends the chosen video. Answers its job, or null when it couldn't be sent (`error` says why) or was stopped. */
export async function send(): Promise<VideoJob | null> {
  const chosen = now;
  if (!chosen || chosen.progress !== null) return null;
  const x = (request = new XMLHttpRequest());
  const going = () => request === x && !!now;
  const it: Going = { ...chosen, key: chosen.key ?? newKey() };
  set({ ...chosen, key: it.key, progress: 0, error: undefined });
  // Closing the tab would lose the upload: the browser asks first.
  addEventListener('beforeunload', stay);
  let id: string | null = null;
  try {
    id = await idOfKey(it.key);
    const there = () => (id ? videoJob(id).catch(() => null) : null);
    // The line broke last time: what was sent then may have arrived.
    let job = chosen.key ? await there() : null;
    let kept: Promise<void> | null = null;
    if (!job) {
      if (!going()) return null;
      const progress = (f: number) => going() && set({ ...now!, progress: f });
      // From its last byte on it's in the list: the page may close before the answer comes.
      const gone = () => void (id && going() && (kept = keep(id, it, it.key)));
      job = await post(it, x, progress, gone).catch(async (e: Failed) => {
        const landed = e.status === undefined && kept && going() ? await there() : null;
        if (landed) return landed;
        throw e;
      });
    }
    if (!going()) return null;
    if (job.id !== id) {
      // A server that gives ids of its own; or this browser couldn't work the id out, and learns it now.
      if (id) forgetVideo(id);
      kept = keep(job.id, it, id ? undefined : it.key);
    }
    await (kept ?? keep(job.id, it, it.key));
    if (!going()) return null;
    set(null);
    // One fewer left today.
    void refreshMe();
    return job;
  } catch (e) {
    const { message, status } = e as Failed;
    // The server said no: there's nothing of it there, and the next try is a new one.
    if (status !== undefined && id) forgetVideo(id);
    if (going()) set({ ...now!, progress: null, error: message, key: status === undefined ? it.key : undefined });
    if (status === 429) void refreshMe();
    return null;
  } finally {
    if (request === x) request = null;
    removeEventListener('beforeunload', stay);
  }
}

/* ---------------- in the app bar ---------------- */

/** What stands beside "video" on the app's other pages: how far one has gone up, that it stopped, or that a tab is ready and not yet opened (`id`: which). */
export function videoNews(s: Pick<Sending, 'progress' | 'error'> | null, list: readonly MyVideo[]): { word: string; id?: string } | null {
  if (s && s.progress !== null) return { word: `${Math.floor(s.progress * 100)}%` };
  if (s?.error) return { word: 'stopped' };
  const ready = list.filter((v) => v.ended === 'done' && !v.seen);
  if (!ready.length) return null;
  return ready.length > 1 ? { word: `${ready.length} ready` } : { word: 'ready', id: ready[0].id };
}
