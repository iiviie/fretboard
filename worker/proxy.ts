/**
 * The upstream reads (UG search and tabs, flat.io scores, Songsterr, YouTube search, a song's
 * related views from server/related.ts) through server/sources.ts, each answer kept in
 * Cloudflare's cache (search / YouTube an hour, the rest a day; a related answer missing a source
 * that failed only 10 minutes). Large answers (a score, a Songsterr part) are passed through as
 * text, never parsed and written out again: the free plan gives a request 10 ms of CPU.
 *
 * A site that doesn't let itself be read (server/sources.ts `useSites`) is refused here with 403
 * `{ error, refused }`, before the cache is looked in.
 */
import { flatScoreText, getTab, HttpError, lrclibLyrics, lrclibPlain, lrclibVersion, versionAsked, Refused, search, siteOn, songsterrHits, songsterrSearch, songsterrText, useMemoryCache, youtube } from '../server/sources';
import { refusedWords, type Site } from '../src/lib/sites';
import { trimHits } from '../src/lib/related';
import { isUgUrl, normalizeUgUrl } from '../src/lib/ugUrl';
import { related, relatedKey, relatedQuery } from '../server/related';
import { error, jsonText } from './http';

// One isolate serves many requests: the Cache API keeps answers instead of the isolate's memory.
useMemoryCache(false);

const HOUR = 3600;
const DAY = 24 * HOUR;
/** How long an answer missing a source (one that failed this time) is kept. */
const PARTIAL = 10 * 60;

export interface Proxied {
  /** The cache key's path and query (normalised). */
  key: string;
  ttl: number;
  /** The answer as JSON text, or with its own lifetime when it shouldn't be kept for `ttl`. */
  load: () => Promise<string | { text: string; ttl: number }>;
}

/** The site a route's answer is read from. */
const READS: Record<string, Site> = {
  '/api/search': 'ug',
  '/api/tab': 'ug',
  '/api/flat': 'flat',
  '/api/songsterr': 'songsterr',
  '/api/songsterr/hits': 'songsterr',
  '/api/songsterr/search': 'songsterr',
};

/** A site's no, as an answer: the sentence, and which site, so the page can say where the tab still is. */
const refused = (site: Site) => error(403, refusedWords(site), { refused: site });

