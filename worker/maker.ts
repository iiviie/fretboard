/**
 * Starts the containers that make songs (container/songs/, docs/deploy.md "Songs without a Mac"): a
 * Worker of its own (wrangler.songs.jsonc, Workers Paid) beside the site's, on the same database, so
 * switching it on or off never touches the site. Nothing calls it: every minute it looks for a job
 * nobody works on, new or left by a runner whose lease ran out, and wakes an object for it.
 *
 * One start of the container is one job. It claims it, does it and ends by itself, with a code that
 * says how it went (server/cloud/box.ts EXIT); this only says when one starts, stops one that hangs,
 * counts what they cost, and rests after one that couldn't work. What it relies on of Cloudflare is
 * the same as worker/reader.ts, and one thing more: monitor() rejects with an error that has the
 * container's `exitCode` when that isn't 0 (api/durable-object-container, 22 December 2026).
 */
import { monthOf, usdFull, useOf, type Size, type Use } from './budget';
import { endJob, failedView, LEASE_MS, type JobRow } from './jobs';
import { restMs, type Box } from './reader';
import { varNumber } from './videoLimits';

export interface MakerEnv {
  DB: D1Database;
  /** The site the containers work for (its runner API). */
  APP_ORIGIN: string;
  /** The runner's token, the same as the site's (`wrangler secret put RUNNER_TOKEN -c wrangler.songs.jsonc`). */
  RUNNER_TOKEN?: string;
  MAKER?: DurableObjectNamespace;
  /** "on" makes songs. Off unless set: each one costs money. */
  MAKE_SONGS?: string;
  /** Dollars a month of containers may cost; then what waits is told so. */
  SONG_BUDGET_USD?: string;
  /** Containers that may run at once, the size of each, the separator's threads, and the longest one job may take. */
  SONG_BOXES?: string;
  SONG_VCPU?: string;
  SONG_MEM_MIB?: string;
  SONG_DISK_MB?: string;
  SONG_THREADS?: string;
  SONG_MAX_MIN?: string;
  /** "on": the containers make songs by ear alone too (server/cloud/ear.ts). Off, they aren't started for one: none would take it. */
  NEW_SONGS_BY_EAR?: string;
}

const MIN = 60_000;
/** How often a running container is looked at. */
const LOOK_MS = MIN;
/** Should the looking ever stop, Cloudflare stops the container itself after this long. */
const INACTIVE_MS = 5 * MIN;
/** The container stops an endless job itself, and says so; one still here this much later hangs. */
const GRACE_MS = 10 * MIN;
/** The exit codes of a container that did what it should (EXIT in server/cloud/box.ts): finished, nothing to do, told to stop, over its limit, no longer its job. */
export const FINE = [0, 3, 4, 5, 6];
/** Those after which the next job can start at once. */
const NEXT = [0, 5, 6];
export const SONGS_FULL = 'that’s all the songs that can be made this month · it starts again on the 1st';

const on = (env: MakerEnv) => env.MAKE_SONGS === 'on';
const byEar = (env: MakerEnv) => env.NEW_SONGS_BY_EAR === 'on';
const sizeOf = (env: MakerEnv): Size => ({
  vcpu: varNumber(env.SONG_VCPU, 4, 0.0625, 8),
  memGb: varNumber(env.SONG_MEM_MIB, 4096, 256, 24_576) / 1024,
  diskGb: varNumber(env.SONG_DISK_MB, 8000, 2000, 40_000) / 1000,
});
const threadsOf = (env: MakerEnv) => Math.floor(varNumber(env.SONG_THREADS, 2, 1, 8));
const maxMinutes = (env: MakerEnv) => varNumber(env.SONG_MAX_MIN, 180, 1, 720);

/* ---------------- the line and the month ---------------- */

/** Songs somebody could start on now (as claimOne in worker/jobs.ts would). */
export async function freeSongs(env: MakerEnv, now: number): Promise<number> {
  const r = await env.DB.prepare(
    `SELECT count(DISTINCT target) AS free FROM jobs WHERE kind <> 'video' AND (state = 'queued' OR (state = 'running' AND lease_until < ?1))
       AND target NOT IN (SELECT target FROM jobs WHERE state = 'running' AND lease_until >= ?1)${byEar(env) ? '' : ` AND NOT (kind = 'request' AND coalesce(json_extract(request, '$.ear'), 0))`}`,
  )
    .bind(now)
    .first<{ free: number }>();
  return r?.free ?? 0;
}

