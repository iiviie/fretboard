/**
 * The runner's side of the Cloudflare Worker's API (docs/deploy.md, "Runner API"): claim a job,
 * report its progress, finish it or give it back, read and remove an upload, put media, tracks and
 * songs, and read back what an earlier job for the song left (its recipe, report and recording).
 *
 * Where and as whom: FRETBOARD_API (default https://fretboard.iiviie.dev) and
 * FRETBOARD_RUNNER_TOKEN, from the environment or from a gitignored `.env.runner` at the repo root
 * (KEY=value lines; the environment wins). Network errors and 5xx answers are tried again with
 * backoff, for some minutes while a job is held (PATIENCE_MS: what it made was paid for); a 4xx
 * answer is the Worker saying no, and is never retried.
 */
import { createReadStream, createWriteStream, existsSync, readFileSync, statSync } from 'node:fs';
import { resolve } from 'node:path';
import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import type { ReadableStream as NodeReadableStream } from 'node:stream/web';
import type { Ear } from '../../src/lib/ear';
import type { LyricSyncInfo } from '../../src/lib/songs';
import type { Recipe } from '../pipeline/recipe';
import type { Report } from '../pipeline/report';
import { siteEnv, useSites } from '../sources';

export const DEFAULT_API = 'https://fretboard.iiviie.dev';

/** KEY=value lines (blank lines and # comments skipped, surrounding quotes dropped). Pure. */
export function parseEnvFile(text: string): Record<string, string> {
  const out: Record<string, string> = {};
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.trim();
    if (!line || line.startsWith('#')) continue;
    const m = /^(?:export\s+)?([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*)$/.exec(line);
    if (!m) continue;
    let v = m[2].trim();
    if ((v.startsWith('"') && v.endsWith('"')) || (v.startsWith("'") && v.endsWith("'"))) v = v.slice(1, -1);
    out[m[1]] = v;
  }
  return out;
}

export interface RunnerConfig {
  base: string;
  token: string | null;
}

/** The API's base URL and the runner's token: the environment first, then `.env.runner`. */
export function loadConfig(env: NodeJS.ProcessEnv = process.env, file = resolve('.env.runner')): RunnerConfig {
  let fromFile: Record<string, string> = {};
  try {
    if (existsSync(file)) fromFile = parseEnvFile(readFileSync(file, 'utf8'));
  } catch {
    fromFile = {};
  }
  const base = (env.FRETBOARD_API || fromFile.FRETBOARD_API || DEFAULT_API).replace(/\/+$/, '');
  const token = env.FRETBOARD_RUNNER_TOKEN || fromFile.FRETBOARD_RUNNER_TOKEN || null;
  return { base, token };
}

export class RunnerApiError extends Error {
  constructor(
    public status: number,
    message: string,
  ) {
    super(message);
  }
}

/** The site couldn't be reached, kept failing, or is an older one than this runner (426): nothing is wrong with the job. (Another 4xx is an answer.) */
export const isOutage = (e: unknown): boolean => e instanceof RunnerApiError && (e.status === 0 || e.status === 426 || e.status >= 500);

/** The runner API this runner was written against (worker/runner.ts RUNNER_API). */
export const RUNNER_API = 3;

/** How long a runner that holds a job keeps trying to reach the site: less than the job's lease (10 minutes). */
export const PATIENCE_MS = 8 * 60_000;

/* ---------------- the shapes (docs/deploy.md) ---------------- */

export interface ClaimedJob {
  id: string;
  kind: 'request' | 'stems';
  /** A request: the song id. A stems job: the track id. */
  target: string;
  artist: string;
  title: string;
  /** A request's links (audioUpload: the upload's token). */
  request: { chordsUrl?: string; tabUrl?: string; audioUrl?: string; audioUpload?: string; /** …which is the song as played in a room. */ take?: true; refresh?: string[]; /** No sheet and no tab: chords by ear. */ ear?: true } | null;
  view: Record<string, unknown> | null;
  attempts: number;
}

/** Which claim of a job this is: progress and finish name it (the Worker refuses an older claim's). */
export type JobClaim = Pick<ClaimedJob, 'id' | 'attempts'>;

