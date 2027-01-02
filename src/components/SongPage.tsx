import { Fragment, memo, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { handWords, wantsRecording, type CatalogEntry } from '../lib/songs';
import { demoById } from '../data/demos';
import { fetchTab } from '../lib/api';
import { audio, hushStrings, strum } from '../lib/audio';
import { leaveFloor, takeFloor } from '../lib/floor';
import { capoSuggestions, keyName, prefersFlats, simplifyChord, transposeChord, transposeKey } from '../lib/music';
import { FIFTHS, tuningTo, UNPROVED } from '../lib/earSheet';
import { PlayAlong } from '../lib/practice';
import { hrefFor, samePage, siteOf, sourceHref } from '../lib/routes';
import { chordSequence, REST, sungAt, type ChordAt, type Line, type Section } from '../lib/sheet';
import { displaySections } from '../lib/sheetDisplay';
import { lastOf, roundOf, sectionStart, sheetSpots, spotTime, type Spot } from '../lib/lyricSeek';
import { chordPlayFrom, cueAgain, END_SLACK, handChords, Scrub } from '../lib/cue';
import { patternsFor, songFromUG, type Song, type StrumPattern, type Stroke } from '../lib/song';
import { pitchAbove } from '../lib/ownFit';
import { load, pushRecent, save, saveSongPrefs, songPrefs } from '../lib/storage';
import { outside, ownViews, useOwn, type Own } from '../lib/ownTabs';
import { DEFAULT_PREFS, type Prefs } from '../lib/pagePrefs';
import { useRefused } from '../lib/session';
import { SITE_NAME } from '../lib/sites';
import { audioUrl, downbeatPhase, indexAt, pulseAt, pulseInBars, strumSlot, type ChordTimes } from '../lib/track';
import { tuningSaid } from '../lib/tunings';
import { shapeNotes, voicingsFor, type Shape } from '../lib/voicings';
import { VisitMap } from '../lib/visit';
import ChordDiagram from './ChordDiagram';
import { Chevron, Group, Hint, RailToggle, Row, Seg, Stepper, Switch } from './Controls';
import { dockTop, pageKey, railKeys, scrollBehavior, useCompact, useDismiss, useLead, useMoreAhead, useRails, useSetupRail, useWholeRail, useWholeRows, type Rails } from './layout';
import Missing, { refusal } from './Missing';
import { People } from './People';
import { FileRows } from './playFile';
import { MIX_KEYS, Mixer, MixLink, MixPending, MixTag, useMixerKeys } from './Mixer';
import { clock, Player, Rate, Tempo, type Timeline } from './Player';
import { stopHeld, useFrames, useRecording, useSongSync, type EarView } from './recording';
import { anotherSheetHref, RecordingLine, StatusNote, SynthNote, useSongDrop, MyFileLink, YoursLink } from './SongState';
import { bestVersion, viewLabel } from '../lib/ugSearch';
import { kindInUrl } from '../lib/ugUrl';
import { tempoHint, type Related } from '../lib/related';
import { songViews, type ViewSet } from '../lib/songViews';
import { useRelated } from './useRelated';
import Sheet from './Sheet';
import SongHeader from './SongHeader';
import { SwipeRow, useFinger, useSwipe, useSwipeMode, type SwipeHandlers } from './swipe';

type Source = { kind: 'demo'; id: string } | { kind: 'ug'; url: string };

/** A/B: the whole sheet moving in a window ("flow"), or only the lines around the current one ("focus"). */
export type Layout = 'flow' | 'focus';

/** Loads a song. While the next one loads, the current one stays on screen (no flash). */
function useSong(source: Source) {
  const [song, setSong] = useState<Song | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [asked, setAsked] = useState(0);
  const k = source.kind === 'demo' ? source.id : source.url;
  const last = useRef(k);
  useEffect(() => {
    // Asking again for the same one: what's said stays until there's an answer.
    if (last.current !== k) setError(null);
    last.current = k;
    if (source.kind === 'demo') {
      const s = demoById(source.id);
      if (s) setSong(s);
      else setError('that song is not in the library');
      setLoading(false);
      return;
    }
    const ctl = new AbortController();
    setLoading(true);
    fetchTab(source.url, ctl.signal)
      .then((raw) => {
        setSong(songFromUG(raw));
        setError(null);
      })
      .catch((e) => !ctl.signal.aborted && setError(e.message))
      .finally(() => !ctl.signal.aborted && setLoading(false));
    return () => ctl.abort();
  }, [k, asked]); // eslint-disable-line react-hooks/exhaustive-deps
  // Coming from another view of the song, it plays on meanwhile; not if this one can't be opened.
  useEffect(() => void (error && stopHeld()), [error]);
  return { song, error, loading, retry: () => setAsked((n) => n + 1) };
}

/** What a sideways swipe on the chords page is for: the words, and the player under them. */
const SWIPED = '.sheet-window, .focus, .player';

/** The classes that lay a song screen out: which rails show, and how wide they are. */
export function screenClass(rails: Rails, setupOpen: boolean, chordRail: boolean) {
  return rails === 'none' ? '' : `wide rails-${rails} ${setupOpen ? '' : 'setup-folded'} ${chordRail ? '' : 'no-chord-rail'}`;
}

/** The shape of a song page before it has loaded, so nothing jumps when it arrives. */
export function ScreenSkeleton({ chordRail }: { chordRail: boolean }) {
  const rails = useRails();
  const [setupOpen] = useSetupRail(false);
  return (
    <div className={`screen song ${screenClass(rails, setupOpen, chordRail)}`} aria-busy="true">
      {rails !== 'none' && <aside className="rail rail-left" />}
      <div className="center">
        <div className="sk sk-title" />
        <div className="sk sk-sub" />
        <div className="sk sk-line" />
        <div className="sk sk-line short" />
        <div className="sk sk-line" />
      </div>
      {rails !== 'none' && chordRail && <aside className="rail rail-right" />}
    </div>
  );
}

export function LoadingBar({ on }: { on: boolean }) {
  return <div className={`loading-bar ${on ? 'on' : ''}`} aria-hidden="true" />;
}

export default function SongPage({ source }: { source: Source }) {
  const { song, error, loading, retry } = useSong(source);
  const href = source.kind === 'demo' ? hrefFor.demo(source.id) : hrefFor.ug(source.url);
  if (error && source.kind === 'ug')
    return <Missing key={source.url} source={source} href={href} label={viewLabel(kindInUrl(source.url))} opened={(r) => r === href} why={refusal('Ultimate Guitar', error)} asking={loading} retry={retry} />;
  if (error)
    return (
      <div className="page">
        <p className="note">couldn’t open this song: {error}</p>
        <a className="link" href="#/">
          ← home
        </a>
      </div>
    );
  if (!song) return <ScreenSkeleton chordRail />;
  return (
    <>
      <LoadingBar on={loading} />
      <SongView key={song.id} song={song} href={song.source.kind === 'ug' ? hrefFor.ug(song.source.url) : href} />
    </>
  );
}

/**
 * The song's set of views (src/lib/songViews.ts): a catalog song's checked views, UG's best of
 * each kind (the search's own picks, /api/related, so the search row shows the same; this page's
 * own versions only until that answers, or when it couldn't), and the Songsterr transcription.
 * This page's kind points here.
 */
function viewsFor(song: Song, href: string, entry: CatalogEntry | null, rel: Related | null, own: { label: string; href: string }[], label: string, out: (href: string) => string | null): ViewSet {
  const ug = new Map((rel?.views ?? []).map((v) => [v.label as string, v.url]));
  if (song.source.kind === 'ug' && !rel?.views.length) {
    const byKind = new Map<string, typeof song.source.versions>();
    for (const v of song.source.versions) byKind.set(viewLabel(v.type), [...(byKind.get(viewLabel(v.type)) ?? []), v]);
    for (const [label, list] of byKind) if (!ug.has(label)) ug.set(label, bestVersion(list).url);
  }
  return songViews({
    title: song.title,
    entry,
    ug: [...ug].map(([label, url]) => ({ label, url })),
    songsterr: rel?.songsterr ?? null,
    own,
    byEar: song.source.kind === 'ear',
    outside: out,
    current: { href, label },
  });
}

/** The chord each sheet was left at this visit (by song id): it opens there again. */
const leftAt = new VisitMap<number>('chord');

/** Facts on a line, a dot between them. */
const dotted = (facts: React.ReactNode[]) => facts.map((f, i) => <Fragment key={i}>{i > 0 && ' · '}{f}</Fragment>);

/** How many beats each chord lasts, and on which beat of its bar it comes. */
function lengthsOf({ changes, beats, bars = [] }: ChordTimes): { beats: number; beat: number }[] {
  const at = changes.map((t) => (t === null ? 0 : indexAt(beats, t + 0.05)));
  const first = bars.map((t) => indexAt(beats, t + 0.02));
  return at.map((b, i) => ({ beats: Math.max(1, (at[i + 1] ?? beats.length - 1) - b), beat: Math.max(0, b - (first.filter((x) => x <= b).pop() ?? b)) }));
}

const noop = () => {};

/** What to do beside a recording that nothing follows; shorter where a phone's player has little room for it. */
const HandDo = () => (
  <span className="hand-do">
    <span className="long">scroll along by hand</span>
    <span className="brief">by hand</span>
  </span>
);
const ARROW: Record<Stroke, string> = { D: '↓', U: '↑', d: '↓', u: '↑', '-': '·' };

export function useLayout(): [Layout, (l: Layout) => void] {
  const [layout, setLayout] = useState<Layout>(() => load<Layout>('layout', 'flow'));
  return [
    layout,
    (l) => {
      save('layout', l);
      setLayout(l);
    },
  ];
}

/**
 * A chord sheet or a text tab. `mine`: the visitor's own (its words go nowhere: nothing is asked of a server
 * by its name); `label`: what it stands for among the song's views, when that isn't its kind. `ear`: the chords
 * are by ear (src/lib/earSheet.ts makes the song of them), and follow the recording they were heard on.
 */
export function SongView({ song, href, mine, label, ear }: { song: Song; href: string; mine?: Own; label?: string; ear?: EarView & { song: string } }) {
  const [prefs, setPrefs] = useState<Prefs>(() => songPrefs(song.id, DEFAULT_PREFS));
  const set = useCallback(<K extends keyof Prefs>(k: K, v: Prefs[K]) => setPrefs((p) => ({ ...p, [k]: v })), []);
  useEffect(() => saveSongPrefs(song.id, prefs), [song.id, prefs]);
  const [layout, setLayout] = useLayout();

  const capo = prefs.capo ?? song.capo;
  // A sheet written in other shapes than the recording's key is shown moved to match it (the
  // pipeline's chords.displayTranspose); the reader's own transposing ([ ]) is on top of that.
  const [baseShift, setBaseShift] = useState(0);
  const shift = baseShift + prefs.transpose + (song.capo - capo);
  // The song's one tempo (/api/related: Songsterr's, a voted sheet's strumming…), the same on every
  // view; this page's own until it answers. Yours when you've set one.
  const rel = useRelated(song.source.kind === 'ug' ? song.artist : null, song.title);
  const songTempo = rel?.tempo ?? null;
  const songBpm = songTempo?.bpm ?? song.bpm;
  const bpmGuess = songTempo ? songTempo.guess : !!song.bpmGuess;
  const bpm = prefs.bpm ?? songBpm;
  const shapeKey = song.key ? transposeKey(song.key, shift) : null;
  const soundingKey = shapeKey ? transposeKey(shapeKey, capo) : null;
  const flats = prefersFlats(shapeKey);

  const display = useCallback(
    (c: string) => {
      const t = transposeChord(c, shift, flats);
      return prefs.simplify ? simplifyChord(t) : t;
    },
    [shift, flats, prefs.simplify],
  );

  const [variant, setVariant] = useState<Record<string, number>>({});
  const shapeFor = useCallback(
    (name: string): Shape | undefined => {
      const list = voicingsFor(name, song.tuning, 4);
      const fromSource = shift === 0 && !prefs.simplify ? song.shapes[name] : undefined;
      const all = fromSource ? [fromSource, ...list.filter((s) => s.frets.join() !== fromSource.frets.join())] : list;
      if (!all.length) return undefined;
      return all[(variant[name] ?? 0) % all.length];
    },
    [song, shift, prefs.simplify, variant],
  );

  const sequence = useMemo(() => chordSequence(song.sections), [song]);
  // What the page shows: the sheet without its header prose and notes (the sequence above is untouched).
  // (A program's has neither: all of it is shown.)
  const shownSheet = useMemo(
    () => (song.source.kind === 'ear' ? { shown: song.sections, original: new Map<Section, Section>() } : displaySections(song.sections, new Set(sequence.map((c) => c.id)))),
    [song, sequence],
  );
  /** The chords themselves, without the places where none is told (REST). */
  const chordsOnly = useMemo(() => sequence.filter((c) => c.chord !== REST), [sequence]);
  const shown = useMemo(() => [...new Set(chordsOnly.map((c) => display(c.chord)))], [chordsOnly, display]);
  const tabCount = useMemo(() => song.sections.reduce((n, s) => n + s.lines.filter((l) => l.kind === 'tab').length, 0), [song]);
  // A tab page is about the tab: chords mentioned in it are only labels.
  // A bass page is a tab too, even where it names chords.
  const isTabSong = tabCount > 0 && (sequence.length === 0 || viewLabel(song.type) === 'tab' || song.instrument === 'bass');

  /* A capo tip, only when it makes the song clearly easier (on a guitar: its easy shapes are a guitar's). */
  const tip = useMemo(() => {
    if (!sequence.length || isTabSong || song.instrument !== 'guitar') return null;
    // At sounding pitch: the sheet's capo, the move to the recording's key and the reader's own transposing.
    const opts = capoSuggestions(chordsOnly.map((c) => transposeChord(c.chord, baseShift + prefs.transpose + song.capo, false)));
    const now = opts.find((o) => o.capo === capo);
    const best = opts[0];
    if (!now || best.capo === capo || best.easy - now.easy < 0.25) return null;
    return best;
  }, [chordsOnly, baseShift, prefs.transpose, song.capo, song.instrument, capo, isTabSong]);

  const patterns: StrumPattern[] = useMemo(() => patternsFor(song), [song]);
  const patternIdx = Math.min(prefs.pattern, patterns.length - 1);
  const pattern = patterns[patternIdx];
  const beatsPerChord = prefs.beatsPerChord ?? song.beatsPerBar;

  /* ---------- the real recording, lined up with the chords ---------- */
  // Only the catalog's checked sheet follows the recording, with the alignment its build measured.
  // The visitor's own plays beside the recording of the song it was added to. A chord sheet that turns out to be
  // the one that was lined up follows it too (src/lib/ownFit.ts); anything else is read along by hand.
  const synced = useSongSync<ChordTimes>(
    ear ? { kind: 'ear', song: ear.song } : mine ? { kind: 'own', song: mine.song } : song.source.kind === 'ug' ? { kind: 'ug', url: song.source.url } : { kind: 'other' },
    mine?.view ?? 'chords',
    song.artist,
    song.title,
    undefined,
    mine ? mine.song !== null : !isTabSong && sequence.length > 0 && (song.source.kind === 'ug' || !!ear),
    mine && !isTabSong ? { id: mine.id, chords: sequence.map((c) => c.chord) } : undefined,
    ear,
  );
  const shownState = synced.shown;
  // Sound dropped anywhere on a catalog song's page becomes its recording (a request, as the form makes); a tab is added as one's own.
  const hit = ear?.hit;
  /** The visitor's own song: a file dropped here is another one, and nothing is sent anywhere. */
  const own = ear?.mine;
  const untimed = (hit ?? own)?.loose;
  const dragging = useSongDrop(mine ?? (own && { song: null }), own ? null : synced.entry, synced.addRecording, hit?.file?.give);
  const displayTranspose = synced.state.kind === 'checked' ? synced.state.play.displayTranspose ?? 0 : 0;
  useEffect(() => setBaseShift(displayTranspose), [displayTranspose]);
  // The visitor's own sheet, heard in the recording this much above what it says (−6…5): its capo was left out, or its tuning.
  const above = synced.state.kind === 'own' && synced.state.goes ? pitchAbove(synced.state.goes, song.capo) : 0;
  const [kept, refused] = [useOwn(), useRefused()];
  const views = useMemo(() => viewsFor(song, href, synced.entry, rel, ownViews(kept, synced.entry, refused), label ?? viewLabel(song.type), (h) => outside(kept, synced.entry, h, refused)), [song, href, synced.entry, rel, kept, refused, label]);
  // A catalog song keeps its name there, on every view (a film song's sheet names "Misc Soundtrack").
  const title = synced.entry?.title ?? song.title;
  const artist = synced.entry?.artist ?? song.artist;
  useEffect(
    () => pushRecent({ href, title, artist, type: viewLabel(song.type), key: song.key ? keyName(transposeKey(song.key, song.capo)) : undefined, ...(hit ? { hit: true as const } : {}) }),
    [href, song, title, artist, !hit], // eslint-disable-line react-hooks/exhaustive-deps
  );
  const [synthPlaying, setSynthPlaying] = useState(false);
  // The recording plays (the default when there is one); the page follows it only when it was lined up and checked.
  // One that arrives while the synth plays waits until that's paused: nothing is cut off by a request ending.
  const useRec = prefs.sound === 'recording' && synced.status === 'ready' && !!synced.track && !synthPlaying;
  // The recording's rows (the mixer) stay put while another version lines up with the same
  // recording, rather than flipping to the synth's rows and back.
  const recRows = useRec || (prefs.sound === 'recording' && synced.status !== 'none' && !!synced.track);
  // Not known yet whether there is a recording: the mixer's row is the likely one, keep its place.
  const recPending = prefs.sound === 'recording' && synced.state.kind === 'loading' && !synced.track;
  const sync = synced.sync;
  // The page's own synth guitar plays instead of the recording's (which is silenced in the speakers only: the mix stays as it is).
  const synthGuitar = useRec && !!sync && !!prefs.synthGuitar && !isTabSong;
  const viewHrefs = useRef<string[]>([]);
  viewHrefs.current = [href, ...views.main, ...views.more].map((v) => (typeof v === 'string' ? v : v.href)).concat(song.source.kind === 'ug' ? song.source.versions.map((v) => hrefFor.ug(v.url)) : []);
  const rec = useRecording(useRec && synced.track ? audioUrl(synced.track.id) : null, recRows && synced.track ? synced.track.id : null, {
    muted: synthGuitar ? 'guitar' : null,
    stays: (hash) => viewHrefs.current.some((v) => samePage(v, hash)),
    looking: prefs.sound === 'recording' && synced.state.kind === 'loading',
  });
  /** The recording plays but nothing follows it (not lined up): the sheet is read by hand. */
  const free = useRec && !sync;
  /** A text tab with a recording beside it: Play plays the recording, and each tab has its own play. */
  const tabFree = isTabSong && free;
  const phase = useMemo(() => (sync ? downbeatPhase(sync.beats, sync.changes, song.beatsPerBar) : 0), [sync, song.beatsPerBar]);

  /* ---------- what is playing now (from the recording or the synth) ---------- */
  const [playIdx, setPlayIdx] = useState<number | null>(null);
  const [startIdx, setStartIdx] = useState(() => leftAt.get(song.id) ?? 0);
  // A moment of the recording cued by time (the timeline, a lyric, a swipe in seconds, a pause; a fresh
  // page is at 0:00, intro and all): Play starts there, even where no chord is sounding. A chord jump clears it.
  const [timeCue, setTimeCue] = useState<number | null>(() => (leftAt.has(song.id) ? null : 0));
  const playIdxRef = useRef(playIdx);
  playIdxRef.current = playIdx;
  // The same song written down otherwise while it is open (chords by ear, once their words come): the place stays the moment it was.
  const times = (ear?.play.sync as ChordTimes | undefined)?.changes;
  const [written, setWritten] = useState({ sequence, times });
  if (written.sequence !== sequence) {
    setWritten({ sequence, times });
    if (written.times && times) {
      const cue = cueAgain({ idx: startIdx, time: timeCue }, written.times, times);
      setStartIdx(cue.idx);
      setTimeCue(cue.time);
      if (playIdx !== null) setPlayIdx(cueAgain({ idx: playIdx, time: null }, written.times, times).idx);
    }
  }
  const [slot, setSlot] = useState<number | null>(null);
  const [beat, setBeat] = useState<number | null>(null);
  const [counting, setCounting] = useState(false);
  const engine = useRef<PlayAlong | null>(null);
  const seqNotes = useRef<{ notes: number[]; beats?: number; beat?: number }[]>([]);
  /** Whether there is a recording is still being looked up: Play waits for the answer (a request can take minutes, and the synth plays meanwhile). */
  const recordLoading = prefs.sound === 'recording' && !useRec && !synthPlaying && synced.state.kind === 'loading';
  const [pendingPlay, setPendingPlay] = useState(false);
  const pendingPlayRef = useRef(false);
  const armPendingPlay = useCallback((on: boolean) => {
    pendingPlayRef.current = on;
    setPendingPlay(on);
  }, []);
  // (While it's looked up, the song may be playing on from the view before this one.)
  const playing = useRec ? rec.playing : recordLoading ? pendingPlay || rec.playing : synthPlaying;
  // What the sheet's cursor treats as playing: the recording moves it only when it follows.
  const following = free ? false : playing;

  // (Without a recording an old hit is played by the page's guitar alone: then each chord lasts as long as in the song, unless told otherwise.)
  const lasting = useMemo(() => (hit && prefs.beatsPerChord === null ? lengthsOf(ear!.play.sync as ChordTimes) : []), [ear?.play.sync, !hit, prefs.beatsPerChord]); // eslint-disable-line react-hooks/exhaustive-deps
  seqNotes.current = useMemo(
    () =>
      sequence.map((c, i) => {
        const s = shapeFor(display(c.chord));
        return { notes: s ? shapeNotes(s, song.tuning).map((m) => m + capo + above) : [], ...lasting[i] };
      }),
    [sequence, shapeFor, display, song.tuning, capo, above, lasting],
  );

  const opts = {
    bpm,
    beatsPerBar: song.beatsPerBar,
    beatsPerChord,
    strokes: pattern?.strokes ?? ['D', '-', 'D', '-', 'D', '-', 'D', '-'],
    division: pattern?.division ?? 8,
    strum: prefs.strum,
    drums: prefs.drums,
    click: prefs.click,
    countIn: prefs.countIn,
    loop: prefs.loop,
  };
  if (engine.current) Object.assign(engine.current.opts, opts);

  // A drag or swipe over the playing synth moves only the cue; the synth starts again once, when it settles.
  const startSynthRef = useRef<(from: number, countIn?: boolean) => void>(() => {});
  const countInRef = useRef(prefs.countIn);
  countInRef.current = prefs.countIn;
  const scrub = useMemo(() => new Scrub<number>((i) => startSynthRef.current(i, false)), []);

  const stopSynth = useCallback(() => {
    scrub.cancel();
    if (engine.current?.playing) {
      hushStrings();
      // Paused, the cue is the chord it was on.
      if (playIdxRef.current !== null) setStartIdx(playIdxRef.current);
      setTimeCue(null);
    }
    engine.current?.stop();
    setSynthPlaying(false);
    setSlot(null);
    setBeat(null);
    setCounting(false);
    leaveFloor(stopSynthRef.current);
  }, []);
  const stopSynthRef = useRef(stopSynth);

  const startSynth = useCallback(
    (from: number, countIn = true) => {
      audio();
      scrub.cancel();
      engine.current?.stop();
      takeFloor(stopSynthRef.current, true);
      const e = new PlayAlong(() => seqNotes.current, { ...opts }, {
        onChord: (i) => {
          setCounting(i < 0);
          if (i >= 0) setPlayIdx(i);
        },
        onSlot: (s, b) => {
          setSlot(s);
          setBeat(b);
        },
        onEnd: () => {
          stopSynth();
          setPlayIdx(null);
          // Over: Play starts the song again, as it does the recording.
          setStartIdx(0);
        },
      });
      engine.current = e;
      // A count-in only when it's switched on (and the start asks for one: never after a scrub).
      const counted = countIn && countInRef.current;
      // Without one, the chord it starts on is the chord now (no "–" before the first beat lands).
      if (!counted) setPlayIdx(from);
      e.start(from, counted);
      setSynthPlaying(true);
    },
    // opts is rebuilt every render; the engine reads live opts via Object.assign above.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [stopSynth, song],
  );
  startSynthRef.current = startSynth;
  // (The synth plays on from there too, through the chords as they are written now.)
  const plays = useRef(sequence);
  useEffect(() => {
    if (plays.current === sequence) return;
    plays.current = sequence;
    last.current = '';
    if (ear && engine.current?.playing) startSynthRef.current(playIdxRef.current ?? startIdxRef.current, counting);
  }, [sequence]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(
    () => () => {
      scrub.cancel();
      engine.current?.stop();
      leaveFloor(stopSynthRef.current);
    },
    [scrub],
  );
  // "play: synth" chosen: the recording stops, and the chord it was on is the cue.
  const recWas = useRef(useRec);
  useEffect(() => {
    if (recWas.current && !useRec) {
      rec.pause();
      if (playIdxRef.current !== null) {
        setStartIdx(playIdxRef.current);
        setTimeCue(null);
      }
    }
    recWas.current = useRec;
  }, [useRec]); // eslint-disable-line react-hooks/exhaustive-deps
  // Paused by something else than this page's button (a call, the lock screen, headphones pulled out) the
  // cue is right there too; at the end of the recording, Play starts over.
  const wasPlaying = useRef(false);
  useEffect(() => {
    const stopped = wasPlaying.current && !rec.playing;
    wasPlaying.current = rec.playing;
    if (!stopped || !useRec || !sync || timeCueRef.current !== null) return;
    const t = rec.now();
    const over = rec.duration > 0 && t >= rec.duration - END_SLACK;
    if (over) setStartIdx(0);
    else if (playIdxRef.current !== null) setStartIdx(playIdxRef.current);
    setTimeCue(over ? 0 : t);
  }, [rec.playing]); // eslint-disable-line react-hooks/exhaustive-deps
  const setSound = (k: Prefs['sound']) => {
    if (k === 'recording') stopSynth();
    set('sound', k);
  };

  // The sheet opens where the song was left this visit (or where another view of it is now). After
  // that a chord that was cued without the recording (the synth's, or while it loaded) takes it there.
  const opened = useRef(false);
  const timeCueRef = useRef(timeCue);
  timeCueRef.current = timeCue;
  useEffect(() => {
    if (!useRec || !sync || !rec.ready) return;
    const at = rec.place();
    if (at !== null && !opened.current) {
      const i = indexAt(sync.changes, at);
      setStartIdx(Math.max(0, i));
      setPlayIdx(i >= 0 ? i : null);
      setTimeCue(rec.playing ? null : at);
    } else if (!rec.playing && timeCueRef.current === null) {
      const t = changeAt(startIdxRef.current);
      if (t !== null) rec.seek(t + 0.005);
      setJumps((n) => n + 1);
    }
    opened.current = true;
  }, [useRec, sync, rec.ready]); // eslint-disable-line react-hooks/exhaustive-deps
  const startIdxRef = useRef(startIdx);
  startIdxRef.current = startIdx;
  const left = following ? (playIdx ?? startIdx) : startIdx;
  useEffect(() => void (left > 0 ? leftAt.set(song.id, left) : leftAt.delete(song.id)), [song.id, left]);

  // Synth guitar over backing: strums the exact chords on screen locked to rec.now(), so you hear the
  // sheet's chords in pitch with the real band (once the recording's own guitar can be silenced).
  const cents = ear?.heard?.cents ?? 0;
  const synthGuitarOn = synthGuitar && rec.stems.active && !rec.stems.loading;

  // Follow the recording: chord, beat and strum slot, re-rendering only when one changes.
  const last = useRef('');
  /** The line being sung, where the sheet knows it. */
  const [sung, setSung] = useState<Line | null>(null);
  const lastStrummed = useRef<{ idx: number; slot: number; beat: number }>({ idx: -1, slot: -1, beat: -1 });
  useEffect(() => {
    if (!rec.playing || !synthGuitarOn) lastStrummed.current = { idx: -1, slot: -1, beat: -1 };
  }, [rec.playing, synthGuitarOn]);

  const followRecording = useCallback(() => {
    if (!sync) return;
    const t = rec.now();
    const idx = indexAt(sync.changes, t);
    const p = sync.bars ? pulseInBars(sync.beats, sync.bars, song.beatsPerBar, t) : pulseAt(sync.beats, phase, song.beatsPerBar, t);
    const sl = pattern ? strumSlot(p, pattern.division, pattern.strokes.length) : -1;
    setSung(sungAt(song.sections, t));
    const key = `${idx}|${p.beat}|${sl}`;
    if (key !== last.current) {
      last.current = key;
      setPlayIdx(idx >= 0 ? idx : null);
      // An unchecked beat grid: no beat or strum markers rather than wrong ones.
      setBeat(p.beat >= 0 && shownState.beats ? p.beat : null);
      setSlot(sl >= 0 && shownState.beats ? sl : null);

      if (synthGuitarOn && idx >= 0) {
        // (At the recording's own pitch, where that isn't a guitar's in normal tuning.)
        const notes = seqNotes.current[idx]?.notes.map((m) => m + cents / 100);
        const prev = lastStrummed.current;
        if (notes?.length) {
          if (pattern && shownState.beats && sl >= 0 && (sl !== prev.slot || p.beat !== prev.beat || idx !== prev.idx)) {
            const st = pattern.strokes[sl];
            if (st && st !== '-') strum(notes, audio().currentTime + 0.01, st);
            lastStrummed.current = { idx, slot: sl, beat: p.beat };
          } else if (idx !== prev.idx) {
            strum(notes, audio().currentTime + 0.01, 'D');
            lastStrummed.current = { idx, slot: sl, beat: p.beat };
          }
        }
      }
    }
  }, [sync, rec, phase, song.sections, song.beatsPerBar, pattern, shownState.beats, synthGuitarOn, cents]);
  useFrames(useRec && rec.playing, followRecording);

  const [playingTab, setPlayingTab] = useState<number | null>(null);
  /** Counts the places somebody went to (not what playing brings): the sheet comes along at once. */
  const [jumps, setJumps] = useState(0);
  // Stable callbacks so the (memoised) sheet only re-renders when the chord changes.
  // (A tab that starts stops whatever else sounds, and the other way round: lib/floor.ts.)
  const onTabPlay = setPlayingTab;
  const onTabEnd = useCallback((i: number) => setPlayingTab(isTabSong && i + 1 < tabCount ? i + 1 : null), [isTabSong, tabCount]);

  const changeAt = (i: number) => {
    const c = sync?.changes;
    if (!c) return null;
    for (let j = i; j < c.length; j++) if (c[j] !== null) return c[j];
    return null;
  };

  const togglePlay = useCallback(() => {
    stepAt.current = null;
    // Whatever sounds, this stops it: a tab inside the sheet, the synth, the recording.
    if (playingTab !== null) return setPlayingTab(null);
    if (isTabSong && !useRec && !recordLoading) return setPlayingTab(0);
    if (synthPlaying) return stopSynth();
    if (recordLoading) {
      if (rec.playing) return rec.pause();
      // Both ways to play are made ready inside this press (an iPhone asks for one).
      if (!pendingPlayRef.current) {
        audio();
        rec.arm();
      }
      armPendingPlay(!pendingPlayRef.current);
      return;
    }
    if (free) {
      // The record on its own: play / pause where it is; the sheet's cursor stays where you put it.
      if (rec.playing) rec.pause();
      else rec.play();
      return;
    }
    if (useRec) {
      if (rec.playing) {
        rec.pause();
        // Paused, the cue is right here: Play goes on from this moment (the intro too).
        if (playIdx !== null) setStartIdx(playIdx);
        setTimeCue(rec.now());
      } else {
        // A cued moment: from it. A cued chord: a beat before it, so you hear it coming.
        const from = chordPlayFrom({ idx: startIdx, time: timeCue }, changeAt(startIdx), rec.now(), playIdx ?? -1, sync ? 60 / sync.tempo : 0.5);
        if (from !== null) {
          rec.seek(from);
          // (At once, not with the first frame: at the end, Play is back at the start.)
          followRecording();
        }
        setTimeCue(null);
        rec.play();
      }
      return;
    }
    startSynth(playIdx ?? startIdx);
  }, [isTabSong, playingTab, recordLoading, armPendingPlay, useRec, free, rec, playIdx, startIdx, timeCue, synthPlaying, stopSynth, startSynth, sync, followRecording]); // eslint-disable-line react-hooks/exhaustive-deps

  // Play was pressed while the recording was looked up: it starts now that it's here, or the synth when there is none.
  useEffect(() => {
    if (!pendingPlayRef.current || recordLoading || (useRec && !rec.ready)) return;
    armPendingPlay(false);
    if (!playing) togglePlay();
  }, [useRec, recordLoading, rec.ready, togglePlay, armPendingPlay]); // eslint-disable-line react-hooks/exhaustive-deps

  const playChord = useCallback(
    (name: string) => {
      const s = shapeFor(name);
      if (s) strum(shapeNotes(s, song.tuning).map((m) => m + capo), audio().currentTime + 0.02, 'D', 0.34);
    },
    [shapeFor, song.tuning, capo],
  );

  /**
   * Go to a chord. `scrubbing`: part of a drag ('drag', settled by the timeline's release) or a
   * swipe ('swipe', settled 150 ms after its last step); a playing synth only moves its cue then.
   */
  const jumpTo = useCallback(
    (idx: number, scrubbing?: 'drag' | 'swipe') => {
      idx = Math.max(0, Math.min(sequence.length - 1, idx));
      if (!scrubbing) stepAt.current = null;
      setTimeCue(null);
      setJumps((n) => n + 1);
      if (useRec && !free) {
        const at = changeAt(idx);
        setStartIdx(idx);
        if (at !== null) {
          // Playing: a touch early, so the chord's attack is heard. Paused: on the chord itself,
          // so the chord cued is the one clicked (a hair early would cue the one before it).
          rec.seek(rec.playing ? Math.max(0, at - 0.05) : at + 0.005, !!scrubbing);
          setPlayIdx(idx);
          followRecording();
        }
        return;
      }
      if (synthPlaying && !recordLoading) {
        if (!scrubbing) return startSynth(idx);
        // Silent while it's dragged, like a tape; the cue (and the sheet) follow the gesture.
        engine.current?.stop();
        setCounting(false);
        setSlot(null);
        setBeat(null);
        setPlayIdx(idx);
        scrub.move(idx, scrubbing === 'swipe');
        return;
      }
      setStartIdx(idx);
      setPlayIdx(null);
    },
    [sequence.length, useRec, free, rec, synthPlaying, recordLoading, startSynth, followRecording, scrub], // eslint-disable-line react-hooks/exhaustive-deps
  );

  /** The chord that sounds or is cued, for what a click means. */
  const activeAt = useRef(-1);
  const onChordClick = useCallback(
    (c: ChordAt, name: string) => {
      jumpTo(Math.max(0, roundOf(sequence, c.id, activeAt.current)));
      if (!playing) playChord(name);
    },
    [sequence, jumpTo, playing, playChord],
  );

  /* ---------- the words and headings go there too ---------- */
  const spots = useMemo(() => sheetSpots(song.sections), [song.sections]);
  const seqIndexOf = useCallback((id: number) => sequence.findIndex((c) => c.id === id), [sequence]);
  /** A moment of the recording, while playing or paused (then play starts there). */
  const goTime = useCallback(
    (t: number, scrubbing = false) => {
      stepAt.current = null;
      const clamped = Math.max(0, t);
      if (free) return rec.seek(clamped, scrubbing);
      if (!sync) return;
      setJumps((n) => n + 1);
      rec.seek(clamped, scrubbing);
      followRecording();
      const i = indexAt(sync.changes, clamped);
      if (i >= 0) setStartIdx(i);
      if (!rec.playing) setTimeCue(clamped);
    },
    [sync, free, rec, followRecording],
  );
  const onLyric = useCallback(
    (gov: number | null, line: Line) => {
      const spot: Spot | undefined = spots.get(line);
      if (line.kind === 'lyric' && line.t !== undefined && useRec) return goTime(line.t);
      // A line without chords: between the chords around it, when the recording places them.
      if (line.kind === 'lyric' && spot && useRec && sync) {
        const timeOf = (id: number) => {
          const i = id === spot.prev ? lastOf(sequence, id) : seqIndexOf(id);
          return i < 0 ? null : (sync.changes[i] ?? null);
        };
        const t = spotTime(spot, timeOf);
        if (t !== null) return goTime(t);
      }
      const id = gov ?? spot?.prev ?? spot?.next ?? null;
      if (id !== null) jumpTo(Math.max(0, id === spot?.prev ? lastOf(sequence, id) : seqIndexOf(id)));
    },
    [spots, useRec, sync, sequence, seqIndexOf, goTime, jumpTo],
  );
  const onSection = useCallback(
    (sec: Section) => {
      const id = sectionStart(song.sections, song.sections.indexOf(shownSheet.original.get(sec) ?? sec));
      if (id !== null) jumpTo(Math.max(0, seqIndexOf(id)));
    },
    [song.sections, shownSheet, seqIndexOf, jumpTo],
  );

  // For checking where clicks land from the console while developing: chord ids in playing order and their times.
  if (import.meta.env.DEV) Object.assign(window, { __seq: { ids: sequence.map((c) => c.id), changes: sync?.changes ?? null } });

  // Before the first chord (the intro), playing or paused, the chord to come is the one marked, not lit: it's what to get ready for.
  const intro = useRec && !!sync && playIdx === null && (playing || timeCue !== null);
  const activeSeq = free ? sequence[startIdx] : playIdx !== null && (playing || useRec) ? sequence[playIdx] : intro ? sequence[Math.max(0, sync!.changes.findIndex((t) => t !== null))] : !playing || pendingPlay ? sequence[startIdx] : undefined;
  const activeIdx = activeSeq ? sequence.indexOf(activeSeq) : -1;
  activeAt.current = activeIdx;
  const activeId = activeSeq?.id ?? null;
  const told = (i: number) => (sequence[i] && sequence[i].chord !== REST ? display(sequence[i].chord) : null);
  const current = activeSeq ? told(activeIdx) : null;
  const struck = activeIdx >= 0 ? told(activeIdx + 1) : null;
  // Before the first chord (the lead-in, an intro) or where none sounds: the chord to have ready, and the
  // one after it, so the hand has them and nothing jumps when it comes.
  const names = useMemo(() => sequence.map((c) => (c.chord === REST ? null : display(c.chord))), [sequence, display]);
  const { ready, soon } = handChords(names, activeSeq ? activeIdx : useRec && sync ? sync.changes.findIndex((c) => c !== null && c > rec.now()) : startIdx);
  // (By ear every bar says its chord again, held or not: what comes next is the next other one.)
  const next = ear ? soon : struck;

  /* ---------- keyboard ---------- */
  const mixing = useRec && rec.stems.active;
  useMixerKeys(rec.stems, mixing);
  useEffect(() => {
    const on = (e: KeyboardEvent) => {
      if (!pageKey(e)) return;
      if (e.code === 'Space') {
        e.preventDefault();
        // (Held down, it's still one press.)
        if (!e.repeat) togglePlay();
      } else if (e.key === ']') set('transpose', prefs.transpose + 1);
      else if (e.key === '[') set('transpose', prefs.transpose - 1);
      else if ((e.key === 'ArrowRight' || e.key === 'ArrowLeft') && !isTabSong) {
        e.preventDefault();
        jumpTo(activeIdx + (e.key === 'ArrowRight' ? 1 : -1));
        // With the keyboard on a chord of the sheet, it goes along to the new one (the sheet's one Tab stop).
        if ((e.target as Element | null)?.closest?.('.sheet .ch')) setTimeout(() => centre.current?.querySelector<HTMLElement>('.sheet .ch[tabindex="0"]')?.focus({ preventScroll: true }));
      } else if (e.key === 'Escape') {
        stopSynth();
        setPlayingTab(null);
        armPendingPlay(false);
        rec.pause();
        rec.seek(0);
        setPlayIdx(null);
        setStartIdx(0);
        setTimeCue(0);
        setJumps((n) => n + 1);
        // Forget the chord last shown, so a seek back to that same chord shows it again.
        last.current = '';
      }
    };
    addEventListener('keydown', on);
    return () => removeEventListener('keydown', on);
  }, [togglePlay, prefs.transpose, set, stopSynth, armPendingPlay, rec, jumpTo, activeIdx, isTabSong]);

  /* ---------- swipe sideways over the song or the player ---------- */
  const [swipe, setSwipe] = useSwipeMode();
  const centre = useRef<HTMLDivElement>(null);
  // Where the last swipe step went, so quick steps build on each other before the page catches up.
  const stepAt = useRef<{ idx: number; at: number } | null>(null);
  const synthSecs = useRef(0);
  const swipes: SwipeHandlers = {
    step: (n) => {
      const s = stepAt.current;
      const from = s && performance.now() - s.at < 400 ? s.idx : scrub.target ?? (activeIdx >= 0 ? activeIdx : startIdx);
      const idx = Math.max(0, Math.min(sequence.length - 1, from + n));
      stepAt.current = { idx, at: performance.now() };
      if (idx !== from) jumpTo(idx, 'swipe');
    },
    seconds: (sec) => {
      if (useRec && sync) {
        const d = rec.duration || Infinity;
        return goTime(Math.min(d - 0.05, Math.max(0, rec.now() + sec)), true);
      }
      if (free) {
        const d = rec.duration || Infinity;
        return rec.seek(Math.min(d - 0.05, Math.max(0, rec.now() + sec)), true);
      }
      // The synth has no clock of seconds: its chords last beatsPerChord beats at the tempo.
      synthSecs.current += sec / ((beatsPerChord * 60) / bpm);
      const n = Math.trunc(synthSecs.current);
      if (!n) return;
      synthSecs.current -= n;
      const from = scrub.target ?? stepAt.current?.idx ?? (activeIdx >= 0 ? activeIdx : startIdx);
      const idx = Math.max(0, Math.min(sequence.length - 1, from + n));
      stepAt.current = { idx, at: performance.now() };
      jumpTo(idx, 'swipe');
    },
    settle: () => {
      if (useRec || free) rec.commitSeek();
    },
    // Through the seconds, the recording is silent while a finger has it; chord by chord, each one is heard.
    grab: () => swipe === 'seconds' && useRec && rec.grab(),
    // In focus nothing scrolls: up and down read on.
    line: layout === 'focus' && !following ? (dir) => lineStep.current(dir) : undefined,
  };
  useSwipe(centre, isTabSong ? 'off' : swipe, SWIPED, swipes);
  useFinger(centre, isTabSong ? 'off' : swipe, SWIPED, swipes);

  /* ---------- focus layout, not following: a vertical wheel or two-finger scroll reads on, a line at a time ---------- */
  const lineStarts = useMemo(() => {
    const at = new Map(sequence.map((c, i) => [c.id, i]));
    const out: number[] = [];
    for (const sec of song.sections)
      for (const l of sec.lines) if ((l.kind === 'pair' || l.kind === 'chords') && l.chords.length) out.push(at.get(l.chords[0].id) ?? -1);
    return out.filter((i) => i >= 0).sort((a, b) => a - b);
  }, [song.sections, sequence]);
  const lineStep = useRef<(dir: number) => void>(() => {});
  lineStep.current = (dir: number) => {
    const from = activeIdx >= 0 ? activeIdx : startIdx;
    const k = lineStarts.filter((i) => i <= from).length - 1;
    const to = lineStarts[Math.max(0, Math.min(lineStarts.length - 1, k + dir))];
    if (to !== undefined && to !== from) jumpTo(to);
  };
  useEffect(() => {
    const el = centre.current;
    if (!el || layout !== 'focus' || following || isTabSong) return;
    let acc = 0;
    let last = 0;
    const on = (e: WheelEvent) => {
      if (!(e.target as Element | null)?.closest?.('.focus')) return;
      const dy = e.deltaMode === 1 ? e.deltaY * 16 : e.deltaY;
      if (Math.abs(dy) <= Math.abs(e.deltaX)) return;
      acc += dy;
      const now = performance.now();
      if (Math.abs(acc) < 60 || now - last < 140) return;
      last = now;
      lineStep.current(Math.sign(acc));
      acc = 0;
    };
    el.addEventListener('wheel', on, { passive: true });
    return () => el.removeEventListener('wheel', on);
  }, [layout, following, isTabSong]);

  const [more, setMore] = useState(false);
  // A phone (layout.ts Compact): the words and the player are the page, the rest gives way.
  const compact = useCompact();
  const roomy = useRails();
  const rails = compact ? 'none' : roomy;
  // A UG "tab" page has no setup or chord rail: it keeps the one column.
  const wide = rails !== 'none' && !isTabSong;
  const [setupOpen, toggleSetup] = useSetupRail(wide);
  const active = playing || playingTab !== null;
  // The chord marks light as "now" only when the sound is following the sheet.
  const lit = (following && !intro) || playingTab !== null;
  // A phone's header steps aside once the playing song has moved up as far as the header is tall (on its
  // side, always): one line is left, with the title, which opens the rest, and "adjust". It comes back on
  // pause. Nothing folds or unfolds under an open "adjust" panel.
  const [peek, setPeek] = useState(false);
  const [moved, setMoved] = useState(false);
  useEffect(() => setPeek(false), [active, compact]);
  const foldNow = compact === 'side' || (compact === 'upright' && active && moved && layout === 'flow');
  const fold = useRef(false);
  if (!more) fold.current = foldNow && !peek;
  const folded = !!compact && fold.current;
  const screen = useRef<HTMLDivElement>(null);
  useLead(screen, folded && compact === 'upright', '.sheet-window');
  const [strumOpen, setStrumOpen] = useState(() => load<boolean>('strumRow', false));
  // The chord now, and the one after it, stay in sight in the row of shapes.
  const shapesRow = useRef<HTMLDivElement>(null);
  useMoreAhead(shapesRow, `${compact}|${following}|${free}`);
  useEffect(() => {
    const row = shapesRow.current;
    const on = row?.querySelector('.shape.on, .shape.cued') as HTMLElement | null;
    if (!row || !on) return;
    const soon = row.querySelector('.shape.next') as HTMLElement | null;
    const [at, size] = compact === 'side' ? (['offsetTop', 'offsetHeight'] as const) : (['offsetLeft', 'offsetWidth'] as const);
    const from = compact === 'side' ? row.scrollTop : row.scrollLeft;
    const seen = (el: HTMLElement) => el[at] >= from && el[at] + el[size] <= from + row[size];
    if (seen(on) && (!soon || seen(soon))) return;
    const to = (soon && Math.abs(soon[at] - on[at]) + on[size] < row[size] ? Math.min(on[at], soon[at]) : on[at]) - 8;
    row.scrollTo({ [compact === 'side' ? 'top' : 'left']: to, behavior: scrollBehavior() });
  }, [ready, soon, following, compact]);
  const sameKind = useMemo(() => (song.source.kind === 'ug' ? song.source.versions.filter((v) => viewLabel(v.type) === viewLabel(song.type)) : []), [song]);
  const versions = (
    <select className="select" value={song.id} onChange={(e) => (location.hash = hrefFor.ug(e.target.value))} aria-label="Version">
      {sameKind.map((v, i) => (
        <option key={v.url} value={v.url}>
          {i + 1} · ★ {v.rating.toFixed(1)}
        </option>
      ))}
    </select>
  );
  // A sheet that doesn't line up: another one may. The song's other versions, or a request with one of yours.
  const anotherVersion =
    sameKind.length > 1 ? (
      <span className="hand-do go">
        <span aria-hidden="true">another version?</span>
        {versions}
      </span>
    ) : (
      <a className="hand-do go" href={anotherSheetHref(artist, title)}>
        another version?
      </a>
    );
  const keyLabel = soundingKey ? keyName(soundingKey) : prefs.transpose ? (prefs.transpose > 0 ? `+${prefs.transpose}` : String(prefs.transpose)) : 'original';
  // With the setup folded away, its key and capo are said here instead (as the one column says them).
  const railFolded = wide && !setupOpen;
  const difficulty = song.difficulty && song.difficulty.toLowerCase();
  const recordLinks = song.source.kind === 'ug' && viewLabel(song.type) === 'chords' ? { chordsUrl: song.source.url } : {};
  // One column: the setup, which says that it's the synth and offers the real recording, is folded away. Its words are here then.
  const synthNote = !wide && !isTabSong && !useRec && synced.state.kind !== 'loading' && wantsRecording(shownState, prefs.sound) && (
    <SynthNote brief={!!compact} key="synth" shown={shownState} artist={artist} title={title} links={recordLinks} onLineUp={synced.lineUp} />
  );
  const easier = tip && (
    <button key="easier" className="text-btn easier" onClick={() => set('capo', tip.capo)} aria-label={`Use capo ${tip.capo}: ${tip.shapes.join(' ')}`}>
      easier with {synthNote ? 'capo ' : ''}{tip.capo}
    </button>
  );
  const tempoFact = useRec && sync ? (
    `${Math.round(sync.tempo)} bpm`
  ) : (
    <Hint key="tempo" text={tempoHint(songTempo)} side="bottom">
      <span className={bpmGuess ? 'tempo-guess' : undefined}>{`${bpmGuess ? '~' : ''}${songBpm} bpm`}</span>
    </Hint>
  );
  const lyricFact =
    synced.lyricSync?.status === 'cover-aligned' ? (
      <Hint key="lsync" text={synced.lyricSync.note} side="bottom">
        <span>cover reconciled</span>
      </Hint>
    ) : (
      synced.lyricSync && (synced.lyricSync.status === 'instrumental' || synced.lyricSync.status === 'mismatched') && (
        <Hint key="lsync" text={synced.lyricSync.note} side="bottom">
          <span>{synced.lyricSync.status === 'instrumental' ? 'instrumental recording' : 'vocals differ'}</span>
        </Hint>
      )
    );
  const metaFact = useRec && sync && shownState.meta;
  const shiftFact = above > 0 ? `capo ${song.capo + above} matches the recording` : above < 0 ? `the recording is ${-above} lower` : baseShift !== 0 && `shifted ${baseShift > 0 ? '+' : ''}${baseShift} to match the recording`;
  const meterFact = song.metre ? song.metre !== '4/4' && song.metre : song.beatsPerBar !== 4 && `${song.beatsPerBar}/4`;
  const strings = song.tuningName.trim().replace(/\s+/g, ' ');
  // (A phone's line has room for the capo beside it only when it is short, and without the capo the shapes are wrong.)
  const unchecked = !!compact && ear?.heard?.unproved;
  const earFact = hit ? (
    <People key="ear" from={hit.from} sung={hit.sung} brief={!!compact} />
  ) : ear && (
    <Hint key="ear" text={`${own ? 'Worked out from your file by programs, here in your browser, where it stays' : 'Worked out from the recording by programs'}, not from anyone’s sheet.${own && !ear.heard?.fifths ? ' A power chord (C5: a root and its fifth) may stand here as major or minor.' : ''} A fainter chord is less sure. A dash is where none could be told, or none sounds.${ear.heard?.fifths ? ` ${FIFTHS.why}` : ''}${unchecked ? ` ${UNPROVED.why}` : ''}`} side="bottom">
      {/* (A Tab stop: what the hint says is said nowhere else.) */}
      <span className="by-ear" tabIndex={0}>
        {unchecked ? `by ear, ${UNPROVED.brief}` : ear.heard?.unsure ? (compact ? 'by ear, unsure' : own ? 'chords by ear, many may be wrong' : 'chords by ear, hard to hear in this song, so many may be wrong') : compact ? (ear.heard?.fifths ? FIFTHS.brief : 'by ear, may be wrong') : 'chords by ear, may be wrong in places'}
      </span>
    </Hint>
  );
  const fileFact = own && (
    <Hint key="file" text={`Nothing of your file was sent anywhere. ${own.passing ? 'This browser wouldn’t keep it, so it and these chords are gone when you close or reload the page.' : 'It is in this browser, with these chords, until you remove the song or clear this site’s data.'}`} side="bottom">
      <span className="by-ear" tabIndex={0}>
        {own.passing ? 'your file is here until you close the page' : 'your file stays in this browser'}
      </span>
    </Hint>
  );
  const retune = cents !== 0 && tuningTo(cents);
  const tuneFact = retune && (
    <Hint key="tune-to" text={retune.why} side="bottom">
      <span className="by-ear" tabIndex={0}>
        {/* (Short where more has to stand beside it; a phone has a line for it alone.) */}
        {own && !compact ? retune.brief : retune.said}
      </span>
    </Hint>
  );
  const fifthsFact = ear?.heard?.fifths && (
    <Hint key="fifths" text={FIFTHS.why} side="bottom">
      <span className="by-ear" tabIndex={0}>
        {FIFTHS.said}
      </span>
    </Hint>
  );
  const bareFact = ear?.heard?.noGuitar && (
    <Hint key="bare" text="The recording has little or no guitar to hear. These are chords a guitar can play to it, from its bass, keys and voices." side="bottom">
      <span className="by-ear" tabIndex={0}>
        almost no guitar on the recording
      </span>
    </Hint>
  );
  const roomFact = ear?.heard?.take && (
    <Hint key="room" text="A visitor played the song to a microphone, and the chords were heard in that. Echo and noise make more of them wrong than a file would." side="bottom">
      <span className="by-ear" tabIndex={0}>
        heard in a room
      </span>
    </Hint>
  );
  const whoseFact = ear?.heard?.unproved && !compact && (
    <Hint key="whose" text={UNPROVED.why} side="bottom">
      <span className="by-ear" tabIndex={0}>
        {UNPROVED.said}
      </span>
    </Hint>
  );
  // Words without times stand after the chords; a line before the first says so, and goes there (in focus, which shows only the chords, the facts do).
  const looseAt = useRef<HTMLElement>(null);
  const toLoose = useRef(false);
  // (Asked for before they are here: the line says that they are coming, and goes there when they are.)
  const [awaited, setAwaited] = useState(false);
  const looseComing = untimed === 'coming';
  const showLoose = () => {
    toLoose.current = layout === 'focus' || looseComing;
    setAwaited(looseComing);
    if (layout === 'focus') setLayout('flow');
    else looseAt.current?.scrollIntoView({ block: 'start' }); // (At once: while it plays, a glide there would be called back to the chord now.)
  };
  useEffect(() => {
    if (!toLoose.current || layout === 'focus' || looseComing) return;
    toLoose.current = false;
    setAwaited(false);
    looseAt.current?.scrollIntoView({ block: 'start' });
  }, [layout, looseComing]);
  const looseLink = untimed && (
    <button key="loose" type="button" className="link loose-go" onClick={showLoose}>
      {awaited ? 'the words are coming…' : layout === 'focus' ? 'words, not timed' : 'the words are below the chords, not timed'}
    </button>
  );
  const looseFact = untimed ? layout === 'focus' && looseLink : hit?.played && <span key="played">instrumental</span>;
  const facts = [
    earFact,
    // (Of one's own file there is no list beside it that says so: without it every chord sounds wrong to the recording.)
    own && tuneFact,
    looseFact,
    roomFact,
    whoseFact,
    !own && tuneFact,
    bareFact,
    own && fifthsFact,
    railFolded && `key ${keyLabel}${soundingKey && !song.keyFromSource ? ' (est.)' : ''}`,
    railFolded && `capo ${capo || 'none'}`,
    synthNote,
    // Otherwise the key lives in the setup; mention it here only when it's a guess.
    wide && !railFolded && soundingKey && !song.keyFromSource && `key ${keyName(soundingKey)} (est.)`,
    tempoFact,
    metaFact,
    shiftFact,
    lyricFact,
    meterFact,
    strings !== 'E A D G B E' && `tuning ${song.tuningName}`,
    // (Last: a line too short for it all cuts its end, and the tuning, the key and the tempo are needed more.)
    !own && fifthsFact,
    fileFact,
  ].filter(Boolean);
  // Said in the facts line: what follows what (src/lib/songs.ts shownFor). The synth chosen on purpose needs no word.
  const statusShown = (isTabSong && !tabFree) || synthNote ? null : prefs.sound === 'synth' && !shownState.pending ? null : shownState;
  // A phone, and nothing follows the recording: its player says so, where Play is pressed.
  const byHand = !!compact && free;
  const says = pendingPlay ? 'finding the recording…' : rec.says;
  const phoneStatus = !byHand && statusShown?.status && <StatusNote key="status" shown={statusShown} first brief />;
  const looking = synced.state.kind === 'loading';
  // A phone's one line: news first, then what your hands need (with the way to an easier capo beside the capo).
  // Each is there whole or not at all, the last ones going first; "adjust" ends with them all.
  const keySaid = !isTabSong && (
    <Fragment key="key">
      key <b>{keyLabel}</b>
      {soundingKey && !song.keyFromSource && ' (est.)'}
    </Fragment>
  );
  const capoSaid = !isTabSong && (
    <Fragment key="capo">
      capo <b>{capo || 'none'}</b>
      {easier && !synthNote && <> {easier}</>}
    </Fragment>
  );
  // On its side the line is folded away, and the player says what nothing else does: that they are by ear, and the capo they are counted from.
  const sideFact = compact === 'side' && folded && ear && (
    <span>
      {earFact}
      {!!capo && ` · capo ${capo}`}
    </span>
  );
  const phoneFacts = [
    earFact,
    // (Straight after it, the capo: the shapes are wrong without it, and a narrow line cuts its end.)
    !!ear && !!capo && capoSaid,
    roomFact,
    whoseFact,
    !looking && phoneStatus,
    // (On its side the line is folded away too: the player says it.)
    compact !== 'side' && synthNote,
    keySaid,
    !(ear && capo) && capoSaid,
    !hit?.played && looseFact, // (A line over the first chord says it is played: there is seldom room here.)
    synthNote && easier,
    !isTabSong && prefs.simplify && 'simplified',
    strings !== 'E A D G B E' && (
      <Hint key="tuning" text={`The strings, low to high: ${strings}.`} side="bottom">
        <span>{tuningSaid(strings)}</span>
      </Hint>
    ),
    looking && phoneStatus,
    meterFact,
    tempoFact,
    metaFact,
    shiftFact,
    lyricFact,
    difficulty,
  ].filter(Boolean);
  // …all of them, on as many lines as they take, under the settings (which say the key and the capo).
  const allFacts = [
    tuneFact,
    bareFact,
    tempoFact,
    meterFact,
    strings !== 'E A D G B E' && `tuning ${strings}`,
    metaFact,
    shiftFact,
    lyricFact,
    difficulty,
    fifthsFact,
    fileFact,
  ].filter(Boolean);

  // Which section each chord is in (by its id), and where each section starts in the chord sequence.
  const sectionOf = useMemo(() => {
    const m = new Map<number, string>();
    for (const sec of song.sections)
      if (sec.label) for (const l of sec.lines) if (l.kind === 'pair' || l.kind === 'chords') for (const c of l.chords) m.set(c.id, sec.label.toLowerCase());
    return m;
  }, [song.sections]);
  const sectionStarts = useMemo(() => {
    const out: { i: number; label: string }[] = [];
    let i = 0;
    for (const sec of song.sections) {
      const ids = new Set(sec.lines.flatMap((l) => (l.kind === 'pair' || l.kind === 'chords' ? l.chords.map((c) => c.id) : [])));
      while (i < sequence.length && !ids.has(sequence[i].id)) i++;
      if (i < sequence.length && sec.label) out.push({ i, label: sec.label.toLowerCase() });
    }
    return out;
  }, [song.sections, sequence]);

  /* ---------- the timeline under the song: the recording, or the synth's chord sequence ---------- */
  const chordInfo = (idx: number) => {
    const c = sequence[idx];
    return [c && sectionOf.get(c.id), told(idx)];
  };
  const timeline: Timeline | undefined =
    free
      ? {
          // The record on its own: the line is its time; the sheet's cursor is moved by hand.
          duration: rec.duration,
          ready: rec.duration > 0,
          at: () => (rec.duration ? rec.now() / rec.duration : 0),
          seek: (f, scrubbing) => rec.seek(f * rec.duration, !!scrubbing),
          settle: () => rec.commitSeek(),
          describe: (f) => clock(f * rec.duration),
          marks: [],
        }
      : isTabSong || !sequence.length
        ? undefined
        : useRec && sync
        ? {
            duration: rec.duration,
            ready: rec.duration > 0,
            at: () => (rec.duration ? rec.now() / rec.duration : 0),
            // Play starts from here (even in the intro, where no chord sounds), not from the chord cued before.
            seek: (f, scrubbing) => goTime(f * rec.duration, !!scrubbing),
            settle: () => rec.commitSeek(),
            describe: (f) => {
              const t = f * rec.duration;
              const i = indexAt(sync.changes, t);
              return [clock(t), ...(i >= 0 ? chordInfo(i) : [])].filter(Boolean).join(' · ');
            },
            marks: rec.duration
              ? sectionStarts.flatMap(({ i, label }) => {
                  const t = changeAt(i);
                  return t === null ? [] : [{ at: t / rec.duration, label }];
                })
              : [],
          }
        : {
            duration: 0,
            at: () => (activeIdx >= 0 ? activeIdx : startIdx) / sequence.length,
            seek: (f, scrubbing) => jumpTo(Math.floor(Math.min(0.9999, f) * sequence.length), scrubbing ? 'drag' : undefined),
            settle: () => scrub.settle(),
            step: 1 / sequence.length,
            describe: (f) => {
              const i = Math.floor(Math.min(0.9999, f) * sequence.length);
              return [`chord ${i + 1} of ${sequence.length}`, ...chordInfo(i)].filter(Boolean).join(' · ');
            },
            marks: sectionStarts.map(({ i, label }) => ({ at: i / sequence.length, label })),
          };

  // What the recording sounds in: the sheet's key with its capo, moved to the recording when it sits elsewhere.
  const originalKey = song.key ? keyName(transposeKey(song.key, song.capo + baseShift)) : null;
  const toggle = rails !== 'none' ? <RailToggle open={setupOpen} onToggle={toggleSetup} /> : undefined;
  const links = (
    <div className="setup-links">
      {song.source.kind === 'ug' && (
        <Hint text="This chord sheet on Ultimate Guitar, where it was transcribed." side="right">
          <a className="link" href={song.source.url} target="_blank" rel="noreferrer">
            tab source ↗
          </a>
        </Hint>
      )}
      {song.source.kind === 'ear' && (
        <>
          {song.source.sheet && <Hint text={`People’s own chord sheet of this song, on ${SITE_NAME[siteOf(song.source.sheet)!]}.`} side="right">
            <a className="link" href={sourceHref(song.source.sheet)!} target="_blank" rel="noreferrer">
              chord sheet ↗
            </a>
          </Hint>}
          <Hint text="A chord sheet you have, in place of these chords. It is kept in this browser and nowhere else." side="right">
            <a className="link" href={hrefFor.add({ ...(hit || own ? {} : { song: ear!.song }), title, artist })}>
              add your own
            </a>
          </Hint>
        </>
      )}
      {mine && <YoursLink id={mine.id} />}
      {own && <MyFileLink id={own.entry.id} />}
      <RecordingLine
        track={synced.track}
        shown={shownState}
        artist={artist}
        title={title}
        view="chords"
        links={recordLinks}
        onLineUp={synced.lineUp}
      />
    </div>
  );
  // A text tab has nothing to set; the visitor's own has the recording's parts, when it has a recording, and its links.
  const setup = useMemo(() => isTabSong ? mine ? (
    <div className="setup">
      {recRows && (
        <Group label="sound" aside={useRec && <MixLink stems={rec.stems} />}>
          <Mixer stems={rec.stems} waiting={!useRec} />
        </Group>
      )}
      {links}
    </div>
  ) : null : (
    <div className="setup">
      <Group label="song" aside={toggle}>
        <Row
          label="key"
          hint={
            <>
              Moves every chord up or down, so the song sits better for your voice. ↺ puts it back.
              {originalKey && <> The recording always plays in {originalKey}, so play along with it at the original key.</>}
            </>
          }
        >
          {prefs.transpose !== 0 && (
            <button className="text-btn reset" onClick={() => set('transpose', 0)} aria-label={`Back to ${originalKey ?? 'the original key'}`}>
              ↺
            </button>
          )}
          <Stepper label="key" value={keyLabel} onDown={() => set('transpose', prefs.transpose - 1)} onUp={() => set('transpose', prefs.transpose + 1)} />
        </Row>
        <Row
          label="capo"
          hint="A capo is a clamp across the strings at one fret. Tell it which fret yours is on and the chord shapes change to match, while the song still sounds the same."
        >
          <Stepper label="capo" value={capo ? `fret ${capo}` : 'none'} canDown={capo > 0} canUp={capo < 9} onDown={() => set('capo', Math.max(0, capo - 1))} onUp={() => set('capo', Math.min(9, capo + 1))} />
        </Row>
        {tip && (
          <Hint title={`Capo on fret ${tip.capo}`} text={<>With the capo there, you play {tip.shapes.join(', ')}: mostly open chords, no barres. It sounds exactly the same.</>} block>
            <div className="suggest">
              <span>easier with capo {tip.capo}</span>
              <button className="text-btn suggest-go" onClick={() => set('capo', tip.capo)} aria-label={`Use capo ${tip.capo}`}>
                use
              </button>
            </div>
          </Hint>
        )}
        <Row label="simplify" hint="Turns fancy chords into plain major or minor ones (Cmaj7 → C, Asus4 → A). Easier to play, a little less colour.">
          <Switch label="Simplify chords" on={prefs.simplify} onChange={(v) => set('simplify', v)} />
        </Row>
        <Row label="left-handed" hint="Mirrors the chord diagrams, for playing with the neck to your right.">
          <Switch label="Left-handed diagrams" on={prefs.lefty} onChange={(v) => set('lefty', v)} />
        </Row>
      </Group>

      <Group label="view">
        <Row label="layout" hint={<><p><b>Flow</b> · the whole sheet glides along with the song.</p><p><b>Focus</b> · just the line you're on, larger, with the next chord ready.</p></>}>
          <Seg label="Layout" options={['flow', 'focus'] as const} value={layout} onChange={setLayout} />
        </Row>
        <Row label="text" hint="Size of the lyrics and chords.">
          <Seg
            label="Text size"
            options={[0.9, 1, 1.2] as const}
            value={([0.9, 1, 1.2] as const).reduce((a, b) => (Math.abs(b - prefs.font) < Math.abs(a - prefs.font) ? b : a))}
            onChange={(f) => set('font', f)}
            render={(f) => <span style={{ fontSize: f === 0.9 ? 11 : f === 1 ? 13 : 15 }}>A</span>}
          />
        </Row>
        <SwipeRow mode={swipe} onChange={setSwipe} unit="chord" />
        {sameKind.length > 1 && (
          <Row label="version" hint="Other people's transcriptions of this song, best rated first. They can differ in chords, key and detail.">
            <span className="select-wrap">
              {versions}
              <Chevron />
            </span>
          </Row>
        )}
      </Group>

      <Group label="sound" aside={useRec && <MixLink stems={rec.stems} />}>
        <Row label="play" hint={<><p><b>Record</b> · the real song, with the chords following it.</p><p><b>Synth</b> · a built-in guitar and drums at a steady tempo you choose.</p></>}>
          <Seg
            label="Play"
            options={['recording', 'synth'] as const}
            value={synced.status === 'none' ? 'synth' : prefs.sound}
            disabled={synced.status === 'none' && !shownState.pending ? ['recording'] : undefined}
            onChange={setSound}
            render={(k) => (k === 'recording' ? 'record' : 'synth')}
          />
        </Row>
        {hit?.file && <FileRows file={hit.file} />}
        {recRows && !synthPlaying && <Mixer stems={rec.stems} waiting={!useRec} />}
        {useRec && sync && rec.stems.active && !isTabSong && (
          <Row
            label="synth guitar"
            hint="Mutes the recording’s guitar stem and strums these exact chords in time with the band, so what you see is what you hear."
          >
            <Switch label="Synth guitar over backing" on={!!prefs.synthGuitar} onChange={(v) => set('synthGuitar', v)} />
          </Row>
        )}
        {/* Still looking for the recording: hold the mix row's place, so nothing below moves. */}
        {!synthPlaying && !recRows && recPending && <MixPending />}
        {(synthPlaying || (!recRows && !recPending)) && (
          <>
            <Row label="guitar" hint="Strums each chord with the pattern shown.">
              <Switch label="Guitar" on={prefs.strum} onChange={(v) => set('strum', v)} />
            </Row>
            <Row label="drums" hint="A simple beat underneath.">
              <Switch label="Drums" on={prefs.drums} onChange={(v) => set('drums', v)} />
            </Row>
            <Row label="click" hint="A metronome tick on every beat.">
              <Switch label="Click" on={prefs.click} onChange={(v) => set('click', v)} />
            </Row>
            <Row label="count-in" hint="Four clicks before the synth starts.">
              <Switch label="Count-in" on={prefs.countIn} onChange={(v) => set('countIn', v)} />
            </Row>
            <Row label="beats each" hint="How long each chord lasts, in beats.">
              {hit ? (
                <Seg label="Beats per chord" options={['song', 1, 2, 4] as const} value={(prefs.beatsPerChord ?? 'song') as 'song'} onChange={(n) => set('beatsPerChord', n === 'song' ? null : n)} />
              ) : (
                <Seg label="Beats per chord" options={[1, 2, 4, 8] as const} value={beatsPerChord as 4} onChange={(n) => set('beatsPerChord', n)} />
              )}
            </Row>
            <Row label="loop song" hint="Start again from the top when the song ends.">
              <Switch label="Loop song" on={prefs.loop} onChange={(v) => set('loop', v)} />
            </Row>
          </>
        )}
      </Group>

      {links}
    </div>
  ),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [isTabSong, mine, prefs, layout, tip, keyLabel, capo, sameKind, song, synced.track, synced.status, shownState, originalKey, useRec, recRows, synthPlaying, beatsPerChord, rails, setupOpen, rec.stems, swipe, hit?.file],
  );

  const adjustRef = useRef<HTMLButtonElement>(null);
  const railNext = current ? (next !== current ? next : null) : soon;
  const strumRow = !isTabSong && pattern && (
    <Hint
      title="strum"
      text={<>How to strum each bar: ↓ down, ↑ up, · let it ring. The arrow lights up in time with the song.{patterns.length > 1 && ' Click for another pattern.'}</>}
      side={wide ? 'left' : 'bottom'}
      block
    >
      <div className="strum">
        <span className="label">strum</span>
        <span className="strum-name">{patternIdx < song.strumming.length ? 'from the tab' : pattern.name.split(' (')[0].toLowerCase()}</span>
        <button className="strum-row" style={{ '--n': Math.min(compact === 'side' ? 32 : 16, pattern.strokes.length) } as React.CSSProperties} onClick={() => set('pattern', (patternIdx + 1) % patterns.length)} aria-label={`Strumming: ${pattern.name}${patterns.length > 1 ? '. Click for another pattern' : ''}`}>
          {pattern.strokes.map((s, i) => (
            <span key={i} className={`stroke ${s === '-' ? 'rest' : ''} ${s === 'd' || s === 'u' ? 'mute' : ''} ${playing && slot === i ? 'on' : ''}`}>
              <b>{ARROW[s]}</b>
              <i>{countLabel(i, pattern.division)}</i>
            </span>
          ))}
        </button>
      </div>
    </Hint>
  );

  const adjust = (
    <button ref={adjustRef} className={`text-btn adjust ${more ? 'on' : ''}`} onClick={() => setMore(!more)} aria-expanded={more}>
      {more ? 'done' : 'adjust'}
    </button>
  );

  const shapeButton = (c: string, size: number, key = c) => (
    <Hint key={key} title={c} text="Click to hear it. Right-click for another way to play it." side={wide ? 'left' : 'bottom'}>
      <button
        className={`shape ${ready === c ? (lit && current ? 'on' : 'cued') : ''} ${!wide && soon === c && lit ? 'next' : ''}`}
        onClick={() => playChord(c)}
        onContextMenu={(e) => {
          e.preventDefault();
          setVariant((v) => ({ ...v, [c]: (v[c] ?? 0) + 1 }));
        }}
        aria-label={`${c}: play it; right-click for another shape`}
      >
        <span className="shape-name">{c}</span>
        <ChordDiagram name={c} shape={shapeFor(c)} size={size} lefty={prefs.lefty} showFingers={false} />
      </button>
    </Hint>
  );

  // eslint-disable-next-line react-hooks/exhaustive-deps
  const shapeGrid = useMemo(() => shown.map((c) => shapeButton(c, 0.55)), [shown, current, ready, soon, lit, shapeFor, prefs.lefty, wide]);
  const grid = useRef<HTMLDivElement>(null);
  useWholeRows(grid, `${shown.length}|${rails}|${layout}`);
  const railRef = useRef<HTMLElement>(null);
  useWholeRail(railRef, `${wide}|${setupOpen}`);
  // One column: the "adjust" panel floats over the song and ends above the player, scrolling inside.
  const panelRef = useRef<HTMLDivElement>(null);
  useWholeRail(panelRef, `${wide}|${more}|${compact}`, () => (dockTop() ?? 0) + (compact ? 8 : 0) || null);
  // Esc or a click outside closes it, and focus goes back to "adjust".
  useDismiss(!wide && more, () => setMore(false), panelRef, adjustRef);

  return (
    <div ref={screen} className={`screen song layout-${layout} ${wide ? screenClass(rails, setupOpen, true) : ''} ${compact ? `compact ${compact}` : ''} ${folded ? 'folded' : ''} ${compact && more ? 'adjusting' : ''} ${active ? 'is-playing' : ''}`} style={{ ['--fs' as string]: prefs.font }}>
      {wide && (setupOpen ? <aside className="rail rail-left" ref={railRef} {...railKeys}>{setup}</aside> : <aside className="rail rail-left folded">{toggle}</aside>)}
      <div className="center" ref={centre}>
      <div className="screen-top">
        <SongHeader title={title} artist={artist} views={views} current={href} aside={setup && adjust} more={foldNow ? { open: !folded, toggle: () => setPeek(!peek) } : undefined} />

        {!wide && !compact && setup && (
          <div className="config" role="toolbar" aria-label="Song settings" {...railKeys}>
            {!isTabSong && (
              <span className="summary">
                key <b>{keyLabel}</b>
                {soundingKey && !song.keyFromSource && ' (est.)'} · capo <b>{capo || 'none'}</b>
                {prefs.simplify && ' · simplified'}
              </span>
            )}
            {adjust}
          </div>
        )}
        {!wide && more && setup && (
          <div className="setup-panel" ref={panelRef}>
            {setup}
            {compact && (
              <p className="setup-facts">
                {allFacts.map((f, i) => (
                  <span key={i}>{f}</span>
                ))}
              </p>
            )}
          </div>
        )}

        <div className="facts-line">
        <p className={`facts sorted ${compact ? 'whole' : ''}`}>
          {/* A file over the page: the line says what dropping it does, in place of the facts (same line, nothing moves). */}
          {dragging ? (
            <span className="drop-note">{dragging}</span>
          ) : compact ? (
            phoneFacts.map((f, i) => (
              <span key={i} className="fact">
                {i > 0 && ' · '}
                {f}
              </span>
            ))
          ) : (
            <span className="facts-main">
              {dotted(facts)}
              {statusShown && <StatusNote shown={statusShown} />}
            </span>
          )}
          {/* Last, after what you can act on: the first to go where the line is short. */}
          {!dragging && !compact && difficulty && <span className="facts-least"> · {difficulty}</span>}
        </p>
        {compact && strumRow && (
          <button
            className={`text-btn strum-word ${strumOpen ? 'on' : ''}`}
            aria-expanded={strumOpen}
            onClick={() => {
              save('strumRow', !strumOpen);
              setStrumOpen(!strumOpen);
            }}
          >
            strum
          </button>
        )}
        </div>
        {/* (A line of its own on a phone, where the one above has no room for it: without it every chord sounds wrong to the recording.) */}
        {compact && tuneFact && <p className="tune-to">{tuneFact}</p>}
        {!wide && !compact && tip && !more && (
          <div className="suggest inline">
            <span>
              easier with capo {tip.capo}: {tip.shapes.slice(0, 5).join(' ')}
            </span>
            <button className="text-btn suggest-go" onClick={() => set('capo', tip.capo)} aria-label={`Use capo ${tip.capo}`}>
              use
            </button>
          </div>
        )}

        {!wide && !compact && shown.length > 0 && !isTabSong && (
          <div className={`shapes ${lit && ready ? 'live' : ''}`} aria-label="Chord shapes" ref={shapesRow}>
            {shown.map((c) => shapeButton(c, 0.78))}
          </div>
        )}
        {!wide && !compact && strumRow}
      </div>

      {layout === 'focus' && !isTabSong ? (
        <FocusSheet sections={shownSheet.shown} activeId={activeId} display={display} shapeFor={shapeFor} live={following && !intro} sung={following ? sung : null} onChord={onChordClick} lefty={prefs.lefty} tuning={song.tuning} current={wide || compact ? null : current} next={wide || compact ? null : next} spots={spots} onLyric={onLyric} onSection={onSection} />
      ) : (
        <SheetWindow activeId={activeId} follow={playing || activeId !== null} playing={following} jumps={jumps} compact={!!compact} onMoved={setMoved}>
          {looseLink}
          {compact && hit?.played && <p className="loose-go">an instrumental: it has no words</p>}
          <Sheet
            sections={shownSheet.shown}
            display={display}
            shapeFor={shapeFor}
            activeId={activeId}
            live={following && !intro}
            sung={following ? sung : null}
            onChord={onChordClick}
            tuning={song.tuning}
            lefty={prefs.lefty}
            tabBpm={bpm}
            playingTab={playingTab}
            onTabPlay={onTabPlay}
            onTabEnd={onTabEnd}
            spots={spots}
            onLyric={isTabSong ? undefined : onLyric}
            onSection={isTabSong ? undefined : onSection}
          />
          {untimed && untimed !== 'coming' && <LooseWords verses={untimed} at={looseAt} />}
        </SheetWindow>
      )}

      {/* A phone: the shapes sit by the player, near the hands. Following the song: the chord now and the one after it, always in the same two places. */}
      {compact && strumOpen && strumRow}
      {compact && shown.length > 0 && !isTabSong &&
        (following && !pendingPlay ? (
          <div className="shapes now-soon" key="play" aria-label="Now and next">
            {ready && shapeButton(ready, 0.66, 'now')}
            {soon && shapeButton(soon, 0.66, 'next')}
          </div>
        ) : (
          <div className={`shapes ${byHand ? 'by-hand' : ''}`} key="all" aria-label="Chord shapes" ref={shapesRow}>
            {shown.map((c) => shapeButton(c, 0.66))}
          </div>
        ))}

      <Player
        playing={active}
        onToggle={togglePlay}
        right={
          useRec ? (
            <>
              {/* (Here on its side, where the facts are folded away.) */}
              {sideFact}
              <MixTag stems={rec.stems} onReal={() => set('synthGuitar', false)} />
              <Rate rate={rec.rate} onRate={rec.setRate} />
            </>
          ) : (
            <>
              {sideFact}
              {compact === 'side' && synthNote}
              <Tempo bpm={bpm} guess={prefs.bpm == null && bpmGuess} source={prefs.bpm == null ? tempoHint(songTempo) : 'You set it.'} onBpm={(b) => set('bpm', Math.max(30, Math.min(240, b)))} />
            </>
          )
        }
        timeline={timeline}
        says={says}
        waiting={pendingPlay || rec.waiting}
        section={isTabSong || byHand || counting || (intro && playing) ? null : activeSeq ? sectionOf.get(activeSeq.id) : null}
        keys={
          isTabSong
            ? `Space plays or pauses ${tabFree ? 'the recording' : 'the tab'}.`
            : `Space plays or pauses. ← → move a chord. Esc goes back to the start. Click or drag the line above to move through the song, or click the words or a heading to go there.${swipe !== 'off' ? ` Swipe sideways over the song or here to move ${swipe === 'notes' ? 'a chord at a time' : 'through it in seconds'}.` : ''}${mixing ? MIX_KEYS : ''} ? lists every key.`
        }
      >
        {byHand ? (
          !says && (
            <span className="hand-note">
              <Hint text={shownState.statusHint} side="top" off={!shownState.statusHint}>
                <span>{handWords(shownState, playing)}</span>
              </Hint>
              {playing ? <HandDo /> : shownState.offer === 'another-sheet' && anotherVersion}
            </span>
          )
        ) : isTabSong ? (
          <span className="now-hint">{playingTab !== null ? `tab ${playingTab + 1} of ${tabCount}` : tabFree ? 'scroll along by hand' : compact ? 'plays the tab' : 'plays the tab with a cursor'}</span>
        ) : (
          <span className="now">
            {/* Nothing sounds yet (the intro plays): the chord to have ready, dim. */}
            <b className={counting ? 'count' : (!current || (intro && playing)) && ready ? 'coming' : ''}>{counting ? (beat ?? 0) + 1 : ready ?? '–'}</b>
            {(compact || !current ? soon : next) && !counting && <span className="next">→ {compact || !current ? soon : next}</span>}
            {/* Not following the recording: no beat is known, so no dots (their room is kept). */}
            <span className="beats" aria-hidden="true" style={free ? { visibility: 'hidden' } : undefined}>
              {Array.from({ length: song.beatsPerBar }, (_, i) => (
                <i key={i} className={playing && beat === i ? 'on' : ''} />
              ))}
            </span>
          </span>
        )}
      </Player>
      </div>
      {wide && !isTabSong && (
        <aside className="rail rail-right">
          {/* The chord now, large, and the one after it beside it: a fixed-size block, so nothing below moves. */}
          <div className="now-next" aria-label="Now and next">
            <div className={`nn now ${lit && current ? 'live' : ''} ${ready ? '' : 'empty'}`} aria-hidden={!ready}>
              <span>{ready ?? '–'}</span>
              <ChordDiagram name={ready ?? ''} shape={ready ? shapeFor(ready) : undefined} size={rails === 'full' ? 1.25 : 1} lefty={prefs.lefty} />
            </div>
            <div className={`nn soon ${railNext ? '' : 'empty'}`} aria-hidden={!railNext}>
              <span>then {railNext ?? ''}</span>
              <ChordDiagram name={railNext ?? ''} shape={railNext ? shapeFor(railNext) : undefined} size={rails === 'full' ? 0.8 : 0.66} lefty={prefs.lefty} showFingers={false} />
            </div>
          </div>
          {strumRow}
          <div className="label grid-label">all chords</div>
          <div className="shape-grid" ref={grid} {...railKeys}>
            {shapeGrid}
          </div>
        </aside>
      )}
    </div>
  );
}

/* ------------------------------------------------------------------ */

/**
 * Where the window's top may rest: on the top edge of a line (a heading, a gap, a line of words
 * or chords, or a wrapped row of one), never through one, so no line sits half cut under the
 * top fade. The edge nearest `want` that keeps the cued line (its top at `lineTop`) between 8%
 * and 65% of the window; `want` itself if there's none.
 */
function snapTop(win: HTMLElement, want: number, lineTop: number, lead = 0) {
  const edges: number[] = [];
  for (const n of win.querySelectorAll<HTMLElement>('.sec-label, .line, .gap, .tab-block')) {
    edges.push(n.offsetTop - lead);
    if (!n.classList.contains('pair')) continue;
    // A long line wraps: each row of words (bottom-aligned, give or take a pixel of rounding)
    // starts where its tallest word does.
    const rows: { bottom: number; top: number }[] = [];
    for (const w of n.querySelectorAll<HTMLElement>(':scope > .w')) {
      const bottom = w.offsetTop + w.offsetHeight;
      const row = rows.find((r) => Math.abs(r.bottom - bottom) <= 3);
      if (row) row.top = Math.min(row.top, w.offsetTop);
      else rows.push({ bottom, top: w.offsetTop });
    }
    edges.push(...rows.map((r) => r.top - lead));
  }
  const h = win.clientHeight - lead;
  let best: number | null = null;
  for (const e of edges) {
    const at = lineTop - e;
    if (at < h * 0.08 || at > h * 0.65) continue;
    if (best === null || Math.abs(e - want) < Math.abs(best - want)) best = e;
  }
  return Math.max(0, best ?? want);
}

/**
 * Layout A: the whole sheet in a window that glides to keep the current line in place. On a phone
 * (`compact`) the window grows over the header while the song plays: the words hold still through it
 * (`.lead` stands in for the header above them, see useLead), and the line rests where it would with the
 * header there, so nothing moves on play or pause.
 */
function SheetWindow({ activeId, follow, playing, jumps, compact, onMoved, children }: { activeId: number | null; follow: boolean; playing: boolean; /** Counts the places somebody went to: the words come along at once. */ jumps: number; compact: boolean; /** The words have scrolled up by more than the header's height, or are back near their top. */ onMoved: (moved: boolean) => void; children: React.ReactNode }) {
  const win = useRef<HTMLDivElement>(null);
  const lead = useRef<HTMLDivElement>(null);
  const userAt = useRef(0);
  const pointerAt = useRef(0);
  const live = useRef({ activeId, follow, playing, compact });
  live.current = { activeId, follow, playing, compact };
  /** The line of the chord now. */
  const cuedLine = () => {
    const { activeId: id, follow: on } = live.current;
    return !on || id === null ? null : (win.current?.querySelector(`[data-chord-id="${id}"]`)?.closest('.line, .chord-row') as HTMLElement | null);
  };
  /** Where the window rests for it: about a third of the way down, its top edge on a line's edge. */
  const restFor = (el: HTMLElement, target: HTMLElement) => {
    const above = lead.current?.offsetHeight ?? 0;
    const line = target.offsetTop - above;
    return snapTop(el, line - (el.clientHeight - above) * (live.current.compact ? 0.15 : 0.3), line, above);
  };
  /** Somebody reads the words that stand after the chords: they stay, until the chords are scrolled to or gone to. */
  const readsWords = (el: HTMLElement) => {
    const words = el.querySelector<HTMLElement>('.loose');
    return !!words && words.offsetTop - el.scrollTop < el.clientHeight * 0.25;
  };
  /** Bring the cued line there. */
  const place = useCallback((smooth: boolean, went = false) => {
    const el = win.current;
    const id = live.current.activeId;
    const target = cuedLine();
    if (!el || !target) return;
    if (smooth && !went && readsWords(el)) return;
    // Just clicked (a word, a chord): if its line is already comfortably in view, leave the sheet
    // where it is, so the line stays under the pointer for the next click.
    if (smooth && performance.now() - pointerAt.current < 1200) {
      const top = target.offsetTop - el.scrollTop;
      if (top >= el.clientHeight * 0.12 && top + target.offsetHeight <= el.clientHeight * 0.8) return;
    }
    // Waiting at the first chord: the page is at its top, whatever comes before that chord (a tab, notes).
    if (!live.current.playing && el.querySelector('[data-chord-id]')?.getAttribute('data-chord-id') === String(id))
      return el.scrollTo({ top: 0, behavior: smooth ? scrollBehavior() : 'auto' });
    el.scrollTo({ top: restFor(el, target), behavior: smooth ? scrollBehavior() : 'auto' });
  }, []); // eslint-disable-line react-hooks/exhaustive-deps
  const jumped = useRef(jumps);
  useEffect(() => {
    // Somebody went somewhere: the words come along at once, whatever was scrolled a moment ago.
    const went = jumped.current !== jumps;
    if (went) userAt.current = 0;
    jumped.current = jumps;
    const wait = 3500 - (Date.now() - userAt.current);
    if (wait <= 0) {
      place(true, went);
      return;
    }
    // Reading ahead holds the glide for a moment; while it plays, the sheet then comes back by itself.
    if (!playing) return;
    const t = setTimeout(() => Date.now() - userAt.current >= 3400 && place(true), wait + 20);
    return () => clearTimeout(t);
  }, [activeId, follow, place, jumps]); // eslint-disable-line react-hooks/exhaustive-deps
  // Has the header's room been scrolled through (so folding it leaves no hole above the first line)?
  const moved = useRef(false);
  /** How tall the header is over the one line it folds to, as last seen unfolded. */
  const headerRoom = useRef(0);
  // Play from the beginning, with the words still further down (at the end of the song): they're back at their
  // top before anything is drawn, so the header stays, rather than folding away for the second a glide takes.
  useLayoutEffect(() => {
    const el = win.current;
    const target = cuedLine();
    if (!playing || !compact || !el || !target || !moved.current || readsWords(el)) return;
    const top = restFor(el, target);
    if (top >= headerRoom.current) return;
    userAt.current = 0;
    el.scrollTop = top;
    onMoved((moved.current = false));
  }, [playing]); // eslint-disable-line react-hooks/exhaustive-deps
  const scrolled = () => {
    const el = win.current;
    if (!el || !compact) return;
    if (!lead.current?.offsetHeight) headerRoom.current = el.offsetTop - 40;
    const header = headerRoom.current;
    const now = el.scrollTop >= header - (moved.current ? 30 : 0);
    if (now !== moved.current) onMoved((moved.current = now));
  };
  // A new window size (or rails folding) puts the cued line back in place at once.
  useEffect(() => {
    const el = win.current;
    if (!el) return;
    let w = el.clientWidth;
    let h = el.clientHeight;
    let top = el.getBoundingClientRect().top;
    let above = lead.current?.getBoundingClientRect().height ?? 0;
    const ro = new ResizeObserver(() => {
      const was = { w, h, top, above };
      w = el.clientWidth;
      h = el.clientHeight;
      top = el.getBoundingClientRect().top;
      above = lead.current?.getBoundingClientRect().height ?? 0;
      if (w === was.w && h === was.h) return;
      if (!live.current.compact || w !== was.w) return place(false);
      // The header came or went: the words stay where they are on the screen (at the song's very top, they follow it).
      const by = top - was.top + above - was.above;
      if (by && el.scrollTop > 1) el.scrollTop += by;
    });
    ro.observe(el);
    return () => ro.disconnect();
  }, [place]);
  return (
    <div
      className="sheet-window"
      ref={win}
      onPointerDown={() => (pointerAt.current = performance.now())}
      // Reading ahead holds the glide for a moment; a sideways swipe (taken by useSwipe) moves the song instead, so it follows.
      onWheel={(e) => {
        if (!e.defaultPrevented) userAt.current = Date.now();
      }}
      onTouchMove={(e) => {
        // (A finger going sideways moves the song: that's no reading ahead.)
        if (!e.currentTarget.closest('[data-swiping]')) userAt.current = Date.now();
      }}
      onScroll={scrolled}
    >
      <div className="lead" ref={lead} aria-hidden="true" />
      {children}
    </div>
  );
}

/** Words that surely are the song's, but nobody can say when each line is sung: they stand after the chords, not over them. */
function LooseWords({ verses, at }: { verses: string[][]; at: React.Ref<HTMLElement> }) {
  return (
    <section className="sheet loose" ref={at} aria-label="words">
      <div className="sec-label">words</div>
      <p className="loose-note">Not timed: which chord comes with which line isn’t known, and this recording may sing fewer or more of them.</p>
      {verses.map((v, i) => (
        <div key={i} className="sec">
          {v.map((l, k) => (
            <p key={k} className="line lyric">
              {l}
            </p>
          ))}
        </div>
      ))}
    </section>
  );
}

/** Layout B: only the line being played, one before and three after, large; plus the chord to play now and next. */
const FocusSheet = memo(function FocusSheet({
  sections,
  activeId,
  display,
  shapeFor,
  live,
  sung,
  onChord,
  lefty,
  tuning,
  current,
  next,
  spots,
  onLyric,
  onSection,
}: {
  sections: Section[];
  activeId: number | null;
  display: (c: string) => string;
  shapeFor: (c: string) => Shape | undefined;
  live: boolean;
  sung: Line | null;
  onChord: (c: ChordAt, name: string) => void;
  lefty: boolean;
  tuning: number[];
  current: string | null;
  next: string | null;
  spots: Map<Line, Spot>;
  onLyric: (gov: number | null, line: Line) => void;
  onSection: (s: Section) => void;
}) {
  const lines = useMemo(() => {
    const out: { label: string; sec: Section; line: Line; ids: number[] }[] = [];
    for (const s of sections)
      for (const l of s.lines) {
        if (l.kind === 'blank' || l.kind === 'tab') continue;
        out.push({ label: s.label ?? '', sec: s, line: l, ids: l.kind === 'pair' || l.kind === 'chords' ? l.chords.map((c) => c.id) : [] });
      }
    return out;
  }, [sections]);
  // The line being sung, where that is known (it may have no chord of its own); else the one with the chord.
  let at = sung ? lines.findIndex((l) => l.line === sung) : -1;
  if (at < 0) at = lines.findIndex((l) => activeId !== null && l.ids.includes(activeId));
  if (at < 0) at = 0;
  const from = Math.max(0, at - 1);
  // Only rebuild the window (and re-render the sheet) when the line changes, not every beat.
  const view: Section[] = useMemo(() => lines.slice(from, at + 4).map((l) => ({ label: '', lines: [l.line] })), [lines, from, at]);
  const rowClass = useCallback((i: number) => (i + from === at ? 'now' : i + from < at ? 'past' : 'soon'), [from, at]);
  const label = lines[at]?.label;
  const sec = lines[at]?.sec;
  return (
    <div className="focus">
      <div className="focus-lines" key={from}>
        {label && sec && (
          <button type="button" className="focus-label sec-go" onClick={() => onSection(sec)}>
            {label.toLowerCase()}
          </button>
        )}
        <Sheet
          sections={view}
          display={display}
          shapeFor={shapeFor}
          activeId={activeId}
          live={live}
          sung={sung}
          onChord={onChord}
          tuning={tuning}
          lefty={lefty}
          tabBpm={0}
          playingTab={null}
          onTabPlay={noop}
          onTabEnd={noop}
          rowClass={rowClass}
          spots={spots}
          onLyric={onLyric}
        />
      </div>
      <div className="focus-chords" aria-label="Now and next">
        {current && (
          <div className="focus-chord now">
            <span>{current}</span>
            <ChordDiagram name={current} shape={shapeFor(current)} size={1.35} lefty={lefty} />
          </div>
        )}
        {next && next !== current && (
          <div className="focus-chord soon">
            <span>{next}</span>
            <ChordDiagram name={next} shape={shapeFor(next)} size={0.95} lefty={lefty} showFingers={false} />
          </div>
        )}
      </div>
    </div>
  );
});

function countLabel(i: number, division: number) {
  const perBeat = Math.max(1, division / 4);
  if (i % perBeat === 0) return String(Math.floor(i / perBeat) + 1);
  return perBeat === 4 ? ['', 'e', '&', 'a'][i % 4] : '&';
}
