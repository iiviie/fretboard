/**
 * Everything outside the image, stood in for on this machine (./prove.ts):
 * - the queue: the Worker's own code (worker/index.ts) over the tests' SQLite D1 and buckets in memory;
 * - the sources: the few addresses a song is looked up at, answering with the made-up song's sheet,
 *   transcription, length and recording in the shapes those sites use. Nothing here asks any of them anything.
 */
import { createServer as createHttps } from 'node:https';
import { createServer, type IncomingMessage, type RequestListener, type ServerResponse } from 'node:http';
import { existsSync, readFileSync, statSync } from 'node:fs';
import { extname, join, normalize } from 'node:path';
import { Readable } from 'node:stream';
import type { ReadableStream as NodeStream } from 'node:stream/web';
import { sign } from '../../../worker/cookies';
import worker from '../../../worker/index';
import { ctx, SECRET, testEnv } from '../../../worker/testkit';

export interface Truth {
  artist: string;
  title: string;
  capo: number;
  seconds: number;
  chords: { shape: string; sounding: string; beat: number; beats: number; t: number }[];
  sheet: { name: string; lines: { text: string; chords: { shape: string; col: number }[] }[] }[];
  bars: number[];
  tempo: { measure: number; bpm: number }[];
  parts: Record<'guitar' | 'bass' | 'drums', { at: number; notes: [number, number][] }[][]>;
}

/* ---------------- the queue ---------------- */

/** The app's address in the tests' environment (worker/testkit.ts). */
const ORIGIN = 'https://app.example';

