/**
 * The recording's player: one for the whole visit, not one per page. The chords and the tab are two
 * drawings of one recording, so moving between them leaves it playing where it is, at its speed, and
 * a song left for another page is found again where it was left.
 *
 * Two audio elements, each made once and kept:
 * - `plain`, the recording as it is (an m4a). It plays whenever the mix is untouched. Kept because an
 *   iPhone lets only an element that was started by a tap play later without one.
 * - `parts`, the stems file (ten channels, 4 to 9 times larger), fetched only once a part is changed.
 *   It is brought to the same moment in silence and takes over there (the two files are the same
 *   recording to the sample). After that it stays, whatever the mix, until the song is left.
 *
 * Where the song is: `target` while the element can't say so itself (a jump still under way, or a
 * place asked for before the element could take it), else the element's own time. On an iPhone a jump
 * made before the first Play never ends and holds up every later one, so until there is sound to
 * jump in (readyState 2) the place is only remembered; Play puts the element there, inside the tap.
 *
 * Nothing here knows React: `subscribe` / `state` is what the hook in components/recording.ts reads.
 */
import { END_SLACK } from './cue';
import { leaveFloor, takeFloor } from './floor';
import type { Levels } from './stems';
import { load, save } from './storage';

export interface RecState {
  track: string | null;
  /** Play is on (the sound may still be on its way: `waiting`). */
  playing: boolean;
  /** Seconds; 0 until known. */
  duration: number;
  rate: number;
  /** Play is on, but for a while now nothing has moved. */
  waiting: boolean;
  /** It couldn't be loaded. Play tries again. */
  failed: boolean;
  /** The stems file: not in use, on its way (the plain recording plays meanwhile), or playing. */
  parts: 'off' | 'loading' | 'on';
  /** The stems file (its address) that couldn't be loaded or played. */
  partsFailed: string | null;
}

/** The mixer on the stems element (Web Audio: components/recording.ts). */
export interface PartsGraph {
  /** `now`: at once, rather than over ~15 ms. */
  set(gains: Levels, now?: boolean): void;
  resume(): void;
}

export interface PlayerEnv {
  make: () => HTMLAudioElement;
  /** Attaches the mixer (once per element), playing at `gains`. Throws where Web Audio can't. */
  graph: (el: HTMLAudioElement, gains: Levels) => PartsGraph;
  /** Media from another origin needs CORS for Web Audio. */
  crossOrigin: (url: string) => boolean;
  now: () => number;
  /** Where each recording was left, by track (src/lib/visit.ts keeps it over a reload). */
  places?: { get(k: string): number | undefined; set(k: string, t: number): void; delete(k: string): void };
}

/** Nothing has moved for this long: say so. */
const SLOW = 700;
/** Nothing has moved and nothing has arrived for this long: ask for the file again. */
const STUCK = 12_000;
/** Jumps while a finger or the pointer is still moving reach the element at most this often. */
const COALESCE = 90;
/** Going from one view of a song to another: how long it plays on without a page to show it. */
const HOLD = 12_000;
/** The stems file has this long without a sign of life. */
const PARTS_LIMIT = 30_000;

const SILENT: Levels = { vocals: 0, drums: 0, bass: 0, guitar: 0, other: 0 };
const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));
const errName = (e: unknown) => (e && typeof e === 'object' && 'name' in e ? String((e as { name?: unknown }).name) : '');

export class RecPlayer {
  state: RecState = { track: null, playing: false, duration: 0, rate: 1, waiting: false, failed: false, parts: 'off', partsFailed: null };
  private subs = new Set<() => void>();

  private plain: HTMLAudioElement | null = null;
  private src: string | null = null;
  private parts: HTMLAudioElement | null = null;
  private partsUrl: string | null = null;
  private graph: PartsGraph | null = null;
  private gains: Levels = SILENT;
  private on: 'plain' | 'parts' = 'plain';

