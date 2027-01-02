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
 *   active: boolean             the parts can be changed here: split, and this browser plays the file.
 *                               The plain recording plays until one is (4 to 9 times smaller)
 *   loading: boolean            one was changed and the stems file is on its way
 *   failed: 'browser' | 'file'  split, but this browser can't play the stems file (Safari), or it
 *                               couldn't be loaded (`retry`): the plain recording plays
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
 *   standIn: Stem | null        the page's synth plays this part: the recording's own is silent,
 *                               whatever the mix says, and can't be switched meanwhile
 *   saveMix()                   renders the current mix in the browser and saves it as a WAV;
 *                               null until state is 'ready' (and for a
 *                               silent mix, which has no file)
 *
 * Level changes are smoothed over ~15 ms, so switching parts mid-song never clicks. The first
 * change brings the stems file in at the moment the song is at, at its speed, without a gap.
 */
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react';
import type { Ear } from '../lib/ear';
import type { OldHit } from '../lib/oldHits';
import type { PlayedFile } from './playFile';
import { audio } from '../lib/audio';
import { Backoff, jobPoll, pause, poll } from '../lib/poll';
import * as M from '../lib/stems';
import { renderMixWav, saveFile } from '../lib/mixdown';
import { onPartsVerdict, partsVerdict, probeParts } from '../lib/partsProbe';
import { RecPlayer } from '../lib/recPlayer';
import { knownFit, listenFor, type OwnSheet } from '../lib/ownFit';
import { nameGains, STEMS, type Levels, type Mix, type PresetName, type Stem, type StemState } from '../lib/stems';
import { jobFor, jobStatus, loadCatalog, loose, matchPage, playFor, tabKeyOf, rememberJob, recordingRequest, requestSong, shownFor, songDetail, uploadAudio, type CatalogEntry, type JobView, type PageSource, type PageState, type Play } from '../lib/songs';
import { parseRoute } from '../lib/routes';
import { crossOriginUrl, multiUrl, rememberTrack, splitStems, stemsKnownReady, stemsNever, stemStatus, trackIdOf, trackTitle } from '../lib/track';
import { VisitMap } from '../lib/visit';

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
 *   (…, sheet)                       a visitor's own chord sheet: it follows when it goes with the recording
 *   (…, ear)                         chords by ear (src/lib/ear.ts): what the song plays, with their times
 *   s.lineUp(links, refresh?)        request it (the exact sheet / tab looked at); progress in s.shown
 */
/** A page of chords by ear: what the song plays, with the times of these chords in it, and how to have both looked up again. */
export interface EarView {
  play: Play;
  /** What is known of the recording besides (src/lib/ear.ts): how far it is from normal tuning, and that it has no guitar. */
  heard?: Pick<Ear, 'cents' | 'noGuitar' | 'unsure'> & {
    /** It was played to a microphone in a room. */
    take?: boolean;
    /** Nothing tells that it is the song it is called. */
    unproved?: boolean;
    /** Most of it is power chords. */
    fifths?: boolean;
  };
  again: () => void;
  /** It is none of the catalog's (src/lib/oldHits.ts): the song as the lists have it, and the visitor's own file of it. */
  /** Heard in this browser from the visitor's own file (src/lib/hear): no server knows of it. `words`: whether it has any with times; `loose`: those that have none, verse by verse. */
  mine?: { entry: CatalogEntry; words: boolean; loose: string[][] | 'coming' | null; /** The browser wouldn't keep it: it is here until the page closes. */ passing: boolean };
  hit?: { entry: CatalogEntry; /** The visitor's own file of it; null where the chords go with no record (a lead sheet). */ file: PlayedFile | null; words: boolean; /** …which are in its file. */ sung?: boolean; from?: OldHit['from']; /** Words that have no times, verse by verse: they stand after the chords. */ loose?: string[][] | 'coming' | null; /** Nobody sings in it. */ played?: boolean; /** The tab is its written tune (src/lib/tune.ts); `left`: grace notes that aren't in it; `capo`: the one the song's other views have. */ tune?: { left: number; capo: number } | null };
}

/** What a check of an unchecked part or sheet found, this session, by page. */
const checkedNote = new Map<string, string>();

