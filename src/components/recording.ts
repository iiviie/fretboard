/**
 * The real recording, played the same way on the chords page and the tab page.
 *
 *   const rec = useRecording(audioUrl(track.id))   // or null while there is no track
 *   rec.ready / playing / duration / rate, play() pause() seek(t) setRate(r) now()
 *   rec.stems                                       // the stem mixer, below
 *
 * Stem mixer: `rec.stems` (what `useStems(trackId)` returns; useRecording already calls it,
 * so use the one on `rec` rather than calling it again). Shape (`Stems`):
 *
 *   state: 'none' | 'running' | 'ready' | 'error'   server-side split of this recording
 *   progress: number            0..1 while running (Demucs, then encoding), 1 when ready
 *   error: string | null        human-readable, when state is 'error'
 *   split(): void               start splitting (~30 s on Apple silicon, minutes on CPU);
 *                               also the retry after an error. Polls by itself while running.
 *   active: boolean             the player is playing the stems now (state 'ready'); until
 *                               then it plays the plain recording and the mix does nothing
 *   stems: readonly Stem[]      ['vocals','drums','bass','guitar','other'], display order
 *   mix: { levels, on }         per stem: slider position 0..1 and on/off (saved per track)
 *   gains: Levels               what each stem really plays at (0 when off; level² when on)
 *   toggle(stem)                on/off (turning on a stem at level 0 brings it to 1)
 *   setLevel(stem, 0..1)        also switches it on (or off at 0)
 *   solo(stem) / isSolo(stem)   only this stem; solo it again for everything back
 *   preset(name), presets       'full' | 'no guitar' | 'no vocals' | 'drums only' | 'backing'
 *   mixName: string             "full", "no guitar", "drums only", "no vocals, no guitar",
 *                               "custom"… for labels
 *   downloadUrl(format = 'm4a') link that downloads the current mix as a file
 *                               ('m4a' | 'wav'), or null until state is 'ready'
 *
 * Level changes are smoothed over ~15 ms, so switching parts mid-song never clicks. When the
 * split finishes mid-song the player swaps to the stems where it is, at the same speed,
 * still playing if it was.
 */
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { fetchTab, searchTabs } from '../lib/api';
import { lyricTimeline, type LyricLine } from '../lib/lyrics';
import { parseRoute } from '../lib/routes';
import { chordSequence } from '../lib/sheet';
import { songFromUG } from '../lib/song';
import * as M from '../lib/stems';
import { STEMS, type Levels, type Mix, type MixFormat, type PresetName, type Stem, type StemState } from '../lib/stems';
import { audioUrl, chordSyncRequest, findTrack, splitStems, stemsKnownReady, stemStatus, syncRequest, trackIdOf, type ChordSync, type Track } from '../lib/track';
import { groupHits } from './SearchPage';

export type SyncStatus = 'finding' | 'syncing' | 'ready' | 'none';

/** Find a song's recording, then ask the server to line `request` up with it. */
export function useSyncedTrack<T>(artist: string, title: string, request: object | null, enabled = true) {
  const [track, setTrack] = useState<Track | null>(null);
  const [sync, setSync] = useState<T | null>(null);
  const [status, setStatus] = useState<SyncStatus>(enabled ? 'finding' : 'none');
  const [error, setError] = useState<string | null>(null);
  const key = JSON.stringify(request);

  useEffect(() => {
    if (!enabled || !request) {
      setStatus('none');
      return;
    }
    const ctl = new AbortController();
    setStatus('finding');
    findTrack(artist, title, ctl.signal)
      .then((t) => {
        setTrack(t);
        setStatus('syncing');
        return syncRequest<T>({ track: t.id, ...request }, ctl.signal);
      })
      .then((s) => {
        setSync(s);
        setStatus('ready');
      })
      .catch((e) => {
        if (ctl.signal.aborted) return;
        setError(e.message);
        setStatus('none');
      });
    return () => ctl.abort();
  }, [artist, title, key, enabled]); // eslint-disable-line react-hooks/exhaustive-deps

  return { track, sync, status, error };
}

export interface Stems {
  state: StemState;
  progress: number;
  error: string | null;
  split: () => void;
  active: boolean;
  stems: readonly Stem[];
  mix: Mix;
  gains: Levels;
  toggle: (stem: Stem) => void;
  setLevel: (stem: Stem, level: number) => void;
  solo: (stem: Stem) => void;
  isSolo: (stem: Stem) => boolean;
  preset: (name: PresetName) => void;
  presets: readonly PresetName[];
  mixName: string;
  downloadUrl: (format?: MixFormat) => string | null;
}

