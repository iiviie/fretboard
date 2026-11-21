/**
 * Server-side helpers that read public Ultimate Guitar pages, flat.io scores and
 * YouTube search results, and return only the data the app needs. Runs inside the Vite dev /
 * preview server (see vite.config.ts), so the browser never loads UG's ads.
 */
import type { IncomingMessage, ServerResponse } from 'node:http';
import { isTrackId, parseLevels } from '../src/lib/stems';
import { AudioError, audioFile, ensureStems, ensureTrack, renderMix, serveFile, startStems, stemStatus, sync, trackInfo } from './audio';

const UA =
  'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0 Safari/537.36';

const cache = new Map<string, { at: number; value: unknown }>();
const TTL = 1000 * 60 * 30;

async function cached<T>(key: string, fn: () => Promise<T>): Promise<T> {
  const hit = cache.get(key);
  if (hit && Date.now() - hit.at < TTL) return hit.value as T;
  const value = await fn();
  cache.set(key, { at: Date.now(), value });
  return value;
}

async function fetchText(url: string): Promise<string> {
  const res = await fetch(url, { headers: { 'User-Agent': UA, 'Accept-Language': 'en-US,en;q=0.9' } });
  if (!res.ok) throw new HttpError(res.status === 404 ? 404 : 502, `Upstream returned ${res.status}`);
  return res.text();
}

class HttpError extends Error {
  constructor(
    public status: number,
    message: string,
  ) {
    super(message);
  }
}

function decodeEntities(s: string): string {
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
  if (!m) throw new HttpError(502, 'Could not find tab data on the page');
  return JSON.parse(decodeEntities(m[1]));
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
}

const PLAYABLE_TYPES = new Set(['Chords', 'Tabs', 'Bass Tabs', 'Ukulele Chords']);

export async function search(q: string, page = 1): Promise<{ results: SearchHit[]; pages: number }> {
  const url = `https://www.ultimate-guitar.com/search.php?search_type=title&value=${encodeURIComponent(q)}&page=${page}`;
  return cached(url, async () => {
    const store = extractStore(await fetchText(url));
    const data = store?.store?.page?.data ?? {};
    const results: SearchHit[] = (data.results ?? [])
      // "Official"/"Pro" entries are paywalled app links, not readable tabs.
      .filter((r: any) => r && PLAYABLE_TYPES.has(r.type) && typeof r.tab_url === 'string' && r.tab_url.includes('tabs.ultimate-guitar.com/tab/'))
      .map((r: any) => ({
        id: r.id,
        song: r.song_name,
        artist: r.artist_name,
        type: r.type,
        rating: Number(r.rating) || 0,
        votes: Number(r.votes) || 0,
        version: Number(r.version) || 1,
        key: r.tonality_name || '',
        url: r.tab_url,
      }));
    return { results, pages: Number(data.pagination?.total) || 1 };
  });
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
  versions: { url: string; version: number; rating: number; votes: number; type: string }[];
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
  return cached(url, async () => {
    const store = extractStore(await fetchText(url));
    const data = store?.store?.page?.data ?? {};
    const tab = data.tab ?? {};
    const view = data.tab_view ?? {};
    const content = view.wiki_tab?.content;
    if (typeof content !== 'string') throw new HttpError(422, 'This tab has no readable text (it may be a Pro/Official tab)');
    return {
      url,
      song: tab.song_name ?? '',
      artist: tab.artist_name ?? '',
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
    };
  });
}

