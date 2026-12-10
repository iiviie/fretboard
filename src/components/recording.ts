/**
 * The real recording, played the same way on the chords page and the tab page.
 *
 *   const rec = useRecording(audioUrl(track.id))   // or null while there is no track (the CDN's copy when known)
 *   rec.ready / playing / duration / rate, play() pause() seek(t) setRate(r) now()
 *   rec.stems                                       // the stem mixer, below
 *
 * Stem mixer: `rec.stems` (what `useStems(trackId)` returns; useRecording already calls it,
 * so use the one on `rec` rather than calling it again). Shape (`Stems`):
 *
 *   state: 'none' | 'running' | 'ready' | 'error'   server-side split of this recording
 *   known: boolean              state came from the server (until then 'none' is only a guess)
 *   progress: number            0..1 while running (Demucs, then encoding), 1 when ready
 *   error: string | null        human-readable, when state is 'error'
 *   split(): void               start splitting (~30 s on Apple silicon, minutes on CPU);
 *                               also the retry after an error. Polls by itself while running.
 *   active: boolean             the player is playing the stems now (state 'ready'); until
 *                               then it plays the plain recording and the mix does nothing
 *   failed: boolean             split, but this browser can't play the stems file (or build
 *                               the mixer): the plain recording plays instead
 *   stems: readonly Stem[]      ['vocals','drums','bass','guitar','other'], display order
 *   mix: { levels, on }         per stem: slider position 0..1 and on/off (saved per track)
 *   gains: Levels               what each stem really plays at (0 when off; level² when on)
 *   toggle(stem)                on/off (turning on a stem at level 0 brings it to 1)
 *   setLevel(stem, 0..1)        also switches it on (or off at 0)
 *   preview(stem, 0..1)         the speakers follow a slider being dragged; nothing is saved
 *                               or re-rendered until setLevel on release
 *   solo(stem) / isSolo(stem)   only this stem; solo it again for everything back
 *   preset(name), presets       'full' | 'no guitar' | 'no vocals' | 'drums only' | 'backing'
 *   mixName: string             "full", "no guitar", "drums only", "no vocals, no guitar",
 *                               "custom"… for labels
 *   saveMix()                   renders the current mix in the browser and saves it as a WAV;
 *                               null until state is 'ready' (and for a
 *                               silent mix, which has no file)
 *
 * Level changes are smoothed over ~15 ms, so switching parts mid-song never clicks. When the
 * split finishes mid-song the player swaps to the stems where it is, at the same speed,
 * still playing if it was.
 */
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { audio } from '../lib/audio';
import { Backoff, jobPoll, pause, poll } from '../lib/poll';
import * as M from '../lib/stems';
import { renderMixWav, saveFile } from '../lib/mixdown';
import { STEMS, type Levels, type Mix, type PresetName, type Stem, type StemState } from '../lib/stems';
import { jobFor, jobStatus, loadCatalog, loose, matchPage, playFor, tabKeyOf, rememberJob, recordingRequest, requestSong, shownFor, songDetail, uploadAudio, type CatalogEntry, type JobView, type PageSource, type PageState } from '../lib/songs';
import { crossOriginUrl, multiUrl, rememberTrack, splitStems, stemsKnownReady, stemStatus, trackIdOf, trackTitle } from '../lib/track';

export type SyncStatus = 'finding' | 'syncing' | 'ready' | 'none';

/**
 * What a song page plays and follows (src/lib/songs.ts). Only a catalog song's checked sheet or
 * part follows the recording, with exactly the alignment its build measured (/api/songs/<id>/play).
 * Anything else shows its sheet and plays with the synth, and can be lined up on request.
 *
 *   const s = useSongSync<ChordSync>(source, 'chords', artist, title)
 *   s.track / s.sync / s.status      as before ('ready': the recording can play; sync may be null)
 *   s.state / s.shown                the page state and what it may claim (shownFor)
 *   s.entry / s.pinned               the catalog song, and whether this is its checked view
 *   s.lineUp(links, refresh?)        request it (the exact sheet / tab looked at); progress in s.shown
 */
/** What a check of an unchecked part or sheet found, this session, by page. */
const checkedNote = new Map<string, string>();

