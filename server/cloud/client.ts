/**
 * The runner's side of the Cloudflare Worker's API (docs/deploy.md, "Runner API"): claim a job,
 * report its progress, finish it, read and remove an upload, and put media, tracks and songs.
 *
 * Where and as whom: FRETBOARD_API (default https://fretboard.iiviie.dev) and
 * FRETBOARD_RUNNER_TOKEN, from the environment or from a gitignored `.env.runner` at the repo root
 * (KEY=value lines; the environment wins). Network errors and 5xx answers are tried again with
 * backoff; a 4xx answer is the Worker saying no, and is never retried.
 */
import { createReadStream, createWriteStream, existsSync, readFileSync, statSync } from 'node:fs';
import { resolve } from 'node:path';
import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import type { ReadableStream as NodeReadableStream } from 'node:stream/web';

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

/* ---------------- the shapes (docs/deploy.md) ---------------- */

export interface ClaimedJob {
  id: string;
  kind: 'request' | 'stems';
  /** A request: the song id. A stems job: the track id. */
  target: string;
  artist: string;
  title: string;
  /** A request's links (audioUpload: the upload's token). */
  request: { chordsUrl?: string; tabUrl?: string; audioUrl?: string; audioUpload?: string; refresh?: string[] } | null;
  view: Record<string, unknown> | null;
  attempts: number;
}

/** Which claim of a job this is: progress and finish name it (the Worker refuses an older claim's). */
export type JobClaim = Pick<ClaimedJob, 'id' | 'attempts'>;

export interface CloudState {
  songs: { id: string; updatedAt: number }[];
  tracks: { id: string; audioKey: string | null; multiKey: string | null }[];
}

export interface TrackPut {
  info: unknown;
  audioKey: string | null;
  multiKey: string | null;
}

export interface SongPut {
  entry: unknown;
  detail: unknown;
  trackId: string | null;
  plays: Record<string, unknown>;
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
  sleep?: (ms: number) => Promise<void>;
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
  private log: (line: string) => void;

  constructor(o: ClientOptions) {
    this.base = o.base.replace(/\/+$/, '');
    this.token = o.token;
    this.f = o.fetch ?? fetch;
    this.attempts = o.attempts ?? 5;
    this.backoffMs = o.backoffMs ?? 1000;
    this.sleep = o.sleep ?? wait;
    this.log = o.log ?? (() => {});
  }

  /**
   * One call, tried again on a network error or a 5xx. `init` is made afresh for every attempt
   * (a streamed body can be read only once). A 4xx throws at once with the Worker's own words.
   */
  async request(method: string, path: string, init: () => { body?: BodyInit; headers?: Record<string, string> } = () => ({})): Promise<Response> {
    if (!this.token) throw new RunnerApiError(0, NO_TOKEN);
    const url = `${this.base}${path}`;
    let last: unknown = null;
    for (let i = 0; i < this.attempts; i++) {
      if (i > 0) {
        const ms = Math.min(30_000, this.backoffMs * 2 ** (i - 1));
        this.log(`  ${method} ${path}: ${last instanceof Error ? last.message : String(last)} · again in ${Math.round(ms / 100) / 10} s`);
        await this.sleep(ms);
      }
      const { body, headers } = init();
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
      return res;
    }
    if (last instanceof RunnerApiError) throw new RunnerApiError(last.status, `${method} ${path}: ${last.message} (after ${this.attempts} tries)`);
    throw new RunnerApiError(0, `${method} ${path}: ${last instanceof Error ? last.message : String(last)} (after ${this.attempts} tries)`);
  }

  private json(method: string, path: string, value?: unknown) {
    return this.request(method, path, () => (value === undefined ? {} : { body: JSON.stringify(value), headers: { 'content-type': 'application/json' } }));
  }

  /** The oldest queued job (or one whose lease ran out), now leased to this runner; null when there is none. */
  async claim(): Promise<ClaimedJob | null> {
    const res = await this.json('POST', '/api/runner/claim');
    if (res.status === 204) return null;
    const j = (await res.json()) as { job?: ClaimedJob | null };
    return j.job ?? null;
  }

  /** The job's view as it stands; renews the lease. Only for this claim (its `attempts`): 409 once it was claimed again. */
  async progress(job: JobClaim, view: unknown): Promise<void> {
    await drain(await this.json('POST', `/api/runner/jobs/${encodeURIComponent(job.id)}/progress`, { view, attempts: job.attempts }));
  }

  async finish(job: JobClaim, state: 'done' | 'failed', view: unknown): Promise<void> {
    await drain(await this.json('POST', `/api/runner/jobs/${encodeURIComponent(job.id)}/finish`, { state, view, attempts: job.attempts }));
  }

  /** An upload's bytes, written to `file`; its name as the person gave it, and its size. */
  async getUpload(token: string, file: string): Promise<{ name: string | null; bytes: number }> {
    const res = await this.request('GET', `/api/runner/uploads/${encodeURIComponent(token)}`);
    if (!res.body) throw new RunnerApiError(res.status, 'the upload came back empty');
    await pipeline(Readable.fromWeb(res.body as unknown as NodeReadableStream), createWriteStream(file));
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

  async putTrack(id: string, track: TrackPut): Promise<void> {
    await drain(await this.json('PUT', `/api/runner/tracks/${encodeURIComponent(id)}`, track));
  }

  async putSong(id: string, song: SongPut): Promise<void> {
    await drain(await this.json('PUT', `/api/runner/songs/${encodeURIComponent(id)}`, song));
  }

  async deleteSong(id: string): Promise<void> {
    await drain(await this.request('DELETE', `/api/runner/songs/${encodeURIComponent(id)}`));
  }

  async state(): Promise<CloudState> {
    const j = (await (await this.request('GET', '/api/runner/state')).json()) as Partial<CloudState>;
    return { songs: j.songs ?? [], tracks: j.tracks ?? [] };
  }
}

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