interface Status {
  id: string | null;
  state: StemState;
  progress: number;
  error: string | null;
}
const initialStatus = (id: string | null): Status => ({ id, state: id && stemsKnownReady.get(id) ? 'ready' : 'none', progress: id && stemsKnownReady.get(id) ? 1 : 0, error: null });

/** The stem mixer for one track: split status and the mix (see the top of this file). */
export function useStems(trackId: string | null): Omit<Stems, 'active'> {
  const loadFor = (id: string | null) => ({ id, mix: id ? M.loadMix(id) : M.fullMix() });
  let [status, setStatus] = useState<Status>(() => initialStatus(trackId));
  let [mixState, setMixState] = useState(() => loadFor(trackId));
  // Another track's values are stale the moment the track changes: reset during render (React
  // re-renders before committing), not in an effect that would show them for a frame.
  if (status.id !== trackId) setStatus((status = initialStatus(trackId)));
  if (mixState.id !== trackId) setMixState((mixState = loadFor(trackId)));
  const mix = mixState.mix;
  const mixRef = useRef(mix);
  mixRef.current = mix;

  const apply = useCallback(
    (st: { state: StemState; progress: number; error?: string }) => {
      if (st.state === 'ready') stemsKnownReady.set(trackId!, true);
      setStatus({ id: trackId, state: st.state, progress: st.progress, error: st.error ?? null });
    },
    [trackId],
  );

  // Ask once per track (a split may be running from another tab), then every second while it runs.
  const running = status.state === 'running';
  useEffect(() => {
    if (!trackId || (status.state === 'ready' && !running)) return;
    const ctl = new AbortController();
    const ask = () => stemStatus(trackId, ctl.signal).then(apply, () => {});
    if (!running) {
      void ask();
      return () => ctl.abort();
    }
    const timer = setInterval(ask, 1000);
    return () => {
      clearInterval(timer);
      ctl.abort();
    };
  }, [trackId, running]); // eslint-disable-line react-hooks/exhaustive-deps

  const split = useCallback(() => {
    if (!trackId) return;
    // Called from a click: open the audio context now, so the swap to stems can keep playing.
    audioContext();
    setStatus({ id: trackId, state: 'running', progress: 0, error: null });
    splitStems(trackId).then(apply, (e: Error) => setStatus({ id: trackId, state: 'error', progress: 0, error: e.message }));
  }, [trackId, apply]);

  const update = useCallback(
    (f: (m: Mix) => Mix) => {
      if (!trackId) return;
      const next = f(mixRef.current);
      mixRef.current = next;
      M.saveMix(trackId, next);
      setMixState({ id: trackId, mix: next });
    },
    [trackId],
  );
  const toggle = useCallback((s: Stem) => update((m) => M.toggle(m, s)), [update]);
  const setLevel = useCallback((s: Stem, v: number) => update((m) => M.setLevel(m, s, v)), [update]);
  const solo = useCallback((s: Stem) => update((m) => M.solo(m, s)), [update]);
  const preset = useCallback((p: PresetName) => update(() => M.presetMix(p)), [update]);

  const ready = status.state === 'ready';
  return useMemo(
    () => ({
      state: status.state,
      progress: status.progress,
      error: status.error,
      split,
      stems: STEMS,
      mix,
      gains: M.gains(mix),
      toggle,
      setLevel,
      solo,
      isSolo: (s: Stem) => M.isSolo(mix, s),
      preset,
      presets: M.PRESET_NAMES,
      mixName: M.mixName(mix),
      downloadUrl: (format: MixFormat = 'm4a') => (ready && trackId ? M.mixUrl(trackId, mix, format) : null),
    }),
    [status.state, status.progress, status.error, split, mix, toggle, setLevel, solo, preset, ready, trackId],
  );
}

/* ---------- Web Audio: the 10-channel stems file → one stereo mix ---------- */

// One context for the page (browsers cap how many there can be). Made inside a play gesture.
let ctx: AudioContext | null = null;
function audioContext() {
  ctx ??= new AudioContext();
  if (ctx.state === 'suspended') void ctx.resume();
  return ctx;
}

interface Graph {
  nodes: AudioNode[];
  /** One per channel; both of a stem's channels move together. */
  gains: GainNode[];
}
// An element can only ever have one MediaElementSource: remember it.
const graphs = new WeakMap<HTMLMediaElement, Graph>();

/**
 * element → splitter(10) → a gain per channel → merger(2) → speakers. Stem i is channels 2i, 2i+1.
 * Once attached the element only sounds through the context, so this runs in the play gesture.
 */