export function useSongSync<T>(source: PageSource, view: 'chords' | 'tab', artist: string, title: string, part?: number, enabled = true) {
  const [state, setState] = useState<PageState>({ kind: 'loading' });
  const [match, setMatch] = useState<{ entry: CatalogEntry; pinned: boolean } | null>(null);
  const [nonce, setNonce] = useState(0);
  const key = `${JSON.stringify(source)}|${view}|${part ?? ''}|${artist}|${title}|${nonce}|${enabled}`;

  useEffect(() => {
    const ctl = new AbortController();
    const alive = () => !ctl.signal.aborted;
    /** Follow a job until it ends; then look again from the start. */
    const follow = async (job: JobView, as: (j: JobView) => PageState, failIsError = false) => {
      let j = job;
      // Not while the page is hidden; slower while nothing changes, a queued job every 15 s at most (src/lib/poll.ts).
      const backoff = new Backoff(2000);
      while (alive() && (j.state === 'queued' || j.state === 'running')) {
        setState(as(j));
        const next = jobPoll(j)!;
        await pause(backoff.next(next.answer, next.atLeast), ctl.signal);
        if (!alive()) return;
        j = await jobStatus(j.id, ctl.signal);
      }
      if (!alive()) return;
      // A new song's request that couldn't be finished is this page's news; for a catalog song, the page goes on as it was.
      if (j.state === 'failed' && j.kind === 'request' && failIsError) return setState({ kind: 'error', message: j.error ?? 'couldn’t be lined up' });
      // For a catalog song, why a request changed nothing is said once, in the status slot.
      if (j.kind === 'request' && !failIsError) {
        const kept = (j.notes ?? []).find((n) => /the song keeps/.test(n));
        setOutcome(j.state === 'failed' ? `couldn’t use it · ${j.error ?? 'the request failed'}` : kept ? `checked · ${kept}` : j.stages.recording.state === 'failed' ? `couldn’t use that recording · ${j.stages.recording.line}` : null);
      }
      // A check that measured this part or sheet but kept it out of the song says what it found.
      if (j.kind === 'request' && j.notes?.length) checkedNote.set(`${artist}|${title}|${JSON.stringify(source)}`, j.notes[j.notes.length - 1]);
      await loadCatalog(true);
      setNonce((n) => n + 1);
    };
    if (!enabled) {
      setState({ kind: 'off' });
      return;
    }
    (async () => {
      setState({ kind: 'loading' });
      const cat = await loadCatalog();
      if (!alive()) return;
      const m = matchPage(cat.songs, source, artist, title);
      setMatch(m);
      // A request for this song running (from this page, the request form, or another tab).
      const running = cat.jobs.find((j) => (j.state === 'queued' || j.state === 'running') && loose(j.artist) === loose(artist) && loose(j.title) === loose(title));
      const mine = jobFor(artist, title);
      const job0 = running ?? (mine ? await jobStatus(mine.id, ctl.signal).catch(() => null) : null);
      const job = job0 && job0.kind === 'request' && (job0.state === 'queued' || job0.state === 'running') ? job0 : null;
      if (!m) return job ? follow(job, (j) => ({ kind: 'requesting', job: j }), true) : setState({ kind: 'new' });
      if (!m.pinned) {
        // Another sheet version: the song's recording plays (nothing follows it); a check already made says what it found.
        const [p, detail] = await Promise.all([playFor(m.entry.id, view, undefined, ctl.signal).catch(() => null), songDetail(m.entry.id, ctl.signal).catch(() => null)]);
        if (!alive()) return;
        const link = source.kind === 'ug' ? source.url : null;
        const check = detail?.checks?.find((c) => c.chordsUrl === link) ?? null;
        const base: PageState = { kind: 'unchecked', entry: m.entry, track: p?.track ?? null, play: p, checked: checkedNote.get(`${artist}|${title}|${JSON.stringify(source)}`) ?? check?.note };
        return job ? follow(job, (j) => ({ ...base, request: j })) : setState(base);
      }
      const play = await playFor(m.entry.id, view, part, ctl.signal, tabKeyOf(source));
      if (!alive()) return;
      if (play.preparing) return follow(play.preparing, (j) => ({ kind: 'checked', play: { ...play, preparing: j } }));
      // A request for this song: the page goes on following what was checked; the request is a quiet word.
      if (job) return follow(job, (j) => ({ kind: 'checked', play, request: j }));
      setState({ kind: 'checked', play });
    })().catch((e) => alive() && setState({ kind: 'error', message: e.message }));
    return () => ctl.abort();
  }, [key]); // eslint-disable-line react-hooks/exhaustive-deps

  /**
   * A recording given for this catalog song (an audio file dropped on its page): uploaded, then the
   * same request the form makes (the song, refresh recording, the upload). The status slot follows
   * the request; when it ends the page follows by itself, or `outcome` says why not.
   */
  const [outcome, setOutcome] = useState<string | null>(null);
  // Said once: what a request came to stays a while, then the line goes back to its facts.
  useEffect(() => {
    if (!outcome || /^sending/.test(outcome)) return;
    const t = setTimeout(() => setOutcome(null), 15_000);
    return () => clearTimeout(t);
  }, [outcome]);
  const addRecording = useCallback(
    (file: File) => {
      const e = match?.entry;
      if (!e) return;
      setOutcome('sending the file…');
      uploadAudio(file, (f) => setOutcome(`sending the file · ${Math.round(f * 100)}%`))
        .then((u) => requestSong(recordingRequest(e, u.upload)))
        .then((r) => {
          setOutcome(null);
          if (r.job) rememberJob(r.job);
          return loadCatalog(true).then(() => setNonce((n) => n + 1));
        })
        .catch((err: Error) => setOutcome(err.message));
    },
    [match],
  );

  const lineUp = useCallback(
    (links: { chordsUrl?: string; tabUrl?: string }, refresh?: string[]) => {
      setState({ kind: 'loading' });
      requestSong({ artist, title, ...links, refresh })
        .then((r) => {
          if (r.job) rememberJob(r.job);
          return loadCatalog(true);
        })
        .then(() => setNonce((n) => n + 1))
        .catch((e) => setState({ kind: 'error', message: e.message }));
    },
    [artist, title],
  );

  const shown = shownFor(view, state);
  const play = state.kind === 'checked' ? state.play : null;
  const track = play?.track ?? (state.kind === 'unchecked' ? state.track ?? null : null);
  if (track) {
    stemsKnownReady.set(track.id, !!track.stemsReady);
    // Where its media is (the CDN on the public site), before the player asks.
    rememberTrack(track);
  }
  const sync = (shown.follows ? (play?.sync as T) : null) ?? null;
  const status: SyncStatus = shown.plays && track ? 'ready' : shown.pending ? 'finding' : 'none';
  // What a request for this song came to (or a file on its way): the status slot says it while nothing else is said.
  const short = outcome && /YouTube is refusing/.test(outcome) ? 'YouTube is refusing this network · try again later' : outcome?.split(' · ')[0] ?? null;
  const shownWithOutcome = outcome && !shown.status ? { ...shown, status: outcome, statusHint: outcome, statusShort: short, pending: /^sending/.test(outcome) } : shown;
  return {
    track,
    sync,
    status,
    state,
    shown: shownWithOutcome,
    entry: match?.entry ?? null,
    pinned: !!match?.pinned,
    lyricSync: play?.lyricSync ?? null,
    lineUp,
    addRecording,
    error: state.kind === 'error' ? state.message : null,
  };
}

