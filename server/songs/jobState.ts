/**
 * The pure part of song jobs: their shape, stages, lines and queue order. No files, no processes,
 * so the local job store (./jobs.ts) and the Cloudflare Worker (worker/) share it. Re-exported by
 * ./jobs.ts, so every existing import keeps working.
 */
import type { Fix, Verdicts } from './catalog';
import type { SongRequest } from './validate';

export const STAGES = ['reference', 'recording', 'stems', 'chords', 'tab'] as const;
/** A song made by ear has no tab to line up; its words are placed on the recording instead. */
export const EAR_STAGES = ['reference', 'recording', 'stems', 'chords', 'words'] as const;
export type StageName = (typeof STAGES)[number] | 'words';
/** Every stage in the order they come: a job has those of its own. */
const ORDER: readonly StageName[] = [...STAGES, 'words'];
export interface Stage {
  state: StageState;
  line: string;
  hint?: string;
}
/** The five every job has (by ear, the tab is skipped), and the words of one by ear. */
export type Stages = Record<(typeof STAGES)[number], Stage> & { words?: Stage };
export type StageState = 'waiting' | 'active' | 'done' | 'failed' | 'skipped';
export type JobState = 'queued' | 'running' | 'done' | 'failed';

export interface Job {
  id: string;
  kind: 'request' | 'build';
  songId: string;
  artist: string;
  title: string;
  request?: Omit<SongRequest, 'artist' | 'title'>;
  state: JobState;
  createdAt: number;
  startedAt?: number;
  endedAt?: number;
  pid?: number;
  stages: Stages;
  /** The song is made by ear: no sheet, no tab (src/lib/ear.ts). */
  ear?: true;
  /** The latest progress line, for a status slot. */
  text: string;
  verdicts?: Verdicts;
  fixes?: Fix[];
  /** Plain words: why the job couldn't finish. */
  error?: string;
  /** A build job: which committed result it was building for (recipe hash + when built). */
  basis?: string;
  /**
   * A build job that came to the same verdicts: the change and bar times its own gates judged. A
   * fresh stem split here can move a bar by a frame; that alignment passed the same gates, so it's followed.
   */
  gated?: { changeTimes?: unknown; barTimes?: unknown; tabs?: Record<string, unknown> };
  /** Said once, beside the result (what a request measured but the song didn't keep). */
  notes?: string[];
}

/** At most this many jobs wait behind the one running. */
export const QUEUE_CAP = 8;
/** Jobs, their logs and uploads are swept after this long. */
export const KEEP_MS = 14 * 24 * 3600_000;

/* ---------------- pure state machine ---------------- */

/** 16 hex characters from crypto.getRandomValues (the same in Node and in the Worker). */
export const newJobId = () => Array.from(crypto.getRandomValues(new Uint8Array(8)), (b) => b.toString(16).padStart(2, '0')).join('');
export const isJobId = (s: string) => /^[0-9a-f]{16}$/.test(s);

export function newJob(kind: Job['kind'], song: { id: string; artist: string; title: string }, request: Job['request'], now: number, id = newJobId()): Job {
  const ear = kind === 'request' && !!request?.ear;
  const stages = Object.fromEntries((ear ? ORDER : STAGES).map((s) => [s, { state: (ear && s === 'tab' ? 'skipped' : 'waiting') as StageState, line: '' }])) as unknown as Stages;
  const notes: string[] | undefined = undefined;
  return { id, kind, songId: song.id, artist: song.artist, title: song.title, request, state: 'queued', createdAt: now, stages, ...(ear ? { ear } : {}), text: kind === 'build' ? 'waiting to line it up' : 'waiting to start', ...(notes ? { notes } : {}) };
}

/** `name` is now being worked on; whatever was active before it is done. */
export function activate(job: Job, name: StageName, text?: string): Job {
  const stages = { ...job.stages };
  const at = ORDER.indexOf(name);
  for (const s of ORDER) {
    const was = stages[s];
    if (s === name) stages[s] = { line: '', ...was, state: 'active' };
    else if (was?.state === 'active' && ORDER.indexOf(s) < at) stages[s] = { ...was, state: 'done' };
  }
  return { ...job, stages, text: text ?? job.text };
}

