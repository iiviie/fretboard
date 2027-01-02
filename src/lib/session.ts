import { useSyncExternalStore } from 'react';
import { netsFolder } from './hearOn';
import { isSite, type Site } from './sites';

/**
 * Who is using the app, and the human check every API call needs on the public site.
 *
 * GET /api/me says whether this browser has passed the check (a Turnstile token traded at
 * POST /api/session for a session cookie), who is signed in, and whether they may do admin
 * things. The local dev server answers human: true, so the check never shows there.
 *
 * `apiFetch` is the one way the app calls /api: an answer of 401 `{ verify: true }` brings the
 * check back (App shows it in place of the page), waits for it, and asks again.
 */

export interface User {
  name: string;
  email: string;
  picture: string | null;
}

export interface Me {
  human: boolean;
  user: User | null;
  admin: boolean;
  loginEnabled: boolean;
  /** Visitors may upload an audio file with a request (a server can switch it off). */
  uploads: boolean;
  /** Tabs from a video (docs/video-tabs.md): offered here at all, and what may be sent. */
  videos: VideosHere;
  /** The sites that don't let Fretboard read their tabs: their pages say so without asking. */
  refused: Site[];
  /** A song is taken by its names alone: its chords are worked out by ear, and it needs no link to a sheet or a tab. */
  anySong: boolean;
  /** A visitor's own file can be heard in their browser (src/lib/hear): the folder its networks are in; null where that isn't offered. */
  hear: string | null;
  turnstileSiteKey: string | null;
}

export interface VideosHere {
  on: boolean;
  maxMb: number;
  maxSec: number;
  /** How many this session may still send today (null: the server doesn't say). */
  left: number | null;
  /** Why none can be sent now, when `left` is 0. */
  why?: string;
}

export interface Session {
  /** What /api/me said (null until it has). */
  me: Me | null;
  /** The human check is wanted now: at startup, or after an API call was refused for want of it. */
  gate: boolean;
  /** /api/me couldn't be reached: plain words for the gate. */
  error: string | null;
}

const NO_VIDEOS: VideosHere = { on: false, maxMb: 95, maxSec: 180, left: null };

/** A server without sessions (an older local server): everyone is a person, nobody signs in. */
const LOCAL: Me = { human: true, user: null, admin: false, loginEnabled: false, uploads: true, videos: NO_VIDEOS, refused: [], anySong: false, hear: null, turnstileSiteKey: null };

function parseVideos(v: unknown): VideosHere {
  const b = (v ?? {}) as Partial<VideosHere>;
  const size = (n: unknown, otherwise: number) => (typeof n === 'number' && n > 0 ? n : otherwise);
  return { on: b.on === true, maxMb: size(b.maxMb, NO_VIDEOS.maxMb), maxSec: size(b.maxSec, NO_VIDEOS.maxSec), left: typeof b.left === 'number' ? Math.max(0, b.left) : null, ...(typeof b.why === 'string' && b.why ? { why: b.why } : {}) };
}

export function parseMe(body: unknown): Me {
  const b = (body ?? {}) as Partial<Me> & { user?: Partial<User> | null };
  const u = b.user && typeof b.user === 'object' && typeof b.user.name === 'string' ? b.user : null;
  return {
    human: b.human !== false,
    user: u ? { name: u.name ?? '', email: typeof u.email === 'string' ? u.email : '', picture: typeof u.picture === 'string' ? u.picture : null } : null,
    admin: b.admin === true,
    loginEnabled: b.loginEnabled === true,
    uploads: b.uploads !== false,
    videos: parseVideos(b.videos),
    refused: Array.isArray(b.refused) ? b.refused.filter(isSite) : [],
    anySong: b.anySong === true,
    hear: netsFolder(b.hear),
    turnstileSiteKey: typeof b.turnstileSiteKey === 'string' && b.turnstileSiteKey ? b.turnstileSiteKey : null,
  };
}

/** "Divyansh Sharma" → "Divyansh"; an email's name when there is no name. */
export function firstName(u: User): string {
  const n = u.name.trim().split(/\s+/)[0] || u.email.split('@')[0] || 'you';
  return n.length > 14 ? `${n.slice(0, 13)}…` : n;
}

let state: Session = { me: null, gate: false, error: null };
const subs = new Set<() => void>();
function set(p: Partial<Session>) {
  state = { ...state, ...p };
  subs.forEach((f) => f());
  if (!state.gate && state.me?.human) flush();
}
const subscribe = (f: () => void) => {
  subs.add(f);
  return () => void subs.delete(f);
};
export const session = () => state;

/** The session, for components (re-renders when it changes). */
export const useSession = () => useSyncExternalStore(subscribe, session, session);
/** Who is signed in, and what they may do: for features that care (removing songs, comments). */
export function useMe() {
  const { me } = useSession();
  return { user: me?.user ?? null, admin: !!me?.admin, loginEnabled: !!me?.loginEnabled, uploads: me ? me.uploads : true, videos: me ? me.videos : NO_VIDEOS, anySong: !!me?.anySong, hear: me?.hear ?? null };
}