  /** Play is wanted: what the button says, whatever the element is doing about it. */
  private want = false;
  /** A finger has hold of the song: silent, as a tape is while it's dragged; it goes on when let go. */
  private held = false;
  private target: number | null = null;
  private tries = 0;
  private seekTimer: ReturnType<typeof setTimeout> | null = null;
  private lastSeek = -Infinity;
  private jumps = 0;
  private playToken = 0;
  private swapToken = 0;

  private owned = false;
  private holdTimer: ReturnType<typeof setTimeout> | null = null;
  /** Somebody chose this place, or played here (it isn't just where the page started). */
  private touched = false;
  private places: NonNullable<PlayerEnv['places']>;

  private watchTimer: ReturnType<typeof setInterval> | null = null;
  private seen = { pos: -1, moved: 0, bytes: 0, grew: 0 };

  constructor(private env: PlayerEnv) {
    this.places = env.places ?? new Map<string, number>();
  }

  subscribe = (f: () => void) => {
    this.subs.add(f);
    return () => void this.subs.delete(f);
  };
  getState = () => this.state;
  private set(p: Partial<RecState>) {
    if ((Object.keys(p) as (keyof RecState)[]).every((k) => this.state[k] === p[k])) return;
    this.state = { ...this.state, ...p };
    this.subs.forEach((f) => f());
  }

  /** The element that sounds. */
  get el(): HTMLAudioElement | null {
    return this.on === 'parts' ? this.parts : this.plain;
  }

  /* ---------- whose recording ---------- */

  /** A page shows this recording. The one already loaded goes on as it is, playing or not. */
  open(track: string, src: string) {
    this.owned = true;
    this.clearHold();
    if (track === this.state.track && src === this.src) return;
    if (track === this.state.track) {
      // The same song at another address (a new recording of it, or the CDN's copy): from the same moment.
      const t = this.now();
      const on = this.want;
      this.dropParts();
      this.on = 'plain';
      this.load(src);
      this.target = t;
      if (on) this.start();
      return;
    }
    this.close();
    this.owned = true;
    const place = this.places.get(track);
    this.touched = place !== undefined;
    const rate = load<number>('rate:' + track, 1);
    this.set({ track, rate: rate > 0 && rate <= 2 ? rate : 1, failed: false, partsFailed: null });
    this.load(src);
    this.target = place ?? null;
  }

  /**
   * The page is going. `stay`: to another view of the same song, which will open it again in a
   * moment, so it plays on; anywhere else it stops, and nothing is downloaded unseen.
   */
  release(stay: boolean) {
    this.owned = false;
    // Where only the page put it (a tab's first bar), or run out: the next view starts it over, and its clock says so.
    if (stay && !this.want && (!this.touched || this.over)) {
      this.seek(0, false, true);
      this.touched = false;
    }
    this.remember();
    this.clearHold();
    if (!stay) return this.close();
    this.holdTimer = setTimeout(() => !this.owned && this.close(), HOLD);
  }

  /** The view it was held for isn't coming (it couldn't be opened). */
  letGo() {
    if (!this.owned) this.close();
  }

  private close() {
    this.clearHold();
    if (this.state.track) this.remember();
    this.pause();
    this.dropParts();
    this.on = 'plain';
    this.target = null;
    this.touched = false;
    this.src = null;
    if (this.plain?.getAttribute('src')) {
      this.plain.removeAttribute('src');
      this.plain.load(); // drops the download
    }
    this.set({ track: null, duration: 0, failed: false, waiting: false });
  }

  private clearHold() {
    if (this.holdTimer !== null) clearTimeout(this.holdTimer);
    this.holdTimer = null;
  }

  /** The recording has run out. */
  private get over() {
    const d = this.state.duration;
    return d > 0 && this.now() >= d - END_SLACK;
  }

  /** (As it goes, not only when the page is left: a phone drops a page without a word.) */
  private remember() {
    if (!this.state.track || !this.touched) return;
    const t = this.now();
    // The very start is where a song opens anyway, and one that has run out starts over.
    if (t > 0.5 && !this.over) this.places.set(this.state.track, t);
    else this.places.delete(this.state.track);
  }

  /** Somebody has been somewhere in this recording this visit (else a page opens it where it likes). */
  get visited() {
    return this.touched && this.now() > 0.5;
  }

