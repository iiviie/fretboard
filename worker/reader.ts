/**
 * Starts the container that reads videos, watches it, and starts it again while there is work
 * (docs/video-tabs.md). The container speaks the runner's API over HTTPS by itself: this object only
 * says when it runs. It exists only with wrangler.video.jsonc (Workers Paid); without the binding
 * nothing here is called.
 *
 * What this relies on of Cloudflare, from its pages under developers.cloudflare.com/containers:
 * - api/durable-object-container (22 December 2026): ctx.container's running, start, monitor, destroy
 *   and setInactivityTimeout. `running` is true from start() on; monitor() settles when the container
 *   stops, does not outlive a restart of the object, and holds the object in memory for at most 15 minutes.
 *   Without an inactivity timeout the container is stopped soon after the object goes quiet.
 * - configuration/scheduling-policy (8 December 2026): with the `durable_object` policy (the `default` one
 *   is deprecated) the image and the size are given to start(); the images are named in the config.
 * There is no limit on how many run in that policy, and none on spending: both are ours, below.
 *
 * A plain class, not one that extends `DurableObject` from cloudflare:workers: nothing here is
 * called by name, and the tests run it in Node, where that module doesn't exist.
 */
import { MONTH_FULL, monthIsOver, readerSize, varNumber } from './videoLimits';
import { videosOn, type Env } from './env';
import { readerPass } from './guard';
import { endRun, failWaiting, READ_MAX_MS, readerWork, videoLine } from './videos';

/** The cron that looks for a video nobody is reading (wrangler.video.jsonc has the same). */
export const READER_CRON = '*/5 * * * *';

/** How often a running container is looked at. */
const LOOK_MS = 60_000;
/** The reader leaves by itself after 20 s without work; one still here after this long is stuck. */
const IDLE_STOP_MS = 3 * 60_000;
/** Should the looking ever stop, Cloudflare stops the container itself after this long. */
const INACTIVE_MS = 5 * 60_000;
const REST_MAX_MS = 60 * 60_000;
/** The rest after a container that died on a video. */
const DIED_REST_MS = 60_000;

/** The part of ctx.container used here (the installed types are older than the scheduling policy). */
export interface Box {
  readonly running: boolean;
  readonly images?: Record<string, string>;
  start(o: { image: string; instance: { vcpu: number; memoryMib: number; diskMb: number }; enableInternet: boolean; env: Record<string, string> }): void;
  monitor(): Promise<void>;
  destroy(reason?: unknown): Promise<void>;
  setInactivityTimeout(ms: number): Promise<void>;
}

/** One stay of the container, from start to stop: billed whole, so it is charged whole. */
interface Run {
  startedAt: number;
  /** When it was last seen running. */
  seenAt: number;
}

/** How long to wait after `fails` containers in a row that never took a video: 1, 2, 4 … minutes, an hour at most. A broken image must not start over and over. */
export const restMs = (fails: number) => Math.min(REST_MAX_MS, 60_000 * 2 ** Math.max(0, fails - 1));

/**
 * Makes sure as many readers run as there are videos for, up to VIDEO_READERS. Each reads one at a
 * time; two cost the same as one, for half the wait. Never throws: the cron tries again.
 */
export async function wakeReaders(env: Env, now = Date.now()): Promise<number> {
  const ns = env.READER;
  if (!ns || !videosOn(env)) return 0;
  try {
    const line = await videoLine(env, now);
    if (!line.free) return 0;
    const n = Math.min(line.free + line.running, Math.floor(varNumber(env.VIDEO_READERS, 2, 1, 10)));
    const names = Array.from({ length: n }, (_, i) => `reader-${i}`);
    await Promise.all(names.map((name) => ns.get(ns.idFromName(name)).fetch(`https://reader/wake?name=${name}`)));
    return n;
  } catch (e) {
    console.error('[reader] could not be woken', e);
    return 0;
  }
}

export class VideoReader {
  private taking = false;

  constructor(
    private ctx: DurableObjectState,
    private env: Env,
  ) {
    // The object came back (a deploy, a quiet spell) with its container still running: watch it again.
    if (this.box?.running) this.watch(this.box);
  }

  private get box(): Box | undefined {
    return this.ctx.container as unknown as Box | undefined;
  }

  private async name(): Promise<string> {
    return (await this.ctx.storage.get<string>('name')) ?? 'reader-0';
  }

  /** There may be work: start the container unless it runs. */
  async fetch(req: Request): Promise<Response> {
    const name = new URL(req.url).searchParams.get('name');
    if (name) await this.ctx.storage.put('name', name);
    await this.wake(Date.now());
    return new Response('ok');
  }

  /** Once a minute while it runs: a stuck container is stopped, and one that went unseen is accounted for. */
  async alarm(): Promise<void> {
    const now = Date.now();
    const box = this.box;
    if (!box?.running) return this.wake(now);
    await this.ctx.storage.setAlarm(now + LOOK_MS);
    const run = (await this.ctx.storage.get<Run>('run')) ?? { startedAt: now, seenAt: now };
    const why = await this.stuck(run, now);
    if (why) {
      console.error('[reader] stopped:', why);
      // Whoever watches it does the rest (ended).
      return box.destroy(why);
    }
    // Unless it stopped while that was looked up.
    const still = await this.ctx.storage.get<Run>('run');
    if (box.running && (!still || still.startedAt === run.startedAt)) await this.ctx.storage.put('run', { ...run, seenAt: now });
  }