export interface Stems {
  state: StemState;
  /** `state` is what the server said, not just the guess made before asking. */
  known: boolean;
  progress: number;
  error: string | null;
  split: () => void;
  active: boolean;
  /** The stems are split but this browser couldn't play them: the plain recording plays instead. */
  failed: boolean;
  stems: readonly Stem[];
  mix: Mix;
  gains: Levels;
  toggle: (stem: Stem) => void;
  setLevel: (stem: Stem, level: number) => void;
  /** While a level slider is dragged: the speakers follow at once, nothing is saved or re-rendered. */
  preview: (stem: Stem, level: number) => void;
  solo: (stem: Stem) => void;
  isSolo: (stem: Stem) => boolean;
  preset: (name: PresetName) => void;
  presets: readonly PresetName[];
  mixName: string;
  /** Render the mix you hear in the browser and save it as a WAV; null when there's nothing to save. */
  saveMix: (() => Promise<void>) | null;
}

interface Status {
  id: string | null;
  state: StemState;
  progress: number;
  error: string | null;
  /** The server has said (or the track lookup told us) what state the split is in. */
  known: boolean;
}
const initialStatus = (id: string | null): Status => {
  const ready = !!id && !!stemsKnownReady.get(id);
  return { id, state: ready ? 'ready' : 'none', progress: ready ? 1 : 0, error: null, known: ready };
};