  /* ---------- the plain recording ---------- */

  /** Called in a tap that wants to play what isn't there yet: an iPhone then lets it start later by itself. */
  arm() {
    const a = this.ensurePlain();
    if (!a.getAttribute('src')) a.load();
  }

  private ensurePlain(): HTMLAudioElement {
    if (!this.plain) {
      this.plain = this.env.make();
      this.listen(this.plain);
    }
    return this.plain;
  }

  private load(src: string) {
    const a = this.ensurePlain();
    this.src = src;
    this.tries = 0;
    this.clearSeek();
    this.target = null;
    a.preload = 'auto';
    a.src = src;
    a.load();
    this.tempo(a, this.state.rate);
    a.volume = 1;
    this.set({ duration: 0, failed: false, waiting: false });
  }

  private tempo(a: HTMLAudioElement, rate: number) {
    a.preservesPitch = true;
    a.defaultPlaybackRate = a.playbackRate = rate;
  }

  private listen(a: HTMLAudioElement) {
    const mine = () => this.el === a;
    const on = (type: string, f: () => void) => a.addEventListener(type, () => mine() && f());
    on('play', () => {
      // Started from outside the page (the lock screen, a headset): the page says so.
      if (this.want || a.paused) return;
      this.want = true;
      this.start();
    });
    on('pause', () => {
      if (!a.paused || a.ended || !this.want || this.held) return;
      // Paused from outside (a call, Siri, the home screen, a headset): it has stopped, so the button says play.
      this.pause();
    });
    on('ended', () => {
      this.want = false;
      this.target = null;
      this.unwatch();
      leaveFloor(this.pause);
      this.set({ playing: false, waiting: false });
    });
    on('seeking', () => this.jumps++);
    on('seeked', () => {
      this.landed();
      this.kick();
    });
    on('timeupdate', () => !a.seeking && this.landed());
    for (const type of ['loadedmetadata', 'durationchange'])
      a.addEventListener(type, () => {
        // The plain recording's length is the song's, so the line never changes under a swap.
        if (a === this.plain && Number.isFinite(a.duration) && a.duration > 0) this.set({ duration: a.duration });
        // Play was pressed before there was anything to jump in: now there is.
        if (mine() && this.want) this.land(true);
      });
    for (const type of ['loadeddata', 'canplay'])
      on(type, () => {
        this.land();
        this.kick();
      });
    a.addEventListener('error', () => {
      if (!a.error || !a.getAttribute('src')) return;
      if (a === this.parts) this.partsLost();
      else if (mine()) this.fail();
    });
  }

  private fail() {
    console.error('Could not load the recording', this.plain?.error);
    const t = this.now();
    this.pause();
    this.target = t || null;
    this.set({ failed: true });
  }

  /** Ask for the file again, from the same moment. */
  private reload() {
    if (!this.src) return;
    const t = this.now();
    this.load(this.src);
    this.target = t || null;
  }

  /* ---------- play, pause ---------- */

  play = () => {
    const a = this.el;
    if (!a || !this.state.track) return;
    if (this.state.failed) this.reload();
    // At the end, Play starts over.
    if (a.ended && this.target === null) this.target = 0;
    this.want = true;
    this.held = false;
    this.start();
  };

  pause = () => {
    this.want = false;
    this.held = false;
    this.playToken++;
    this.clearSeek();
    this.unwatch();
    this.plain?.pause();
    this.parts?.pause();
    this.land();
    leaveFloor(this.pause);
    this.remember();
    this.set({ playing: false, waiting: false });
  };

  private start(): void {
    const a = this.el;
    if (!a) return;
    this.touched = true;
    takeFloor(this.pause);
    if (this.on === 'parts' && !this.mixer()) return this.start(); // no mixer: back on the plain recording
    a.volume = 1;
    this.clearSeek();
    this.land(true);
    this.set({ playing: true, waiting: false });
    this.watch();
    this.sound(a);
  }

