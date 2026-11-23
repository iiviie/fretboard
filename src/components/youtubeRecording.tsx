/**
 * The song's real recording, played as its official YouTube video (the IFrame Player API), the
 * way Songsterr does: nothing is re-hosted. The sync data was measured on this very video's audio
 * (track.source.url), so the video's clock is the song's clock.
 *
 *   const rec = useYouTubeRecording(videoId, track.duration)   // null: no player at all
 *   rec.ready / playing / duration / rate, play() pause() seek(t) setRate(r) now() seeks()
 *   rec.stems     // always "no mixer" (state 'none', active false): the video is one mix
 *   rec.video     // <VideoTile video={rec.video} onPlay={…} /> shows it (and our still before it plays)
 *
 * The same shape as useRecording (src/components/recording.ts), so a page uses either one.
 *
 * now() is smooth: YouTube's getCurrentTime() moves in 100–250 ms steps, so a VideoClock
 * (src/lib/videoClock.ts) runs on performance.now() and is pulled towards it; it freezes while
 * paused or buffering and only goes back on a seek.
 *
 * Nothing plays until play() (no autoplay). A video that can't be embedded (errors 101/150), is
 * gone (100), or a YouTube that can't be reached sets `video.failed` to a short reason; the page
 * then plays the synth instead and says why in the play row's hint.
 *
 * One player per hook, in a <div> this hook owns. Before the first play it waits off screen
 * (loaded, cued) while the tile shows the video's own still: no YouTube title bar or red button.
 * The first play moves it into the tile, under the still until its picture moves. From then on
 * it stays in whichever tile the page shows (rail or dock), moved with Element.moveBefore so the
 * iframe lives on. It never plays unseen: play() needs a tile, and a tile that is gone, smaller
 * than 200×200 or not wholly in view while it plays pauses it. Destroyed when the video changes
 * or the page goes.
 */
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { fullMix, gains, mixName, PRESET_NAMES, STEMS } from '../lib/stems';
import { VideoClock } from '../lib/videoClock';
import type { Stems } from './recording';

/* ---------- the IFrame API, loaded once ---------- */

interface YTPlayer {
  playVideo(): void;
  pauseVideo(): void;
  seekTo(seconds: number, allowSeekAhead: boolean): void;
  getCurrentTime(): number;
  getDuration(): number;
  getPlayerState(): number;
  setPlaybackRate(rate: number): void;
  getPlaybackRate(): number;
  getAvailablePlaybackRates(): number[];
  destroy(): void;
}
interface YTEvent<T = unknown> {
  target: YTPlayer;
  data: T;
}
interface YTNamespace {
  Player: new (el: HTMLElement, opts: Record<string, unknown>) => YTPlayer;
}

declare global {
  interface Window {
    YT?: YTNamespace;
    onYouTubeIframeAPIReady?: () => void;
  }
}

let api: Promise<YTNamespace> | null = null;
function loadApi(): Promise<YTNamespace> {
  if (window.YT?.Player) return Promise.resolve(window.YT);
  api ??= new Promise<YTNamespace>((resolve, reject) => {
    const before = window.onYouTubeIframeAPIReady;
    window.onYouTubeIframeAPIReady = () => {
      before?.();
      resolve(window.YT!);
    };
    const s = document.createElement('script');
    s.src = 'https://www.youtube.com/iframe_api';
    s.async = true;
    s.onerror = () => {
      api = null;
      s.remove();
      reject(new Error('YouTube couldn’t be reached'));
    };
    document.head.appendChild(s);
  });
  return api;
}

/** YouTube's player states. */
const S = { unstarted: -1, ended: 0, playing: 1, paused: 2, buffering: 3, cued: 5 } as const;