export function useSongSync<T>(source: PageSource, view: 'chords' | 'tab', artist: string, title: string, part?: number, enabled = true, sheet?: OwnSheet, ear?: EarView) {
  const [found, setState] = useState<PageState>({ kind: 'loading' });
  // Chords by ear and what plays under them come from their page together: never the one without the other.
  const state = useMemo<PageState>(() => (ear && found.kind === 'checked' ? { ...found, play: ear.play } : found), [found, ear]);
  const [match, setMatch] = useState<{ entry: CatalogEntry; pinned: boolean } | null>(null);
  const [nonce, setNonce] = useState(0);
  const page = `${JSON.stringify(source)}|${view}|${part ?? ''}|${artist}|${title}|${enabled}|${sheet?.id ?? ''}`;
  const key = `${page}|${nonce}`;
  /** The page whose answer is on screen: looked up again (a request ended), it stays until the new answer is in. */
  const answered = useRef<string | null>(null);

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
        answered.current = page;
        const next = jobPoll(j)!;
        await pause(backoff.next(next.answer, next.atLeast), ctl.signal);
        if (!alive()) return;
        // A lost answer is asked for again (later each time); only a request that is gone ends it.
        const got = await jobStatus(j.id, ctl.signal).catch((e: Error & { status?: number }) => (e.status === 404 ? ({ ...j, state: 'failed', error: 'the request is gone' } as JobView) : null));
        if (got) j = got;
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
      await loadCatalog(true).catch(() => {});
      setNonce((n) => n + 1);
    };
    if (!enabled) {
      setState({ kind: 'off' });
      // A page with nothing to follow (a text tab) is still a view of its song: its name and the other views are the catalog's.
      if (source.kind !== 'other') loadCatalog().then((cat) => alive() && setMatch(matchPage(cat.songs, source, artist, title)), () => {});
      return () => ctl.abort();
    }
    const alone = ear?.hit ?? ear?.mine;
    if (ear && alone) {
      setMatch({ entry: alone.entry, pinned: true });
      setState({ kind: 'checked', play: ear.play });
      return () => ctl.abort();
    }
    const again = answered.current === page;
    (async () => {
      if (!again) setState({ kind: 'loading' });
      const cat = await loadCatalog();
      if (!alive()) return;
      const m = matchPage(cat.songs, source, artist, title);
      setMatch(m);
      // The visitor's own: beside the song's recording when it was added to one, whichever of its views that was made for.
      if (source.kind === 'own') {
        if (!m) return setState({ kind: 'off' });
        const theirs = m.entry.views.find((v) => v.label === view) ?? m.entry.views[0];
        // (A song made by ear alone plays by its own name for it: it has no sheet's or tab's.)
        const plays = theirs && (['ear', 'earTab'].includes(parseRoute(theirs.href).name) ? 'ear' : theirs.label === 'chords' ? 'chords' : 'tab');
        const play = plays ? await playFor(m.entry.id, plays, undefined, ctl.signal).catch(() => null) : null;
        if (!alive()) return;
        if (!sheet || !play || view !== 'chords') return setState({ kind: 'own', entry: m.entry, play });
        const known = knownFit(sheet, play);
        setState({ kind: 'own', entry: m.entry, play, goes: known });
        if (known) return;
        const goes = await listenFor(sheet, play, ctl.signal);
        return void (alive() && setState({ kind: 'own', entry: m.entry, play, goes }));
      }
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
      const play = ear ? ear.play : await playFor(m.entry.id, view, part, ctl.signal, tabKeyOf(source));
      if (!alive()) return;
      if (play.preparing) return follow(play.preparing, (j) => ({ kind: 'checked', play: { ...play, preparing: j } }));
      // A request for this song: the page goes on following what was checked; the request is a quiet word.
      if (job) return follow(job, (j) => ({ kind: 'checked', play, request: j }));
      setState({ kind: 'checked', play });
      // Looked up again (a request ended): so are the chords by ear, by their page. It may be another recording.
      if (nonce) ear?.again();
    })()
      .then(() => alive() && (answered.current = page))
      .catch(async (e) => {
        if (!alive()) return;
        if (!again) return setState({ kind: 'error', message: e.message });
        // What is on screen (and playing) stays; asked again in a while.
        await pause(5000, ctl.signal);
        if (alive()) setNonce((n) => n + 1);
      });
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
      // What plays now goes on meanwhile.
      setOutcome('sending the request…');
      requestSong({ artist, title, ...links, refresh })
        .then((r) => {
          if (r.job) rememberJob(r.job);
          return loadCatalog(true);
        })
        .then(() => {
          setOutcome(null);
          setNonce((n) => n + 1);
        })
        .catch((e: Error) => setOutcome(`couldn’t ask for it · ${e.message}`));
    },
    [artist, title],
  );

  const shown = shownFor(view, state);
  const play = state.kind === 'checked' ? state.play : state.kind === 'own' && state.goes?.follows ? state.play : null;
  const track = play?.track ?? (state.kind === 'unchecked' ? state.track ?? null : state.kind === 'own' ? state.play?.track ?? null : null);
  if (track) {
    if (track.own) stemsNever.add(track.id);
    stemsKnownReady.set(track.id, !!track.stemsReady);
    // Where its media is (the CDN on the public site), before the player asks.
    rememberTrack(track);
  }
  const sync = (shown.follows ? (play?.sync as T) : null) ?? null;
  const status: SyncStatus = shown.plays && track ? 'ready' : shown.pending ? 'finding' : 'none';
  // What a request for this song came to (or a file on its way): the status slot says it while nothing else is said.
  const short = outcome && /YouTube is refusing/.test(outcome) ? 'YouTube is refusing this network · try again later' : outcome?.split(' · ')[0] ?? null;
  const shownWithOutcome = outcome && (!shown.status || /^(sending|couldn’t ask)/.test(outcome)) ? { ...shown, status: outcome, statusHint: outcome, statusShort: short, pending: /^sending/.test(outcome) } : shown;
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
  /** The recording isn't kept online, so there is nothing to split. */
  never: boolean;
  split: () => void;
  active: boolean;
  /** Split, but the parts can't be changed here: this browser can't play the file, or it couldn't be loaded. */
  failed: 'browser' | 'file' | null;
  /** A part was changed and the stems file is on its way: the whole recording plays until it is here. */
  loading: boolean;
  /** Try the file again (after 'file'). */
  retry: () => void;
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
  /** The part the page's synth guitar plays in place of the recording's: silent in the speakers, as it was in the mix. */
  standIn: Stem | null;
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
  never?: boolean;
}
const initialStatus = (id: string | null): Status => {
  const ready = !!id && !!stemsKnownReady.get(id);
  const never = !!id && stemsNever.has(id);
  return { id, state: ready ? 'ready' : 'none', progress: ready ? 1 : 0, error: null, known: ready || never, never };
};