export interface CloudState {
  songs: { id: string; updatedAt: number }[];
  tracks: { id: string; audioKey: string | null; multiKey: string | null }[];
}

/** A track as it is online. */
export interface CloudTrack {
  id: string;
  info: { duration?: number; artist?: string; title?: string; source?: { title?: string; uploader?: string; url?: string } };
  audioKey: string;
  multiKey: string | null;
}

/** A song as it is online: what the next job for it starts from. */
export interface CloudSong {
  id: string;
  updatedAt: number;
  /** When it was built (its report's word, which a song online has with or without its report). */
  builtAt: string | null;
  /** Null for a song put online before recipes were kept there. */
  recipe: Recipe | null;
  report: Report | null;
  track: CloudTrack | null;
}

export interface TrackPut {
  info: unknown;
  audioKey: string | null;
  multiKey: string | null;
}

/** What a write is for: the claim it was made under, or by hand, unless the song online was built after this moment. Refused (412) when that no longer holds. */
export type PutFor = { claim: JobClaim } | { unlessBuiltAfter: string };

/** The job is another's by now, or the song online a later one. */
export const isTooLate = (e: unknown): boolean => e instanceof RunnerApiError && e.status === 412;

export interface SongPut {
  entry: unknown;
  detail: unknown;
  trackId: string | null;
  /** Its track, stored in the same step. */
  track: TrackPut | null;
  plays: Record<string, unknown>;
  /** A song made by ear alone: its chords, stored in the same step. */
  ear?: Ear;
  /** The song's recipe and report, for the next job (never shown to a page); both null for a song that was never built. */
  recipe: unknown;
  report: unknown;
}

/* ---------------- the client ---------------- */

export interface ClientOptions {
  base: string;
  token: string | null;
  fetch?: typeof fetch;
  /** Attempts per call (network errors and 5xx), the first included. */
  attempts?: number;
  /** First wait between attempts, doubled each time (capped at 30 s). */
  backoffMs?: number;
  /** Go on after the attempts are used up until this much time has gone by, the tries' own included. */
  patienceMs?: number;
  sleep?: (ms: number) => Promise<void>;
  now?: () => number;
  log?: (line: string) => void;
}

const wait = (ms: number) => new Promise<void>((ok) => setTimeout(ok, ms));

export class RunnerClient {
  readonly base: string;
  private token: string | null;
  private f: typeof fetch;
  private attempts: number;
  private backoffMs: number;
  private sleep: (ms: number) => Promise<void>;
  private now: () => number;
  private log: (line: string) => void;
  private closed = false;

  constructor(private o: ClientOptions) {
    this.base = o.base.replace(/\/+$/, '');
    this.token = o.token;
    this.f = o.fetch ?? fetch;
    this.attempts = o.attempts ?? 5;
    this.backoffMs = o.backoffMs ?? 1000;
    this.sleep = o.sleep ?? wait;
    this.now = o.now ?? Date.now;
    this.log = o.log ?? (() => {});
  }

  /** Another client for the same API (one can be closed without the other), more patient if asked. */
  another(over: Pick<ClientOptions, 'patienceMs'> = {}): RunnerClient {
    return new RunnerClient({ ...this.o, ...over });
  }

  /** From now on every call is refused: whatever still holds this client can't tell the cloud anything more. */
  close() {
    this.closed = true;
  }