/** The songs' months are kept beside the videos' (table usage), under a name of their own. */
export const songMonth = (now: number) => `songs:${monthOf(now)}`;

async function monthUse(env: MakerEnv, now: number): Promise<Use> {
  const u = await env.DB.prepare('SELECT cpu_sec AS cpuSec, gb_sec AS gbSec, disk_gb_sec AS diskGbSec FROM usage WHERE month = ?').bind(songMonth(now)).first<Use>();
  return u ?? { cpuSec: 0, gbSec: 0, diskGbSec: 0 };
}

/**
 * The part of a month's budget that may be spent by now: a tenth on the 1st, a thirtieth more each
 * day, all of it two days before the end. So a few days of too many songs, or of somebody's mischief, can't
 * end them for everyone until the 1st: the rest wait for the next day.
 */
export function budgetShare(now: number): number {
  const d = new Date(now);
  const days = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 0)).getUTCDate();
  return Math.min(1, (d.getUTCDate() + 2) / days);
}

/** Whether this month has cost its budget (`full`), or what of it may be spent by today (`today`). (What the plan includes isn't counted on: videos use it too.) */
async function spent(env: MakerEnv, now: number): Promise<'full' | 'today' | null> {
  const usd = usdFull(await monthUse(env, now));
  const budget = varNumber(env.SONG_BUDGET_USD, 10, 0, 1000);
  return usd >= budget ? 'full' : usd >= budget * budgetShare(now) ? 'today' : null;
}

/** Ends every song's job nobody works on, in plain words: nothing would start on them until the 1st. */
async function failWaiting(env: MakerEnv, now: number): Promise<number> {
  const rows = (await env.DB.prepare(`SELECT * FROM jobs WHERE kind <> 'video' AND (state = 'queued' OR (state = 'running' AND lease_until < ?))`).bind(now).all<JobRow>()).results;
  let n = 0;
  for (const r of rows) {
    // As the claim that would have it: a job somebody claims meanwhile is theirs.
    const mine = await env.DB.prepare(`UPDATE jobs SET state = 'running', attempts = attempts + 1, lease_until = ?3 WHERE id = ?1 AND attempts = ?2 AND state IN ('queued', 'running') RETURNING attempts`)
      .bind(r.id, r.attempts, now + LEASE_MS)
      .first<{ attempts: number }>();
    if (mine && (await endJob(env.DB, r.id, 'failed', failedView(r, now, SONGS_FULL), now, mine.attempts))) n++;
  }
  return n;
}

/* ---------------- waking ---------------- */

/** One container for each job somebody could start on, beside those at work, up to SONG_BOXES; how many are on their way. Never throws: the next minute tries again. */
export async function wakeMakers(env: MakerEnv, now = Date.now()): Promise<number> {
  const ns = env.MAKER;
  if (!ns || !on(env)) return 0;
  try {
    const free = await freeSongs(env, now);
    const boxes = Math.floor(varNumber(env.SONG_BOXES, 3, 1, 20));
    let coming = 0;
    // One by one: an object that is at work, rests or can't answer leaves the song to the next.
    for (let i = 0; i < boxes && coming < free; i++)
      try {
        if ((await (await ns.get(ns.idFromName(`maker-${i}`)).fetch('https://maker/wake')).text()) === COMING) coming++;
      } catch (e) {
        console.error(`[maker] maker-${i} could not be woken`, e);
      }
    return coming;
  } catch (e) {
    console.error('[maker] could not be woken', e);
    return 0;
  }
}

/** What an object answers when its container is there for a song nobody has claimed yet. */
const COMING = 'coming';

/** One stay of the container, from start to stop. */
interface Run {
  /** Given to the container, which claims its job with it (jobs.run). */
  id: string;
  startedAt: number;
  /** When it was last seen running. */
  seenAt: number;
}

/** What a run that is over cost, until it is on its month. */
interface Owed extends Use {
  month: string;
  jobs: number;
}

export class SongMaker {
  private taking = false;
  private paying: Promise<void> | null = null;

  constructor(
    private ctx: DurableObjectState,
    private env: MakerEnv,
  ) {
    // The object came back (a deploy, a quiet spell) with its container still running: watch it again.
    if (this.box?.running) this.watch(this.box);
  }

  private get box(): Box | undefined {
    return this.ctx.container as unknown as Box | undefined;
  }

