/**
 * What a song request may contain (POST /api/songs). Pure: every field is checked here before
 * anything is fetched or run. Links are accepted only for the hosts the pipeline understands; a
 * recording link is one YouTube video or one SoundCloud track.
 */
import { normalizeUgUrl } from '../../src/lib/ugUrl';
import { parseFlatUrl } from '../../src/lib/flat';
import { isSite, refusedWords, SITE_NAME, type Site } from '../../src/lib/sites';
import { siteOn } from '../sources';

export const LIMITS = { name: 120, link: 500 } as const;
export const REFRESHABLE = ['reference', 'recording', 'chords', 'tab'] as const;
export type Refreshable = (typeof REFRESHABLE)[number];

export interface SongRequest {
  artist: string;
  title: string;
  /** tabs.ultimate-guitar.com/tab/… (normalised). */
  chordsUrl?: string;
  /** A Songsterr or flat.io link. */
  tabUrl?: string;
  /** One YouTube video (normalised to www.youtube.com/watch?v=<id>) or one SoundCloud track: the pipeline downloads it. */
  audioUrl?: string;
  /** An upload token (POST /api/songs/uploads): the sha256 of the stored file. */
  audioUpload?: string;
  refresh: Refreshable[];
  /** The file (`audioUpload`) is the song as it was played in a room, taken with the page's microphone. */
  take?: true;
  /**
   * Chords by ear are wanted, with no sheet and no tab (so no link to one either). Never the visitor's to say:
   * the Worker sets it, where such songs are made (worker/songs.ts).
   */
  ear?: true;
}

export type Invalid = { ok: false; field: string; error: string };
export type Checked<T> = { ok: true; value: T } | Invalid;

const bad = (field: string, error: string): Invalid => ({ ok: false, field, error });

/** A name: trimmed, single-spaced, 1–120 characters, no control characters. */
export function cleanName(v: unknown, field: string): Checked<string> {
  if (typeof v !== 'string') return bad(field, `${field} is missing`);
  // eslint-disable-next-line no-control-regex
  if (/[\u0000-\u001f\u007f]/.test(v)) return bad(field, `${field} has a control character in it`);
  const s = v.normalize('NFC').replace(/\s+/g, ' ').trim();
  if (!s) return bad(field, `${field} is missing`);
  if ([...s].length > LIMITS.name) return bad(field, `${field} is longer than ${LIMITS.name} characters`);
  return { ok: true, value: s };
}

function url(v: string): URL | null {
  try {
    const u = new URL(v.trim());
    return u.protocol === 'https:' || u.protocol === 'http:' ? u : null;
  } catch {
    return null;
  }
}

const host = (u: URL) => u.hostname.toLowerCase().replace(/^www\.|^m\./, '');
export const isYouTubeHost = (u: URL) => ['youtube.com', 'youtu.be', 'music.youtube.com'].includes(host(u));

/** Which kind of link this is, by host and path (nothing is fetched to find out). */
export type LinkKind = 'ug' | 'songsterr' | 'flat' | 'soundcloud' | 'youtube' | 'other';
export function linkKind(v: string): LinkKind {
  const u = url(v);
  if (!u) return 'other';
  const h = host(u);
  if ((h === 'tabs.ultimate-guitar.com' || h === 'ultimate-guitar.com') && u.pathname.startsWith('/tab/')) return 'ug';
  if (h === 'songsterr.com' && /-s\d+(t\d+)?\/?$/.test(u.pathname)) return 'songsterr';
  if (parseFlatUrl(v)) return 'flat';
  if ((h === 'soundcloud.com' || h === 'on.soundcloud.com') && u.pathname.length > 1) return 'soundcloud';
  if (isYouTubeHost(u)) return 'youtube';
  return 'other';
}

/**
 * One YouTube video, as www.youtube.com/watch?v=<id> (tracking and playlist parameters dropped), or
 * why the link isn't one: a playlist, a channel, a short or a live page.
 */