  /** Why the container should be stopped, or null while it does its work. */
  private async stuck(run: Run, now: number): Promise<string | null> {
    const w = await readerWork(this.env, await this.name(), run.startedAt);
    const job = w.held[0];
    if (!job) return now - Math.max(run.startedAt, w.last ?? 0) > IDLE_STOP_MS ? 'nothing to do, and still here' : null;
    if ((job.lease_until ?? 0) < now) return 'no word from it for a whole lease';
    return now - (job.started_at ?? now) > READ_MAX_MS + LOOK_MS ? 'one video took too long' : null;
  }

  private async wake(now: number): Promise<void> {
    const { box, env } = this;
    const { storage } = this.ctx;
    if (!box) return console.error('[reader] this object has no container: deploy with wrangler.video.jsonc');
    if (box.running) {
      if ((await storage.getAlarm()) === null) await storage.setAlarm(now + LOOK_MS);
      return;
    }
    // A run that ended while nobody watched: up to when it was last seen, and one look more.
    const lost = await this.takeRun();
    if (lost) await this.account(lost, Math.min(now, lost.seenAt + LOOK_MS), false);
    if (!videosOn(env) || !(await videoLine(env, now)).free) return;
    if (await monthIsOver(env, now)) return void (await failWaiting(env, MONTH_FULL, now));
    const rest = (await storage.get<number>('restUntil')) ?? 0;
    if (now < rest) return storage.setAlarm(rest);
    await this.start(box, now);
  }

  private async start(box: Box, now: number): Promise<void> {
    const size = readerSize(this.env);
    const pass = await readerPass(await this.name(), this.env.RUNNER_TOKEN ?? '', now);
    // Two wakes at once both come this far; only the first starts it.
    if (box.running) return;
    try {
      const image = box.images?.reader;
      if (!image) throw new Error('no image named reader in the config');
      box.start({
        image,
        instance: { vcpu: size.vcpu, memoryMib: Math.round(size.memGb * 1024), diskMb: Math.round(size.diskGb * 1000) },
        // It has to reach the Worker's address. (Shutting everything else needs outbound intercepts: docs/deploy.md.)
        enableInternet: true,
        env: { FRETBOARD_API: this.env.APP_ORIGIN, FRETBOARD_RUNNER_TOKEN: pass },
      });
    } catch (e) {
      console.error('[reader] could not start', e);
      return this.failed(now);
    }
    await this.ctx.storage.put('run', { startedAt: now, seenAt: now } satisfies Run);
    await this.ctx.storage.setAlarm(now + LOOK_MS);
    this.watch(box);
  }

  /** Waits for the container to stop, then settles what it did. */
  private watch(box: Box): void {
    const over = async () => {
      await box.setInactivityTimeout(INACTIVE_MS).catch((e) => console.error('[reader] no inactivity timeout', e));
      const ok = await box.monitor().then(
        () => true,
        (e) => {
          console.error('[reader] stopped with an error', e);
          return false;
        },
      );
      const run = await this.takeRun();
      const now = Date.now();
      if (run) await this.account(run, now, ok);
      // More work came while it was leaving, or it left some behind.
      await this.wake(now);
    };
    this.ctx.waitUntil(over().catch((e) => console.error('[reader]', e)));
  }

  /** The stored run, once: the watcher and a wake may both find that it ended. */
  private async takeRun(): Promise<Run | null> {
    if (this.taking) return null;
    this.taking = true;
    try {
      const run = await this.ctx.storage.get<Run>('run');
      if (run) await this.ctx.storage.delete('run');
      return run ?? null;
    } finally {
      this.taking = false;
    }
  }

  /** A run is over: its video goes back in the line, its time on the month, and a failing container gets a rest. */
  private async account(run: Run, end: number, ok: boolean): Promise<void> {
    const r = await endRun(this.env, await this.name(), run.startedAt, end);
    // Dying on a video says nothing against the container: that video has two tries, and the others
    // mustn't wait an hour for what it did.
    if (r.left > 0) return this.restFor(end, 0, DIED_REST_MS);
    // Leaving with nothing read while videos wait is a failure too, however politely it left.
    const failed = r.ended === 0 && (!ok || (await videoLine(this.env, end)).free > 0);
    return failed ? this.failed(end) : this.restFor(end, 0, 0);
  }

  /** It never took a video: each time in a row, a longer rest. */
  private async failed(now: number): Promise<void> {
    const fails = ((await this.ctx.storage.get<number>('fails')) ?? 0) + 1;
    await this.restFor(now, fails, restMs(fails));
  }

  private async restFor(now: number, fails: number, ms: number): Promise<void> {
    await this.ctx.storage.put({ fails, restUntil: ms ? now + ms : 0 });
    if (ms) await this.ctx.storage.setAlarm(now + ms);
  }
}
