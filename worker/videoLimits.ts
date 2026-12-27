/**
 * How many videos may be sent, and why one can't be taken now: a day per session, a day per address,
 * a day for everyone, what the month may cost, and the queue (docs/video-tabs.md). Reading a video
 * costs money, so the limits hold under parallel requests: `takePlace` checks them all again in the
 * one statement that takes the place.
 */
import { monthOf, perSecond, secondsLeft, usdBeyond, type Recent, type Size, type Use } from './budget';
import { keyedHash } from './cookies';
import type { Env } from './env';
import { videosOn } from './env';
import { hex } from './http';

const DAY = 24 * 3600_000;
/** Videos waiting, being read or being sent, together. */
export const VIDEO_QUEUE = 40;
/** A file still arriving after this long isn't coming any more: its place is free again. */
export const SENDING_MS = 20 * 60_000;
export const VIDEO_MIN_SEC = 3;

/** A number from a var: its default when it isn't one, held between min and max. */
export function varNumber(v: string | undefined, normal: number, min: number, max: number): number {
  const n = v === undefined || v.trim() === '' ? NaN : Number(v);
  return Number.isFinite(n) ? Math.min(max, Math.max(min, n)) : normal;
}

export interface VideoRules {
  on: boolean;
  maxMb: number;
  maxSec: number;
  perDay: number;
  perDayAddress: number;
  perDayAll: number;
  budgetUsd: number;
  size: Size;
}

export function videoRules(env: Env): VideoRules {
  return {
    on: videosOn(env),
    // Cloudflare takes request bodies up to 100 MB on the Free and Pro plans.
    maxMb: varNumber(env.VIDEO_MAX_MB, 95, 1, 100),
    maxSec: varNumber(env.VIDEO_MAX_SEC, 180, VIDEO_MIN_SEC, 1200),
    perDay: varNumber(env.VIDEOS_PER_DAY, 5, 0, 1000),
    // A home, a school or a phone network shares one address, so it gets more than a session does.
    perDayAddress: varNumber(env.VIDEOS_PER_DAY_ADDRESS, 15, 0, 10_000),
    perDayAll: varNumber(env.VIDEOS_PER_DAY_ALL, 300, 0, 100_000),
    budgetUsd: varNumber(env.VIDEO_BUDGET_USD, 5, 0, 1000),
    size: readerSize(env),
  };
}

/** The container's size: what it is started with (worker/reader.ts) and what its time is charged as. */
export const readerSize = (env: Env): Size => ({
  vcpu: varNumber(env.READER_VCPU, 4, 0.0625, 8),
  memGb: varNumber(env.READER_MEM_MIB, 8192, 256, 24_576) / 1024,
  diskGb: varNumber(env.READER_DISK_MB, 10_000, 2000, 40_000) / 1000,
});

/* ---------------- whose day it is ---------------- */

/** The network an address is in: an IPv4 address itself; for IPv6 its first 64 bits, all of which one home has. */
export function networkOf(ip: string): string {
  if (!ip.includes(':')) return ip;
  const [head, tail] = ip.toLowerCase().split('::');
  const h = head ? head.split(':') : [];
  const t = tail ? tail.split(':') : [];
  const all = ip.includes('::') ? [...h, ...Array(Math.max(0, 8 - h.length - t.length)).fill('0'), ...t] : h;
  return all
    .slice(0, 4)
    .map((g) => g.replace(/^0+(?=.)/, ''))
    .join(':');
}

/** An address as it is stored: a keyed hash of it and the day, so it can be counted today and never read back or followed. */
export async function addressKey(req: Request, env: Env, now: number): Promise<string | null> {
  const ip = req.headers.get('cf-connecting-ip');
  if (!ip || !env.SESSION_SECRET) return null;
  const day = new Date(now).toISOString().slice(0, 10);
  return hex((await keyedHash(`address|${day}|${networkOf(ip)}`, env.SESSION_SECRET)).slice(0, 12));
}

/* ---------------- how full it is ---------------- */

/** The files here now: waiting, being read, or still arriving. `?now` is bound by the caller. */
const here = (sending: string) => `gone_at IS NULL AND (job IS NOT NULL OR created_at > ${sending})`;

export interface Room {
  /** Videos in the last day: this session's, this address's, everyone's. */
  mine: number;
  address: number;
  all: number;
  /** Videos here now. */
  waiting: number;
  used: Use & { jobs: number };
  recent: Recent;
  /** Seconds of video the month's budget still pays for, the ones here now included. */
  monthSec: number;
  /** Seconds of video here now. */
  waitingSec: number;
}

export async function monthUse(env: Env, now: number): Promise<Use & { jobs: number }> {
  const u = await env.DB.prepare('SELECT cpu_sec AS cpuSec, gb_sec AS gbSec, disk_gb_sec AS diskGbSec, jobs FROM usage WHERE month = ?').bind(monthOf(now)).first<Use & { jobs: number }>();
  return u ?? { cpuSec: 0, gbSec: 0, diskGbSec: 0, jobs: 0 };
}

/** True once this month has cost its budget: nothing more is read until the next. */
export const monthIsOver = async (env: Env, now: number): Promise<boolean> => usdBeyond(await monthUse(env, now)) >= Math.max(videoRules(env).budgetUsd, 1e-9);

