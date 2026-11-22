/**
 * Asking the server again and again, within the free plan's budget (every ask is a Worker request):
 * never while the page is hidden (it asks again as soon as the page shows), and slower while the
 * answer stays the same (×1.5 per unchanged answer, up to 30 s; back to the first pace when it
 * changes). A job still waiting its turn is asked about at most every 15 s.
 */

/** The longest wait between asks. */
export const MAX_WAIT = 30_000;
/** A queued job (not yet running) is asked about at most this often. */
export const QUEUED_WAIT = 15_000;

/** Waits between asks: `every` while the answer changes, growing ×`factor` while it doesn't, up to `max`. */
export class Backoff {
  private wait: number;
  private last: string | undefined;

  constructor(
    readonly every: number,
    readonly max = MAX_WAIT,
    readonly factor = 1.5,
  ) {
    this.wait = every;
  }

  /** The wait before the next ask, given what this one found (a fingerprint) and a floor (e.g. QUEUED_WAIT). */
  next(answer: string, atLeast = 0): number {
    if (this.last === undefined || answer !== this.last) this.wait = this.every;
    else this.wait = Math.min(this.max, this.wait * this.factor);
    this.last = answer;
    return Math.max(this.wait, atLeast);
  }
}

/** What poll needs of the page (the document, or a stand-in in tests). */
export interface Visibility {
  readonly hidden: boolean;
  addEventListener(type: 'visibilitychange', f: () => void): void;
  removeEventListener(type: 'visibilitychange', f: () => void): void;
}

const pageDoc = (): Visibility | null => (typeof document === 'undefined' ? null : document);

/**
 * Resolves after `ms`, once the page is visible (a hidden page waits until it shows again), or at
 * once when `signal` aborts (the caller checks it).
 */
export function pause(ms: number, signal?: AbortSignal, doc: Visibility | null = pageDoc()): Promise<void> {
  return new Promise((done) => {
    if (signal?.aborted) return done();
    let timer: ReturnType<typeof setTimeout> | null = null;
    const finish = () => {
      if (timer !== null) clearTimeout(timer);
      doc?.removeEventListener('visibilitychange', shown);
      signal?.removeEventListener('abort', finish);
      done();
    };
    const shown = () => {
      if (!doc?.hidden) finish();
    };
    signal?.addEventListener('abort', finish);
    timer = setTimeout(() => {
      timer = null;
      if (doc?.hidden) doc.addEventListener('visibilitychange', shown);
      else finish();
    }, ms);
  });
}

/** One ask's outcome: what it found (compared with the last), and a floor for the next wait; null stops. */
export type PollAnswer = { answer: string; atLeast?: number } | null;

/**
 * Asks (at once, or after the first wait with `now: false`), then again while `ask` answers
 * something; an ask that throws stops it too. The returned function stops it.
 */
export function poll(ask: () => Promise<PollAnswer>, every: number, o: { now?: boolean; doc?: Visibility | null } = {}): () => void {
  const ctl = new AbortController();
  const doc = o.doc === undefined ? pageDoc() : o.doc;
  const backoff = new Backoff(every);
  void (async () => {
    if (o.now === false) await pause(every, ctl.signal, doc);
    while (!ctl.signal.aborted) {
      let r: PollAnswer;
      try {
        r = await ask();
      } catch {
        return;
      }
      if (!r || ctl.signal.aborted) return;
      await pause(backoff.next(r.answer, r.atLeast), ctl.signal, doc);
    }
  })();
  return () => ctl.abort();
}

type Stated = { state: string };

/** Following one job: its whole answer, and 15 s at least while it waits its turn. */
export const jobPoll = (j: Stated): PollAnswer => ({ answer: JSON.stringify(j), atLeast: j.state === 'queued' ? QUEUED_WAIT : 0 });

/** The catalog while requests are pending: stop (null) once none is; 15 s at least while none is running yet. */
export function catalogPoll(jobs: Stated[], whole: unknown): PollAnswer {
  const pending = jobs.filter((j) => j.state === 'queued' || j.state === 'running');
  if (!pending.length) return null;
  return { answer: JSON.stringify(whole), atLeast: pending.some((j) => j.state === 'running') ? 0 : QUEUED_WAIT };
}
