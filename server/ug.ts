/**
 * The local API: what the Worker answers on the public site, on the Vite dev / preview server
 * (see vite.config.ts), over the same readers of outside sites (./sources).
 */
import type { IncomingMessage, ServerResponse } from 'node:http';
import { isTrackId, parseLevels } from '../src/lib/stems';
import { refuse, songsApi } from './songs/routes';
import { promoting } from './songs/promote';
import { flatScore, getTab, HttpError, lrclibLyrics, lrclibPlain, lrclibVersion, versionAsked, Refused, search, sitesOff, songsterr, songsterrHits, songsterrSearch, useSites, youtube } from './sources';
import { related, relatedQuery } from './related';
import { hearOn } from '../src/lib/hearOn';
import { trimHits } from '../src/lib/related';
import { AudioError, audioFile, ensureStems, renderMix, serveFile, startStems, stemStatus, trackInfo } from './audio';

// The upstream readers live in ./sources (runtime-neutral, shared with the Cloudflare Worker).
export { extractStore, flatScore, getTab, isUgTabUrl, search, songsterr, songsterrSearch, youtube, type RawTab, type SearchHit } from './sources';

// Which sites may be asked, from the environment (READ_ULTIMATE_GUITAR, READ_SONGSTERR, READ_FLAT). Everything
// that reads them outside the Worker comes through here: the dev server, the pipeline and a job's processes.
useSites(process.env);

/** What /api/me answers here: the local server is yours, so no human check and no login. */
const localMe = () => ({ human: true, user: null, admin: true, loginEnabled: false, refused: sitesOff(), hear: hearOn(process.env as { HEAR_FILES?: string }), turnstileSiteKey: null });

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
    if (u.pathname === '/api/me' && req.method === 'GET') return send(res, 200, localMe());
    if (u.pathname === '/api/session' && req.method === 'POST') return req.resume(), send(res, 200, localMe());
    if (await songsApi(req, res, u, send)) return;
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
    if (u.pathname === '/api/related') {
      // A song's other views (UG chords / tab / bass / ukulele, the Songsterr transcription) and its tempo.
      const { artist, song } = relatedQuery(u.searchParams.get('artist'), u.searchParams.get('song'));
      return send(res, 200, await related(artist, song));
    }
    if (u.pathname === '/api/lyrics') {
      const song = (u.searchParams.get('song') ?? '').trim();
      const artist = (u.searchParams.get('artist') ?? '').trim();
      if (!song) return send(res, 400, { error: 'Missing song' });
      const rawDur = u.searchParams.get('duration');
      const dur = rawDur !== null && rawDur !== '' && Number.isFinite(Number(rawDur)) ? Number(rawDur) : null;
      const version = versionAsked(u.searchParams.get('version'));
      if (version && u.searchParams.get('plain') === '1') return send(res, 200, (await lrclibPlain(version)) ?? { source: 'none', lines: [] });
      return send(res, 200, (await (version ? lrclibVersion(version, dur) : lrclibLyrics(artist, song, dur))) ?? { source: 'none', lines: [] });
    }
    if (u.pathname === '/api/songsterr/hits') {
      // Songsterr's search with each song's parts: the search page matches its rows as /api/related does.
      const q = (u.searchParams.get('q') ?? '').trim();
      if (!q) return send(res, 400, { error: 'Missing q' });
      return send(res, 200, trimHits(await songsterrHits(q)));
    }
    if (u.pathname === '/api/songsterr/search') {
      const q = (u.searchParams.get('q') ?? '').trim();
      if (!q) return send(res, 400, { error: 'Missing q' });
      return send(res, 200, await songsterrSearch(q));
    }
    if (u.pathname.startsWith('/api/audio/')) {
      const [id, stem] = u.pathname.slice(11).split('/');
      // A request's result being moved into place: never a half-moved file.
      if (promoting(id)) return send(res, 503, { error: 'being updated · a moment' });
      const { file, type } = audioFile(id, stem);
      return serveFile(req, res, file, type);
    }
    if (u.pathname.startsWith('/api/stems/')) {
      // The mixer's stems: GET is the status, POST starts splitting (and returns at once).
      const id = u.pathname.slice(11);
      if (!isTrackId(id)) return send(res, 400, { error: 'Bad track' });
      if (req.method === 'POST') {
        // Starts a split: only from this app.
        const no = refuse(req, null);
        if (no) return send(res, no.status, { error: no.error });
        return send(res, 200, startStems(id));
      }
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
      const no = refuse(req, null);
      if (no) return send(res, no.status, { error: no.error });
      const id = u.searchParams.get('id') ?? '';
      if (!trackInfo(id)) return send(res, 404, { error: 'Unknown track' });
      return send(res, 200, { stems: await ensureStems(id) });
    }
    if (u.pathname === '/api/youtube') {
      const q = (u.searchParams.get('q') ?? '').trim();
      if (!q) return send(res, 400, { error: 'Missing q' });
      return send(res, 200, await youtube(q));
    }
    return send(res, 404, { error: 'Not found' });
  } catch (e) {
    const status = e instanceof HttpError || e instanceof AudioError ? e.status : 502;
    return send(res, status, { error: e instanceof Error ? e.message : 'Request failed', ...(e instanceof Refused ? { refused: e.site } : {}) });
  }
}
