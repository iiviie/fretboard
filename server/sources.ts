/**
 * The upstream readers: public Ultimate Guitar pages, flat.io scores, Songsterr transcriptions and
 * YouTube search results, reduced to the data the app needs. Runtime-neutral (fetch, no node:
 * imports), so the local dev server (server/ug.ts) and the Cloudflare Worker (worker/) share them.
 *
 * Answers are kept in memory for 30 minutes by default; the Worker turns that off
 * (`useMemoryCache(false)`) and caches whole responses with the Cache API instead.
 */

export const UA =
  'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0 Safari/537.36';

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

export async function fetchText(url: string): Promise<string> {
  const res = await fetch(url, { headers: { 'User-Agent': UA, 'Accept-Language': 'en-US,en;q=0.9' } });
  if (!res.ok) throw new HttpError(res.status === 404 ? 404 : 502, `Upstream returned ${res.status}`);
  return res.text();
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
  /** What the version covers when it isn't the whole song ("intro", "solo"); "" or "album" for the whole song. */
  part: string;
  /** Transcribed from a live performance, not the studio recording. */
  live: boolean;
}

/** UG's `part` and `recording.performance`, as read for a search result or a version. */
const coverage = (r: any) => ({ part: typeof r?.part === 'string' ? r.part : '', live: !!r?.recording?.performance });

const PLAYABLE_TYPES = new Set(['Chords', 'Tabs', 'Bass Tabs', 'Ukulele Chords']);

export async function search(q: string, page = 1): Promise<{ results: SearchHit[]; pages: number }> {
  const url = `https://www.ultimate-guitar.com/search.php?search_type=title&value=${encodeURIComponent(q)}&page=${page}`;
  return cached(url, async () => {
    const store = extractStore(await fetchText(url));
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
      song: r.song_name,
      artist: r.artist_name,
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
  const base = `https://api.flat.io/v2/scores/${id}`;
  const [meta, score] = await Promise.all([fetchText(base + q), fetchText(`${base}/revisions/last/json${q}`)]);
  return { meta, score };
}

/** A public (or shared, with its sharingKey) flat.io score: metadata plus the score JSON. */
export async function flatScore(id: string, key?: string): Promise<{ meta: unknown; score: unknown }> {
  if (!FLAT_ID.test(id)) throw new HttpError(400, 'Not a flat.io score id');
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
  const meta: any = JSON.parse(await fetchText(`https://www.songsterr.com/api/meta/${id}`));
  const tracks: any[] = meta.tracks ?? [];
  const idx = part !== undefined && part >= 0 && part < tracks.length ? part : (meta.popularTrackGuitar ?? meta.defaultTrack ?? 0);
  const url = `https://dqsljvtekg760.cloudfront.net/${id}/${meta.revisionId}/${meta.image}/${idx}.json`;
  const res = await fetch(url, { headers: { 'User-Agent': UA } });
  if (!res.ok) throw new HttpError(502, `Songsterr part returned ${res.status}`);
  const buf = new Uint8Array(await res.arrayBuffer());
  // Stored gzipped, sometimes without a Content-Encoding header.
  const text = isGzip(buf) ? await gunzip(buf) : new TextDecoder().decode(buf);
  return { meta, part: text, partIndex: idx };
}

/** A Songsterr transcription: song metadata plus one part (track) as JSON. Loaded live, never stored. */
export async function songsterr(id: number, part?: number): Promise<{ meta: unknown; part: unknown; partIndex: number }> {
  if (!Number.isInteger(id) || id <= 0) throw new HttpError(400, 'Bad song id');
  return cached(`ss:${id}:${part ?? ''}`, async () => {
    const t = await songsterrText(id, part);
    return { meta: t.meta, part: JSON.parse(t.part), partIndex: t.partIndex };
  });
}

/** Songsterr's search hits as its API gives them (with each song's tracks: names, instruments, views). */
export async function songsterrHits(q: string): Promise<any[]> {
  return cached(`ss-hits:${q}`, async () => {
    const list: unknown = JSON.parse(await fetchText(`https://www.songsterr.com/api/songs?pattern=${encodeURIComponent(q)}&size=10`));
    return Array.isArray(list) ? list : [];
  });
}

export async function songsterrSearch(q: string): Promise<{ id: number; artist: string; title: string }[]> {
  const list = await songsterrHits(q);
  return list.filter((s) => s.hasPlayer !== false).map((s) => ({ id: s.songId, artist: s.artist, title: s.title }));
}