export function youtubeVideo(u: URL): { url: string } | { error: string } {
  const h = host(u);
  const id = (x: string | null) => (x && /^[A-Za-z0-9_-]{11}$/.test(x) ? x : null);
  const parts = u.pathname.split('/').filter(Boolean);
  let v: string | null = null;
  if (h === 'youtu.be') v = parts.length === 1 ? id(parts[0]) : null;
  else if (parts[0] === 'watch') v = id(u.searchParams.get('v'));
  else if (parts[0] === 'shorts') return { error: 'a link to one video, not a short' };
  else if (parts[0] === 'live') return { error: 'a link to one video, not a live page' };
  else if (parts[0] === 'playlist') return { error: 'a link to one video, not a playlist' };
  else if (parts[0]?.startsWith('@') || ['channel', 'c', 'user'].includes(parts[0] ?? '')) return { error: 'a link to one video, not a channel' };
  return v ? { url: `https://www.youtube.com/watch?v=${v}` } : { error: 'a link to one YouTube video (youtube.com/watch?v=… or youtu.be/…)' };
}

/** A SoundCloud link to one track: soundcloud.com/<user>/<track> or an on.soundcloud.com short link; never a set or a page. */
export function soundcloudTrack(u: URL): string | null {
  const parts = u.pathname.split('/').filter(Boolean);
  if (host(u) === 'on.soundcloud.com') return parts.length === 1 ? null : 'a link to one track, not a page';
  if (parts.includes('sets')) return 'a link to one track, not a set';
  if (parts.length !== 2 || ['discover', 'search', 'you', 'charts', 'stations', 'tags', 'pages'].includes(parts[0])) return 'a link to one track (soundcloud.com/artist/track), not a page';
  return null;
}

function link(v: unknown, field: string): Checked<string | undefined> {
  if (v === undefined || v === null || v === '') return { ok: true, value: undefined };
  if (typeof v !== 'string') return bad(field, 'not a link');
  const s = v.trim();
  if (s.length > LIMITS.link) return bad(field, `that link is longer than ${LIMITS.link} characters`);
  const u = url(s);
  if (!u) return bad(field, 'not a link (it should start with https://)');
  if (u.protocol !== 'https:') return bad(field, 'use the https:// link');
  if (u.port) return bad(field, 'a plain link, without a port number');
  if (u.username || u.password) return bad(field, 'a plain link, without a name or password in it');
  return { ok: true, value: s };
}

export type Validated = { ok: true; value: SongRequest } | { ok: false; field: string; error: string; errors: { field: string; error: string }[] };

/** The request body → a checked request, or every field that's wrong and why, in plain words (the first one also as field / error). */
export function validateRequest(body: unknown): Validated {
  const errors: { field: string; error: string }[] = [];
  const fail = (): Validated => ({ ok: false, field: errors[0].field, error: errors[0].error, errors });
  const add = (x: Invalid) => errors.push({ field: x.field, error: x.error });
  if (!body || typeof body !== 'object' || Array.isArray(body)) return add(bad('body', 'expected a JSON object')), fail();
  const b = body as Record<string, unknown>;
  const known = ['artist', 'title', 'chordsUrl', 'tabUrl', 'audioUrl', 'audioUpload', 'take', 'refresh'];
  for (const k of Object.keys(b)) if (!known.includes(k)) add(bad(k.slice(0, 40), `unknown field "${k.slice(0, 40)}"`));
  const artist = cleanName(b.artist, 'artist');
  if (!artist.ok) add(artist);
  const title = cleanName(b.title, 'title');
  if (!title.ok) add(title);
  const out: SongRequest = { artist: artist.ok ? artist.value : '', title: title.ok ? title.value : '', refresh: [] };

  const chords = link(b.chordsUrl, 'chordsUrl');
  if (!chords.ok) add(chords);
  else if (chords.value) {
    if (linkKind(chords.value) !== 'ug') add(bad('chordsUrl', 'chords come from Ultimate Guitar: a tabs.ultimate-guitar.com/tab/… link'));
    else if (!siteOn('ug')) add(bad('chordsUrl', refusedWords('ug')));
    else out.chordsUrl = normalizeUgUrl(chords.value);
  }

  const tab = link(b.tabUrl, 'tabUrl');
  if (!tab.ok) add(tab);
  else if (tab.value) {
    const k = linkKind(tab.value);
    if (k !== 'songsterr' && k !== 'flat') add(bad('tabUrl', 'a tab comes from Songsterr or flat.io: a link to one song there'));
    else if (!siteOn(k)) add(bad('tabUrl', refusedWords(k)));
    else out.tabUrl = tab.value;
  }

  const audio = link(b.audioUrl, 'audioUrl');
  if (!audio.ok) add(audio);
  else if (audio.value) {
    const k = linkKind(audio.value);
    const sc = k === 'soundcloud' ? soundcloudTrack(new URL(audio.value)) : null;
    const yt = k === 'youtube' ? youtubeVideo(new URL(audio.value)) : null;
    if (yt && 'error' in yt) add(bad('audioUrl', yt.error));
    else if (yt) out.audioUrl = yt.url;
    else if (k === 'soundcloud' && sc) add(bad('audioUrl', sc));
    else if (k === 'soundcloud') out.audioUrl = audio.value;
    else add(bad('audioUrl', 'a recording link is one YouTube video or one SoundCloud track (or drop an audio file)'));
  }

  if (b.audioUpload !== undefined && b.audioUpload !== null && b.audioUpload !== '') {
    if (typeof b.audioUpload !== 'string' || !/^[0-9a-f]{64}$/.test(b.audioUpload)) add(bad('audioUpload', 'that upload is not one this server made'));
    else if (out.audioUrl) add(bad('audioUpload', 'give either a recording link or a file, not both'));
    else out.audioUpload = b.audioUpload;
  }

  if (b.take !== undefined) {
    if (b.take !== true || !out.audioUpload) add(bad('take', 'take goes with a file'));
    else out.take = true;
  }

  if (b.refresh !== undefined) {
    if (!Array.isArray(b.refresh) || b.refresh.length > REFRESHABLE.length || b.refresh.some((r) => !REFRESHABLE.includes(r as Refreshable)))
      add(bad('refresh', `refresh is a list of ${REFRESHABLE.join(', ')}`));
    else for (const r of b.refresh) if (!out.refresh.includes(r as Refreshable)) out.refresh.push(r as Refreshable);
  }
  return errors.length ? fail() : { ok: true, value: out };
}