/** Why a video won't play, in a few words for the play row's hint. */
export function videoError(code: number): string {
  switch (code) {
    case 2:
      return 'the video link is malformed';
    case 5:
      return 'this browser can’t play the video';
    case 100:
      return 'the video is gone (removed or made private)';
    case 101:
    case 150:
      // YouTube also answers this for a video that is gone or private.
      return 'YouTube won’t play it on other sites (its owner doesn’t allow it, or it’s gone)';
    case 153:
      return 'YouTube refused it: the page sent no referrer';
    default:
      return `YouTube couldn’t play it (error ${code})`;
  }
}

/* ---------- where the player waits between boxes ---------- */

let parking: HTMLElement | null = null;
function park(): HTMLElement {
  if (parking?.isConnected) return parking;
  parking = document.createElement('div');
  parking.className = 'yt-park';
  parking.setAttribute('aria-hidden', 'true');
  document.body.appendChild(parking);
  return parking;
}

/** Moves `child` into `parent` keeping an iframe in it alive where the browser can (moveBefore). */
function adopt(parent: HTMLElement, child: HTMLElement) {
  if (child.parentElement === parent) return;
  const p = parent as HTMLElement & { moveBefore?: (n: Node, ref: Node | null) => void };
  if (p.moveBefore && child.isConnected && parent.isConnected) {
    try {
      p.moveBefore(child, null);
      return;
    } catch {
      /* not movable this way: a plain move (the iframe reloads) */
    }
  }
  parent.appendChild(child);
}

/* ---------- the "no mixer" stems value ---------- */

const NO_MIX = fullMix();
const noop = () => {};
/** The video is one mix: the mixer has nothing to work on. */
export const NO_STEMS: Stems = {
  state: 'none',
  known: true,
  progress: 0,
  error: null,
  split: noop,
  active: false,
  failed: false,
  stems: STEMS,
  mix: NO_MIX,
  gains: gains(NO_MIX),
  toggle: noop,
  setLevel: noop,
  preview: noop,
  solo: noop,
  isSolo: () => false,
  preset: noop,
  presets: PRESET_NAMES,
  mixName: mixName(NO_MIX),
  saveMix: null,
};

export interface YouTubeVideo {
  id: string | null;
  /** Why this video can't be played here (then the page plays the synth), else null. */
  failed: string | null;
  /** The video has started playing since it was put on view: our still is gone for good. */
  rolling: boolean;
  /** The still shown before the first play (the video's own thumbnail, no YouTube chrome). */
  still: string | null;
  /** A VideoTile hands in its box (and takes it back): the player goes there once it plays. */
  attach: (box: HTMLElement) => void;
  detach: (box: HTMLElement) => void;
}

/** How long YouTube may take to load a player before the page gives up on it. */
const READY_TIMEOUT = 20_000;
const NO_ANSWER = 'YouTube didn’t answer';
/** Playing while not fully in view for this long pauses it (a fold or a move takes a frame, not this). */
const HIDDEN_GRACE = 400;

/** Dev only: play another video than the song's (localStorage 'dev:youtube-id'), e.g. a bogus id to see the fallback. */
function devVideoId(id: string | null): string | null {
  if (!import.meta.env.DEV || !id) return id;
  try {
    return localStorage.getItem('dev:youtube-id') || id;
  } catch {
    return id;
  }
}

/** A box YouTube would count as showing the player: at least 200×200 and wholly on screen (not clipped by a scrolling rail). */
function fullyShown(box: HTMLElement | null, ratio: number) {
  if (!box?.isConnected) return false;
  const r = box.getBoundingClientRect();
  return r.width >= 199.5 && r.height >= 199.5 && ratio >= 0.99;
}