  private sound(a: HTMLAudioElement) {
    const tok = ++this.playToken;
    a.play().catch((e: unknown) => {
      if (tok !== this.playToken || !this.want) return;
      // A jump or a new file got in between ('seeked' and 'canplay' start it again), or it couldn't be loaded ('error' says so).
      if (errName(e) === 'AbortError' || errName(e) === 'NotSupportedError') return;
      this.pause();
    });
  }

  /** It should be playing and isn't: a jump or a load is over. */
  private kick() {
    const a = this.el;
    if (a && this.want && !this.held && a.paused && !a.ended) this.sound(a);
  }

  /** Play was pressed: is anything moving? */
  private watch() {
    this.seen = { pos: this.el?.currentTime ?? 0, moved: this.env.now(), bytes: -1, grew: this.env.now() };
    if (this.watchTimer !== null) return;
    this.watchTimer = setInterval(() => {
      const a = this.el;
      if (!a) return;
      const t = this.env.now();
      const s = this.seen;
      if (a.currentTime !== s.pos || this.held) {
        s.pos = a.currentTime;
        s.moved = t;
      }
      const bytes = buffered(a);
      if (bytes !== s.bytes) {
        s.bytes = bytes;
        s.grew = t;
      }
      this.set({ waiting: t - s.moved > SLOW });
      this.remember();
      if (t - Math.max(s.moved, s.grew) < STUCK) return;
      s.moved = s.grew = t;
      if (this.on === 'parts') return this.partsLost();
      this.reload();
      this.land(true);
      this.set({ waiting: true });
      this.sound(a);
    }, 250);
  }
  private unwatch() {
    if (this.watchTimer !== null) clearInterval(this.watchTimer);
    this.watchTimer = null;
  }

  /* ---------- where it is ---------- */

  now = (): number => this.target ?? this.el?.currentTime ?? 0;

  /** How many times the position was jumped (a loop tells a jump from playing on: lib/cue.ts loopWraps). */
  seeks = () => this.jumps;

  /**
   * Go to `t`. `scrubbing`: part of a drag still going on (the element follows every ~90 ms, the page
   * at once). `quiet`: the page's own choice, not a place somebody went to.
   */
  seek = (t: number, scrubbing = false, quiet = false) => {
    this.jumps++;
    if (!quiet) this.touched = true;
    this.target = this.within(t);
    this.tries = 0;
    if (this.seekTimer !== null) clearTimeout(this.seekTimer);
    this.seekTimer = null;
    const since = this.env.now() - this.lastSeek;
    if (!scrubbing) this.remember();
    if (!scrubbing || since >= COALESCE) return this.land();
    this.seekTimer = setTimeout(() => {
      this.seekTimer = null;
      this.land();
    }, Math.max(20, COALESCE - since));
  };

  /** A finger takes hold of the song. `commitSeek` lets go. */
  grab = () => {
    if (!this.want || this.held) return;
    this.held = true;
    this.el?.pause();
  };

  /** The drag or swipe is over: the element goes to its last place, and plays on if it was playing. */
  commitSeek = () => {
    this.clearSeek();
    this.held = false;
    this.land();
    this.kick();
    if (this.want) this.watch();
    this.remember();
  };

  private within(t: number) {
    const d = this.state.duration;
    return Math.max(0, d > 0 ? Math.min(d - 0.01, t) : t);
  }

  private clearSeek() {
    if (this.seekTimer !== null) clearTimeout(this.seekTimer);
    this.seekTimer = null;
  }

  /** Put the element where the song should be, if it can take it (`starting`: inside Play, the header is enough). */
  private land(starting = false) {
    const a = this.el;
    if (this.target === null || !a || a.readyState < (starting ? 1 : 2)) return;
    const t = this.within(this.target);
    this.lastSeek = this.env.now();
    if (Math.abs(a.currentTime - t) < 0.02) {
      // There already, or on its way there (asked twice, a slow jump would begin again).
      if (!a.seeking) this.target = null;
      return;
    }
    a.currentTime = t;
  }