/** The parts at these levels, put together in the browser, as a file. */
const saveMixAs = (trackId: string, g: Levels) => renderMixWav(multiUrl(trackId), g, trackTitle(trackId)).then((f) => saveFile(f.blob, f.name));

/** The stem mixer for one track: split status and the mix (see the top of this file). */
export function useStems(trackId: string | null, live?: { current: ((g: Levels) => void) | null }): Omit<Stems, 'active' | 'failed' | 'loading' | 'retry' | 'standIn'> {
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
    (st: { state: StemState; progress: number; error?: string; never?: true }) => {
      if (st.state === 'ready') stemsKnownReady.set(trackId!, true);
      setStatus({ id: trackId, state: st.state, progress: st.progress, error: st.error ?? null, known: true, never: !!st.never });
    },
    [trackId],
  );

  // Ask once per track (a split may be running from another tab), then every second while it runs (slower while it doesn't move).
  const running = status.state === 'running';
  useEffect(() => {
    if (!trackId || stemsNever.has(trackId) || (status.state === 'ready' && !running)) return;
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
      never: !!status.never,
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
      saveMix: ready && trackId && !M.isSilent(mix) ? () => saveMixAs(trackId, M.gains(mix)) : null,
    }),
    [status.state, status.known, status.progress, status.error, status.never, split, mix, toggle, setLevel, preview, solo, preset, ready, trackId],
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

