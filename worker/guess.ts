/**
 * Songs asked for by their names alone (docs/deploy.md, "Any song"): whether they are taken here, and which song a few
 * typed words mean (GET /api/guess), by LRCLIB's search and the songs many people know. LRCLIB's answers hold the songs' words: none of them leaves here.
 */
import { HttpError, siteOn } from '../server/sources';
import { hearOn } from '../src/lib/hearOn';
import { meant, type Guess } from '../src/lib/guess';
import type { Env } from './env';
import { error, json } from './http';
import { knownSongs } from './knownSongs';
import { proxy } from './proxy';
import { takenAway } from './songs';

/** Where a site's tabs can be searched, a name alone is enough to find one, and the song is lined up as ever. */
export const anySongOn = (env: Pick<Env, 'ANY_SONG'>) => env.ANY_SONG === 'on' && !siteOn('ug') && !siteOn('songsterr');

/** The privacy page says what songs by ear keep, and what is heard in the browser, only where that can be asked for (its parts between these marks). */
export async function privacyPage(req: Request, env: Env): Promise<Response> {
  // (Without what the browser has of it: that may be the page as it was before the switch.)
  const res = await env.ASSETS.fetch(new Request(req.url, { method: req.method }));
  const off = [...(anySongOn(env) ? [] : ['any-song']), ...(hearOn(env) ? [] : ['hear-files'])];
  if (!off.length || res.status !== 200 || !/html/.test(res.headers.get('Content-Type') ?? '')) return res;
  const headers = new Headers(res.headers);
  for (const h of ['Content-Length', 'ETag']) headers.delete(h);
  return new Response(off.reduce((text, part) => text.replace(new RegExp(`<!--${part}-->[\\s\\S]*?<!--/${part}-->`, 'g'), ''), await res.text()), { headers });
}

const DAY = 24 * 3600;
/** An empty answer may be a song added tomorrow. */
const NONE = 3600;
const LONGEST = 200;
const AGENT = { 'User-Agent': 'Fretboard/1.0', Accept: 'application/json' };

async function lrclib(q: string): Promise<unknown> {
  const res = await fetch(`https://lrclib.net/api/search?${new URLSearchParams({ q })}`, { headers: AGENT, signal: AbortSignal.timeout(8000) }).catch(() => null);
  if (!res?.ok) throw new HttpError(502, 'couldn’t look that song up just now');
  return res.json();
}

export async function guessRoute(env: Env, u: URL, ctx: ExecutionContext): Promise<Response> {
  if (!anySongOn(env)) return error(404, 'Not found');
  const q = (u.searchParams.get('q') ?? '').normalize('NFC').replace(/\s+/g, ' ').trim().toLowerCase();
  if (!q) return error(400, 'Missing q');
  if (q.length > LONGEST) return error(400, 'that’s too long for a song’s name');
  const load = async () => {
    const songs = await meant(q, lrclib, knownSongs(q));
    return { text: JSON.stringify({ songs }), ttl: songs.length ? DAY : NONE };
  };
  const res = await proxy({ key: `guess2?${new URLSearchParams({ q })}`, ttl: DAY, load }, ctx);
  if (!res.ok) return res;
  // (Asked each time, past the answer kept for a day: a song that was taken away isn't offered, since asking for it could only be refused.)
  const { songs } = (await res.clone().json()) as { songs: Guess[] };
  const gone = await takenAway(env, songs);
  return gone.size ? json({ songs: songs.filter((s) => !gone.has(s)) }) : res;
}
