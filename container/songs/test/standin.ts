/**
 * Everything outside the image, stood in for on this machine (./prove.ts):
 * - the queue: the Worker's own code (worker/index.ts) over the tests' SQLite D1 and buckets in memory;
 * - the sources: the few addresses a song is looked up at, answering with the made-up song's sheet,
 *   transcription and length in the shapes those sites use. Nothing here asks any of them anything.
 */
import { createServer as createHttps } from 'node:https';
import { createServer, type IncomingMessage, type RequestListener, type ServerResponse } from 'node:http';
import { Readable } from 'node:stream';
import type { ReadableStream as NodeStream } from 'node:stream/web';
import { sign } from '../../../worker/cookies';
import { fakeD1 } from '../../../worker/d1fake';
import type { Env } from '../../../worker/env';
import worker from '../../../worker/index';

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

function bucket() {
  const objects = new Map<string, { bytes: Uint8Array; type?: string; meta?: Record<string, string> }>();
  return {
    objects,
    async put(k: string, body: ReadableStream | string, o: { httpMetadata?: { contentType?: string }; customMetadata?: Record<string, string> } = {}) {
      objects.set(k, { bytes: new Uint8Array(await new Response(body).arrayBuffer()), type: o.httpMetadata?.contentType, meta: o.customMetadata });
    },
    async get(k: string) {
      const o = objects.get(k);
      return o ? { body: new Response(o.bytes as BodyInit).body, size: o.bytes.length, httpMetadata: { contentType: o.type }, customMetadata: o.meta } : null;
    },
    async head(k: string) {
      return objects.has(k) ? {} : null;
    },
    async delete(k: string | string[]) {
      for (const x of [k].flat()) objects.delete(x);
    },
  };
}

const ORIGIN = 'https://app.example';

export function queue(token: string) {
  const session = 'only-for-this-run';
  const media = bucket();
  const uploads = bucket();
  const db = fakeD1();
  const env = {
    DB: db,
    MEDIA: media,
    UPLOADS: uploads,
    ASSETS: { fetch: async () => new Response('') },
    MEDIA_BASE: 'https://media.example',
    APP_ORIGIN: ORIGIN,
    TURNSTILE_SITE_KEY: 'site',
    SESSION_SECRET: session,
    RUNNER_TOKEN: token,
    ALLOW_UPLOADS: 'on',
  } as unknown as Env;
  const ctx = { waitUntil() {}, passThroughOnException() {} } as unknown as ExecutionContext;
  const ask = (req: Request) => worker.fetch(req, env, ctx);

  /** A page's call, as a visitor. */
  const page = async (method: string, path: string, body?: unknown, raw?: { bytes: Uint8Array; type: string }) => {
    const bytes = raw?.bytes ?? (body === undefined ? undefined : new TextEncoder().encode(JSON.stringify(body)));
    const headers: Record<string, string> = { origin: ORIGIN, cookie: `fb_h=${await sign({ sid: 'visitor', exp: Date.now() + 3600_000 }, session)}` };
    if (bytes) Object.assign(headers, { 'content-type': raw?.type ?? 'application/json', 'content-length': String(bytes.length) });
    const res = await ask(new Request(`${ORIGIN}${path}`, { method, headers, body: bytes as BodyInit | undefined }));
    const text = await res.text();
    return { status: res.status, body: text ? JSON.parse(text) : null };
  };

  const calls: string[] = [];
  const listener: RequestListener = (req, res) => {
    calls.push(`${req.method} ${req.url}`);
    void answer(req, res, async () => {
      const body = req.method === 'GET' || req.method === 'HEAD' ? undefined : (Readable.toWeb(req) as unknown as ReadableStream);
      return ask(new Request(`${ORIGIN}${req.url}`, { method: req.method, headers: req.headers as Record<string, string>, body, duplex: 'half' } as RequestInit));
    });
  };
  return { db: db.raw, media, uploads, page, calls, server: createServer(listener) };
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
export const HOSTS = ['www.ultimate-guitar.com', 'tabs.ultimate-guitar.com', 'www.songsterr.com', 'dqsljvtekg760.cloudfront.net', 'musicbrainz.org', 'lrclib.net'];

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

export function sources(t: Truth, tls: { key: Buffer; cert: Buffer }) {
  const calls: string[] = [];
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
      if (u.pathname === `/api/meta/${SS_ID}`) return Response.json({ songId: SS_ID, revisionId: 1, image: 'made-up', artist: t.artist, title: t.title, popularTrackGuitar: 0, defaultTrack: 0, tracks });
      if (u.pathname.startsWith('/api/video-points/')) return Response.json([]);
    }
    if (host === 'dqsljvtekg760.cloudfront.net') {
      const m = new RegExp(`^/${SS_ID}/1/made-up/([0-2])\\.json$`).exec(u.pathname);
      if (m) return Response.json(transcription(t, kinds[Number(m[1])]));
    }
    if (host === 'musicbrainz.org') return Response.json({ recordings: [{ title: t.title, length: Math.round(t.seconds * 1000), 'artist-credit': [{ name: t.artist }], releases: [{ title: t.title, status: 'Official' }] }] });
    return new Response('not here', { status: 404 });
  };
  const server = createHttps(tls, (req, res) => {
    const host = (req.headers.host ?? '').split(':')[0];
    calls.push(`${host}${req.url}`);
    void answer(req, res, async () => get(host, new URL(`https://${host}${req.url}`)));
  });
  return { calls, server };
}