function attachGraph(a: HTMLMediaElement, g: Levels): Graph {
  let gr = graphs.get(a);
  if (gr) return gr;
  const c = audioContext();
  const src = c.createMediaElementSource(a);
  src.channelCount = STEMS.length * 2;
  src.channelCountMode = 'explicit';
  src.channelInterpretation = 'discrete';
  const split = new ChannelSplitterNode(c, { numberOfOutputs: STEMS.length * 2 });
  const merge = new ChannelMergerNode(c, { numberOfInputs: 2 });
  src.connect(split);
  const gains = STEMS.flatMap((s, i) =>
    [0, 1].map((side) => {
      const n = new GainNode(c, { gain: g[s] });
      split.connect(n, 2 * i + side);
      n.connect(merge, 0, side);
      return n;
    }),
  );
  merge.connect(c.destination);
  gr = { nodes: [src, split, merge, ...gains], gains };
  graphs.set(a, gr);
  return gr;
}

function setGains(gr: Graph, g: Levels) {
  const t = ctx?.currentTime ?? 0;
  // Time constant 5 ms: ~95% of the way in 15 ms. Fast enough to feel instant, slow enough not to click.
  gr.gains.forEach((n, ch) => n.gain.setTargetAtTime(g[STEMS[ch >> 1]], t, 0.005));
}

const isMulti = (a: HTMLMediaElement) => /\/multi(\?|$)/.test(a.src);

// Web Audio's own latency, for comparing highlight timing with and without stems (dev only).
if (import.meta.env.DEV)
  (window as unknown as { __rec_latency?: () => unknown }).__rec_latency = () => (ctx ? { base: ctx.baseLatency, output: ctx.outputLatency, state: ctx.state } : null);

/**
 * One <audio> element: play, pause, seek, and slow down without changing pitch. When the
 * track's stems are split it plays them (through the mixer) instead of the plain recording.
 */
export function useRecording(src: string | null) {
  const trackId = trackIdOf(src);
  const stems = useStems(trackId);
  // A stems file this browser couldn't play: fall back to the plain recording for it.
  const [failed, setFailed] = useState<string | null>(null);
  // Versioned, so a browser never plays a cached stems file from before a format change.
  const multi = trackId ? `${audioUrl(trackId, 'multi')}?v=${M.STEMS_VERSION}` : null;
  const active = !!trackId && stems.state === 'ready' && failed !== multi;
  const actual = active ? multi : src;
  const [rate, setRateState] = useState(1);
  const rateRef = useRef(1);
  const elRef = useRef<HTMLAudioElement | null>(null);
  const elTrack = useRef<string | null>(null);
  /** Where a swapped-in element should start, and whether it should play, until it has loaded. */
  const carry = useRef<{ time: number; play: boolean } | null>(null);

  const el = useMemo(() => {
    if (!actual) return null;
    const prev = elRef.current;
    const a = new Audio(actual);
    a.preload = 'auto';
    a.preservesPitch = true;
    a.defaultPlaybackRate = a.playbackRate = rateRef.current;
    // Same song, new source (the split just finished): pick up where it was.
    carry.current = prev && elTrack.current === trackId && prev.currentTime > 0 ? { time: prev.currentTime, play: !prev.paused } : null;
    if (carry.current) a.currentTime = carry.current.time;
    elTrack.current = trackId;
    // For checking playback from the browser console while developing.
    if (import.meta.env.DEV) (window as unknown as { __rec?: HTMLAudioElement }).__rec = a;
    return a;
  }, [actual]); // eslint-disable-line react-hooks/exhaustive-deps
  const [playing, setPlaying] = useState(false);
  const [duration, setDuration] = useState(0);
  elRef.current = el;
  const gainsRef = useRef(stems.gains);
  gainsRef.current = stems.gains;
  const stateRef = useRef(stems.state);
  stateRef.current = stems.state;

  const play = useCallback(() => {
    const a = elRef.current;
    if (!a) return;
    if (isMulti(a)) {
      try {
        attachGraph(a, gainsRef.current);
        audioContext();
      } catch (e) {
        console.error('Stem mixer unavailable:', e);
      }
    } else if (stateRef.current === 'running') audioContext(); // a split is on its way: see split()
    void a.play().catch(() => setPlaying(false));
  }, []);

  useEffect(() => {
    if (!el) return;
    const on = () => setPlaying(!el.paused);
    const meta = () => {
      setDuration(el.duration || 0);
      const c = carry.current;
      if (c && Math.abs(el.currentTime - c.time) > 0.05) el.currentTime = c.time;
    };
    const loaded = () => (carry.current = null);
    const error = () => {
      if (!isMulti(el)) return;
      console.error('Could not play the stems file, using the plain recording', el.error);
      const u = new URL(el.src);
      setFailed(u.pathname + u.search);
    };
    el.addEventListener('play', on);
    el.addEventListener('pause', on);
    el.addEventListener('ended', on);
    el.addEventListener('loadedmetadata', meta);
    el.addEventListener('canplay', loaded);
    el.addEventListener('error', error);
    if (carry.current?.play) play();
    return () => {
      el.pause();
      el.removeEventListener('play', on);
      el.removeEventListener('pause', on);
      el.removeEventListener('ended', on);
      el.removeEventListener('loadedmetadata', meta);
      el.removeEventListener('canplay', loaded);
      el.removeEventListener('error', error);
      graphs.get(el)?.nodes.forEach((n) => n.disconnect());
      el.src = '';
    };
  }, [el, play]);

  // Mix changes reach the speakers right away (smoothed).
  useEffect(() => {
    const gr = el && graphs.get(el);
    if (gr) setGains(gr, stems.gains);
  }, [el, stems.gains]);

  const pause = useCallback(() => elRef.current?.pause(), []);
  const seek = useCallback((t: number) => {
    const a = elRef.current;
    carry.current = null;
    if (a) a.currentTime = Math.max(0, t);
  }, []);
  const setRate = useCallback((r: number) => {
    const a = elRef.current;
    rateRef.current = r;
    if (a) a.defaultPlaybackRate = a.playbackRate = r;
    setRateState(r);
  }, []);
  // While a swapped-in element loads its position reads 0: report where it is going instead.
  const now = useCallback(() => carry.current?.time ?? elRef.current?.currentTime ?? 0, []);

  const stemsOut: Stems = useMemo(() => ({ ...stems, active }), [stems, active]);
  // Console access while developing (e.g. __stems.preset('no guitar')).
  if (import.meta.env.DEV) (window as unknown as { __stems?: Stems }).__stems = stemsOut;

  // One stable object per state, so callbacks that depend on it don't change every render.
  return useMemo(
    () => ({ ready: !!el, playing, duration, rate, play, pause, seek, setRate, now, stems: stemsOut }),
    [el, playing, duration, rate, play, pause, seek, setRate, now, stemsOut],
  );
}

