/**
 * What the runner does with a claimed request, given what this machine has: pure, so the restart
 * cases (a job claimed again after the runner died) are tested without processes.
 */
import { createHash } from 'node:crypto';
import type { Job } from '../songs/jobs';

export type Action =
  /** No local job yet: make one (same id) and let the local supervisor run it. */
  | { do: 'create' }
  /** Queued or running here: keep mirroring it to the cloud until it ends. */
  | { do: 'mirror' }
  /** Done here and in the catalog: put the song online, then finish done. */
  | { do: 'publish' }
  /** Ended here: finish with this state (nothing to publish). */
  | { do: 'finish'; state: 'done' | 'failed'; error?: string };

/** The request measured another version but the song keeps what it had (worker.ts's keepsOld note). */
export const keptOld = (j: Job) => (j.notes ?? []).some((n) => /the song keeps/.test(n));

export function decide(local: Job | null, here: { songExists: boolean; cloudHasSong: boolean }): Action {
  if (!local) return { do: 'create' };
  if (local.state === 'queued' || local.state === 'running') return { do: 'mirror' };
  if (local.state === 'failed') return { do: 'finish', state: 'failed' };
  // Done.
  if (!here.songExists) return { do: 'finish', state: 'failed', error: 'the song isn’t in the catalog on the machine that made it · request it again' };
  // Kept what it had: nothing new to put online — unless the cloud doesn't have the song at all.
  if (keptOld(local) && here.cloudHasSong) return { do: 'finish', state: 'done' };
  return { do: 'publish' };
}

/** The local job's id for a cloud job: the same when it is a local-style id (16 hex), else derived from it (stable across restarts). */
export const localJobId = (cloudId: string) => (/^[0-9a-f]{16}$/.test(cloudId) ? cloudId : createHash('sha256').update(cloudId).digest('hex').slice(0, 16));

/**
 * Should the mirror send now: the view changed, or the lease wants renewing (the Worker's lease is
 * 10 minutes; a quiet job still says it is alive every `renewMs`).
 */
export function shouldSend(last: { text: string; at: number } | null, text: string, now: number, renewMs = 60_000): boolean {
  return !last || last.text !== text || now - last.at >= renewMs;
}