export function queue(token: string) {
  const env = testEnv({ RUNNER_TOKEN: token });
  const ask = (req: Request) => worker.fetch(req, env, ctx);

  /** A page's call, as a visitor. */
  const page = async (method: string, path: string, body?: unknown, raw?: { bytes: Uint8Array; type: string }) => {
    const bytes = raw?.bytes ?? (body === undefined ? undefined : new TextEncoder().encode(JSON.stringify(body)));
    const headers: Record<string, string> = { origin: ORIGIN, cookie: `fb_h=${await sign({ sid: 'visitor', exp: Date.now() + 3600_000 }, SECRET)}` };
    if (bytes) Object.assign(headers, { 'content-type': raw?.type ?? 'application/json', 'content-length': String(bytes.length) });
    const res = await ask(new Request(`${ORIGIN}${path}`, { method, headers, body: bytes as BodyInit | undefined }));
    const text = await res.text();
    return { status: res.status, body: text ? JSON.parse(text) : null };
  };

  const calls: string[] = [];
  /** What goes wrong on the way: the site gone for a while, an older one, and who is told of each call answered. */
  const trouble = { down: false, older: false, refused: 0, answered: (_call: string, _status: number) => {} };
  const listener: RequestListener = (req, res) => {
    const call = `${req.method} ${req.url}`;
    calls.push(call);
    if (trouble.down) {
      // By turns as a site that is down fails: an error from the edge, or no answer at all.
      req.resume();
      return void (trouble.refused++ % 2 ? req.socket.destroy() : res.writeHead(502).end('bad gateway'));
    }
    res.on('finish', () => trouble.answered(call, res.statusCode));
    void answer(req, res, async () => {
      // The Worker before it could take a job back or read a song back: it doesn't know the question.
      if (trouble.older && /\/(version|release)$|^GET .*\/runner\/(songs|tracks|media)\//.test(call)) return Response.json({ error: 'Not found' }, { status: 404 });
      const body = req.method === 'GET' || req.method === 'HEAD' ? undefined : (Readable.toWeb(req) as unknown as ReadableStream);
      return ask(new Request(`${ORIGIN}${req.url}`, { method: req.method, headers: req.headers as Record<string, string>, body, duplex: 'half' } as RequestInit));
    });
  };
  return { env, db: env.DB.raw, media: env.MEDIA, uploads: env.UPLOADS, page, calls, trouble, server: createServer(listener) };
}

async function answer(req: IncomingMessage, res: ServerResponse, fn: () => Promise<Response>) {
  try {
    const r = await fn();
    res.writeHead(r.status, Object.fromEntries(r.headers));
    if (r.body) Readable.fromWeb(r.body as unknown as NodeStream).pipe(res);
    else res.end();
  } catch (e) {
    console.error(`stand-in: ${req.method} ${req.url}: ${e instanceof Error ? e.stack : e}`);
    res.writeHead(500).end();
  }
}

/* ---------------- the sources ---------------- */

const SS_ID = 990001;
export const SHEET = (version: 1 | 2) => `https://tabs.ultimate-guitar.com/tab/the-test-tones/made-in-a-container-chords-${990010 + version}`;
/** Where SoundCloud keeps what yt-dlp asks it for, and a site of recordings like any other. */
const SC = { page: 'soundcloud.com', api: 'api-v2.soundcloud.com', script: 'a-v2.sndcdn.com', media: 'cf-hls-media.sndcdn.com' };
export const FILES = 'recordings.example';
export const TRACK_PAGE = 'https://soundcloud.com/the-test-tones/made-in-a-container';
export const HOSTS = ['www.ultimate-guitar.com', 'tabs.ultimate-guitar.com', 'www.songsterr.com', 'dqsljvtekg760.cloudfront.net', 'musicbrainz.org', 'lrclib.net', ...Object.values(SC), FILES];

/** The sheet's text: chords over words. Version 1 with the capo's shapes, version 2 as they sound. */
export function sheetText(t: Truth, version: 1 | 2): string {
  const sounding = new Map(t.chords.map((c) => [c.shape, c.sounding]));
  const out: string[] = [];
  for (const s of t.sheet) {
    out.push(`[${s.name}]`);
    for (const l of s.lines) {
      let line = '';
      let col = 0;
      for (const c of l.chords) {
        const name = version === 1 ? c.shape : sounding.get(c.shape)!;
        const pad = Math.max(col ? 1 : 0, c.col - col);
        line += `${' '.repeat(pad)}[ch]${name}[/ch]`;
        col += pad + name.length;
      }
      out.push(l.text ? `[tab]${line}\r\n${l.text}[/tab]` : line);
    }
    out.push('');
  }
  return out.join('\r\n');
}

const escaped = (s: string) => s.replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/'/g, '&#039;');
const store = (data: unknown) => `<!doctype html><html><body><div class="js-store" data-content="${escaped(JSON.stringify({ store: { page: { data } } }))}"></div></body></html>`;

function transcription(t: Truth, kind: 'guitar' | 'bass' | 'drums') {
  const tuning = { guitar: [64, 59, 55, 50, 45, 40], bass: [43, 38, 33, 28], drums: [0, 0, 0, 0, 0, 0] }[kind];
  return {
    songId: SS_ID,
    strings: tuning.length,
    tuning,
    automations: { tempo: t.tempo.map((m) => ({ ...m, type: 4, position: 0, linear: false })) },
    measures: t.parts[kind].map((bar, i) => {
      const beats = Array.from({ length: 8 }, (_, at) => {
        const notes = bar.filter((e) => e.at === at).flatMap((e) => e.notes);
        // Strings are numbered from the highest.
        return { duration: [1, 8], type: 8, ...(notes.length ? { notes: notes.map(([s, fret]) => ({ string: kind === 'drums' ? s : tuning.length - 1 - s, fret })) } : { rest: true, notes: [{ rest: true }] }) };
      });
      return { index: i + 1, ...(i === 0 ? { signature: [4, 4] } : {}), voices: [{ beats }] };
    }),
  };
}

const TYPES: Record<string, string> = { '.m3u8': 'application/vnd.apple.mpegurl', '.ts': 'video/mp2t', '.mp4': 'audio/mp4', '.m4s': 'audio/mp4', '.m4a': 'audio/mp4', '.webm': 'audio/webm', '.mp3': 'audio/mpeg' };

/** `files`: the made-up song as sites stream it (.github/actions/prove makes them). */
export function sources(t: Truth, tls: { key: Buffer; cert: Buffer }, files = '') {
  const calls: string[] = [];
  /** How SoundCloud streams the song: its folder or file under `files`, its preset and its kind. */
  const stream = { file: 'hls-fmp4/list.m3u8', preset: 'aac_160k', mime: 'audio/mp4; codecs="mp4a.40.2"', protocol: 'hls' };
  const file = (path: string): Response => {
    const f = join(files, normalize(`/${path}`));
    if (!files || !existsSync(f) || !statSync(f).isFile()) return new Response('not here', { status: 404 });
    const bytes = readFileSync(f);
    return new Response(bytes, { headers: { 'content-type': TYPES[extname(f)] ?? 'application/octet-stream', 'content-length': String(bytes.length) } });
  };
  /** Tracks as api-v2.soundcloud.com describes them: the song's own upload, and somebody's much shorter cover of it. */
  const track = (own: boolean) => ({
    id: own ? 770001 : 770002, kind: 'track', title: own ? t.title : `${t.title} (cover, short)`, duration: Math.round((own ? t.seconds : t.seconds * 0.6) * 1000),
    permalink_url: own ? TRACK_PAGE : 'https://soundcloud.com/somebody-else/short-cover', uri: `https://api.soundcloud.com/tracks/${own ? 770001 : 770002}`,
    user: { id: 1, username: own ? t.artist : 'Somebody Else', permalink: own ? 'the-test-tones' : 'somebody-else', permalink_url: `https://soundcloud.com/${own ? 'the-test-tones' : 'somebody-else'}`, verified: own },
    policy: 'ALLOW', downloadable: false, streamable: true, created_at: '2026-01-01T00:00:00Z', playback_count: 10,
    media: { transcodings: [{ url: `https://${SC.api}/media/soundcloud:tracks:770001/x/stream/${stream.protocol}`, preset: stream.preset, duration: Math.round(t.seconds * 1000), snipped: false, quality: 'sq', format: { protocol: stream.protocol, mime_type: stream.mime } }] },
  });
  const soundcloud = (host: string, u: URL): Response | null => {
    if (host === SC.page && u.pathname === '/') return new Response(`<html><script crossorigin src="https://${SC.script}/assets/0-app.js"></script></html>`);
    if (host === SC.script) return new Response(`x={client_id:"${'standin0'.repeat(4)}"}`);
    if (host === SC.media) return file(u.pathname);
    if (host !== SC.api) return null;
    if (u.pathname === '/search/tracks') return Response.json({ collection: [track(false), track(true)], next_href: null, total_results: 2 });
    if (u.pathname === '/resolve' || u.pathname === '/tracks/770001') return Response.json(track(true));
    if (u.pathname.startsWith('/media/')) return Response.json({ url: `https://${SC.media}/${stream.file}` });
    return null;
  };
  /** Which revision of the tab the site has: whoever wrote it may correct it. */
  const tab = { revision: 1 };
  const names = { song_name: t.title, artist_name: t.artist };
  const versions = ([1, 2] as const).map((v) => ({ id: 990010 + v, ...names, type: 'Chords', version: v, rating: v === 1 ? 4.8 : 4.1, votes: v === 1 ? 120 : 9, tonality_name: '', tab_url: SHEET(v), part: '', recording: { performance: null } }));
  const tracks = [
    { name: 'Guitar', instrument: 'Acoustic Guitar (steel)', instrumentId: 25, isDrums: false, isVocalTrack: false, hash: 'guitar_1' },
    { name: 'Bass', instrument: 'Electric Bass (finger)', instrumentId: 33, isDrums: false, isVocalTrack: false, hash: 'bass_1' },
    { name: 'Drums', instrument: 'Drums', instrumentId: 1024, isDrums: true, isVocalTrack: false, hash: 'drums_1' },
  ];
  const kinds = ['guitar', 'bass', 'drums'] as const;
  const get = (host: string, u: URL): Response => {
    if (host === 'www.ultimate-guitar.com' && u.pathname === '/search.php') return new Response(store({ results: versions, pagination: { total: 1 } }));
    if (host === 'tabs.ultimate-guitar.com') {
      const v = ([1, 2] as const).find((x) => SHEET(x) === `https://${host}${u.pathname}`);
      if (v) return new Response(store({ tab: versions[v - 1], tab_view: { wiki_tab: { content: sheetText(t, v) }, meta: { capo: v === 1 ? t.capo : 0, tuning: { value: 'E A D G B E' } }, versions, strummings: [], applicature: {} } }));
    }
    if (host === 'www.songsterr.com') {
      if (u.pathname === '/api/songs') return Response.json([{ songId: SS_ID, artist: t.artist, title: t.title, hasPlayer: true, hasChords: false, tracks }]);
      if (u.pathname === `/api/meta/${SS_ID}`) return Response.json({ songId: SS_ID, revisionId: tab.revision, image: 'made-up', artist: t.artist, title: t.title, popularTrackGuitar: 0, defaultTrack: 0, tracks });
      if (u.pathname.startsWith('/api/video-points/')) return Response.json([]);
    }
    if (host === 'dqsljvtekg760.cloudfront.net') {
      const m = new RegExp(`^/${SS_ID}/${tab.revision}/made-up/([0-2])\\.json$`).exec(u.pathname);
      if (m) return Response.json(transcription(t, kinds[Number(m[1])]));
    }
    if (host === FILES) return file(u.pathname);
    const sc = soundcloud(host, u);
    if (sc) return sc;
    if (host === 'musicbrainz.org') return Response.json({ recordings: [{ title: t.title, length: Math.round(t.seconds * 1000), 'artist-credit': [{ name: t.artist }], releases: [{ title: t.title, status: 'Official' }] }] });
    return new Response('not here', { status: 404 });
  };
  const server = createHttps(tls, (req, res) => {
    const host = (req.headers.host ?? '').split(':')[0];
    calls.push(`${host}${req.url}`);
    void answer(req, res, async () => get(host, new URL(`https://${host}${req.url}`)));
  });
  return { calls, tab, stream, server };
}
