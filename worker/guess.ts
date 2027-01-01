/**
 * Songs asked for by their names alone (docs/deploy.md, "Any song"): whether they are taken here, and which song a few
 * typed words mean (GET /api/guess), by LRCLIB's search. Its answers hold the songs' words: none of them leaves here.
 */
import { HttpError, siteOn } from '../server/sources';
import { guessesFrom, plainQuery } from '../src/lib/guess';
import type { Env } from './env';
import { error } from './http';
import { proxy } from './proxy';

/** Where a site's tabs can be searched, a name alone is enough to find one, and the song is lined up as ever. */
export const anySongOn = (env: Pick<Env, 'ANY_SONG'>) => env.ANY_SONG === 'on' && !siteOn('ug') && !siteOn('songsterr');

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
    let songs = guessesFrom(await lrclib(q), q);
    const plain = plainQuery(q);
    if (!songs.length && plain && plain !== q) songs = guessesFrom(await lrclib(plain), q);
    return { text: JSON.stringify({ songs }), ttl: songs.length ? DAY : NONE };
  };
  return proxy({ key: `guess?${new URLSearchParams({ q })}`, ttl: DAY, load }, ctx);
}