  /**
   * One call, tried again on a network error or a 5xx. `init` is made afresh for every attempt
   * (a streamed body can be read only once). A 4xx throws at once with the Worker's own words.
   * `take` reads the answer: one that is cut off half way is asked for again too.
   */
  async request<T = Response>(
    method: string,
    path: string,
    init: () => { body?: BodyInit; headers?: Record<string, string> } = () => ({}),
    patienceMs = this.o.patienceMs ?? 0,
    take: (res: Response) => Promise<T> = async (res) => res as T,
  ): Promise<T> {
    if (!this.token) throw new RunnerApiError(0, NO_TOKEN);
    const shut = () => new RunnerApiError(0, `${method} ${path}: this runner has stopped`);
    if (this.closed) throw shut();
    const url = `${this.base}${path}`;
    let last: unknown = null;
    let tries = 0;
    const from = this.now();
    for (let i = 0; i < this.attempts || this.now() - from < patienceMs; i++) {
      if (i > 0) {
        const ms = Math.min(30_000, this.backoffMs * 2 ** (i - 1));
        this.log(`  ${method} ${path}: ${last instanceof Error ? last.message : String(last)} · again in ${Math.round(ms / 100) / 10} s`);
        await this.sleep(ms);
        if (this.closed) throw shut();
      }
      const { body, headers } = init();
      tries++;
      let res: Response;
      try {
        res = await this.f(url, {
          method,
          headers: { authorization: `Bearer ${this.token}`, ...headers },
          body,
          // A stream body needs this in Node's fetch.
          ...(body instanceof ReadableStream ? { duplex: 'half' } : {}),
        } as RequestInit);
      } catch (e) {
        last = new Error(`network: ${e instanceof Error ? (e.cause instanceof Error ? e.cause.message : e.message) : String(e)}`);
        continue;
      }
      if (res.status >= 500) {
        last = new RunnerApiError(res.status, `${res.status} ${await errorText(res)}`);
        continue;
      }
      if (res.status >= 400) throw new RunnerApiError(res.status, `${method} ${path}: ${res.status} ${await errorText(res)}`);
      try {
        return await take(res);
      } catch (e) {
        last = new Error(`the answer was cut off: ${e instanceof Error ? e.message : String(e)}`);
      }
    }
    if (last instanceof RunnerApiError) throw new RunnerApiError(last.status, `${method} ${path}: ${last.message} (after ${tries} tries)`);
    throw new RunnerApiError(0, `${method} ${path}: ${last instanceof Error ? last.message : String(last)} (after ${tries} tries)`);
  }

  private json(method: string, path: string, value?: unknown, patienceMs?: number) {
    return this.request(method, path, () => (value === undefined ? {} : { body: JSON.stringify(value), headers: { 'content-type': 'application/json' } }), patienceMs);
  }

  /** A call whose answer is JSON; null for one without a body (204). */
  private async answer<T>(method: string, path: string): Promise<T | null> {
    return this.request(method, path, undefined, undefined, async (res) => (res.status === 204 ? null : ((await res.json()) as T)));
  }

  /** The site is older than this runner: it doesn't do what this one needs. */
  private older(api: unknown) {
    return new RunnerApiError(426, `${this.base} runs an older version than this runner (${String(api)}, not ${RUNNER_API}) · deploy it first (npm run cf:migrate, then npm run cf:deploy)`);
  }

  /**
   * Asked before a runner's first claim: throws unless the site speaks this runner's API and its
   * database has what that needs. (An older site answers "no such thing" to questions it doesn't
   * know, and a runner that took that for "no such song" would make the song anew over a good one.)
   */
  async checkVersion(): Promise<void> {
    let api: unknown;
    try {
      const v = await this.answer<{ api?: unknown; sites?: unknown }>('GET', '/api/runner/version');
      api = v?.api;
      askOnly(v?.sites);
    } catch (e) {
      if (!(e instanceof RunnerApiError && e.status === 404)) throw e;
      api = 1;
    }
    if (typeof api !== 'number' || api < RUNNER_API) throw this.older(api);
  }

  /** Whether the site keeps the tab beside chords by ear (it says `ear` since it does); an older one drops it without a word. */
  async takesTabs(): Promise<boolean> {
    try {
      return (await this.answer<{ ear?: unknown }>('GET', '/api/runner/version'))?.ear === true;
    } catch (e) {
      if (!(e instanceof RunnerApiError && e.status === 404)) throw e;
      return false;
    }
  }

  /**
   * The oldest queued job (or one whose lease ran out), now leased to this runner; null when there is none.
   * `run`: the name a container was started with. The site's settings come with every job, so one that is
   * switched off while this runner runs isn't asked for the next song either. `ear`: it can make a song by ear
   * alone; one that doesn't say so is never handed one.
   */
  async claim(run?: string, ear = false): Promise<ClaimedJob | null> {
    const got = await this.answer<{ job?: ClaimedJob | null; sites?: unknown }>('POST', `/api/runner/claim?sites=1${run ? `&run=${encodeURIComponent(run)}` : ''}${ear ? '&ear=1' : ''}`);
    askOnly(got?.sites);
    return got?.job ?? null;
  }

