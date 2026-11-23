/**
 * A smooth clock over a player that only says where it is now and then.
 *
 * YouTube's IFrame player answers getCurrentTime() from the last position the video sent to the
 * page, which changes every 100–250 ms (and arrives a few ms late). Highlights drawn straight from
 * it would stutter. This clock runs on performance.now() at the playback rate and is pulled
 * gently towards what the player reports, so it moves every frame, stays within about a frame of
 * the video, and never steps backward while the song plays. It only jumps on a seek, or when the
 * player has plainly gone somewhere else by itself (more than `jump` seconds out).
 *
 *   const c = new VideoClock()
 *   c.report(player.getCurrentTime(), performance.now())   // as often as you like; repeats are ignored
 *   c.now(performance.now())                               // the position to draw, in seconds
 *   c.setRunning(true | false, perf, position?)            // playing, or paused / buffering / ended
 *   c.setRate(r, perf) · c.seek(t, perf)
 *
 * Pure: no timers, no DOM. Every call takes the time it happens at (ms, performance.now()).
 */

export interface ClockOptions {
  /** How quickly a gap to the player's position is closed: ~63% of it per `tauMs`. */
  tauMs?: number;
  /** The most the clock speeds up or slows down to close a gap, as a share of the playback rate. */
  maxSlew?: number;
  /** A gap bigger than this (seconds) is a jump, not drift: the clock goes there at once. */
  jump?: number;
  /** After a seek, reports from before it (far from where it went) are ignored for this long. */
  seekGraceMs?: number;
  /** A report this close to a seek's target (seconds) means the player has got there. */
  seekNear?: number;
}

const DEFAULTS: Required<ClockOptions> = { tauMs: 300, maxSlew: 0.25, jump: 1, seekGraceMs: 2000, seekNear: 0.75 };

export class VideoClock {
  private o: Required<ClockOptions>;
  /** The position given out last, and the moment (ms) it was worked out for. */
  private t = 0;
  private at = 0;
  private running = false;
  private rate = 1;
  /** The player's last new report, and when it came: where the video truly was then. */
  private ref: { media: number; perf: number } | null = null;
  private last: number | null = null;
  /** A seek on its way: the player still reports the old place until it gets there. */
  private pending: { media: number; until: number } | null = null;
  /** Jumps the player made by itself (not our seeks), for callers counting seeks. */
  jumps = 0;

  constructor(opts: ClockOptions = {}) {
    this.o = { ...DEFAULTS, ...opts };
  }

  get isRunning() {
    return this.running;
  }

  /** A report the clock should believe: not a stale one from before a seek that is still landing. */
  private believable(media: number, perf: number) {
    const p = this.pending;
    if (!p) return true;
    if (Math.abs(media - p.media) <= this.o.seekNear || perf >= p.until) {
      this.pending = null;
      return true;
    }
    return false;
  }

  /** What the player says its position is now. Only a changed value is news. */
  report(media: number, perf: number) {
    if (!Number.isFinite(media) || media === this.last) return;
    if (!this.running) return;
    if (!this.believable(media, perf)) return;
    this.last = media;
    this.ref = { media, perf };
  }

  /** The position to draw at `perf`. Moves only while running; never backward unless the player jumped. */
  now(perf: number): number {
    if (!this.running) {
      this.at = perf;
      return this.t;
    }
    const dt = Math.max(0, (perf - this.at) / 1000);
    this.at = perf;
    if (dt === 0) return this.t;
    let step = dt * this.rate;
    if (this.ref) {
      const target = this.ref.media + ((perf - this.ref.perf) / 1000) * this.rate;
      const err = target - (this.t + step);
      if (Math.abs(err) > this.o.jump) {
        // Far out: the player went somewhere else (or stalled for long). Go where it is.
        this.jumps++;
        this.t = target;
        return this.t;
      }
      const k = Math.min(1, (dt * 1000) / this.o.tauMs);
      const most = step * this.o.maxSlew;
      step += Math.max(-most, Math.min(most, err * k));
    }
    this.t += Math.max(0, step);
    return this.t;
  }

  /**
   * Playing (true) or not (paused, buffering, ended). Stopping freezes the clock; given the
   * player's own position (exact once it has stopped) the clock settles there.
   */
  setRunning(running: boolean, perf: number, media?: number) {
    if (running === this.running) {
      if (!running && media !== undefined && this.believable(media, perf)) this.t = media;
      return;
    }
    if (!running) {
      this.now(perf);
      this.running = false;
      if (media !== undefined && Number.isFinite(media) && this.believable(media, perf)) this.t = media;
      return;
    }
    this.running = true;
    this.at = perf;
    // Fresh start: the next report anchors it; meanwhile it runs on from where it stopped.
    this.ref = null;
    this.last = null;
    if (media !== undefined && Number.isFinite(media) && this.believable(media, perf) && Math.abs(media - this.t) > 0.05) this.t = media;
  }

  setRate(rate: number, perf: number) {
    if (!(rate > 0) || rate === this.rate) return;
    this.now(perf);
    // Re-anchor at the new speed where the clock stands now.
    if (this.ref) this.ref = { media: this.t, perf };
    this.rate = rate;
  }

  /** Go to `media` now (forward or back), and disregard reports from the old place until the player follows. */
  seek(media: number, perf: number) {
    this.t = Math.max(0, media);
    this.at = perf;
    this.ref = this.running ? { media: this.t, perf } : null;
    this.last = null;
    this.pending = { media: this.t, until: perf + this.o.seekGraceMs };
  }
}

/**
 * The YouTube video id in a link: watch?v=…, youtu.be/…, /embed/…, /shorts/…, /live/…,
 * music.youtube.com and m.youtube.com. Null for anything that isn't a YouTube video.
 */
export function youTubeId(url: string | null | undefined): string | null {
  if (!url) return null;
  let u: URL;
  try {
    u = new URL(url.trim());
  } catch {
    return null;
  }
  const host = u.hostname.replace(/^(www|m|music)\./, '');
  const ok = (id: string | null | undefined) => (id && /^[A-Za-z0-9_-]{11}$/.test(id) ? id : null);
  if (host === 'youtu.be') return ok(u.pathname.split('/')[1]);
  if (host !== 'youtube.com' && host !== 'youtube-nocookie.com') return null;
  if (u.pathname === '/watch') return ok(u.searchParams.get('v'));
  const m = u.pathname.match(/^\/(?:embed|shorts|live|v)\/([^/?#]+)/);
  return ok(m?.[1]);
}
