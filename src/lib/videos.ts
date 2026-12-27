/**
 * Tabs from a video: the page's side of docs/video-tabs.md. Reading a video's length before it's
 * sent, sending it (the upload goes on while you look at other pages), asking how far its tab is,
 * and the list of the videos this browser has sent.
 */
import { useSyncExternalStore } from 'react';
import { apiFetch, needHuman, refreshMe, wantsHuman, type VideosHere } from './session';
import { load, save } from './storage';
import { dropFile, keepFile } from './videoFiles';
import { readTab, type VideoTab } from './videoTab';

export interface VideoJob {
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

const mb = (bytes: number) => Math.max(1, Math.round(bytes / 1e6));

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
  if (file.size > here.maxMb * 1e6) return `it’s ${mb(file.size)} MB · up to ${here.maxMb} MB, so a smaller copy (720p is plenty)`;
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
    const no = () => end(() => fail(new Error('this browser can’t play it · an mp4 or mov works')));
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

/* ---------------- my videos ---------------- */

export interface MyVideo {
  id: string;
  name: string;
  seconds: number;
  at: number;
  /** How it ended, once it has: no need to ask again. */
  ended?: 'done' | 'failed';
}
const KEEP_MINE = 30;

export const myVideos = (): MyVideo[] => load<MyVideo[]>('videos', []).filter((v) => typeof v?.id === 'string' && JOB_ID.test(v.id));

export function rememberVideo(v: MyVideo) {
  save('videos', [v, ...myVideos().filter((x) => x.id !== v.id)].slice(0, KEEP_MINE));
}

/** How one of mine ended (nothing for someone else's). */
export function noteEnded(id: string, ended: 'done' | 'failed') {
  save('videos', myVideos().map((v) => (v.id === id ? { ...v, ended } : v)));
}

export function forgetVideo(id: string) {
  save('videos', myVideos().filter((v) => v.id !== id));
  void dropFile(id);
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

/** Take the tab off the server, and off this browser's list. */
export async function removeVideo(id: string): Promise<void> {
  const r = await apiFetch(`/api/videos/${id}`, { method: 'DELETE' });
  // Gone already, or asked for from another browser: then it only leaves the list here.
  if (!r.ok && r.status !== 404 && r.status !== 403) throw new Error((await r.json().catch(() => null))?.error || `the server answered ${r.status}`);
  forgetVideo(id);
}

/** The file on its way: XMLHttpRequest, for its upload progress. */
function post(file: File, seconds: number, alone: boolean, progress: (f: number) => void, x: XMLHttpRequest): Promise<VideoJob> {
  return new Promise<{ status: number; body: any }>((ok, fail) => {
    const q = new URLSearchParams({ name: file.name.slice(0, 200), seconds: seconds.toFixed(2), alone: alone ? '1' : '0' });
    x.open('POST', `/api/videos?${q}`);
    x.setRequestHeader('Content-Type', videoType(file) ?? 'video/mp4');
    x.upload.onprogress = (e) => e.lengthComputable && progress(e.loaded / e.total);
    x.onload = () => {
      let body: any = null;
      try {
        body = JSON.parse(x.responseText);
      } catch {
        /* not JSON */
      }
      ok({ status: x.status, body });
    };
    x.onerror = () => fail(failure('the upload was cut off · try again'));
    x.onabort = () => fail(failure('stopped'));
    x.send(file);
  }).then(async ({ status, body }) => {
    if (status >= 200 && status < 300) return readJob(body);
    // The human check lapsed: pass it again, then send the file again.
    if (await wantsHuman(new Response(JSON.stringify(body), { status }))) {
      progress(0);
      await needHuman();
      return post(file, seconds, alone, progress, x);
    }
    throw failure(body?.error || (status === 413 ? 'the video is too big' : `the server answered ${status}`), status);
  });
}

/* ---------------- one video on its way up, whatever page you're on ---------------- */

export interface Sending {
  file: File;
  seconds: number;
  alone: boolean;
  /** 0..1; null before it's sent, or once it has stopped. */
  progress: number | null;
  error?: string;
}

let now: Sending | null = null;
let request: XMLHttpRequest | null = null;
const subs = new Set<() => void>();
const set = (s: Sending | null) => {
  now = s;
  subs.forEach((f) => f());
};
const subscribe = (f: () => void) => {
  subs.add(f);
  return () => void subs.delete(f);
};
const current = () => now;

/** The video chosen, or on its way up; null for none. */
export const useSending = () => useSyncExternalStore(subscribe, current, current);

/** "Is it only a guitar?": as answered last time. No works for any video, so it's the start. */
export const lastAlone = () => load<boolean>('videoAlone', false) === true;

export function choose(file: File, seconds: number) {
  set({ file, seconds, alone: lastAlone(), progress: null });
}
export function setAlone(alone: boolean) {
  save('videoAlone', alone);
  if (now) set({ ...now, alone });
}
export function unchoose() {
  request?.abort();
  request = null;
  set(null);
}

const stay = (e: BeforeUnloadEvent) => e.preventDefault();

/** Sends the chosen video. Answers its job, or null when it couldn't be sent (`error` says why) or was stopped. */
export async function send(): Promise<VideoJob | null> {
  const it = now;
  if (!it || it.progress !== null) return null;
  const x = (request = new XMLHttpRequest());
  set({ ...it, progress: 0, error: undefined });
  // Closing the tab would lose the upload: the browser asks first.
  addEventListener('beforeunload', stay);
  try {
    const job = await post(it.file, it.seconds, it.alone, (f) => request === x && now && set({ ...now, progress: f }), x);
    rememberVideo({ id: job.id, name: it.file.name, seconds: it.seconds, at: Date.now() });
    await keepFile(job.id, it.file);
    if (request === x) set(null);
    // One fewer left today.
    void refreshMe();
    return job;
  } catch (e) {
    if (request === x && now) set({ ...now, progress: null, error: (e as Error).message });
    if ((e as Failed).status === 429) void refreshMe();
    return null;
  } finally {
    if (request === x) request = null;
    removeEventListener('beforeunload', stay);
  }
}