  /** The job's view as it stands; renews the lease. Only for this claim (its `attempts`): 409 once it was claimed again. */
  async progress(job: JobClaim, view: unknown): Promise<void> {
    // Not patient: whoever sends it looks again in a moment, and has a newer view then.
    await drain(await this.json('POST', `/api/runner/jobs/${encodeURIComponent(job.id)}/progress`, { view, attempts: job.attempts }, 0));
  }

  async finish(job: JobClaim, state: 'done' | 'failed', view: unknown): Promise<void> {
    await drain(await this.json('POST', `/api/runner/jobs/${encodeURIComponent(job.id)}/finish`, { state, view, attempts: job.attempts }));
  }

  /** The job given back: queued again at once. Not counted as a try (this runner was told to stop), unless `tried`. */
  async release(job: JobClaim, tried = false): Promise<void> {
    await drain(await this.json('POST', `/api/runner/jobs/${encodeURIComponent(job.id)}/release`, { attempts: job.attempts, ...(tried ? { tried } : {}) }));
  }

  /** A GET whose answer is a file, written to `file`. */
  private async download(path: string, file: string): Promise<Response> {
    for (let left = 2; ; left--) {
      const res = await this.request('GET', path);
      if (!res.body) throw new RunnerApiError(res.status, `GET ${path}: it came back empty`);
      try {
        await pipeline(Readable.fromWeb(res.body as unknown as NodeReadableStream), createWriteStream(file));
        return res;
      } catch (e) {
        if (!left) throw new RunnerApiError(0, `GET ${path}: cut off: ${e instanceof Error ? e.message : String(e)}`);
        this.log(`  GET ${path}: cut off · again`);
      }
    }
  }

  /** An upload's bytes, written to `file`; its name as the person gave it, and its size. */
  async getUpload(token: string, file: string): Promise<{ name: string | null; bytes: number }> {
    const res = await this.download(`/api/runner/uploads/${encodeURIComponent(token)}`, file);
    const raw = res.headers.get('x-upload-name');
    let name: string | null = raw;
    try {
      name = raw === null ? null : decodeURIComponent(raw);
    } catch {
      name = raw;
    }
    return { name, bytes: statSync(file).size };
  }

  async deleteUpload(token: string): Promise<void> {
    await drain(await this.request('DELETE', `/api/runner/uploads/${encodeURIComponent(token)}`));
  }

  /** A file to R2 under `key`, streamed with its length (R2 needs a known length). */
  async putMedia(key: string, file: string, contentType: string): Promise<void> {
    const size = statSync(file).size;
    await drain(
      await this.request('PUT', `/api/runner/media/${key.split('/').map(encodeURIComponent).join('/')}`, () => ({
        body: Readable.toWeb(createReadStream(file)) as unknown as ReadableStream,
        headers: { 'content-type': contentType, 'content-length': String(size) },
      })),
    );
  }

  /** A file from R2, written to `file`. */
  async getMedia(key: string, file: string): Promise<void> {
    await this.download(`/api/runner/media/${key.split('/').map(encodeURIComponent).join('/')}`, file);
  }

  /** A JSON answer, or null when the Worker says there is `none` of it. (Any other 404 is a question it doesn't know: the site was put back to an older version since this runner asked.) */
  private async read<T>(path: string, none: 'no such song' | 'no such track'): Promise<T | null> {
    try {
      return await this.answer<T>('GET', path);
    } catch (e) {
      if (!(e instanceof RunnerApiError && e.status === 404)) throw e;
      if (e.message.endsWith(none)) return null;
      throw this.older(1);
    }
  }

  /** The song as it is online, or null. */
  song(id: string): Promise<CloudSong | null> {
    return this.read<CloudSong>(`/api/runner/songs/${encodeURIComponent(id)}`, 'no such song');
  }