  /** There may be work: start the container unless it runs. */
  async fetch(_req: Request): Promise<Response> {
    return new Response((await this.wake(Date.now())) ? COMING : 'no');
  }

  /** Once a minute while it runs: one that hangs is stopped, and one that went unseen is accounted for. */
  async alarm(): Promise<void> {
    const now = Date.now();
    const box = this.box;
    if (!box?.running) return void (await this.wake(now));
    await this.ctx.storage.setAlarm(now + LOOK_MS);
    const run = (await this.ctx.storage.get<Run>('run')) ?? { id: '', startedAt: now, seenAt: now };
    const why = await this.stuck(run, now);
    if (why) {
      console.error('[maker] stopped:', why);
      // Whoever watches it does the rest; the job is free again when its lease has run out.
      return box.destroy(new Error(why));
    }
    const still = await this.ctx.storage.get<Run>('run');
    if (box.running && (!still || still.startedAt === run.startedAt)) await this.ctx.storage.put('run', { ...run, seenAt: now });
  }

  private async stuck(run: Run, now: number): Promise<string | null> {
    const ran = now - run.startedAt;
    if (ran > maxMinutes(this.env) * MIN + GRACE_MS) return 'one job took too long';
    if (ran > LEASE_MS + GRACE_MS && ((await this.jobOf(run)) ?? 0) < now) return 'no word from it for a whole lease';
    return null;
  }

  /** The job this run claimed, as the time its lease runs out (or that long after its end); null when it has none: it never claimed, or another has it since. */
  private async jobOf(run: Run): Promise<number | null> {
    const r = await this.env.DB.prepare('SELECT max(coalesce(lease_until, ended_at + ?2, 0)) AS until FROM jobs WHERE run = ?1').bind(run.id, LEASE_MS).first<{ until: number | null }>();
    return r?.until ?? null;
  }

  /** Starts the container if there is a song for it. True while it is there for one nobody has claimed yet. */
  private async wake(now: number): Promise<boolean> {
    const { box, env } = this;
    const { storage } = this.ctx;
    if (!box) {
      console.error('[maker] this object has no container: deploy with wrangler.songs.jsonc');
      return false;
    }
    if (box.running) {
      if ((await storage.getAlarm()) === null) await storage.setAlarm(now + LOOK_MS);
      const run = await storage.get<Run>('run');
      return !!run && (await this.jobOf(run)) === null;
    }
    // A run that ended while nobody watched: up to when it was last seen, and one look more.
    const lost = await this.takeRun();
    if (lost) await this.account(lost, Math.min(now, lost.seenAt + LOOK_MS), null);
    // Nothing starts while the database doesn't take what the last ones cost: this throws then.
    await this.pay();
    if (!on(env) || !(await freeSongs(env, now))) return false;
    const over = await spent(env, now);
    if (over === 'full') await failWaiting(env, now);
    if (over) return false;
    if (now < ((await storage.get<number>('restUntil')) ?? 0) && (await storage.get('setup')) === this.setup) return false;
    return this.start(box, now);
  }

  private async start(box: Box, now: number): Promise<boolean> {
    const { env } = this;
    const size = sizeOf(env);
    const run: Run = { id: crypto.randomUUID(), startedAt: now, seenAt: now };
    // Two wakes at once both come this far; only the first starts it.
    if (box.running) return true;
    try {
      const image = box.images?.songs;
      if (!image) throw new Error('no image named songs in the config');
      if (!env.RUNNER_TOKEN) throw new Error('no RUNNER_TOKEN: the container could claim nothing');
      box.start({
        image,
        instance: { vcpu: size.vcpu, memoryMib: Math.round(size.memGb * 1024), diskMb: Math.round(size.diskGb * 1000) },
        // It fetches the recording and the tabs.
        enableInternet: true,
        env: { FRETBOARD_API: env.APP_ORIGIN, FRETBOARD_RUNNER_TOKEN: env.RUNNER_TOKEN, FRETBOARD_RUN: run.id, FRETBOARD_HTDEMUCS_THREADS: String(threadsOf(env)), FRETBOARD_JOB_MINUTES: String(maxMinutes(env)), NEW_SONGS_BY_EAR: byEar(env) ? 'on' : 'off' },
      });
    } catch (e) {
      console.error('[maker] could not start', e);
      await this.failed(now);
      return false;
    }
    await this.ctx.storage.put('run', run);
    await this.ctx.storage.setAlarm(now + LOOK_MS);
    this.watch(box);
    return true;
  }