  /** The element has come to rest: is it where it was sent? */
  private landed() {
    const a = this.el;
    if (this.target === null || this.seekTimer !== null || !a || a.readyState < 1) return;
    // (A file that can't be jumped in goes back to its start: say where it is rather than ask for ever.)
    if (Math.abs(a.currentTime - this.target) < 0.35 || ++this.tries > 3) {
      this.target = null;
      this.tries = 0;
    } else this.land();
  }

  /* ---------- speed ---------- */

  setRate = (rate: number) => {
    if (this.plain) this.tempo(this.plain, rate);
    if (this.parts) this.tempo(this.parts, rate);
    if (this.state.track) save('rate:' + this.state.track, rate);
    this.set({ rate });
  };

  /* ---------- the parts ---------- */

  /** What each part plays at now (0 to 1). */
  setGains = (g: Levels) => {
    this.gains = g;
    if (this.on === 'parts') this.graph?.set(g);
  };

  /** The speakers follow a slider being dragged. */
  preview = (g: Levels) => {
    if (this.on === 'parts') this.graph?.set(g);
  };

  /**
   * The stems file is needed (a part is changed), or not (null: the mix is whole). Once it plays it
   * stays: a guitar switched off and on again to compare must answer at once.
   */
  useParts(url: string | null) {
    if (!url) {
      if (this.on === 'plain') this.dropParts();
      return;
    }
    if (!this.state.track || (this.partsUrl === url && this.state.parts !== 'off')) return;
    this.dropParts();
    if (!this.parts) {
      this.parts = this.env.make();
      this.listen(this.parts);
    }
    const p = this.parts;
    this.partsUrl = url;
    if (this.env.crossOrigin(url)) p.crossOrigin = 'anonymous';
    else p.removeAttribute('crossorigin');
    p.preload = 'auto';
    p.src = url;
    p.load();
    this.tempo(p, this.state.rate);
    this.set({ parts: 'loading', partsFailed: null });
    void this.swap(++this.swapToken);
  }

  /** Try the stems file again after it couldn't be loaded. */
  retryParts = () => this.set({ partsFailed: null });

  private dropParts() {
    this.swapToken++;
    if (this.on === 'parts') {
      this.target = this.target ?? this.parts?.currentTime ?? null;
      this.on = 'plain';
    }
    if (this.parts && this.partsUrl) {
      this.parts.pause();
      this.parts.removeAttribute('src');
      this.parts.load();
    }
    this.partsUrl = null;
    this.set({ parts: 'off' });
  }

  /** The stems file can't be had (or played): the plain recording goes on from where the song is. */
  private partsLost() {
    const url = this.partsUrl;
    if (!url) return;
    console.error('Could not play the stems file, using the plain recording', this.parts?.error);
    const was = this.on;
    this.dropParts();
    this.set({ partsFailed: url });
    if (was === 'parts' && this.want) this.start();
    else this.land();
  }

  /** The mixer, attached when it first has to sound (a context may only start in a tap). Null: it can't be made. */
  private mixer(gains: Levels = this.gains): PartsGraph | null {
    try {
      this.graph ??= this.env.graph(this.parts!, gains);
      this.graph.resume();
      this.graph.set(gains, true);
      return this.graph;
    } catch (e) {
      // Never the raw ten channels (every part at once, in odd places).
      console.warn('Stem mixer unavailable, playing the plain recording:', e);
      const url = this.partsUrl;
      this.graph = null;
      this.dropParts();
      this.set({ partsFailed: url });
      return null;
    }
  }