/** Which upstream read this request is, or an error answer. */
export function proxied(u: URL): Proxied | Response | null {
  // Here, not in `load`: a copy kept from when the site was read isn't served either.
  const from = READS[u.pathname];
  if (from && !siteOn(from)) return refused(from);
  const q = (u.searchParams.get('q') ?? '').trim();
  const qs = (o: Record<string, string | number | undefined>) =>
    new URLSearchParams(Object.entries(o).filter((e): e is [string, string | number] => e[1] !== undefined).map(([k, v]) => [k, String(v)])).toString();
  switch (u.pathname) {
    case '/api/search': {
      if (!q) return error(400, 'Missing q');
      // Pages 1–50 (anything else is the nearest), so a stray value can't make a new cache key.
      const page = Math.min(50, Math.max(1, Math.trunc(Number(u.searchParams.get('page'))) || 1));
      return { key: `search?${qs({ q, page })}`, ttl: HOUR, load: async () => JSON.stringify(await search(q, page)) };
    }
    case '/api/youtube':
      if (!q) return error(400, 'Missing q');
      return { key: `youtube?${qs({ q })}`, ttl: HOUR, load: async () => JSON.stringify(await youtube(q)) };
    case '/api/related': {
      let a: { artist: string; song: string };
      try {
        a = relatedQuery(u.searchParams.get('artist'), u.searchParams.get('song'));
      } catch (e) {
        return error(400, (e as Error).message);
      }
      return {
        key: `related?${qs({ k: relatedKey(a.artist, a.song) })}`,
        ttl: DAY,
        load: async () => {
          const r = await related(a.artist, a.song);
          return { text: JSON.stringify(r), ttl: r.partial ? PARTIAL : DAY };
        },
      };
    }
    case '/api/lyrics': {
      const song = (u.searchParams.get('song') ?? '').trim();
      const artist = (u.searchParams.get('artist') ?? '').trim();
      if (!song) return error(400, 'Missing song');
      const rawDur = u.searchParams.get('duration');
      const dur = rawDur !== null && rawDur !== '' && Number.isFinite(Number(rawDur)) ? Math.round(Number(rawDur)) : undefined;
      const version = versionAsked(u.searchParams.get('version'));
      if (version && u.searchParams.get('plain') === '1')
        return {
          key: `lyrics2?${qs({ version, plain: 1 })}`,
          ttl: DAY,
          load: async () => {
            const r = await lrclibPlain(version);
            return { text: JSON.stringify(r ?? { source: 'none', lines: [] }), ttl: r ? DAY : PARTIAL };
          },
        };
      return {
        key: version ? `lyrics2?${qs({ version, dur })}` : `lyrics2?${qs({ artist: artist.toLowerCase(), song: song.toLowerCase(), dur })}`,
        ttl: DAY,
        load: async () => {
          const r = await (version ? lrclibVersion(version, dur ?? null) : lrclibLyrics(artist, song, dur ?? null));
          return { text: JSON.stringify(r ?? { source: 'none', lines: [] }), ttl: r ? DAY : PARTIAL };
        },
      };
    }
    case '/api/songsterr/hits':
      if (!q) return error(400, 'Missing q');
      return { key: `songsterr-hits?${qs({ q })}`, ttl: HOUR, load: async () => JSON.stringify(trimHits(await songsterrHits(q))) };
    case '/api/songsterr/search':
      if (!q) return error(400, 'Missing q');
      return { key: `songsterr-search?${qs({ q })}`, ttl: HOUR, load: async () => JSON.stringify(await songsterrSearch(q)) };
    case '/api/tab': {
      // One key per tab, however the link was written (www., http:, a query or a hash).
      const raw = u.searchParams.get('url') ?? '';
      const url = isUgUrl(raw) ? normalizeUgUrl(raw) : raw;
      return { key: `tab?${qs({ url })}`, ttl: DAY, load: async () => JSON.stringify(await getTab(url)) };
    }
    case '/api/flat': {
      const id = u.searchParams.get('id') ?? '';
      const key = u.searchParams.get('key') ?? undefined;
      return {
        key: `flat?${qs({ id, key })}`,
        ttl: DAY,
        load: async () => {
          const t = await flatScoreText(id, key);
          return `{"meta":${jsonObject(t.meta)},"score":${jsonObject(t.score)}}`;
        },
      };
    }
    case '/api/songsterr': {
      const id = Number(u.searchParams.get('id'));
      const p = u.searchParams.get('part');
      // A part is a small whole number (0–63), or not given.
      if (p !== null && p !== '' && !/^\d{1,2}$/.test(p)) return error(400, 'part is a whole number from 0 to 63');
      const part = p === null || p === '' ? undefined : Number(p);
      if (part !== undefined && part > 63) return error(400, 'part is a whole number from 0 to 63');
      return {
        key: `songsterr?${qs({ id, part })}`,
        ttl: DAY,
        load: async () => {
          const t = await songsterrText(id, part);
          return `{"meta":${JSON.stringify(t.meta)},"part":${jsonObject(t.part)},"partIndex":${JSON.stringify(t.partIndex)}}`;
        },
      };
    }
  }
  return null;
}

/** Upstream JSON passed through: only checked to be an object or a list (never parsed). */
function jsonObject(text: string): string {
  const t = text.trim();
  if (!((t.startsWith('{') && t.endsWith('}')) || (t.startsWith('[') && t.endsWith(']')))) throw new HttpError(502, 'the site it’s on sent something unreadable. Try again in a while');
  return t;
}

const CACHE_HOST = 'https://upstream.fretboard.cache/';

export async function proxy(p: Proxied, ctx: ExecutionContext): Promise<Response> {
  const cache = (caches as unknown as { default: Cache }).default;
  const key = new Request(CACHE_HOST + p.key);
  const hit = await cache.match(key);
  if (hit) return new Response(hit.body, { status: 200, headers: { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'private, max-age=300', 'X-Cache': 'hit' } });
  let text: string;
  let ttl = p.ttl;
  try {
    const got = await p.load();
    if (typeof got === 'string') text = got;
    else ({ text, ttl } = got);
  } catch (e) {
    if (e instanceof Refused) return refused(e.site);
    const status = e instanceof HttpError ? e.status : 502;
    return error(status, e instanceof HttpError ? e.message : 'Request failed');
  }
  ctx.waitUntil(cache.put(key, new Response(text, { headers: { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': `public, max-age=${ttl}` } })));
  return jsonText(text, 200, { 'Cache-Control': 'private, max-age=300', 'X-Cache': 'miss' });
}