function setGains(gr: Graph, g: Levels, now = false) {
  const t = ctx?.currentTime ?? 0;
  if (now) return gr.gains.forEach((n, ch) => n.gain.cancelScheduledValues(0).setValueAtTime(g[STEMS[ch >> 1]], t));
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

// Web Audio's own latency, for comparing highlight timing with and without stems (dev only).
if (import.meta.env.DEV)
  (window as unknown as { __rec_latency?: () => unknown }).__rec_latency = () => (ctx ? { base: ctx.baseLatency, output: ctx.outputLatency, state: ctx.state } : null);

/** The visit's one player (src/lib/recPlayer.ts): both song pages drive it, so the song survives going from one to the other. */
const player = new RecPlayer({
  make: () => new Audio(),
  graph: (el, g) => {
    const gr = attachGraph(el, g);
    return { set: (gains, now) => setGains(gr, gains, now), resume: () => void audioContext() };
  },
  crossOrigin: crossOriginUrl,
  now: () => performance.now(),
  places: new VisitMap<number>('place'),
});
// For checking playback from the browser console while developing: the element that sounds.
if (import.meta.env.DEV) Object.defineProperty(window, '__rec', { configurable: true, get: () => player.el });

/** The view a song was playing on for couldn't be opened: it stops. */
export const stopHeld = () => player.letGo();

/**
 * The recording: play, pause, seek, and slow down without changing pitch. It plays the plain
 * recording; the stems file (through the mixer) takes over once a part is changed. `muted`: a part
 * the page plays itself (synth guitar), silenced in the speakers only, never in the saved mix.
 * `stays(hash)`: is the page being gone to another view of this song (then it plays on)?
 * `looking`: whether this view has a recording isn't known yet (one playing on from the view before waits for it).
 */
export function useRecording(src: string | null, stemsTrack: string | null = null, o: { muted?: Stem | null; stays?: (hash: string) => boolean; looking?: boolean } = {}) {
  // `stemsTrack`: the mixer's track while the recording isn't playable yet (still lining up),
  // so the mixer can show its rows meanwhile instead of flipping to other ones and back.
  const trackId = trackIdOf(src) ?? stemsTrack;
  // Mixer changes reach the speakers through here as they're dragged (see `preview`).
  const live = useRef<((g: Levels) => void) | null>(player.preview);
  const stems = useStems(trackId, live);
  const st = useSyncExternalStore(player.subscribe, player.getState);
  // Whether this browser can play the stems file is tried as soon as there is one (src/lib/partsProbe.ts).
  const verdict = useSyncExternalStore(onPartsVerdict, partsVerdict);
  const split = stems.state === 'ready';
  useEffect(() => {
    if (split) probeParts();
  }, [split]);
  // The CDN's copy when known; else the server's, versioned (see multiUrl).
  const multi = trackId ? multiUrl(trackId) : null;
  const failed = !split ? null : verdict === 'no' ? 'browser' : multi && st.partsFailed === multi ? 'file' : null;
  const active = !!src && split && verdict !== 'unknown' && !failed;
  const { muted = null } = o;
  const gains = useMemo(() => (muted && stems.gains[muted] ? { ...stems.gains, [muted]: 0 } : stems.gains), [stems.gains, muted]);
  const whole = nameGains(gains) === 'full';

  const stays = useRef(o.stays);
  stays.current = o.stays;
  // (Layout effect: when one view replaces another, this one lets go before the next takes hold.)
  useLayoutEffect(() => {
    if (!src || !trackId) return;
    player.open(trackId, src);
    return () => player.release(!!stays.current?.(location.hash));
  }, [src, trackId]);
  // A view that plays no recording (a text tab) can't pause it either: what plays on from the view before stops.
  const none = !src && !o.looking;
  useEffect(() => {
    if (none) stopHeld();
  }, [none]);
  const mine = !!src && st.track === trackId;
  useEffect(() => {
    if (!mine) return;
    player.setGains(gains);
    player.useParts(active && !whole ? multi : null);
  }, [mine, active, whole, multi, gains]);

  const setRate = player.setRate;
  // (A page still looking for its recording says what is playing on from the view before it.)
  const playing = st.playing;
  const ready = mine;
  const duration = mine ? st.duration : 0;
  const rate = mine ? st.rate : 1;
  /** Why there's no sound though Play was pressed, in a few words. */
  const says = mine && st.failed ? 'recording didn’t load · press play' : mine && st.waiting ? 'loading the recording…' : null;
  const loading = active && !whole && st.parts === 'loading';
  const known = stems.known && (!split || verdict !== 'unknown');
  const stemsOut: Stems = useMemo(
    () => ({
      ...stems,
      known,
      active,
      failed,
      loading,
      retry: player.retryParts,
      standIn: active ? muted : null,
      // (Its key does nothing while the synth plays the part: a switch nobody could hear.)
      toggle: (s: Stem) => (active && s === muted ? undefined : stems.toggle(s)),
      // (The file is what is heard of the recording; the synth isn't in it.)
      saveMix: !stems.saveMix || !trackId || nameGains(gains) === 'silent' ? null : () => saveMixAs(trackId, gains),
    }),
    [stems, known, active, failed, loading, muted, gains, trackId],
  );
  // Console access while developing (e.g. __stems.preset('no guitar')).
  if (import.meta.env.DEV) (window as unknown as { __stems?: Stems }).__stems = stemsOut;

  // One stable object per state, so callbacks that depend on it don't change every render.
  return useMemo(
    () => ({
      ready,
      playing,
      duration,
      rate,
      says,
      /** Play was pressed, and the sound is on its way. */
      waiting: st.waiting,
      play: player.play,
      pause: player.pause,
      seek: player.seek,
      commitSeek: player.commitSeek,
      grab: player.grab,
      arm: () => player.arm(),
      seeks: player.seeks,
      /** Where somebody was in this recording this visit, or null: the page opens where it likes. */
      place: () => (player.visited ? player.now() : null),
      setRate,
      now: player.now,
      stems: stemsOut,
    }),
    [ready, playing, duration, rate, says, st.waiting, setRate, stemsOut],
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