export async function roomNow(env: Env, sid: string | null, addr: string | null, now: number): Promise<Room> {
  const rules = videoRules(env);
  const [days, open, recent] = await env.DB.batch([
    env.DB.prepare(
      `SELECT (SELECT count(*) FROM videos WHERE sid = ?1 AND created_at > ?3) AS mine,
              (SELECT count(*) FROM videos WHERE addr = ?2 AND created_at > ?3) AS address,
              (SELECT count(*) FROM videos WHERE created_at > ?3) AS everyone`,
    ).bind(sid, addr, now - DAY),
    env.DB.prepare(`SELECT count(*) AS n, coalesce(sum(seconds), 0) AS seconds FROM videos WHERE ${here('?1')}`).bind(now - SENDING_MS),
    // Only videos that got a tab: a broken file is over in a second and says nothing about the price.
    env.DB.prepare(
      `SELECT coalesce(sum(cpu_sec), 0) AS cpuSec, coalesce(sum(gb_sec), 0) AS gbSec, coalesce(sum(disk_gb_sec), 0) AS diskGbSec, coalesce(sum(seconds), 0) AS seconds
       FROM (SELECT * FROM videos WHERE tab_bytes IS NOT NULL ORDER BY created_at DESC LIMIT 30)`,
    ),
  ]);
  const d = days.results[0] as { mine: number; address: number; everyone: number };
  const o = open.results[0] as { n: number; seconds: number };
  const r = recent.results[0] as unknown as Recent;
  const used = await monthUse(env, now);
  return { mine: d.mine, address: d.address, all: d.everyone, waiting: o.n, waitingSec: o.seconds, used, recent: r, monthSec: secondsLeft(used, perSecond(r, rules.size), rules.budgetUsd) };
}

export const MONTH_FULL = 'that’s all the videos this month · it starts again on the 1st';

/** Why a video of this length can't be taken now, in the contract's order. Null: it can. */
export function refusal(room: Room, rules: VideoRules, seconds: number): string | null {
  if (room.mine >= rules.perDay) return `that’s ${rules.perDay} videos from here today · send the next one tomorrow`;
  if (room.address >= rules.perDayAddress) return 'that’s all the videos from this network today · send the next one tomorrow';
  if (room.all >= rules.perDayAll) return 'that’s all the videos for today · send yours tomorrow';
  if (room.waitingSec + seconds > room.monthSec) return MONTH_FULL;
  if (room.waiting >= VIDEO_QUEUE) return `${VIDEO_QUEUE} videos are already waiting · try again in a few minutes`;
  return null;
}

export interface NewVideo {
  id: string;
  token: string;
  sid: string | null;
  uid: string | null;
  addr: string | null;
  name: string;
  seconds: number;
  alone: boolean;
  bytes: number;
}

/**
 * Takes the video's place, or doesn't: every limit is checked by the INSERT itself, so requests at the
 * same moment can't pass them together. (The month's price was read just before, in `room`; what is
 * waiting is summed here.) False: something is full; read the room again to say what.
 */
export async function takePlace(env: Env, v: NewVideo, room: Room, now: number): Promise<boolean> {
  const rules = videoRules(env);
  const r = await env.DB.prepare(
    `INSERT INTO videos (id, token, sid, uid, addr, name, seconds, alone, bytes, created_at)
     SELECT ?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10
     WHERE (SELECT count(*) FROM videos WHERE sid = ?3 AND created_at > ?11) < ?12
       AND (SELECT count(*) FROM videos WHERE addr = ?5 AND created_at > ?11) < ?13
       AND (SELECT count(*) FROM videos WHERE created_at > ?11) < ?14
       AND (SELECT coalesce(sum(seconds), 0) FROM videos WHERE ${here('?15')}) + ?7 <= ?16
       AND (SELECT count(*) FROM videos WHERE ${here('?15')}) < ?17`,
  )
    .bind(v.id, v.token, v.sid, v.uid, v.addr, v.name, v.seconds, v.alone ? 1 : 0, v.bytes, now, now - DAY, rules.perDay, rules.perDayAddress, rules.perDayAll, now - SENDING_MS, room.monthSec, VIDEO_QUEUE)
    .run();
  return !!r.meta.changes;
}

/**
 * `videos` in /api/me: whether the page offers it, and how many this session may still send today.
 * `left` is 0 also when nobody's can be taken now, with `why` in plain words, so nobody sends 95 MB
 * to be told no.
 */
export async function videosFor(req: Request, env: Env, sid: string | null, now = Date.now()) {
  const rules = videoRules(env);
  const base = { on: rules.on, maxMb: rules.maxMb, maxSec: rules.maxSec };
  if (!rules.on) return { ...base, left: 0 };
  if (!sid) return { ...base, left: rules.perDay };
  const room = await roomNow(env, sid, await addressKey(req, env, now), now);
  const why = refusal(room, rules, VIDEO_MIN_SEC);
  return why ? { ...base, left: 0, why } : { ...base, left: Math.max(0, Math.min(rules.perDay - room.mine, rules.perDayAddress - room.address)) };
}
