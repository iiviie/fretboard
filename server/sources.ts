/**
 * The upstream readers: Ultimate Guitar pages, flat.io scores, Songsterr transcriptions and
 * YouTube search results, reduced to the data the app needs. Runtime-neutral (fetch, no node:
 * imports), so the local dev server (server/ug.ts) and the Cloudflare Worker (worker/) share them.
 *
 * Ultimate Guitar and Songsterr decline to be read by programs (docs/sources.md), so neither is asked
 * anything unless its setting is the word "on" (`useSites`). This module is the only one that asks
 * them, so the switch here holds for the pages, the pipeline and the runner alike.
 *
 * Answers are kept in memory for 30 minutes by default; the Worker turns that off
 * (`useMemoryCache(false)`) and caches whole responses with the Cache API instead.
 */
import { decodeEntities } from '../src/lib/entities';
import { refusedWords, SITES, type Site } from '../src/lib/sites';

/** Who asks: the app by its own name, never a browser's. */
export const UA = 'Fretboard/1.0 (+https://fretboard.iiviie.dev)';

/* ---------------- which sites may be asked ---------------- */

/** The settings, by site: Worker vars (wrangler.jsonc) and, for the local server and the runner, the environment. */
export const SITE_VARS = { ug: 'READ_ULTIMATE_GUITAR', songsterr: 'READ_SONGSTERR', flat: 'READ_FLAT' } as const satisfies Record<Site, string>;
export type SiteEnv = { [K in (typeof SITE_VARS)[Site]]?: string };

/** Nothing said: only flat.io, which answers programs. */
const DEFAULT: Record<Site, string> = { ug: 'off', songsterr: 'off', flat: 'on' };
let may = new Set<Site>(['flat']);

/** Take the settings. Only the word "on" switches a site on. */
export function useSites(env: SiteEnv | Record<string, string | undefined>) {
  const said = env as SiteEnv;
  may = new Set(SITES.filter((s) => (said[SITE_VARS[s]] || DEFAULT[s]) === 'on'));
}

export const siteOn = (site: Site): boolean => may.has(site);
/** The sites not asked now: the pages are told (/api/me). */
export const sitesOff = (): Site[] => SITES.filter((s) => !may.has(s));
/** Which sites are asked, by name: a runner is told, and does as the site does (server/cloud/client.ts). */
export const sitesNow = (): Record<Site, boolean> => ({ ug: may.has('ug'), songsterr: may.has('songsterr'), flat: may.has('flat') });
/** The same as the settings that say it. */
export const siteEnv = (sites: Partial<Record<Site, unknown>>): SiteEnv => Object.fromEntries(SITES.filter((s) => typeof sites[s] === 'boolean').map((s) => [SITE_VARS[s], sites[s] ? 'on' : 'off']));

const cache = new Map<string, { at: number; value: unknown }>();
const TTL = 1000 * 60 * 30;
let memory = true;

/** Whether answers are kept in memory (on by default). Off clears what is kept. */
export function useMemoryCache(on: boolean) {
  memory = on;
  if (!on) cache.clear();
}

/** `fn`'s answer, kept in memory for 30 minutes (when memory is on) unless `keep` says it shouldn't be. */
export async function cached<T>(key: string, fn: () => Promise<T>, keep: (value: T) => boolean = () => true): Promise<T> {
  if (!memory) return fn();
  const hit = cache.get(key);
  if (hit && Date.now() - hit.at < TTL) return hit.value as T;
  const value = await fn();
  if (keep(value)) cache.set(key, { at: Date.now(), value });
  return value;
}

export class HttpError extends Error {
  constructor(
    public status: number,
    message: string,
  ) {
    super(message);
  }
}

/** The site doesn't let Fretboard read its tabs: it is switched off here, or it said so itself. Asking again changes nothing. */
export class Refused extends HttpError {
  constructor(public site: Site) {
    super(403, refusedWords(site));
  }
}