  /** Bring the stems file to where the song is and let it take over there. */
  private async swap(tok: number) {
    const p = this.parts!;
    const off = () => tok !== this.swapToken;
    /** Waits for `ok`, as long as the song isn't touched; false when it's taking too long. */
    const until = async (ok: () => boolean, ms: number) => {
      const t0 = this.env.now();
      while (!off() && !ok()) {
        if (this.env.now() - t0 > ms) return false;
        await sleep(30);
      }
      return !off();
    };
    const begun = this.env.now();
    let grew = begun;
    let got = -1;
    // Something to play from (a slow line takes its time; a file that gives no sign of life doesn't get for ever).
    while (!off() && p.readyState < 3) {
      const t = this.env.now();
      const b = buffered(p) + p.readyState;
      if (b !== got) {
        got = b;
        grew = t;
      }
      if (t - grew > PARTS_LIMIT) return this.partsLost();
      await sleep(60);
    }
    for (let round = 0; !off(); round++) {
      const a = this.plain!;
      if (!this.want || this.held) {
        // Not sounding: it only has to be at the same place.
        const t = this.now();
        if (!p.seeking && Math.abs(p.currentTime - t) > 0.02) p.currentTime = t;
        if (!(await until(() => !p.seeking && p.readyState >= 2, 5000))) continue;
        if (this.want || this.held || Math.abs(this.now() - t) > 0.01) continue;
        this.on = 'parts';
        this.target = null;
        this.set({ parts: 'on' });
        return;
      }
      if (this.target !== null || a.seeking || a.readyState < 3) {
        await sleep(60);
        continue;
      }
      // Playing: a little ahead of the song, then started in silence as the song comes by.
      if (!this.mixer(SILENT)) return;
      const seeks = this.jumps;
      const same = () => !off() && this.want && !this.held && this.jumps === seeks;
      const rate = this.state.rate;
      this.tempo(p, rate);
      const ahead = Math.min(1.2, 0.3 + 0.2 * round) * rate;
      p.currentTime = Math.min(a.currentTime + ahead, (a.duration || Infinity) - 0.05);
      const from = p.currentTime;
      if (!(await until(() => (!p.seeking && p.readyState >= 3) || !same(), 8000)) || !same()) continue;
      if (a.currentTime > from + 0.05) continue; // the song has gone by: further ahead next time
      while (same() && a.currentTime < from - 0.03 * rate) await sleep(Math.min(200, Math.max(4, ((from - a.currentTime) / rate) * 500)));
      if (!same()) continue;
      const played = await p.play().then(
        () => true,
        () => false,
      );
      if (!played) {
        // Not allowed without a tap here: it takes over at the next pause.
        if (!(await until(() => !this.want, 3_600_000))) return;
        continue;
      }
      // Both run: the difference is played off in silence, a touch faster or slower.
      await sleep(120);
      let close = false;
      for (let k = 0; k < 12 && same() && this.state.rate === rate; k++) {
        const d = await this.apart(p, a);
        // (The browsers' clocks wander by ~10 ms: asking for less only takes longer.)
        if (Math.abs(d) < (0.015 + 0.006 * k) * rate) {
          close = true;
          break;
        }
        if (Math.abs(d) > 0.4 * rate) break;
        const nudge = Math.min(0.25, Math.max(0.03, Math.abs(d) / rate / 0.4));
        p.playbackRate = rate * (1 - Math.sign(d) * nudge);
        await sleep((Math.abs(d) / rate / nudge) * 1000);
        p.playbackRate = rate;
        await sleep(60);
      }
      p.playbackRate = this.state.rate;
      if (!same() || (!close && round < 3)) {
        p.pause();
        continue;
      }
      // Over to the parts, in a few hundredths of a second.
      this.on = 'parts';
      this.graph!.set(this.gains);
      this.set({ parts: 'on' });
      for (let k = 3; k >= 0; k--) {
        a.volume = k / 4;
        await sleep(6);
      }
      if (this.on === 'parts') a.pause();
      return;
    }
  }

  /** How far `p` runs ahead of `a`, in seconds of the song (the middle of a few looks). */
  private async apart(p: HTMLAudioElement, a: HTMLAudioElement) {
    const d: number[] = [];
    for (let k = 0; k < 5; k++) {
      d.push(p.currentTime - a.currentTime);
      await sleep(16);
    }
    return d.sort((x, y) => x - y)[2];
  }
}

/** Seconds of the file that have arrived (all its stretches): whether it's still growing is what counts. */
function buffered(a: HTMLAudioElement): number {
  let sum = 0;
  for (let i = 0; i < a.buffered.length; i++) sum += a.buffered.end(i) - a.buffered.start(i);
  return Math.round(sum * 100);
}