export function settle(job: Job, name: StageName, state: Exclude<StageState, 'waiting' | 'active'>, line: string): Job {
  return { ...job, stages: { ...job.stages, [name]: { state, line } } };
}

/** What a pipeline log line says about where the work is, if anything. */
export function stageFromLog(line: string, phase: 'resolve' | 'repair' | 'build'): StageName | null {
  const l = line.trim();
  if (phase === 'resolve') {
    if (/^(id |reference)/.test(l)) return 'reference';
    if (/^(recording…|finding a recording|the requester's recording)/.test(l)) return 'recording';
    return null;
  }
  if (phase === 'repair') {
    if (/^repairing the chords/.test(l)) return 'chords';
    if (/^repairing the tab/.test(l)) return 'tab';
    return null;
  }
  const m = /^(reference|recording|stems|chords|tab)…$/.exec(l);
  return m ? (m[1] as StageName) : null;
}

/** Progress words from a log line, shortened for one line; null to keep the last one. */
export function progressText(line: string): string | null {
  const l = line.trim().replace(/\s+/g, ' ');
  if (!l || /^id /.test(l)) return null;
  if (/^reference/.test(l)) return 'looking up the song’s known lengths';
  if (/^(recording…|finding a recording)/.test(l)) return 'looking for a recording';
  if (/^the requester's recording/.test(l)) return 'reading the recording you gave';
  if (/^downloading/.test(l)) return 'downloading the recording';
  if (/^chords…$/.test(l)) return 'choosing a chord sheet';
  if (/^tab…$/.test(l)) return 'choosing a tab';
  if (/^repairing the chords/.test(l)) return 'lining the chords up';
  if (/^repairing the tab/.test(l)) return 'lining the tab up';
  if (/splitting/.test(l)) {
    const p = / (\d{1,2}%)$/.exec(l);
    return `splitting the recording into parts${p ? ` · ${p[1]}` : ''}`;
  }
  if (/another version/.test(l)) return 'trying another version of the chords';
  if (/tab at .* tempo/.test(l)) return 'trying the tab at another tempo';
  if (/beat grid/.test(l)) return 'checking the beat';
  return null;
}

export function finish(job: Job, now: number, verdicts: Verdicts, lines: Partial<Record<StageName, Stage>>, fixes: Fix[]): Job {
  const stages = { ...job.stages };
  for (const s of ORDER) {
    const now = lines[s] ?? stages[s];
    if (now) stages[s] = !lines[s] && now.state === 'active' ? { ...now, state: 'done' } : now;
  }
  return { ...job, state: 'done', endedAt: now, stages, verdicts, fixes, text: 'done' };
}

export function failJob(job: Job, now: number, error: string): Job {
  const stages = { ...job.stages };
  for (const s of ORDER) {
    const was = stages[s];
    if (was?.state === 'active') stages[s] = { ...was, state: 'failed' };
  }
  return { ...job, state: 'failed', endedAt: now, stages, error, text: error };
}

/** The next job to start: none while one runs; else the oldest queued. */
export function nextToRun(jobs: Job[]): Job | null {
  if (jobs.some((j) => j.state === 'running')) return null;
  return jobs.filter((j) => j.state === 'queued').sort((a, b) => a.createdAt - b.createdAt)[0] ?? null;
}

/** How many jobs run or wait before this one (0: it is running or next). */
export function position(job: Job, jobs: Job[]): number {
  if (job.state !== 'queued') return 0;
  return jobs.filter((j) => j.state === 'running' || (j.state === 'queued' && j.createdAt < job.createdAt)).length;
}

/** A job for the same song that is still to finish: a second request joins it. */
export const pendingFor = (jobs: Job[], songId: string, kind?: Job['kind']) =>
  jobs.find((j) => j.songId === songId && (j.state === 'queued' || j.state === 'running') && (!kind || j.kind === kind)) ?? null;

export const waiting = (jobs: Job[]) => jobs.filter((j) => j.state === 'queued').length;

/** The latest job of each song (the catalog shows a failed request as "couldn't be finished"). */
export function latestBySong(jobs: Job[], kind?: Job['kind']): Map<string, Job> {
  const m = new Map<string, Job>();
  for (const j of [...jobs].sort((a, b) => a.createdAt - b.createdAt)) if (!kind || j.kind === kind) m.set(j.songId, j);
  return m;
}