/** Before anything is asked of a site, or read from what was kept of it. */
function mayAsk(site: Site) {
  if (!may.has(site)) throw new Refused(site);
}

/** An answer that isn't one, as an error: a refusal (not to be asked again), nothing there, or a site that is down. */
function wrong(status: number, site?: Site): HttpError {
  if (status === 401 || status === 403 || status === 451) {
    if (site === 'flat') return new HttpError(403, 'that score is private');
    if (site) return new Refused(site);
  }
  if (status === 404) return new HttpError(404, 'nothing is there. The link may be mistyped, or it was taken down');
  return new HttpError(502, `the site it’s on isn’t answering (it said ${status}). Try again in a while`);
}

async function ask(url: string, headers: Record<string, string>, site?: Site): Promise<Response> {
  let res: Response;
  try {
    res = await fetch(url, { headers });
  } catch {
    throw new HttpError(502, 'the site it’s on isn’t answering. Try again in a while');
  }
  if (!res.ok) throw wrong(res.status, site);
  return res;
}

export async function fetchText(url: string, site?: Site): Promise<string> {
  return (await ask(url, { 'User-Agent': UA, 'Accept-Language': 'en-US,en;q=0.9' }, site)).text();
}

/** An attribute's own encoding, taken off once (what it holds may carry entities of its own: names do). */
function attribute(s: string): string {
  return s
    .replace(/&quot;/g, '"')
    .replace(/&#039;/g, "'")
    .replace(/&#39;/g, "'")
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&amp;/g, '&');
}

/** UG embeds its whole page state as JSON in <div class="js-store" data-content="...">. */
export function extractStore(html: string): any {
  const m = html.match(/class="js-store"\s+data-content="([^"]*)"/);
  if (!m) throw new HttpError(502, 'there’s no tab on that page');
  return JSON.parse(attribute(m[1]));
}

export interface SearchHit {
  id: number;
  song: string;
  artist: string;
  type: string;
  rating: number;
  votes: number;
  version: number;
  key: string;
  url: string;
  /** What the version covers when it isn't the whole song ("intro", "solo"); "" or "album" for the whole song. */
  part: string;
  /** Transcribed from a live performance, not the studio recording. */
  live: boolean;
}

/** UG's `part` and `recording.performance`, as read for a search result or a version. */
const coverage = (r: any) => ({ part: typeof r?.part === 'string' ? r.part : '', live: !!r?.recording?.performance });

const PLAYABLE_TYPES = new Set(['Chords', 'Tabs', 'Bass Tabs', 'Ukulele Chords']);

export async function search(q: string, page = 1): Promise<{ results: SearchHit[]; pages: number }> {
  mayAsk('ug');
  const url = `https://www.ultimate-guitar.com/search.php?search_type=title&value=${encodeURIComponent(q)}&page=${page}`;
  return cached(url, async () => {
    const store = extractStore(await fetchText(url, 'ug'));
    const data = store?.store?.page?.data ?? {};
    return { results: searchHits(data.results), pages: Number(data.pagination?.total) || 1 };
  });
}

/** A search page's results (its store's `page.data.results`) as hits: readable tabs only. */
export function searchHits(results: any[] | undefined): SearchHit[] {
  return (results ?? [])
    // "Official"/"Pro" entries are paywalled app links, not readable tabs.
    .filter((r: any) => r && PLAYABLE_TYPES.has(r.type) && typeof r.tab_url === 'string' && r.tab_url.includes('tabs.ultimate-guitar.com/tab/'))
    .map((r: any) => ({
      id: r.id,
      song: decodeEntities(r.song_name ?? ''),
      artist: decodeEntities(r.artist_name ?? ''),
      type: r.type,
      rating: Number(r.rating) || 0,
      votes: Number(r.votes) || 0,
      version: Number(r.version) || 1,
      key: r.tonality_name || '',
      url: r.tab_url,
      ...coverage(r),
    }));
}