/** The sites that don't let Fretboard read their tabs: as /api/me said, and as they said since (`noteRefused`). */
const NONE: Site[] = [];
export const refusedNow = (): Site[] => state.me?.refused ?? NONE;
export const useRefused = (): Site[] => useSession().me?.refused ?? NONE;

/** An answer said that a site refuses (403 `{ refused }`): no page asks it again this visit. */
export function noteRefused(site: unknown) {
  if (isSite(site) && state.me && !state.me.refused.includes(site)) set({ me: { ...state.me, refused: [...state.me.refused, site] } });
}

let meP: Promise<Me | null> | null = null;
/** Ask the server who this is (once; `fresh` asks again). Never rejects: a failure is `error`. */
export function loadMe(fresh = false): Promise<Me | null> {
  if (meP && !fresh) return meP;
  meP = fetch('/api/me', { headers: { accept: 'application/json' }, cache: 'no-store' })
    .then(async (r) => {
      // No such route (a local server from before sessions): nothing to check.
      if (r.status === 404) return LOCAL;
      const body = await r.json().catch(() => null);
      if (!r.ok || !body) throw new Error(body?.error || `the server answered ${r.status}`);
      return parseMe(body);
    })
    .then(
      (me) => {
        set({ me, gate: !me.human, error: null });
        return me;
      },
      (e: Error) => {
        meP = null;
        set({ error: e.message === 'Failed to fetch' ? 'couldn’t reach fretboard' : e.message, gate: true });
        return null;
      },
    );
  return meP;
}

/** Ask again in passing (how many videos are left, say): when it can't be asked, nothing changes. */
export async function refreshMe(): Promise<void> {
  const r = await fetch('/api/me', { headers: { accept: 'application/json' }, cache: 'no-store' }).catch(() => null);
  const body = r?.ok ? await r.json().catch(() => null) : null;
  const me = body && parseMe(body);
  if (!me?.human) return;
  meP = Promise.resolve(me);
  set({ me });
}

/** Trade a Turnstile token for the session cookie. True when the server now takes us for a person. */
export async function verifyHuman(token: string): Promise<boolean> {
  const r = await fetch('/api/session', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ token }) });
  const body = await r.json().catch(() => null);
  if (!r.ok || !body) return false;
  const me = parseMe(body);
  meP = Promise.resolve(me);
  set({ me, gate: !me.human, error: null });
  return me.human;
}

export async function signOut(): Promise<void> {
  await fetch('/api/auth/logout', { method: 'POST' }).catch(() => null);
  await loadMe(true);
}

/** Where "sign in" goes: Google, then back to this page. */
export const signInHref = () => `/api/auth/google?return=${encodeURIComponent(location.pathname + location.search + location.hash)}`;

let waiters: (() => void)[] = [];
function flush() {
  const w = waiters;
  waiters = [];
  w.forEach((f) => f());
}

/** Resolves once the server takes this browser for a person (at once when it already does). */
export function whenHuman(): Promise<void> {
  if (!state.gate && state.me?.human) return Promise.resolve();
  return new Promise((ok) => waiters.push(ok));
}

/** An API call was refused for want of the check: show it again, and wait for it. */
export function needHuman(): Promise<void> {
  if (!state.gate || state.me?.human) set({ gate: true, me: state.me ? { ...state.me, human: false } : null });
  const wait = whenHuman();
  // Ask again who this is: the site key comes with it (and the cookie may be fine after all).
  void loadMe(true);
  return wait;
}

const abortable = (p: Promise<void>, signal?: AbortSignal | null) =>
  !signal
    ? p
    : new Promise<void>((ok, fail) => {
        if (signal.aborted) return fail(new DOMException('Aborted', 'AbortError'));
        signal.addEventListener('abort', () => fail(new DOMException('Aborted', 'AbortError')), { once: true });
        p.then(ok);
      });

/** Is this answer the server asking for the human check? */
export async function wantsHuman(res: Response): Promise<boolean> {
  if (res.status !== 401) return false;
  const body = await res
    .clone()
    .json()
    .catch(() => null);
  return !!body?.verify;
}

/**
 * fetch for /api: when the server wants the human check first, the check comes back, and once
 * it has passed the call is made again (twice at most). Bodies must be resendable (strings,
 * Blobs, Files: everything the app sends is).
 */
export async function apiFetch(input: string, init?: RequestInit): Promise<Response> {
  for (let attempt = 0; ; attempt++) {
    const res = await fetch(input, init);
    if (attempt >= 2 || !(await wantsHuman(res))) return res;
    await abortable(needHuman(), init?.signal);
  }
}