/** What a song in the catalog was lined up with: where its sheet and its tabs are. */
export interface Pinned {
  chords: unknown;
  tab: { source?: string } | null | undefined;
  alsoTabs?: { source: string }[];
}

/** The site that keeps a song from being lined up again: its sheet or a tab of it is there, and it isn't read. */
export function shutSite(song: Pinned): Site | null {
  if (song.chords && !siteOn('ug')) return 'ug';
  return ([song.tab, ...(song.alsoTabs ?? [])].map((t) => t?.source).find((s) => isSite(s) && !siteOn(s)) as Site | undefined) ?? null;
}

/**
 * Why this request can't be done while a site isn't read, or null. A song that is already here is lined up
 * again whole, its sheet and tab read afresh, so one whose sheet or tab is on such a site can't be
 * changed at all (a new recording included). A new song needs something to line up: with nowhere to look,
 * that is a flat.io link.
 */
export function siteTrouble(r: SongRequest, song: Pinned | null): Invalid | null {
  if (song) {
    const shut = shutSite(song);
    if (!shut) return null;
    const field = r.audioUpload ? 'audioUpload' : r.audioUrl ? 'audioUrl' : r.tabUrl ? 'tabUrl' : r.chordsUrl ? 'chordsUrl' : 'refresh';
    return bad(field, `${refusedWords(shut)} This song was lined up with one, so it can’t be lined up again`);
  }
  if (r.tabUrl || r.chordsUrl || siteOn('ug') || siteOn('songsterr')) return null;
  return bad('tabUrl', siteOn('flat') ? `a flat.io link is needed: ${SITE_NAME.ug} and ${SITE_NAME.songsterr} don’t let Fretboard read their tabs` : 'no site lets Fretboard read its tabs now, so there is nothing to line a recording up with');
}

/** The same request, written one way: two requests that are this alike are one request. */
export function requestKey(r: Omit<SongRequest, 'artist' | 'title'>): string {
  return JSON.stringify([r.chordsUrl ?? '', r.tabUrl ?? '', r.audioUrl ?? '', r.audioUpload ?? '', [...r.refresh].sort(), ...(r.ear ? ['ear'] : [])]);
}

/** Whether a request asks for anything beyond "this song": a new link, a file, or a part to choose again. */
export const asksForChange = (r: SongRequest) => !!(r.chordsUrl || r.tabUrl || r.audioUrl || r.audioUpload || r.refresh.length);