export interface RawTab {
  url: string;
  song: string;
  artist: string;
  type: string;
  rating: number;
  votes: number;
  key: string;
  capo: number;
  tuning: string;
  difficulty: string;
  content: string;
  applicature: Record<string, any[]>;
  strummings: any[];
  versions: { url: string; version: number; rating: number; votes: number; type: string; part?: string; live?: boolean }[];
  /** Official YouTube video id embedded in UG's song_image thumbnail when present. */
  songVideoId?: string | null;
}

export function isUgTabUrl(raw: string): boolean {
  try {
    const u = new URL(raw);
    return u.protocol === 'https:' && u.hostname === 'tabs.ultimate-guitar.com' && u.pathname.startsWith('/tab/');
  } catch {
    return false;
  }
}

export async function getTab(url: string): Promise<RawTab> {
  if (!isUgTabUrl(url)) throw new HttpError(400, 'Only tabs.ultimate-guitar.com/tab/... links are supported');
  mayAsk('ug');
  return cached(url, async () => {
    const store = extractStore(await fetchText(url, 'ug'));
    const data = store?.store?.page?.data ?? {};
    const tab = data.tab ?? {};
    const view = data.tab_view ?? {};
    const content = view.wiki_tab?.content;
    if (typeof content !== 'string') throw new HttpError(422, 'This tab has no readable text (it may be a Pro/Official tab)');
    return {
      url,
      song: decodeEntities(tab.song_name ?? ''),
      artist: decodeEntities(tab.artist_name ?? ''),
      type: tab.type_name ?? tab.type ?? '',
      rating: Number(tab.rating) || 0,
      votes: Number(tab.votes) || 0,
      key: view.meta?.tonality || tab.tonality_name || '',
      capo: Number(view.meta?.capo) || 0,
      tuning: view.meta?.tuning?.value || 'E A D G B E',
      difficulty: view.ug_difficulty || tab.difficulty || '',
      content,
      applicature: view.applicature ?? {},
      strummings: Array.isArray(view.strummings) ? view.strummings : [],
      versions: versionsOf(url, tab, view.versions),
      songVideoId: extractSongImageVideoId(data),
    };
  });
}

const YT_ID_RE = /(?:vi\/|v=|youtu\.be\/)([\w-]{11})\b/;

/** Extract a YouTube video id from UG's `song_image` / tab metadata when UG links one. */
export function extractSongImageVideoId(data: any): string | null {
  const candidates = [
    data?.tab?.song_image,
    data?.tab_view?.meta?.song_image,
    data?.tab_view?.recording?.video_url,
    data?.tab?.video_url,
  ];
  for (const c of candidates) {
    if (typeof c !== 'string') continue;
    const m = YT_ID_RE.exec(c);
    if (m) return m[1];
  }
  return null;
}