/** The stem mixer for one track: split status and the mix (see the top of this file). */
export function useStems(trackId: string | null, live?: { current: ((g: Levels) => void) | null }): Omit<Stems, 'active' | 'failed'> {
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
      setStatus({ id: trackId, state: st.state, progress: st.progress, error: st.error ?? null, known: true });
    },
    [trackId],
  );

  // Ask once per track (a split may be running from another tab), then every second while it runs (slower while it doesn't move).
  const running = status.state === 'running';
  useEffect(() => {
    if (!trackId || (status.state === 'ready' && !running)) return;
    const ctl = new AbortController();
    // A failed ask still settles the question (as "not split"), so the mix row's placeholder goes.
    const settle = () => setStatus((s) => (s.id === trackId && !s.known ? { ...s, known: true } : s));
    const ask = () => stemStatus(trackId, ctl.signal).then(apply, () => !ctl.signal.aborted && settle());
    if (!running) {
      void ask();
      return () => ctl.abort();
    }
    // Not while the page is hidden; slower while the progress stays the same (src/lib/poll.ts).
    const end = poll(
      async () => {
        try {
          const st = await stemStatus(trackId, ctl.signal);
          apply(st);
          return { answer: JSON.stringify(st) };
        } catch {
          if (ctl.signal.aborted) return null;
          settle();
          return { answer: 'failed' };
        }
      },
      1000,
      { now: false },
    );
    return () => {
      end();
      ctl.abort();
    };
  }, [trackId, running]); // eslint-disable-line react-hooks/exhaustive-deps

  const split = useCallback(() => {
    if (!trackId) return;
    // Called from a click: open the audio context now, so the swap to stems can keep playing.
    audioContext();
    setStatus({ id: trackId, state: 'running', progress: 0, error: null, known: true });
    splitStems(trackId).then(apply, (e: Error) => setStatus({ id: trackId, state: 'error', progress: 0, error: e.message, known: true }));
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
  const preview = useCallback((s: Stem, v: number) => live?.current?.(M.gains(M.setLevel(mixRef.current, s, v))), [live]);

  const ready = status.state === 'ready';
  return useMemo(
    () => ({
      state: status.state,
      known: status.known,
      progress: status.progress,
      error: status.error,
      split,
      stems: STEMS,
      mix,
      gains: M.gains(mix),
      toggle,
      setLevel,
      preview,
      solo,
      isSolo: (s: Stem) => M.isSolo(mix, s),
      preset,
      presets: M.PRESET_NAMES,
      mixName: M.mixName(mix),
      // A silent mix has no file.
      saveMix: ready && trackId && !M.isSilent(mix) ? () => renderMixWav(multiUrl(trackId), M.gains(mix), trackTitle(trackId)).then((f) => saveFile(f.blob, f.name)) : null,
    }),
    [status.state, status.known, status.progress, status.error, split, mix, toggle, setLevel, preview, solo, preset, ready, trackId],
  );
}

/* ---------- Web Audio: the 10-channel stems file → one stereo mix ---------- */

// The page's one context, shared with the synth (browsers cap how many there can be; both
// want 'interactive' latency). The mix goes straight to the speakers, past the synth's
// compressor. Made, or resumed, inside a play gesture.
let ctx: AudioContext | null = null;
function audioContext() {
  return (ctx = audio());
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
  if (import.meta.env.DEV) gr.nodes.push(...levelTap(c, merge));
  graphs.set(a, gr);
  return gr;
}

function setGains(gr: Graph, g: Levels) {
  const t = ctx?.currentTime ?? 0;
  // Time constant 5 ms: ~95% of the way in 15 ms. Fast enough to feel instant, slow enough not to click.
  gr.gains.forEach((n, ch) => n.gain.setTargetAtTime(g[STEMS[ch >> 1]], t, 0.005));
}

/**
 * Dev only: what reaches the speakers, so the mix can be checked without listening.
 * window.__rec_level() is the RMS of the last ~100 ms, both channels, in dBFS.
 */
function levelTap(c: AudioContext, merge: AudioNode): AudioNode[] {
  const split = new ChannelSplitterNode(c, { numberOfOutputs: 2 });
  const sides = [0, 1].map((ch) => {
    const a = new AnalyserNode(c, { fftSize: 8192 });
    split.connect(a, ch);
    return a;
  });
  merge.connect(split);
  const n = Math.min(8192, Math.round(c.sampleRate * 0.1));
  const buf = new Float32Array(8192);
  (window as unknown as { __rec_level?: () => number }).__rec_level = () => {
    let sum = 0;
    for (const a of sides) {
      a.getFloatTimeDomainData(buf);
      for (let i = buf.length - n; i < buf.length; i++) sum += buf[i] * buf[i];
    }
    return 10 * Math.log10(sum / (2 * n) || 1e-12);
  };
  return [split, ...sides];
}

/** Elements playing the stems file, and the address each was made for (to compare with `multi`). */
const multiEls = new WeakMap<HTMLMediaElement, string>();
const isMulti = (a: HTMLMediaElement) => multiEls.has(a);

// Web Audio's own latency, for comparing highlight timing with and without stems (dev only).
if (import.meta.env.DEV)
  (window as unknown as { __rec_latency?: () => unknown }).__rec_latency = () => (ctx ? { base: ctx.baseLatency, output: ctx.outputLatency, state: ctx.state } : null);

/**
 * One <audio> element: play, pause, seek, and slow down without changing pitch. When the
 * track's stems are split it plays them (through the mixer) instead of the plain recording.
 */
export function useRecording(src: string | null, stemsTrack: string | null = null) {
  // `stemsTrack`: the mixer's track while the recording isn't playable yet (still lining up),
  // so the mixer can show its rows meanwhile instead of flipping to other ones and back.
  const trackId = trackIdOf(src) ?? stemsTrack;
  // Mixer changes reach the speakers through here as they're dragged (see `preview`).
  const live = useRef<((g: Levels) => void) | null>(null);
  const stems = useStems(trackId, live);
  // A stems file this browser couldn't play: fall back to the plain recording for it.
  const [failed, setFailed] = useState<string | null>(null);
  // The CDN's copy when known; else the server's, versioned (see multiUrl).
  const multi = trackId ? multiUrl(trackId) : null;
  const failedHere = stems.state === 'ready' && !!multi && failed === multi;
  const active = !!src && !!trackId && stems.state === 'ready' && !failedHere;
  const actual = !src ? null : active ? multi : src;
  /** A play that couldn't start on this element (its mixer failed): the next one starts playing. */
  const playWanted = useRef(false);
  const [rate, setRateState] = useState(1);
  const rateRef = useRef(1);
  /** The element that is mounted now. Set only in the effect, never while rendering (StrictMode renders twice). */
  const elRef = useRef<HTMLAudioElement | null>(null);
  const [el, setEl] = useState<HTMLAudioElement | null>(null);
  /** What the element being replaced was doing, for the next one of the same track. */
  const handoff = useRef<{ track: string | null; time: number; play: boolean } | null>(null);
  /** Where a swapped-in element should start, and whether it should play, until it has loaded. */
  const carry = useRef<{ time: number; play: boolean } | null>(null);
  /**
   * Logical target of an in-flight or throttled seek: `now()` returns this until the element
   * finishes seeking, so rapid swipes / drags and an immediate Play never read stale `currentTime`.
   */
  const seekTarget = useRef<number | null>(null);
  const seekTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const lastAudioSeek = useRef(0);
  /** Whether playback should be running (guards against AbortError during rapid seek/swipe). */
  const wantPlay = useRef(false);
  /** Monotonic counter so an older aborted play() promise never clears a newer play(). */
  const playToken = useRef(0);
  const [playing, setPlaying] = useState(false);
  const [duration, setDuration] = useState(0);
  const gainsRef = useRef(stems.gains);
  gainsRef.current = stems.gains;
  const stateRef = useRef(stems.state);
  stateRef.current = stems.state;

  const clearSeekTimer = useCallback(() => {
    if (seekTimer.current !== null) {
      clearTimeout(seekTimer.current);
      seekTimer.current = null;
    }
  }, []);

  /** Apply a pending target time to the <audio> element once metadata is loaded. */
  const applyAudioSeek = useCallback((a: HTMLAudioElement, t: number) => {
    const clamped = Math.max(0, Number.isFinite(a.duration) && a.duration > 0 ? Math.min(a.duration - 0.01, t) : t);
    if (a.readyState < 1) {
      carry.current = { time: clamped, play: carry.current?.play || wantPlay.current || !a.paused };
      return;
    }
    carry.current = null;
    // If the element is already at `clamped` and not seeking, browsers won't fire 'seeked': clear target now.
    if (!a.seeking && Math.abs(a.currentTime - clamped) < 0.02) {
      if (seekTimer.current === null) seekTarget.current = null;
      lastAudioSeek.current = performance.now();
      return;
    }
    try {
      a.currentTime = clamped;
    } catch {
      carry.current = { time: clamped, play: wantPlay.current || !a.paused };
    }
    lastAudioSeek.current = performance.now();
  }, []);

  const play = useCallback(() => {
    const a = elRef.current;
    if (!a) return;
    wantPlay.current = true;
    const tok = ++playToken.current;
    clearSeekTimer();
    if (seekTarget.current !== null) applyAudioSeek(a, seekTarget.current);
    if (isMulti(a)) {
      try {
        attachGraph(a, gainsRef.current);
        const c = audioContext();
        if (c.state === 'suspended') void c.resume().catch(() => {});
      } catch (e) {
        // Never play the raw 10-channel file (every part at once, in odd channels): fall back to
        // the plain recording, as when the file itself won't play, and start that instead.
        console.warn('Stem mixer unavailable, playing the plain recording:', e);
        playWanted.current = true;
        setFailed(multiEls.get(a) ?? null);
        return;
      }
    } else if (stateRef.current === 'running') audioContext(); // a split is on its way: see split()
    setPlaying(true);
    void a.play().catch((err: unknown) => {
      if (playToken.current !== tok || elRef.current !== a) return;
      // A seek right before/during play() can reject with AbortError while the decoder repositions:
      // keep wantPlay armed so 'seeked' / 'canplay' resumes cleanly instead of stranding playback.
      const name = err && typeof err === 'object' && 'name' in err ? String((err as { name?: unknown }).name) : '';
      if (name === 'AbortError' && wantPlay.current) return;
      wantPlay.current = false;
      setPlaying(false);
    });
  }, [applyAudioSeek, clearSeekTimer]);

  // One element per source, made and torn down here, so nothing plays or downloads unseen.
  useEffect(() => {
    const h = handoff.current;
    handoff.current = null;
    clearSeekTimer();
    seekTarget.current = null;
    if (!actual) {
      elRef.current = null;
      wantPlay.current = false;
      playToken.current++;
      setEl(null);
      setPlaying(false);
      return;
    }
    const a = new Audio();
    if (actual === multi) {
      multiEls.set(a, actual);
      // Web Audio reads the stems: media from another origin (the CDN) must come with CORS, or it plays silence.
      if (crossOriginUrl(actual)) a.crossOrigin = 'anonymous';
    }
    a.src = actual;
    a.preload = 'auto';
    a.preservesPitch = true;
    a.defaultPlaybackRate = a.playbackRate = rateRef.current;
    // Same song, new source (the split just finished): pick up where it was, and keep playing
    // if it was, even from 0:00 (play pressed before the old source had moved).
    carry.current = h && h.track === trackId && (h.time > 0 || h.play) ? { time: h.time, play: h.play } : null;
    if (carry.current) {
      seekTarget.current = carry.current.time;
      if (carry.current.play) wantPlay.current = true;
    }
    elRef.current = a;
    setEl(a);
    // For checking playback from the browser console while developing.
    if (import.meta.env.DEV) (window as unknown as { __rec?: HTMLAudioElement }).__rec = a;

    const resumeIfWanted = () => {
      if (!wantPlay.current || elRef.current !== a || a.ended) return;
      if (a.paused) {
        const tok = ++playToken.current;
        void a.play().catch((err: unknown) => {
          if (playToken.current !== tok || elRef.current !== a) return;
          const name = err && typeof err === 'object' && 'name' in err ? String((err as { name?: unknown }).name) : '';
          if (name === 'AbortError' && wantPlay.current) return;
          wantPlay.current = false;
          setPlaying(false);
        });
      }
    };
    const onPlay = () => setPlaying(true);
    const onPause = () => {
      // Ignore transient pauses while we're actively resuming after a seek/swap.
      if (wantPlay.current && a.seeking) return;
      if (!wantPlay.current || a.ended) setPlaying(false);
    };
    const onEnded = () => {
      wantPlay.current = false;
      seekTarget.current = null;
      setPlaying(false);
    };
    const seeking = () => seekCount.current++;
    const seeked = () => {
      // Clear seekTarget once the element has landed where we asked (unless a newer throttled seek is queued).
      if (seekTimer.current === null && seekTarget.current !== null && Math.abs(a.currentTime - seekTarget.current) < 0.35) {
        seekTarget.current = null;
      }
      resumeIfWanted();
    };
    const meta = () => {
      setDuration(a.duration || 0);
      const c = carry.current;
      if (c) {
        const target = Math.max(0, Number.isFinite(a.duration) && a.duration > 0 ? Math.min(a.duration - 0.01, c.time) : c.time);
        if (Math.abs(a.currentTime - target) > 0.05) a.currentTime = target;
        if (c.play) wantPlay.current = true;
      } else if (seekTarget.current !== null && Math.abs(a.currentTime - seekTarget.current) > 0.05) {
        applyAudioSeek(a, seekTarget.current);
      }
    };
    const loaded = () => {
      carry.current = null;
      if (seekTimer.current === null && seekTarget.current !== null && Math.abs(a.currentTime - seekTarget.current) < 0.35) {
        seekTarget.current = null;
      }
      resumeIfWanted();
    };
    const onTimeUpdate = () => {
      if (seekTimer.current === null && !a.seeking && seekTarget.current !== null) seekTarget.current = null;
    };
    const error = () => {
      if (!isMulti(a)) return;
      console.error('Could not play the stems file, using the plain recording', a.error);
      setFailed(multiEls.get(a) ?? null);
    };
    a.addEventListener('seeking', seeking);
    a.addEventListener('seeked', seeked);
    a.addEventListener('play', onPlay);
    a.addEventListener('pause', onPause);
    a.addEventListener('ended', onEnded);
    a.addEventListener('loadedmetadata', meta);
    a.addEventListener('canplay', loaded);
    a.addEventListener('timeupdate', onTimeUpdate);
    a.addEventListener('error', error);
    if (carry.current?.play) play();
    else setPlaying(!a.paused);
    return () => {
      clearSeekTimer();
      const c = carry.current;
      const curTime = seekTarget.current ?? (c ? c.time : a.currentTime);
      // `!a.paused` is already true while a play() is still starting, so a fresh press counts too.
      handoff.current = { track: trackId, time: curTime, play: (c ? c.play : wantPlay.current || !a.paused) || playWanted.current };
      playWanted.current = false;
      wantPlay.current = false;
      playToken.current++;
      a.removeEventListener('seeking', seeking);
      a.removeEventListener('seeked', seeked);
      a.removeEventListener('play', onPlay);
      a.removeEventListener('pause', onPause);
      a.removeEventListener('ended', onEnded);
      a.removeEventListener('loadedmetadata', meta);
      a.removeEventListener('canplay', loaded);
      a.removeEventListener('timeupdate', onTimeUpdate);
      a.removeEventListener('error', error);
      a.pause();
      graphs.get(a)?.nodes.forEach((n) => n.disconnect());
      a.removeAttribute('src');
      a.load(); // drops the download
      if (elRef.current === a) elRef.current = null;
    };
  }, [actual]); // eslint-disable-line react-hooks/exhaustive-deps

  // Mix changes reach the speakers right away (smoothed).
  useEffect(() => {
    const gr = el && graphs.get(el);
    if (gr) setGains(gr, stems.gains);
  }, [el, stems.gains]);
  live.current = (g: Levels) => {
    const gr = elRef.current && graphs.get(elRef.current);
    if (gr) setGains(gr, g);
  };

  const pause = useCallback(() => {
    wantPlay.current = false;
    playToken.current++;
    clearSeekTimer();
    const a = elRef.current;
    if (a && seekTarget.current !== null) applyAudioSeek(a, seekTarget.current);
    a?.pause();
    setPlaying(false);
  }, [applyAudioSeek, clearSeekTimer]);
  /** How many times the position was jumped (every seek, counted when it's asked for, and the element's own 'seeking'). */
  const seekCount = useRef(0);
  const seeks = useCallback(() => seekCount.current, []);
  /**
   * Jump to `t` seconds. When `scrubbing` is true (active drag or rapid swipe), updates `now()`
   * immediately for 60 fps UI feedback while coalescing actual <audio> currentTime writes to ~90 ms
   * so 10-channel Opus WebM decoding never stalls or aborts playback.
   */
  const seek = useCallback(
    (t: number, scrubbing = false) => {
      const a = elRef.current;
      const clamped = Math.max(0, a && Number.isFinite(a.duration) && a.duration > 0 ? Math.min(a.duration - 0.01, t) : t);
      seekCount.current++;
      seekTarget.current = clamped;
      if (!a) return;
      if (!scrubbing) {
        clearSeekTimer();
        applyAudioSeek(a, clamped);
        return;
      }
      const elapsed = performance.now() - lastAudioSeek.current;
      if (elapsed >= 90) {
        clearSeekTimer();
        applyAudioSeek(a, clamped);
      } else {
        clearSeekTimer();
        seekTimer.current = setTimeout(() => {
          seekTimer.current = null;
          const cur = elRef.current;
          if (cur && seekTarget.current !== null) applyAudioSeek(cur, seekTarget.current);
        }, Math.max(20, 90 - elapsed));
      }
    },
    [applyAudioSeek, clearSeekTimer],
  );
  /** Flush any coalesced drag/swipe seek to the <audio> element and ensure playback resumes if playing. */
  const commitSeek = useCallback(() => {
    clearSeekTimer();
    const a = elRef.current;
    if (!a) return;
    if (seekTarget.current !== null) applyAudioSeek(a, seekTarget.current);
    if (wantPlay.current && a.paused && !a.ended) play();
  }, [applyAudioSeek, clearSeekTimer, play]);
  const setRate = useCallback((r: number) => {
    const a = elRef.current;
    rateRef.current = r;
    if (a) a.defaultPlaybackRate = a.playbackRate = r;
    setRateState(r);
  }, []);
  // While a seek or swapped-in element is genuinely in flight, report the target time;
  // once metadata is ready and the element is no longer seeking, always read live currentTime.
  const now = useCallback(() => {
    const a = elRef.current;
    if (seekTarget.current !== null && seekTimer.current === null && a && a.readyState >= 1 && !a.seeking) {
      seekTarget.current = null;
    }
    return seekTarget.current ?? carry.current?.time ?? a?.currentTime ?? 0;
  }, []);

  const stemsOut: Stems = useMemo(() => ({ ...stems, active, failed: failedHere }), [stems, active, failedHere]);
  // Console access while developing (e.g. __stems.preset('no guitar')).
  if (import.meta.env.DEV) (window as unknown as { __stems?: Stems }).__stems = stemsOut;

  // One stable object per state, so callbacks that depend on it don't change every render.
  return useMemo(
    () => ({ ready: !!el, playing, duration, rate, play, pause, seek, commitSeek, seeks, setRate, now, stems: stemsOut }),
    [el, playing, duration, rate, play, pause, seek, commitSeek, seeks, setRate, now, stemsOut],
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