/** Calls `frame` every animation frame while `on` is true. */
export function useFrames(on: boolean, frame: () => void) {
  const f = useRef(frame);
  f.current = frame;
  useEffect(() => {
    if (!on) return;
    let raf = 0;
    const loop = () => {
      f.current();
      raf = requestAnimationFrame(loop);
    };
    raf = requestAnimationFrame(loop);
    return () => cancelAnimationFrame(raf);
  }, [on]);
}

/**
 * The song's words with times, for pages that have no lyrics of their own (tabs):
 * borrow the chord sheet's lyrics and the times its chords were found at.
 */
export function useTimedLyrics(trackId: string | null, artist: string, title: string, chordsHref?: string) {
  const [lines, setLines] = useState<LyricLine[] | null>(null);
  useEffect(() => {
    if (!trackId) return;
    const ctl = new AbortController();
    (async () => {
      let url: string | undefined;
      const r = chordsHref ? parseRoute(chordsHref) : null;
      if (r?.name === 'ug') url = r.url;
      if (!url) {
        const { results } = await searchTabs(`${artist} ${title}`, 1, ctl.signal);
        const g = groupHits(results).find((x) => x.artist.toLowerCase() === artist.toLowerCase()) ?? groupHits(results)[0];
        url = g?.views.find((v) => v.label === 'chords')?.hit.url;
      }
      if (!url) return;
      const song = songFromUG(await fetchTab(url, ctl.signal));
      const sync = await syncRequest<ChordSync>({ track: trackId, ...chordSyncRequest(song) }, ctl.signal);
      const seq = chordSequence(song.sections);
      // A chord id's time: its first appearance in playing order.
      const byId = new Map<number, number>();
      seq.forEach((c, i) => {
        const t = sync.changes[i];
        if (t !== null && !byId.has(c.id)) byId.set(c.id, t);
      });
      setLines(lyricTimeline(song.sections, (id) => byId.get(id) ?? null));
    })().catch(() => {
      /* no words is fine */
    });
    return () => ctl.abort();
  }, [trackId, artist, title, chordsHref]);
  return lines;
}