  /** Waits for the container to stop, then settles what it did, and starts on the next job. */
  private watch(box: Box): void {
    const over = async () => {
      await box.setInactivityTimeout(INACTIVE_MS).catch((e) => console.error('[maker] no inactivity timeout', e));
      const code = await box.monitor().then(
        () => 0,
        (e) => {
          const c = (e as { exitCode?: unknown } | null)?.exitCode;
          if (typeof c === 'number' && FINE.includes(c)) return c;
          console.error('[maker] stopped with an error', e);
          return typeof c === 'number' ? c : null;
        },
      );
      const run = await this.takeRun();
      const now = Date.now();
      if (run) await this.account(run, now, code);
      if (code !== null && NEXT.includes(code)) await this.wake(now);
    };
    this.ctx.waitUntil(over().catch((e) => console.error('[maker]', e)));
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

  /**
   * A run is over: its time goes on the month (its CPU as every thread of the separator busy all the
   * while, which is what whole jobs measured), and one that couldn't work gets a rest. Both are kept here
   * before the database hears of them: a write that fails there must lose neither.
   */
  private async account(run: Run, end: number, code: number | null): Promise<void> {
    const ran = Math.max(0, end - run.startedAt);
    const use = useOf(sizeOf(this.env), ran / 1000, (ran / 1000) * threadsOf(this.env));
    const owed = (await this.ctx.storage.get<Owed[]>('owed')) ?? [];
    await this.ctx.storage.put('owed', [...owed, { month: songMonth(end), jobs: code === 3 ? 0 : 1, ...use }]);
    if (code !== null && FINE.includes(code)) await this.restFor(end, 0, 0);
    // It died at work: that job has its three tries, and the others mustn't wait an hour for what it did.
    else if ((await this.jobOf(run).catch(() => null)) !== null) await this.restFor(end, 0, MIN);
    else await this.failed(end);
    await this.pay();
  }

  /** What is owed, onto its month; throws when the database doesn't take it, and it stays owed. (One whose answer was lost is counted twice: rather that than never.) */
  private pay(): Promise<void> {
    return (this.paying ??= (async () => {
      const owed = (await this.ctx.storage.get<Owed[]>('owed')) ?? [];
      if (!owed.length) return;
      await this.env.DB.batch(
        owed.map((o) =>
          this.env.DB.prepare(
            `INSERT INTO usage (month, cpu_sec, gb_sec, disk_gb_sec, jobs) VALUES (?1, ?2, ?3, ?4, ?5)
             ON CONFLICT (month) DO UPDATE SET cpu_sec = cpu_sec + excluded.cpu_sec, gb_sec = gb_sec + excluded.gb_sec, disk_gb_sec = disk_gb_sec + excluded.disk_gb_sec, jobs = jobs + excluded.jobs`,
          ).bind(o.month, o.cpuSec, o.gbSec, o.diskGbSec, o.jobs),
        ),
      );
      // Another may have been added at the end meanwhile.
      await this.ctx.storage.put('owed', ((await this.ctx.storage.get<Owed[]>('owed')) ?? []).slice(owed.length));
    })().finally(() => (this.paying = null)));
  }

  /** What it is started with. A rest is for the setup that failed: another image, or the token once it is there, is tried at once. */
  private get setup(): string {
    return `${this.box?.images?.songs}${this.env.RUNNER_TOKEN ? '' : ', no token'}`;
  }

  /** It never got to a job, however long it took: each time in a row a longer rest, so that a broken image doesn't start over and over. */
  private async failed(now: number): Promise<void> {
    const same = (await this.ctx.storage.get('setup')) === this.setup;
    const fails = ((same && (await this.ctx.storage.get<number>('fails'))) || 0) + 1;
    await this.restFor(now, fails, restMs(fails));
  }

  private async restFor(now: number, fails: number, ms: number): Promise<void> {
    await this.ctx.storage.put({ fails, restUntil: ms ? now + ms : 0, setup: this.setup });
  }
}

export default {
  /** Nothing is served here (and nothing leads here: no route, no workers.dev address). */
  async fetch(): Promise<Response> {
    return new Response('Not found', { status: 404 });
  },
  async scheduled(_event: ScheduledController, env: MakerEnv, ctx: ExecutionContext): Promise<void> {
    ctx.waitUntil(wakeMakers(env));
  },
} satisfies ExportedHandler<MakerEnv>;