export function useYouTubeRecording(songVideoId: string | null, fallbackDuration = 0) {
  const videoId = devVideoId(songVideoId);
  const player = useRef<YTPlayer | null>(null);
  const isReady = useRef(false);
  const state = useRef<number>(S.unstarted);
  /** Played since it was loaded or last ended: seekTo keeps it paused (before that, seekTo starts it). */
  const started = useRef(false);
  /** Where play starts, while the video hasn't started (a seek then must not start it). */
  const pending = useRef<number | null>(null);
  /** play() before the player was ready. */
  const wantPlay = useRef(false);
  const clockRef = useRef(new VideoClock());
  const rateRef = useRef(1);
  const seekCount = useRef(0);

  /** The player's own box (YouTube's iframe inside), and the tile's box it is shown in. */
  const host = useRef<HTMLElement | null>(null);
  const slot = useRef<HTMLElement | null>(null);
  /** Put on view: the first play was pressed. Until then it waits, parked, behind our still. */
  const onView = useRef(false);
  /** How much of the tile's box is in view (IntersectionObserver), for "never play unseen". */
  const shownRatio = useRef(0);
  const io = useRef<IntersectionObserver | null>(null);
  /** When the last play was pressed, and how long until the video's time moved (dev measurement). */
  const pressAt = useRef<number | null>(null);
  const startDelays = useRef<number[]>([]);

  const [failed, setFailed] = useState<{ id: string; why: string } | null>(null);
  const [playing, setPlaying] = useState(false);
  const [rolling, setRolling] = useState(false);
  const [duration, setDuration] = useState(0);
  const [rate, setRateState] = useState(1);

  /** The player goes to the tile once it is on view, else it waits in the parking spot. */
  const place = useCallback(() => {
    const h = host.current;
    if (!h) return;
    const s = slot.current;
    adopt(onView.current && s?.isConnected ? s : park(), h);
  }, []);

  const attach = useCallback(
    (box: HTMLElement) => {
      slot.current = box;
      shownRatio.current = 0;
      io.current?.disconnect();
      io.current = new IntersectionObserver((es) => es.forEach((e) => e.target === slot.current && (shownRatio.current = e.intersectionRatio)), { threshold: [0, 0.5, 0.99, 1] });
      io.current.observe(box);
      place();
    },
    [place],
  );
  const detach = useCallback((box: HTMLElement) => {
    if (slot.current !== box) return;
    slot.current = null;
    io.current?.disconnect();
    io.current = null;
    shownRatio.current = 0;
    // Runs before React takes the box out of the page: the player waits in the parking spot.
    const h = host.current;
    if (h && h.parentElement === box && h.isConnected) adopt(park(), h);
  }, []);

  const applyRate = useCallback((p: YTPlayer, r: number) => {
    let rates: number[] = [];
    try {
      rates = p.getAvailablePlaybackRates() ?? [];
    } catch {
      /* not ready */
    }
    const near = rates.length ? rates.reduce((a, b) => (Math.abs(b - r) < Math.abs(a - r) ? b : a)) : r;
    try {
      p.setPlaybackRate(near);
    } catch {
      /* not ready */
    }
    return near;
  }, []);

  useEffect(() => {
    // A new video: a fresh clock, our still again, and nothing carried over.
    clockRef.current = new VideoClock();
    clockRef.current.setRate(rateRef.current, performance.now());
    isReady.current = false;
    started.current = false;
    state.current = S.unstarted;
    pending.current = null;
    wantPlay.current = false;
    onView.current = false;
    setPlaying(false);
    setRolling(false);
    setDuration(0);
    if (!videoId) return;
    let alive = true;
    const box = document.createElement('div');
    box.className = 'yt-host';
    const inner = document.createElement('div');
    box.appendChild(inner);
    park().appendChild(box);
    host.current = box;

    const fail = (why: string) => {
      if (!alive) return;
      setFailed({ id: videoId, why });
      setPlaying(false);
    };
    const timeout = setTimeout(() => !isReady.current && fail(NO_ANSWER), READY_TIMEOUT);

    const onState = (e: YTEvent<number>) => {
      if (!alive) return;
      const p = e.target;
      const s = e.data;
      state.current = s;
      const perf = performance.now();
      let pos: number | undefined;
      try {
        pos = p.getCurrentTime();
      } catch {
        pos = undefined;
      }
      const c = clockRef.current;
      if (s === S.playing) {
        started.current = true;
        c.setRunning(true, perf, pos);
        setPlaying(true);
        // Its picture is moving now: our still steps aside (it covered the player only while it wasn't playing).
        if (onView.current) setRolling(true);
        if (pressAt.current != null) {
          startDelays.current.push(Math.round(perf - pressAt.current));
          pressAt.current = null;
        }
        const d = p.getDuration();
        if (d > 0) setDuration(d);
      } else if (s === S.buffering) {
        // Waiting for data: the clock holds; "playing" stays what it was (as an <audio> waiting).
        started.current = true;
        c.setRunning(false, perf);
      } else if (s === S.paused) {
        c.setRunning(false, perf, pos);
        setPlaying(false);
      } else if (s === S.ended) {
        c.setRunning(false, perf, pos);
        started.current = false;
        setPlaying(false);
      } else {
        c.setRunning(false, perf);
        setPlaying(false);
      }
    };

    loadApi()
      .then((YT) => {
        if (!alive) return;
        player.current = new YT.Player(inner, {
          videoId,
          width: '100%',
          height: '100%',
          host: 'https://www.youtube.com',
          playerVars: {
            // Our player bar drives it; no autoplay (only the reader's play press starts it).
            controls: 0,
            playsinline: 1,
            rel: 0,
            disablekb: 1,
            fs: 0,
            iv_load_policy: 3,
            enablejsapi: 1,
            origin: location.origin,
          },
          events: {
            onReady: (e: YTEvent) => {
              if (!alive) return;
              isReady.current = true;
              clearTimeout(timeout);
              // Slow, not broken: a player that answers after all takes over from the synth again.
              setFailed((f) => (f?.why === NO_ANSWER ? null : f));
              const p = e.target;
              const d = p.getDuration();
              if (d > 0) setDuration(d);
              if (rateRef.current !== 1) setRateState(applyRate(p, rateRef.current));
              if (wantPlay.current) {
                wantPlay.current = false;
                if (pending.current != null) p.seekTo(pending.current, true);
                pending.current = null;
                p.playVideo();
              }
            },
            onStateChange: onState,
            onPlaybackRateChange: (e: YTEvent<number>) => {
              if (!alive || !(e.data > 0)) return;
              clockRef.current.setRate(e.data, performance.now());
              rateRef.current = e.data;
              setRateState(e.data);
            },
            onError: (e: YTEvent<number>) => fail(videoError(e.data)),
          },
        });
        if (import.meta.env.DEV) (window as unknown as { __yt?: YTPlayer }).__yt = player.current;
      })
      .catch((e: Error) => fail(e.message));

    return () => {
      alive = false;
      clearTimeout(timeout);
      try {
        player.current?.destroy();
      } catch {
        /* already gone */
      }
      player.current = null;
      isReady.current = false;
      host.current = null;
      box.remove();
    };
  }, [videoId, applyRate]);

  const play = useCallback(() => {
    // Never play unseen: the first press brings the player out of its parking spot into the tile,
    // under our still until its picture moves. With no tile on the page there is nowhere to play.
    const s = slot.current;
    if (!s?.isConnected) return;
    if (!onView.current) {
      onView.current = true;
      place();
    }
    // A tile scrolled partly out of its rail comes into view first.
    if (shownRatio.current < 0.99) s.scrollIntoView({ block: 'nearest' });
    pressAt.current = performance.now();
    const p = player.current;
    if (!p || !isReady.current) {
      wantPlay.current = true;
      return;
    }
    const at = pending.current;
    pending.current = null;
    if (at != null) clockRef.current.seek(at, performance.now());
    // From a fresh or ended video, seekTo starts it anyway; playVideo makes sure.
    if (at != null) p.seekTo(at, true);
    p.playVideo();
  }, [place]);

  const pause = useCallback(() => {
    wantPlay.current = false;
    pressAt.current = null;
    const p = player.current;
    if (p && isReady.current) p.pauseVideo();
  }, []);

  // While it plays, the video must be wholly in view at 200×200 or more: if its tile is gone, too
  // small or clipped (a short window, a rail scrolled) for longer than a fold or a move takes, pause.
  useEffect(() => {
    if (!playing) return;
    let since: number | null = null;
    const check = () => {
      const ok = onView.current && fullyShown(slot.current, shownRatio.current) && host.current?.parentElement === slot.current;
      if (ok) return void (since = null);
      since ??= performance.now();
      if (performance.now() - since >= HIDDEN_GRACE) pause();
    };
    const t = setInterval(check, 100);
    return () => clearInterval(t);
  }, [playing, pause]);

  const seek = useCallback((t: number) => {
    const to = Math.max(0, t);
    seekCount.current++;
    clockRef.current.seek(to, performance.now());
    const p = player.current;
    // Before it has played (or after it ended) seekTo would start it: keep the place for play().
    if (!p || !isReady.current || !started.current) {
      pending.current = to;
      return;
    }
    p.seekTo(to, true);
  }, []);

  const seeks = useCallback(() => seekCount.current + clockRef.current.jumps, []);

  const setRate = useCallback(
    (r: number) => {
      rateRef.current = r;
      const p = player.current;
      const got = p && isReady.current ? applyRate(p, r) : r;
      clockRef.current.setRate(got, performance.now());
      setRateState(got);
    },
    [applyRate],
  );

  const now = useCallback(() => {
    if (pending.current != null) return pending.current;
    const perf = performance.now();
    const c = clockRef.current;
    const p = player.current;
    if (p && c.isRunning) {
      try {
        c.report(p.getCurrentTime(), perf);
      } catch {
        /* gone */
      }
    }
    return c.now(perf);
  }, []);

  // For checking from the console while developing: __ytRec.now() vs __yt.getCurrentTime(), and
  // __ytRec.startDelays() (ms from each play press to the video's time moving).
  if (import.meta.env.DEV)
    (window as unknown as { __ytRec?: object }).__ytRec = { now, seeks, startDelays: () => [...startDelays.current], shown: () => fullyShown(slot.current, shownRatio.current) };

  const why = failed && failed.id === videoId ? failed.why : null;
  const video: YouTubeVideo = useMemo(
    () => ({ id: videoId, failed: why, rolling, still: videoId ? `https://i.ytimg.com/vi/${videoId}/hqdefault.jpg` : null, attach, detach }),
    [videoId, why, rolling, attach, detach],
  );

  return useMemo(
    () => ({
      ready: !!videoId && !why,
      playing: playing && !why,
      duration: duration || fallbackDuration,
      rate,
      play,
      pause,
      seek,
      seeks,
      setRate,
      now,
      stems: NO_STEMS,
      video,
    }),
    [videoId, why, playing, duration, fallbackDuration, rate, play, pause, seek, seeks, setRate, now, video],
  );
}

/**
 * The video, as a screen in the page: a black box that takes the player in once it plays. Before
 * the first play it shows the video's own still (no YouTube title bar or red button); a click on
 * it is the page's play. Where the box is, and how big (YouTube asks for at least 200×200, fully
 * visible, never covered or faded), is the stylesheet's (.video-tile, .video-dock).
 */
export function VideoTile({ video, onPlay }: { video: YouTubeVideo; onPlay: () => void }) {
  const mount = useRef<HTMLDivElement>(null);
  const { attach, detach } = video;
  useLayoutEffect(() => {
    const m = mount.current;
    if (!m) return;
    attach(m);
    return () => detach(m);
  }, [attach, detach]);
  return (
    <div className="video-tile" role="region" aria-label="The song’s video">
      <div className="yt-mount" ref={mount} />
      {!video.rolling && video.still && (
        <button className="video-still" onClick={onPlay} aria-label="Play the song’s video">
          <img src={video.still} alt="" draggable={false} />
        </button>
      )}
    </div>
  );
}

/** An empty box the size of the video, holding its place while the recording is still being found. */
export function VideoPending() {
  return <div className="video-tile pending" aria-busy="true" />;
}