const GENERIC_ARTIST = /^(?:misc(?:\s+soundtrack)?|various(?:\s+artists)?|unknown|soundtrack|ost|audio)$/i;
const PAREN_NOISE = /\s*[\(\[](?:[^)\]]*(?:remaster|deluxe|official|audio|video|lyric|version|edit|feat\.?|ft\.?|from\s+"?[^)\]]+)[^)\]]*)[\)\]]/gi;
const FEAT_TAIL = /\s+(?:feat\.?|ft\.?|featuring)\s+.+$/i;

/**
 * Ordered fallback search queries for UG and Songsterr when the literal "artist title" misses.
 * Strips movie/soundtrack prefixes ("Movie - Song"), parentheticals ("(Remastered 2009)"),
 * featured credits, and slashes while always putting the exact query first.
 */
export function cleanSearchQueries(artist: string, title: string): string[] {
  const out: string[] = [];
  const push = (q: string) => {
    const clean = q.replace(/\s+/g, ' ').trim();
    if (clean && !out.some((x) => x.toLowerCase() === clean.toLowerCase())) out.push(clean);
  };
  const a0 = artist.trim();
  const t0 = title.trim();
  push(`${a0} ${t0}`);

  const cleanArtist = a0.replace(FEAT_TAIL, '').replace(/\s*[,&/]\s*.+$/, '').trim();
  // Strip parenthetical tags, slashes ("First Love / Late Spring" -> "First Love Late Spring"),
  // and movie/soundtrack prefixes ("Rehnaa Hai Terre Dil Mein - Zara Zara" -> "Zara Zara").
  let cleanTitle = t0.replace(PAREN_NOISE, ' ').replace(FEAT_TAIL, '').replace(/\s*\/\s*/g, ' ').trim();
  const dashSplit = /^.+?\s+[-–—]\s+(.+)$/.exec(cleanTitle);
  const tailTitle = dashSplit ? dashSplit[1].trim() : '';

  if (cleanArtist && !GENERIC_ARTIST.test(cleanArtist)) {
    push(`${cleanArtist} ${cleanTitle}`);
    if (tailTitle) push(`${cleanArtist} ${tailTitle}`);
  }
  if (tailTitle) push(tailTitle);
  if (GENERIC_ARTIST.test(a0) || cleanTitle.toLowerCase() !== t0.toLowerCase()) push(cleanTitle);
  return out;
}

/** Readable versions of the same song (the current one included, paywalled ones left out). */
function versionsOf(url: string, tab: any, list: any[] | undefined) {
  const all = (list ?? [])
    .filter((v: any) => typeof v.tab_url === 'string' && isUgTabUrl(v.tab_url) && PLAYABLE_TYPES.has(v.type))
    .map((v: any) => ({ url: v.tab_url as string, version: Number(v.version) || 1, rating: Number(v.rating) || 0, votes: Number(v.votes) || 0, type: v.type as string, ...coverage(v) }));
  if (!all.some((v) => v.url === url))
    all.push({ url, version: Number(tab.version) || 1, rating: Number(tab.rating) || 0, votes: Number(tab.votes) || 0, type: tab.type ?? 'Chords', ...coverage(tab) });
  return all.sort((a, b) => a.type.localeCompare(b.type) || a.version - b.version);
}

/** First video id from a YouTube search results page (no API key needed). */
export async function youtube(q: string): Promise<{ videoId: string | null }> {
  const url = `https://www.youtube.com/results?search_query=${encodeURIComponent(q)}`;
  return cached(url, async () => {
    const html = await fetchText(url);
    const m = html.match(/"videoId":"([\w-]{11})"/);
    return { videoId: m ? m[1] : null };
  });
}

const FLAT_ID = /^[0-9a-f]{24}$/;

/**
 * A flat.io score's two answers as text (metadata, score JSON), unparsed: the Worker passes them
 * through without parsing and stringifying a large score again.
 */
export async function flatScoreText(id: string, key?: string): Promise<{ meta: string; score: string }> {
  if (!FLAT_ID.test(id)) throw new HttpError(400, 'Not a flat.io score id');
  const q = key && /^[0-9a-f]{20,200}$/.test(key) ? `?sharingKey=${key}` : '';
  mayAsk('flat');
  const base = `https://api.flat.io/v2/scores/${id}`;
  const [meta, score] = await Promise.all([fetchText(base + q, 'flat'), fetchText(`${base}/revisions/last/json${q}`, 'flat')]);
  return { meta, score };
}

/** A public (or shared, with its sharingKey) flat.io score: metadata plus the score JSON. */
export async function flatScore(id: string, key?: string): Promise<{ meta: unknown; score: unknown }> {
  if (!FLAT_ID.test(id)) throw new HttpError(400, 'Not a flat.io score id');
  mayAsk('flat');
  const q = key && /^[0-9a-f]{20,200}$/.test(key) ? `?sharingKey=${key}` : '';
  return cached(`flat:${id}${q}`, async () => {
    const t = await flatScoreText(id, key);
    return { meta: JSON.parse(t.meta), score: JSON.parse(t.score) };
  });
}

const isGzip = (b: Uint8Array) => b[0] === 0x1f && b[1] === 0x8b;

async function gunzip(b: Uint8Array): Promise<string> {
  const stream = new Blob([b]).stream().pipeThrough(new DecompressionStream('gzip'));
  return new Response(stream).text();
}

/**
 * A Songsterr part, unparsed: the song's metadata (parsed: it names the part's file) and the part's
 * JSON text. The Worker passes the part through without parsing it.
 */
export async function songsterrText(id: number, part?: number): Promise<{ meta: any; part: string; partIndex: number }> {
  if (!Number.isInteger(id) || id <= 0) throw new HttpError(400, 'Bad song id');
  mayAsk('songsterr');
  const meta: any = JSON.parse(await fetchText(`https://www.songsterr.com/api/meta/${id}`, 'songsterr'));
  const tracks: any[] = meta.tracks ?? [];
  const idx = part !== undefined && part >= 0 && part < tracks.length ? part : (meta.popularTrackGuitar ?? meta.defaultTrack ?? 0);
  const url = `https://dqsljvtekg760.cloudfront.net/${id}/${meta.revisionId}/${meta.image}/${idx}.json`;
  const res = await ask(url, { 'User-Agent': UA }, 'songsterr');
  const buf = new Uint8Array(await res.arrayBuffer());
  // Stored gzipped, sometimes without a Content-Encoding header.
  const text = isGzip(buf) ? await gunzip(buf) : new TextDecoder().decode(buf);
  return { meta, part: text, partIndex: idx };
}

/** A Songsterr transcription: song metadata plus one part (track) as JSON. Loaded live, never stored. */
export async function songsterr(id: number, part?: number): Promise<{ meta: unknown; part: unknown; partIndex: number }> {
  if (!Number.isInteger(id) || id <= 0) throw new HttpError(400, 'Bad song id');
  mayAsk('songsterr');
  return cached(`ss:${id}:${part ?? ''}`, async () => {
    const t = await songsterrText(id, part);
    return { meta: t.meta, part: JSON.parse(t.part), partIndex: t.partIndex };
  });
}

/** Songsterr's search hits as its API gives them (with each song's tracks: names, instruments, views). */
export async function songsterrHits(q: string): Promise<any[]> {
  mayAsk('songsterr');
  return cached(`ss-hits:${q}`, async () => {
    const list: unknown = JSON.parse(await fetchText(`https://www.songsterr.com/api/songs?pattern=${encodeURIComponent(q)}&size=10`, 'songsterr'));
    return Array.isArray(list) ? list : [];
  });
}

export async function songsterrSearch(q: string): Promise<{ id: number; artist: string; title: string }[]> {
  const list = await songsterrHits(q);
  return list.filter((s) => s.hasPlayer !== false).map((s) => ({ id: s.songId, artist: s.artist, title: s.title }));
}

export interface SongsterrVideoPoints {
  videoId: string;
  points: number[];
  /** True when Songsterr marked this entry as the main official recording (feature === null). */
  official: boolean;
  /** Approximate end time (seconds) implied by the last bar point. */
  durationSec: number;
}

/**
 * Pick the best official bar-timestamp track from Songsterr's `/api/video-points/{id}/{rev}/list`
 * response. Official recording (`feature === null && status === 'done'`) wins; otherwise the first
 * done entry with valid strictly non-decreasing points.
 */
export function parseSongsterrVideoPoints(raw: unknown): SongsterrVideoPoints | null {
  if (!Array.isArray(raw)) return null;
  const valid = raw
    .filter((x: any) => x && typeof x.videoId === 'string' && /^[\w-]{11}$/.test(x.videoId) && x.status === 'done' && Array.isArray(x.points) && x.points.length >= 4)
    .map((x: any) => {
      const pts = (x.points as unknown[]).map(Number);
      if (!pts.every((n) => Number.isFinite(n) && n >= 0)) return null;
      // Reject non-monotonic point arrays
      let drops = 0;
      for (let i = 1; i < pts.length; i++) if (pts[i] < pts[i - 1] - 0.05) drops++;
      if (drops > 0) return null;
      const official = x.feature === null || x.feature === undefined;
      return {
        videoId: x.videoId as string,
        points: pts,
        official,
        durationSec: Math.round(pts[pts.length - 1] * 10) / 10,
      };
    })
    .filter((x): x is SongsterrVideoPoints => x !== null);
  return valid.find((v) => v.official) ?? valid[0] ?? null;
}

/**
 * Songsterr's human-verified per-bar timestamps (`points[i]` = start of bar i in seconds) for the
 * official YouTube recording (`videoId`). Returns null when unavailable.
 */
export async function songsterrVideoPoints(id: number, revisionId: number | string): Promise<SongsterrVideoPoints | null> {
  if (!Number.isInteger(id) || id <= 0 || !revisionId || !siteOn('songsterr')) return null;
  return cached(`ss-vp:${id}:${revisionId}`, async () => {
    try {
      const raw: unknown = JSON.parse(await fetchText(`https://www.songsterr.com/api/video-points/${id}/${revisionId}/list`, 'songsterr'));
      return parseSongsterrVideoPoints(raw);
    } catch {
      return null;
    }
  });
}

/* ---------------- LRCLIB (open, zero-scraping synced lyrics) ---------------- */

export interface LrcLineRaw {
  start: number;
  end: number;
  text: string;
}

export interface LrcResult {
  source: 'lrclib';
  /** The version's number at LRCLIB. */
  id?: number;
  matched: string;
  durationSec: number | null;
  lines: LrcLineRaw[];
}

const LRC_TAG = /\[(\d{1,3}):(\d{2}(?:\.\d{1,3})?)\]/g;

/** Parse LRC-formatted timestamped text (`[mm:ss.xx] line`) into sorted `[start, end, text]` entries. */
export function parseLrc(lrcText: string, durationSec?: number | null): LrcLineRaw[] {
  const raw: { t: number; text: string }[] = [];
  for (const line of lrcText.split(/\r?\n/)) {
    LRC_TAG.lastIndex = 0;
    const times: number[] = [];
    let m: RegExpExecArray | null;
    while ((m = LRC_TAG.exec(line))) times.push(Number(m[1]) * 60 + Number(m[2]));
    if (!times.length) continue;
    const text = line.replace(LRC_TAG, '').trim();
    for (const t of times) raw.push({ t, text });
  }
  raw.sort((a, b) => a.t - b.t);
  const out: LrcLineRaw[] = [];
  for (let i = 0; i < raw.length; i++) {
    const { t, text } = raw[i];
    if (!text) continue;
    const nextT = i + 1 < raw.length ? raw[i + 1].t : durationSec && durationSec > t ? durationSec : t + 4.5;
    let end = Math.min(Math.max(t + 0.6, nextT - 0.05), t + 9.0);
    if (durationSec && durationSec > t + 0.2) end = Math.min(end, durationSec);
    if (end > t + 0.15) out.push({ start: Math.round(t * 1000) / 1000, end: Math.round(end * 1000) / 1000, text });
  }
  return out;
}

const normWords = (s: string) =>
  s
    .toLowerCase()
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim();

const fetchLrc = async (url: string): Promise<any> => {
  const res = await fetch(url, { headers: { 'User-Agent': UA, Accept: 'application/json' } });
  if (!res.ok) return null;
  return res.json();
};
const numbered = (x: any) => (Number.isInteger(x?.id) ? { id: x.id as number } : {});
const versionOf = (x: any, durationSec?: number | null): LrcResult | null => {
  const lines = x?.syncedLyrics ? parseLrc(String(x.syncedLyrics), durationSec ?? (Number(x.duration) || null)) : [];
  return lines.length < 2 ? null : { source: 'lrclib', ...numbered(x), matched: `${x.artistName ?? ''} – ${x.trackName ?? ''}`, durationSec: typeof x.duration === 'number' ? x.duration : null, lines };
};

/** The version a lyrics request names, if it does: a whole number. */
export const versionAsked = (v: string | null): number | null => (v !== null && /^[1-9]\d{0,11}$/.test(v) ? Number(v) : null);

/** One of LRCLIB's versions of a song, by its number there. */
export async function lrclibVersion(id: number, durationSec?: number | null): Promise<LrcResult | null> {
  return cached(`lrclib#${id}|${durationSec ? Math.round(durationSec) : ''}`, async () => versionOf(await fetchLrc(`https://lrclib.net/api/get/${id}`), durationSec));
}

/** The words of one of them without their times, as they were written down: where it isn't known when they are sung. */
export async function lrclibPlain(id: number): Promise<(LrcResult & { plain: string }) | null> {
  return cached(`lrclib#${id}|plain`, async () => {
    const x = await fetchLrc(`https://lrclib.net/api/get/${id}`);
    const plain = typeof x?.plainLyrics === 'string' ? x.plainLyrics.trim() : '';
    return plain ? { source: 'lrclib', ...numbered(x), matched: `${x.artistName ?? ''} – ${x.trackName ?? ''}`, durationSec: typeof x.duration === 'number' ? x.duration : null, lines: [], plain } : null;
  });
}

/**
 * Every version of a song LRCLIB has with times, whatever its length, one of each that say the same: for placing them on
 * a recording that is another cut (server/pipeline/lyricsPlace.ts). Only those by the song's own artist, with its title.
 */
export async function lrclibVersions(artist: string, song: string, durationSec?: number | null): Promise<LrcResult[]> {
  const words = (s: string) => new Set(normWords(s).split(' ').filter(Boolean));
  const [a, t] = [words(artist), words(song)];
  const found = new Map<string, LrcResult>();
  for (const q of [new URLSearchParams({ track_name: song, artist_name: artist }), new URLSearchParams({ q: `${artist} ${song}` })]) {
    const arr = await fetchLrc(`https://lrclib.net/api/search?${q}`).catch(() => null);
    for (const x of Array.isArray(arr) ? arr : []) {
      const [xa, xt] = [words(String(x?.artistName ?? '')), words(String(x?.trackName ?? ''))];
      if (![...a].every((w) => xa.has(w) || xt.has(w)) || ![...t].every((w) => xt.has(w))) continue;
      const v = versionOf(x, durationSec);
      const key = v && v.lines.map((l) => `${l.start.toFixed(1)} ${l.text}`).join('\n');
      const had = key && found.get(key);
      if (v?.id && key && (!had || v.id < had.id!)) found.set(key, v);
    }
  }
  return [...found.values()].sort((x, y) => x.id! - y.id!);
}

/**
 * Fetch time-synced lyrics live from LRCLIB (lrclib.net, open-source REST API, zero scraping).
 * Never stored in the repo; duration-checked against the recording when known.
 */
export async function lrclibLyrics(artist: string, song: string, durationSec?: number | null): Promise<LrcResult | null> {
  const a0 = artist.trim();
  const s0 = song.trim();
  if (!s0) return null;
  const durKey = durationSec && Number.isFinite(durationSec) ? Math.round(durationSec) : '';
  return cached(`lrclib:${a0.toLowerCase()}|${s0.toLowerCase()}|${durKey}`, async () => {
    const okDur = (cand: any) => !durationSec || !cand?.duration || Math.abs(Number(cand.duration) - durationSec) <= 14;
    /** How far a version's length is from the recording's (0 when either isn't known). */
    const off = (dur: unknown) => (durationSec && typeof dur === 'number' ? Math.abs(dur - durationSec) : 0);
    const cleanA = a0.replace(FEAT_TAIL, '').trim();
    const cleanS = s0.replace(PAREN_NOISE, ' ').replace(FEAT_TAIL, '').replace(/\s+/g, ' ').trim();
    const genericA = !cleanA || GENERIC_ARTIST.test(cleanA);

    // 1. Exact /api/get when we have a real artist name. It answers with any version of the song: one as
    // long as the recording is taken as it is, another (Wicked Game's 303 s cut for the 290 s recording,
    // sung 6 s later) only when the search below has none closer.
    let otherLength: LrcResult | null = null;
    if (!genericA) {
      const q = new URLSearchParams({ artist_name: cleanA, track_name: cleanS });
      const exact = await fetchLrc(`https://lrclib.net/api/get?${q}`).catch(() => null);
      if (exact?.syncedLyrics && okDur(exact)) {
        const lines = parseLrc(String(exact.syncedLyrics), durationSec ?? (Number(exact.duration) || null));
        if (lines.length >= 2) {
          const found: LrcResult = {
            source: 'lrclib' as const,
            ...numbered(exact),
            matched: `${exact.artistName ?? cleanA} – ${exact.trackName ?? cleanS}`,
            durationSec: typeof exact.duration === 'number' ? exact.duration : null,
            lines,
          };
          if (off(found.durationSec) <= 2) return found;
          otherLength = found;
        }
      }
    }

    // 2. Fallback /api/search using cleaned queries (handles movie prefixes, punctuation, artist variants)
    const queries = cleanSearchQueries(a0, s0);
    const tWords = new Set(normWords(cleanS.replace(/^.+?\s+[-–—]\s+/, '')).split(' ').filter(Boolean));
    const aWords = new Set(normWords(cleanA).split(' ').filter(Boolean));

    for (const qStr of queries.slice(0, 2)) {
      const arr = await fetchLrc(`https://lrclib.net/api/search?${new URLSearchParams({ q: qStr })}`).catch(() => null);
      if (!Array.isArray(arr) || !arr.length) continue;
      let best: { cand: any; score: number } | null = null;
      for (const cand of arr) {
        if (!cand?.syncedLyrics) continue;
        const ctWords = new Set(normWords(String(cand.trackName ?? '')).split(' ').filter(Boolean));
        if (!tWords.size || !ctWords.size) continue;
        const tHit = [...tWords].filter((w) => ctWords.has(w)).length;
        const tOverlap = tHit / Math.max(1, new Set([...tWords, ...ctWords]).size);
        if (tOverlap < 0.45) continue;
        let sc = tOverlap * 10;
        if (!genericA && aWords.size) {
          const caWords = new Set(normWords(String(cand.artistName ?? '')).split(' ').filter(Boolean));
          const aHit = [...aWords].filter((w) => caWords.has(w)).length;
          sc += aHit ? (aHit / Math.max(1, new Set([...aWords, ...caWords]).size)) * 5 : -3;
        }
        if (durationSec && typeof cand.duration === 'number') {
          const diff = Math.abs(cand.duration - durationSec);
          if (diff > 18) continue;
          sc -= diff * 0.35;
        }
        if (!best || sc > best.score) best = { cand, score: sc };
      }
      if (best && best.score >= 4) {
        const lines = parseLrc(String(best.cand.syncedLyrics), durationSec ?? (Number(best.cand.duration) || null));
        if (otherLength && off(best.cand.duration) >= off(otherLength.durationSec)) return otherLength;
        if (lines.length >= 2) {
          return {
            source: 'lrclib' as const,
            ...numbered(best.cand),
            matched: `${best.cand.artistName ?? ''} – ${best.cand.trackName ?? ''}`.replace(/^\s*–\s*|\s*–\s*$/g, ''),
            durationSec: typeof best.cand.duration === 'number' ? best.cand.duration : null,
            lines,
          };
        }
      }
    }
    return otherLength;
  });
}