  /** The track as it is online, or null. */
  async track(id: string): Promise<CloudTrack | null> {
    return (await this.read<{ track: CloudTrack }>(`/api/runner/tracks/${encodeURIComponent(id)}`, 'no such track'))?.track ?? null;
  }

  async putTrack(id: string, track: TrackPut, what: PutFor): Promise<void> {
    await drain(await this.json('PUT', `/api/runner/tracks/${encodeURIComponent(id)}`, { ...track, ...named(what) }));
  }

  /** A song, over whatever is online unless `what` says for whom. */
  async putSong(id: string, song: SongPut, what?: PutFor): Promise<void> {
    await drain(await this.json('PUT', `/api/runner/songs/${encodeURIComponent(id)}`, { ...song, ...named(what) }));
  }

  async deleteSong(id: string): Promise<void> {
    await drain(await this.request('DELETE', `/api/runner/songs/${encodeURIComponent(id)}`));
  }

  /** What the song plays online and its chords by ear there, or null when there is no such song. */
  ear(id: string): Promise<{ audio: string | null; chords: boolean; ear: Ear | null } | null> {
    return this.read(`/api/runner/songs/${encodeURIComponent(id)}/ear`, 'no such song');
  }

  /** The song's chords by ear, and nothing else of it. */
  async putEar(id: string, ear: Ear): Promise<void> {
    await drain(await this.json('PUT', `/api/runner/songs/${encodeURIComponent(id)}/ear`, ear));
  }

  async deleteEar(id: string): Promise<void> {
    await drain(await this.request('DELETE', `/api/runner/songs/${encodeURIComponent(id)}/ear`));
  }

  /** Where the song's words belong on that recording, into its tabs' answers and nothing else of it: how many took it. */
  async putWords(id: string, audio: string, lyricSync: LyricSyncInfo): Promise<number> {
    return this.changed(await this.json('PUT', `/api/runner/songs/${encodeURIComponent(id)}/words`, { audio, lyricSync }));
  }

  async deleteWords(id: string): Promise<number> {
    return this.changed(await this.request('DELETE', `/api/runner/songs/${encodeURIComponent(id)}/words`));
  }

  private async changed(res: Response): Promise<number> {
    return ((await res.json()) as { plays?: number }).plays ?? 0;
  }

  async state(): Promise<CloudState> {
    const j = await this.answer<Partial<CloudState>>('GET', '/api/runner/state');
    return { songs: j?.songs ?? [], tracks: j?.tracks ?? [] };
  }
}

/**
 * Which outside sites may be asked for tabs is the site's own setting (READ_* in wrangler.jsonc): taken over
 * here, and into the environment, which every process a job starts gets (server/proc.ts toolEnv).
 */
export function askOnly(sites: unknown, env: NodeJS.ProcessEnv = process.env) {
  if (!sites || typeof sites !== 'object') return;
  Object.assign(env, siteEnv(sites as Record<string, unknown>));
  useSites(env);
}

/** What the Worker is told of a write's reason: of a job, only its claim. */
const named = (w?: PutFor) => (w && 'claim' in w ? { claim: { id: w.claim.id, attempts: w.claim.attempts } } : (w ?? {}));

/** The Worker's `{ error }` words, or the start of its body. */
async function errorText(res: Response): Promise<string> {
  let t = '';
  try {
    t = await res.text();
  } catch {
    return res.statusText;
  }
  try {
    const j = JSON.parse(t) as { error?: string };
    if (j.error) return j.error;
  } catch {
    /* not JSON */
  }
  return t.replace(/\s+/g, ' ').slice(0, 200) || res.statusText;
}

async function drain(res: Response) {
  try {
    await res.arrayBuffer();
  } catch {
    /* nothing to read */
  }
}

export const NO_TOKEN = 'no runner token: set FRETBOARD_RUNNER_TOKEN (in the environment, or as a FRETBOARD_RUNNER_TOKEN=… line in .env.runner at the repo root)';

/** The client from the environment / .env.runner; throws in plain words when there is no token. */
export function clientFromEnv(log?: (line: string) => void): RunnerClient {
  const c = loadConfig();
  if (!c.token) throw new RunnerApiError(0, NO_TOKEN);
  return new RunnerClient({ base: c.base, token: c.token, log });
}