/** Readable versions of the same song (the current one included, paywalled ones left out). */
function versionsOf(url: string, tab: any, list: any[] | undefined) {
  const all = (list ?? [])
    .filter((v: any) => typeof v.tab_url === 'string' && isUgTabUrl(v.tab_url) && PLAYABLE_TYPES.has(v.type))
    .map((v: any) => ({ url: v.tab_url as string, version: Number(v.version) || 1, rating: Number(v.rating) || 0, votes: Number(v.votes) || 0, type: v.type as string }));
  if (!all.some((v) => v.url === url))
    all.push({ url, version: Number(tab.version) || 1, rating: Number(tab.rating) || 0, votes: Number(tab.votes) || 0, type: tab.type ?? 'Chords' });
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

/** A public (or shared, with its sharingKey) flat.io score: metadata plus the score JSON. */
export async function flatScore(id: string, key?: string): Promise<{ meta: unknown; score: unknown }> {
  if (!FLAT_ID.test(id)) throw new HttpError(400, 'Not a flat.io score id');
  const q = key && /^[0-9a-f]{20,200}$/.test(key) ? `?sharingKey=${key}` : '';
  return cached(`flat:${id}${q}`, async () => {
    const base = `https://api.flat.io/v2/scores/${id}`;
    const [meta, score] = await Promise.all([fetchText(base + q), fetchText(`${base}/revisions/last/json${q}`)]);
    return { meta: JSON.parse(meta), score: JSON.parse(score) };
  });
}

/** A Songsterr transcription: song metadata plus one part (track) as JSON. Loaded live, never stored. */
export async function songsterr(id: number, part?: number): Promise<{ meta: unknown; part: unknown; partIndex: number }> {
  if (!Number.isInteger(id) || id <= 0) throw new HttpError(400, 'Bad song id');
  return cached(`ss:${id}:${part ?? ''}`, async () => {
    const meta: any = JSON.parse(await fetchText(`https://www.songsterr.com/api/meta/${id}`));
    const tracks: any[] = meta.tracks ?? [];
    const idx = part !== undefined && part >= 0 && part < tracks.length ? part : (meta.popularTrackGuitar ?? meta.defaultTrack ?? 0);
    const url = `https://dqsljvtekg760.cloudfront.net/${id}/${meta.revisionId}/${meta.image}/${idx}.json`;
    const res = await fetch(url, { headers: { 'User-Agent': UA } });
    if (!res.ok) throw new HttpError(502, `Songsterr part returned ${res.status}`);
    const buf = Buffer.from(await res.arrayBuffer());
    // Stored gzipped, sometimes without a Content-Encoding header.
    const text = buf[0] === 0x1f && buf[1] === 0x8b ? (await import('node:zlib')).gunzipSync(buf).toString('utf8') : buf.toString('utf8');
    return { meta, part: JSON.parse(text), partIndex: idx };
  });
}

export async function songsterrSearch(q: string): Promise<{ id: number; artist: string; title: string }[]> {
  return cached(`ss-search:${q}`, async () => {
    const list: any[] = JSON.parse(await fetchText(`https://www.songsterr.com/api/songs?pattern=${encodeURIComponent(q)}&size=10`));
    return list.filter((s) => s.hasPlayer !== false).map((s) => ({ id: s.songId, artist: s.artist, title: s.title }));
  });
}

function body(req: IncomingMessage): Promise<string> {
  return new Promise((ok, fail) => {
    let s = '';
    req.on('data', (d) => {
      s += d;
      if (s.length > 2_000_000) fail(new HttpError(413, 'Too large'));
    });
    req.on('end', () => ok(s));
    req.on('error', fail);
  });
}

function send(res: ServerResponse, status: number, body: unknown) {
  // Too late for a JSON answer once a file has started streaming: just drop the connection.
  if (res.headersSent) return void res.destroy();
  res.statusCode = status;
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  res.end(JSON.stringify(body));
}

/** Connect-style middleware mounted at /api. */
export async function apiMiddleware(req: IncomingMessage, res: ServerResponse, next: () => void) {
  if (!req.url?.startsWith('/api/')) return next();
  const u = new URL(req.url, 'http://local');
  try {
    if (u.pathname === '/api/search') {
      const q = (u.searchParams.get('q') ?? '').trim();
      if (!q) return send(res, 400, { error: 'Missing q' });
      return send(res, 200, await search(q, Number(u.searchParams.get('page')) || 1));
    }
    if (u.pathname === '/api/tab') {
      return send(res, 200, await getTab(u.searchParams.get('url') ?? ''));
    }
    if (u.pathname === '/api/flat') {
      return send(res, 200, await flatScore(u.searchParams.get('id') ?? '', u.searchParams.get('key') ?? undefined));
    }
    if (u.pathname === '/api/songsterr') {
      const part = u.searchParams.get('part');
      return send(res, 200, await songsterr(Number(u.searchParams.get('id')), part === null ? undefined : Number(part)));
    }
    if (u.pathname === '/api/songsterr/search') {
      const q = (u.searchParams.get('q') ?? '').trim();
      if (!q) return send(res, 400, { error: 'Missing q' });
      return send(res, 200, await songsterrSearch(q));
    }
    if (u.pathname === '/api/track') {
      const artist = (u.searchParams.get('artist') ?? '').trim();
      const title = (u.searchParams.get('title') ?? '').trim();
      if (!artist || !title) return send(res, 400, { error: 'Missing artist or title' });
      const track = await ensureTrack(artist, title);
      if (!track) return send(res, 502, { error: 'No recording for this song' });
      return send(res, 200, track);
    }
    if (u.pathname.startsWith('/api/audio/')) {
      const [id, stem] = u.pathname.slice(11).split('/');
      const { file, type } = audioFile(id, stem);
      return serveFile(req, res, file, type);
    }
    if (u.pathname.startsWith('/api/stems/')) {
      // The mixer's stems: GET is the status, POST starts splitting (and returns at once).
      const id = u.pathname.slice(11);
      if (!isTrackId(id)) return send(res, 400, { error: 'Bad track' });
      if (req.method === 'POST') return send(res, 200, startStems(id));
      if (!trackInfo(id)) return send(res, 404, { error: 'Unknown track' });
      return send(res, 200, stemStatus(id));
    }
    if (u.pathname.startsWith('/api/mix/')) {
      const id = u.pathname.slice(9);
      if (!isTrackId(id)) return send(res, 400, { error: 'Bad track' });
      const format = u.searchParams.get('format') ?? 'm4a';
      if (format !== 'm4a' && format !== 'wav') return send(res, 400, { error: 'Format must be m4a or wav' });
      let levels;
      try {
        levels = parseLevels(u.searchParams.get('levels') ?? '');
      } catch (e) {
        return send(res, 400, { error: (e as Error).message });
      }
      const { file, type, name } = await renderMix(id, levels, format);
      return serveFile(req, res, file, type, name);
    }
    if (u.pathname === '/api/stems' && req.method === 'POST') {
      const id = u.searchParams.get('id') ?? '';
      if (!trackInfo(id)) return send(res, 404, { error: 'Unknown track' });
      return send(res, 200, { stems: await ensureStems(id) });
    }
    if (u.pathname === '/api/sync' && req.method === 'POST') {
      return send(res, 200, await sync(JSON.parse(await body(req))));
    }
    if (u.pathname === '/api/youtube') {
      const q = (u.searchParams.get('q') ?? '').trim();
      if (!q) return send(res, 400, { error: 'Missing q' });
      return send(res, 200, await youtube(q));
    }
    return send(res, 404, { error: 'Not found' });
  } catch (e) {
    const status = e instanceof HttpError || e instanceof AudioError ? e.status : 502;
    return send(res, status, { error: e instanceof Error ? e.message : 'Request failed' });
  }
}
