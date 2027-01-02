import { Fragment, forwardRef, memo, useCallback, useEffect, useImperativeHandle, useLayoutEffect, useMemo, useRef, useState, type RefObject } from 'react';
import { audio, chuck, hushStrings, pluck } from '../lib/audio';
import { leaveFloor, takeFloor } from '../lib/floor';
import { scoreFromFlat, soundingMidi, type Score, type ScoreEvent } from '../lib/flat';
import { faceNames, partNames, scoreFromSongsterr } from '../lib/songsterr';
import { chordAt, chordTimeline, marksInRange, sheetLyrics, soundingNames, spread, type ChordMark } from '../lib/chordTimeline';
import { keyName, pcName, transposeKey, type Key } from '../lib/music';
import { FIFTHS, tuningTo, UNPROVED } from '../lib/earSheet';
import { ScorePlayer } from '../lib/practice';
import { hrefFor, parseRoute, samePage } from '../lib/routes';
import { chordSequence, type Section } from '../lib/sheet';
import { displaySections } from '../lib/sheetDisplay';
import {
  barAt,
  barName,
  barTimes,
  barTotal,
  bendText,
  numberStretches,
  fretText,
  layoutScore,
  median,
  nearestNote,
  TAPE_PX,
  tapeEvents,
  stretched,
  wordStretches,
  tapeShape,
  tapeSpeed,
  pageGap,
  pageShape,
  threes,
  xOfBeat,
  type PageShape,
  type Row as TabRow,
  type TapeEvent,
  type TapeNote,
  type TapeScale,
  type TapeShape,
} from '../lib/scoreLayout';
import { load, pushRecent, save, saveSongPrefs, songPrefs } from '../lib/storage';
import { SCORE_DEFAULTS, type ScorePrefs as Prefs } from '../lib/pagePrefs';
import { audioUrl, beatClock, tempoPoints, type NoteSync, type Track } from '../lib/track';
import { earPage, loadCatalog, matchPage, songDetail, wantsRecording, type CatalogEntry, type Shown, type SongDetail } from '../lib/songs';
import { apiFetch, noteRefused, useRefused } from '../lib/session';
import { RecordingLine, StatusNote, SynthNote, useSongDrop, MyFileLink, YoursLink } from './SongState';
import { outside, ownViews, useOwn, type Own } from '../lib/ownTabs';
import { useChordSheet, type ChordSheet } from './chordSheet';
import { Chevron, Group, Hint, RailToggle, Row, Seg, Switch } from './Controls';
import { dockTop, pageKey, railKeys, scrollBehavior, useCompact, useDismiss, useMoreAhead, useRails, useSetupRail, useWholeRail } from './layout';
import Missing, { refusal } from './Missing';
import { People } from './People';
import { FileRows } from './playFile';
import { MIX_KEYS, Mixer, MixLink, MixPending, MixTag, useMixerKeys } from './Mixer';
import { useFrames, useRecording, useSongSync, type EarView } from './recording';
import type { SyncedLyricsResponse } from '../lib/api';
import { lrcKeyOf, lrcKnown, songWords } from '../lib/words';
import { lineAt, lyricAt, measuredWith, reconcileLyrics, type LyricLine } from '../lib/lyrics';
import { stepThrough } from '../lib/swipe';
import { VisitMap } from '../lib/visit';
import { END_SLACK, inLoopTurn, LOOP_LEAD, loopWraps, lyricTime, pausedTabCue, recPlayStart, Scrub } from '../lib/cue';
import { useClickNotDrag } from './clicks';
import { SwipeRow, useFinger, useSwipe, useSwipeMode, type SwipeHandlers } from './swipe';
import { clock as fmt, Player, Rate, Tempo, type Timeline } from './Player';
import { LoadingBar, ScreenSkeleton, screenClass } from './SongPage';
import SongHeader from './SongHeader';
import { useRelated } from './useRelated';
import { otherLabel, songViews } from '../lib/songViews';

export type ScoreSource = { kind: 'flat'; id: string; key?: string } | { kind: 'songsterr'; id: number; part?: number };

/** Where a transcription lives, as a reader knows it. */
const siteOf = (source: ScoreSource) => (source.kind === 'flat' ? 'flat.io' : 'Songsterr');

/** A score with where it was asked for, and the catalog song it belongs to (known from the start, so its bands are). */
interface Opened {
  score: Score;
  source: ScoreSource;
  entry: CatalogEntry | null;
}

/**
 * The score at `source`. One that can't be had leaves the last one where it is (`opened`), with the
 * reason in `error`; `retry` asks again.
 */
function useScore(source: ScoreSource) {
  const [opened, setOpened] = useState<Opened | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [asked, setAsked] = useState(0);
  const k = JSON.stringify(source);
  const last = useRef(k);
  useEffect(() => {
    const ctl = new AbortController();
    // Asking again for the same one: what's said stays until there's an answer.
    if (last.current !== k) setError(null);
    last.current = k;
    // Back to the part that's still on screen (another one didn't come).
    if (opened && source.kind === 'songsterr' && opened.score.id === `songsterr-${source.id}-${source.part}`) {
      partHandoff.delete(String(source.id));
      return setLoading(false);
    }
    setLoading(true);
    const url =
      source.kind === 'flat'
        ? `/api/flat?id=${encodeURIComponent(source.id)}${source.key ? `&key=${encodeURIComponent(source.key)}` : ''}`
        : `/api/songsterr?id=${source.id}${source.part !== undefined ? `&part=${source.part}` : ''}`;
    // The catalog comes along (it's quick, and a song in it says which bands to keep room for), but nothing waits long for it.
    const catalog = Promise.race([loadCatalog().catch(() => null), new Promise<null>((r) => setTimeout(r, 1500, null))]);
    Promise.all([apiFetch(url, { signal: ctl.signal }).then(async (r) => ({ ok: r.ok, status: r.status, body: await r.json() })), catalog])
      .then(([{ ok, status, body }, cat]) => {
        if (!ok) {
          noteRefused(body.refused);
          throw new Error(body.error || `request failed (${status})`);
        }
        const score = source.kind === 'flat' ? scoreFromFlat(source.id, body.meta, body.score) : scoreFromSongsterr(body.meta, body.part, body.partIndex);
        setOpened({ score, source, entry: cat ? matchPage(cat.songs, source, score.artist, score.title)?.entry ?? null : null });
        setError(null);
      })
      .catch((e) => !ctl.signal.aborted && setError(e.message))
      .finally(() => !ctl.signal.aborted && setLoading(false));
    return () => ctl.abort();
  }, [k, asked]); // eslint-disable-line react-hooks/exhaustive-deps
  return { opened, error, loading, retry: () => setAsked((n) => n + 1) };
}

export default function ScorePage({ source }: { source: ScoreSource }) {
  const { opened, error, loading, retry } = useScore(source);
  const sameSong = opened?.source.kind === 'songsterr' && source.kind === 'songsterr' && opened.source.id === source.id;
  if (error && !sameSong) {
    const id = `#/${source.kind === 'flat' ? 'score' : 'songsterr'}/${source.id}`;
    return (
      <Missing
        key={JSON.stringify(source)}
        source={source}
        href={source.kind === 'flat' ? hrefFor.flat(source.id, source.key) : hrefFor.songsterr(source.id, source.part)}
        label="full tab"
        opened={(r) => r === id || r.startsWith(`${id}?`)}
        why={refusal(siteOf(source), error)}
        asking={loading}
        retry={retry}
      />
    );
  }
  if (!opened) return <ScreenSkeleton chordRail={false} />;
  // The address of what's on screen (while another part or song is on its way, still this one's).
  const { score, source: at } = opened;
  const href = at.kind === 'flat' ? hrefFor.flat(at.id, at.key) : hrefFor.songsterr(at.id, score.part ?? at.part);
  const refused = error && source.kind === 'songsterr' ? { part: source.part, why: refusal(siteOf(source), error), asking: loading, retry } : null;
  return (
    <>
      <LoadingBar on={loading} />
      <ScoreView key={score.id} score={score} href={href} known={opened.entry} refused={refused} />
    </>
  );
}

/** What a sideways swipe on the tab page is for: the tab, its words, and the player under them. */
const SWIPED = '.stage, .score-tab, .lyrics-view, .player';

/** A/B for tabs: rows that turn like pages, or a tape that runs past a fixed playhead. */
type TabLayout = 'page' | 'tape';

/** About how wide a chord name is (mono, 14.5px, with its chip's 3px either side), for keeping neighbours apart. */
const chordWidth = (name: string) => name.length * 8.8 + 12;

function useMedia(q: string) {
  const [is, setIs] = useState(() => matchMedia(q).matches);
  useEffect(() => {
    const m = matchMedia(q);
    const on = () => setIs(m.matches);
    on();
    m.addEventListener('change', on);
    return () => m.removeEventListener('change', on);
  }, [q]);
  return is;
}

/** The window is short (under 760 px tall): the tab page tightens its words panel. */
const SHORT = '(max-height: 760px)';
/** A phone on its side (or a window no taller than one): the strings and the player are the page (as in styles.css). */
const FLAT = '(max-height: 500px)';
/** One column a phone's width. */
const NARROW = '(max-width: 640px)';

/** The height between the top of the page (title, settings, facts) and the player: what the tab has. */
function useRoom(centre: RefObject<HTMLElement>): number {
  const [room, setRoom] = useState(0);
  useLayoutEffect(() => {
    const el = centre.current;
    const top = el?.querySelector<HTMLElement>('.screen-top');
    const player = el?.querySelector<HTMLElement>('.player');
    if (!el || !top || !player) return;
    // (Offsets in the column, not on the screen: a page pushed about by the keyboard measures the same.)
    const measure = () => setRoom(Math.max(0, Math.floor(player.getBoundingClientRect().top - top.getBoundingClientRect().bottom)));
    measure();
    const ro = new ResizeObserver(measure);
    for (const e of [el, top, player]) ro.observe(e);
    return () => ro.disconnect();
  }, [centre]);
  return room;
}

/** Where the page was when its part was switched, by Songsterr song id: the next part goes on from there, as it was. */
const partHandoff = new Map<string, { beat: number; playing: boolean; bpm: number | null; sound: Prefs['sound'] }>();
/** What each song's tab was left with this visit, by song: the bar (a beat) and the loop. */
const leftAt = new VisitMap<{ beat: number; loop: { bars: number; at: number | null } }>('tab');

/** How a part followed its recording, as last seen. */
interface LinedUp {
  track: Track;
  sync: NoteSync;
  shown: Shown;
  lyricSync: ReturnType<typeof useSongSync>['lyricSync'];
}
/**
 * Every part lined up this visit, and by song the last one: until a part's own answer is in, the page goes on
 * as it was then, or on the bar times of the part before (parts share their bars), so the place is never lost.
 */
const linedUp = new Map<string, LinedUp>();

/** The tab of a song's chords by ear (src/lib/earScore.ts): what its page knows beside the score, all from the one answer (./EarPage.tsx). */
export interface EarTabView extends EarView {
  /** The catalog song's id. */
  song: string;
  /** The same chords as its chords page has them, by the names of the shapes this tab is played in. */
  sheet: ChordSheet;
  /** The key it sounds in. */
  key: Key | null;
  /** Its words on the recording; null when none go with it. */
  words: LyricLine[] | null;
  /** How the tab came about, in words. */
  said: { brief: string; said: string; why: string };
}

export function ScoreView({
  score,
  href,
  known,
  refused,
  mine,
  ear,
}: {
  score: Score;
  href: string;
  /** The catalog song it belongs to, as found while the score was fetched. */
  known: CatalogEntry | null;
  /** Another part was asked for and didn't come: this one stays. */
  refused: { part: number | undefined; why: string; asking: boolean; retry: () => void } | null;
  /** The visitor's own (nothing is asked of a server by its name). */
  mine?: Own;
  ear?: EarTabView;
}) {
  /* ---------- the recording: only the catalog's checked part follows it, as its build measured ---------- */
  const route = parseRoute(href);
  const pageSource = ear ? ({ kind: 'ear', song: ear.song } as const) : mine ? ({ kind: 'own', song: mine.song } as const) : route.name === 'songsterr' ? ({ kind: 'songsterr', id: route.id, part: score.part ?? route.part } as const) : route.name === 'flat' ? ({ kind: 'flat', id: route.id } as const) : ({ kind: 'other' } as const);
  const ownTitle = score.title.replace(/\s+tabs?$/i, '');
  const synced = useSongSync<NoteSync>(pageSource, 'tab', score.artist, ownTitle, !mine && route.name === 'songsterr' ? score.part : undefined, !mine || mine.song !== null, undefined, ear);
  const song = ear ? `ear-${ear.song}` : score.id.replace(/-\d+$/, '');
  if (synced.sync && synced.track) {
    const l: LinedUp = { track: synced.track, sync: synced.sync, shown: synced.shown, lyricSync: synced.lyricSync };
    linedUp.set(score.id, l);
    linedUp.set(song, l);
  }
  /** Whether (and how) this part follows is still being asked: what was known shows on. */
  const asking = synced.state.kind === 'loading';
  const again = asking ? (linedUp.get(score.id) ?? null) : null;
  const before = asking || synced.shown.pending ? linedUp.get(song) : null;
  const borrowed = !synced.sync && !again && before?.sync.bars.length === score.measures.length ? before : null;
  const held = asking ? (again ?? borrowed) : null;
  const sync = synced.sync ?? again?.sync ?? null;
  const track = synced.track ?? held?.track ?? null;
  const lyricSync = synced.lyricSync ?? held?.lyricSync ?? null;
  const entry = synced.entry ?? known;
  // A catalog song keeps its name there, on every view.
  const title = entry?.title ?? ownTitle;
  const artist = entry?.artist ?? score.artist;
  const shownState = held?.shown ?? synced.shown;
  // Sound dropped anywhere on a catalog song's page becomes its recording (a request, as the form makes); a tab is added as one's own.
  const hit = ear?.hit;
  /** The visitor's own song, which no server knows: a file dropped here is another one. */
  const own = ear?.mine;
  const dragging = useSongDrop(mine ?? (own && { song: null }), own ? null : synced.entry, synced.addRecording, hit?.file?.give);
  const [detail, setDetail] = useState<SongDetail | null>(null);
  useEffect(() => {
    // (The server knows nothing of an old hit.)
    if (!entry || hit || own) return setDetail(null);
    const ctl = new AbortController();
    songDetail(entry.id, ctl.signal).then(setDetail, () => {});
    return () => ctl.abort();
  }, [entry?.id]); // eslint-disable-line react-hooks/exhaustive-deps
  // Coming from another part of the same song: the same place (parts share their bars), the same sound and tempo.
  const songId = score.id.split('-')[1];
  const handoff = useRef(partHandoff.get(songId) ?? null);
  useEffect(() => void partHandoff.delete(songId), [songId]);
  const [prefs, setPrefs] = useState<Prefs>(() => ({
    ...songPrefs<Prefs>('flat:' + score.id, SCORE_DEFAULTS),
    ...(handoff.current && { sound: handoff.current.sound, ...(handoff.current.bpm !== null && { bpm: handoff.current.bpm }) }),
  }));
  useEffect(() => saveSongPrefs('flat:' + score.id, prefs), [score.id, prefs]);
  useEffect(() => pushRecent({ href, title, artist, type: 'tab', ...(hit ? { hit: true as const } : {}) }), [href, title, artist, !hit]); // eslint-disable-line react-hooks/exhaustive-deps
  const [layout, setLayoutState] = useState<TabLayout>(() => load<TabLayout>('tabLayout', 'tape'));
  const setLayout = (l: TabLayout) => {
    save('tabLayout', l);
    setLayoutState(l);
  };
  const set = <K extends keyof Prefs>(k: K, v: Prefs[K]) => setPrefs((p) => ({ ...p, [k]: v }));
  const bpm = prefs.bpm ?? score.bpm;
  const [loopChosen, setLoopBars] = useState(() => leftAt.get(song)?.loop.bars ?? 0);
  const [synthPlaying, setSynthPlaying] = useState(false);

  const events = useMemo(() => score.measures.flatMap((m) => m.events), [score]);
  const sounding = useMemo(() => events.map((e, i) => ({ e, i })).filter((x) => !x.e.rest), [events]);

  /* ---------- the recording, with every tab note placed where it's really played ---------- */
  /** The recording plays (the default when there is one). One that arrives while the synth plays waits until that's paused. */
  const recOn = prefs.sound === 'recording' && (synced.status === 'ready' || !!held) && !!track && !synthPlaying;
  /** …and the tab follows it: lined up and checked (or, until that's known, on the bar times of the part before). */
  const useRec = recOn && (!!sync || !!borrowed);
  /** The recording plays on its own; the tab is read by hand (not lined up with it). */
  const free = recOn && !useRec;
  /** Bars repeat only where the tab knows what's playing: never beside a recording that plays on its own. */
  const loopBars = free ? 0 : loopChosen;
  // While another part of the same song lines up, the recording's rows (the mixer) hold.
  const recRows = recOn || (prefs.sound === 'recording' && synced.status !== 'none' && !!track);
  // Still looking for the recording: the mixer's row keeps its place meanwhile.
  const recPending = prefs.sound === 'recording' && asking && !track;
  // The tab's own notes play instead of the part they were written from (silenced in the speakers only: the mix stays as it is).
  const targetStem = score.melody === 'voice' ? 'vocals' : 'guitar';
  const synthGuitar = useRec && !!prefs.synthGuitar;
  const viewHrefs = useRef<string[]>([href]);
  const rec = useRecording(recOn && track ? audioUrl(track.id) : null, recRows && track ? track.id : null, {
    muted: synthGuitar ? targetStem : null,
    stays: (hash) => viewHrefs.current.some((v) => samePage(v, hash)),
    looking: prefs.sound === 'recording' && asking,
  });

  // While this part lines up (half a minute the first time), the tape stays a tape: on the bar
  // times of a part of the same song already lined up (parts share their bars), else on the
  // notation's own tempo, without the recording's chords and words until the real times come.
  // (A song by ear whose sound isn't kept has its beats all the same: its chords and words stand where they come.)
  const timing = sync ?? borrowed?.sync ?? (ear && !track ? (ear.play.sync as NoteSync | undefined) ?? null : null);

  // Beat ⇄ second map through every placed note and bar line.
  const clock = useMemo(() => {
    if (!timing) return null;
    const pts = sync ? sounding.map(({ e }, k) => ({ beat: e.t, time: sync.times[k] })) : [];
    timing.bars.forEach((t, b) => score.measures[b] && pts.push({ beat: score.measures[b].start, time: t }));
    const end = timing.bars[timing.bars.length - 1] + (score.measures[score.measures.length - 1]?.beats ?? score.beatsPerBar) * timing.secondsPerBeat;
    pts.push({ beat: score.totalBeats, time: end });
    return beatClock(pts);
  }, [sync, timing, sounding, score]);
  // Only the notation: the tape runs on its tempo from 0:00 (nothing of the recording is placed on it).
  const notationClock = useMemo(
    () => (clock ? null : beatClock(tempoPoints(score))),
    [clock, score],
  );
  const tapeClock = clock ?? notationClock;
  // Real start time of every event (rests included), for the tape.
  const eventTimes = useMemo(() => (tapeClock ? events.map((e) => tapeClock.toTime(e.t)) : null), [tapeClock, events]);
  // And of every bar line, on the same map: the bar the playhead is in is the bar the player names.
  const barStarts = useMemo(() => (tapeClock ? barTimes(score, tapeClock.toTime) : null), [tapeClock, score]);

  const [cue, setCueAt] = useState(() => Math.min(score.totalBeats - 0.001, handoff.current?.beat ?? leftAt.get(song)?.beat ?? 0));
  // A loop starts at the cue's bar and follows it (click a note, ← →), except while swiping inside it:
  // then it holds where it is (`loopAt`), so the swipe can't carry the loop along with it.
  const [loopAt, setLoopAt] = useState<number | null>(() => leftAt.get(song)?.loop.at ?? null);
  const setCue = useCallback((b: number, holdLoop = false) => {
    if (!holdLoop) setLoopAt(null);
    // A new cue: whatever Play's lead-in was heading for no longer counts.
    lead.current = null;
    chosen.current = true;
    setCueAt(b);
  }, []);
  /**
   * Somebody chose the cue (a note, a bar, a word): Play leads in to it with a second of the song.
   * Everywhere else (a pause, the timeline, a fresh page) it starts where the clock says.
   */
  const chosen = useRef(false);
  /**
   * What the page shows now, all of one instant: the bar (-1 outside the tab's part of the
   * recording), the beat, the note, the word being sung (line, word), the lyric line whose start
   * times bracket the instant (`at`, and whether it is being `sung`), and the section.
   */
  const [now, setNow] = useState<{ bar: number; beat: number; ev: number; line: number; word: number; at: number; sung: boolean; section: string | null } | null>(null);

  /* ---------- the song's chord sheet on the same recording: its words, chords and key ---------- */
  const chordsHref = entry?.views.find((v) => v.label === 'chords')?.href;
  const asked = useChordSheet(ear ? null : entry, !!track, (shownState.pending || asking) && !!entry && ['synced', 'synced-beats-unreliable', 'synced-approx'].includes(entry.verdicts.chords));
  const { sheet, state: sheetState } = ear ? { sheet: ear.sheet, state: 'ready' as const } : asked;

  // Live synced lyrics from LRCLIB (reconciled with the chord sheet + recording duration so lyrics
  // lock to actual vocals and still appear on Songsterr tabs with no linked chord sheet).
  // (Chords by ear come with their words in place.)
  const lrcKey = !ear && track && lrcKeyOf(track, artist, title);
  const [lrc, setLrc] = useState<SyncedLyricsResponse | null>(() => (lrcKey && lrcKnown.get(lrcKey)) || null);
  const [lrcAsked, setLrcAsked] = useState(() => !!lrcKey && lrcKnown.has(lrcKey));
  useEffect(() => {
    if (!track || !title || !lrcKey) {
      setLrc(null);
      return;
    }
    if (lrcKnown.has(lrcKey)) {
      setLrc(lrcKnown.get(lrcKey)!);
      setLrcAsked(true);
      return;
    }
    const ctl = new AbortController();
    songWords(track, artist, title, ctl.signal)
      .then((words) => !ctl.signal.aborted && setLrc(words))
      .catch(() => !ctl.signal.aborted && setLrc(null))
      .finally(() => !ctl.signal.aborted && setLrcAsked(true));
    return () => ctl.abort();
  }, [lrcKey, title, track?.duration]); // eslint-disable-line react-hooks/exhaustive-deps

  // Where the chord sheet's sections start in the recording (a tab has none of its own, mostly).
  const sheetSections = useMemo(() => (sheet ? sectionTimes(sheet.song.sections, sheet.sync.changes) : []), [sheet]);
  const sectionAtTime = useCallback(
    (t: number) => {
      let label: string | null = null;
      for (const sct of sheetSections) if (sct.t <= t + 1e-3) label = sct.label;
      return label;
    },
    [sheetSections],
  );

  // The words without a sheet's header, notes and chord definitions (display only, as on the chords page),
  // reconciled with LRCLIB's vocal-timed lyrics when available.
  const sheetOnlyLyrics = useMemo(() => {
    if (!sheet || ear) return null;
    const played = new Set(chordSequence(sheet.song.sections).map((c) => c.id));
    return sheetLyrics(displaySections(sheet.song.sections, played).shown, sheet.sync.changes);
  }, [sheet, !!ear]); // eslint-disable-line react-hooks/exhaustive-deps
  const lyricsInfo = useMemo(() => {
    const ls = lyricSync && measuredWith(lyricSync, lrc?.lines) ? lyricSync : null;
    // If the build detected an instrumental karaoke track or vocals that don't match LRCLIB,
    // prefer the sheet's own chord-anchored lyrics rather than misplacing LRCLIB text.
    const usableLrc = ls && (ls.status === 'instrumental' || ls.status === 'mismatched') ? null : lrc?.lines ?? null;
    const rec = reconcileLyrics(usableLrc, sheetOnlyLyrics, {
      ...(ls && (ls.status === 'matched' || ls.status === 'cover-aligned') ? { offsetSec: ls.offsetSec, scale: ls.scale } : {}),
      sectionAt: (t) => sectionAtTime(t) ?? '',
    });
    return rec.lines.length ? rec : null;
  }, [lrc, sheetOnlyLyrics, sectionAtTime, lyricSync]);
  const lyrics = (ear ? ear.words : lyricsInfo?.lines) ?? null;
  // The sheet's chords at sounding pitch (its capo undone, moved to the recording as the chords page
  // moves them, nothing else): the tab is at real pitch.
  const marks = useMemo(() => {
    if (!sheet) return null;
    const { sections, key } = sheet.song;
    return chordTimeline(soundingNames(chordSequence(sections).map((c) => c.chord), sheet.sounding, key), sheet.sync.changes);
  }, [sheet]);
  const chords = prefs.chords && marks?.length && clock ? marks : null;
  // Room for the names is kept from the start whenever they're expected (a chords view is linked
  // and the sheet may still come), so the staff stays put; once it can't come, the room goes.
  const sheetComing = sheetState === 'waiting' || sheetState === 'pending';
  // The words and chords ride on the recording's time (the chords' own checked alignment); the
  // tape's lanes need the tab's time too, so they're there only when the tab follows.
  // A catalog song's recording and its line-up are on their way: what they'll bring keeps its place from the start.
  const looking = asking || shownState.pending;
  const voiceComing = !!entry && looking && !timing && score.melody !== 'instrument' && prefs.sound === 'recording' && !['none', 'unsynced'].includes(entry.verdicts.tab);
  const lrcComing = !ear && !!entry && !lrc && !lrcAsked && (looking || !!track) && !['none', 'fail'].includes(entry.verdicts.recording);
  const wordsKnown = !!marks?.length || (!!chordsHref && sheetComing);
  const chordsKnown = wordsKnown && (!!timing || sheetComing);
  const chordLane = prefs.chords && chordsKnown;
  // The words, a line at a time: offered whenever the song's words are (or are on their way).
  const lyricsKnown = !!lyrics?.length || (!sheet && wordsKnown) || lrcComing;
  const lyricsOn = prefs.lyrics && lyricsKnown;
  // For checking the words' timing from the console while developing (times only).
  if (import.meta.env.DEV) Object.assign(window, { __lyr: lyrics?.map((l) => ({ start: l.start, end: l.end, section: l.section })) ?? null });
  const sectionAtBar = useCallback(
    (b: number) => {
      if (score.sections?.length) {
        let label: string | null = null;
        for (const sct of score.sections) if (sct.measure <= b) label = sct.label.toLowerCase();
        return label;
      }
      return clock && sheetSections.length ? sectionAtTime(clock.toTime(score.measures[b].start)) : null;
    },
    [score, clock, sheetSections, sectionAtTime],
  );
  /** The section at an instant: by the recording's time when the sheet says, else by the bar. */
  const sectionAt = useCallback(
    (t: number | null, bar: number) => (t !== null && sheetSections.length ? sectionAtTime(t) : bar >= 0 ? sectionAtBar(bar) : null),
    [sheetSections, sectionAtTime, sectionAtBar],
  );
  /** The tab covers this moment of the recording (a little slack at its ends). */
  const inTab = useCallback((t: number) => !!clock && t >= clock.start - 0.2 && t <= clock.end + 0.2, [clock]);
  const tab = useRef<TabHandle>(null);
  const tape = useRef<TapeHandle>(null);
  const player = useRef<ScorePlayer | null>(null);
  /** Whether there is a recording is still being looked up: Play waits for the answer (a request can take minutes, and the synth plays meanwhile). */
  const recordLoading = prefs.sound === 'recording' && !recOn && !synthPlaying && asking;
  const [pendingPlay, setPendingPlay] = useState(false);
  const pendingPlayRef = useRef(false);
  const armPendingPlay = useCallback((on: boolean) => {
    pendingPlayRef.current = on;
    setPendingPlay(on);
  }, []);
  // (While it's looked up, the song may be playing on from the view before this one.)
  const playing = recOn ? rec.playing : recordLoading ? pendingPlay || rec.playing : synthPlaying;
  const live = useRef(false);
  live.current = playing;

  // Past the tab's last note the last bar is still the bar (not the first): the tape still shows it.
  const barOf = useCallback((beat: number) => barAt(score, beat), [score]);
  const cueBar = barOf(cue);
  // (Kept as it changes: the part that comes next reads it before this one is gone.)
  useEffect(() => void leftAt.set(song, { beat: cue, loop: { bars: loopChosen, at: loopChosen ? (loopAt ?? cueBar) : null } }), [song, cue, cueBar, loopChosen, loopAt]);
  const loopBar = Math.min(loopAt ?? cueBar, score.measures.length - 1);
  const loop = useMemo(() => {
    if (!loopBars) return null;
    const from = score.measures[loopBar].start;
    const last = score.measures[Math.min(score.measures.length - 1, loopBar + loopBars - 1)];
    return { from, to: last.start + last.beats };
  }, [loopBars, loopBar, score]);

  /**
   * Show one instant everywhere: cursor, tape, bar counter, highlighted note and chord, the words
   * and the section. `pos` is the tab's beat (null outside the tab's part of the recording),
   * `time` the recording's second (worked out from the beat when not given).
   */
  /**
   * Where the last Play was for (the cue's beat, null outside the tab, and its moment): Play
   * starts a second before it, and until it's reached a pause leaves the cue be, and the words
   * hold its line.
   */
  const lead = useRef<{ beat: number | null; time: number | null } | null>(null);
  const last = useRef('');
  const seeksNow = useRef(rec.seeks);
  seeksNow.current = rec.seeks;
  const seeksShown = useRef(0);
  /** Turning back, a loop starts a hair before its first note: that hair is the loop's first beat, not the bar before it. */
  const turning = useCallback((t: number) => !!loop && !!clock && live.current && inLoopTurn(t, clock.toTime(loop.from)), [loop, clock]);
  const show = useCallback(
    (at: number | null, time?: number | null) => {
      const real = time ?? (at !== null && clock ? clock.toTime(at) : null);
      const turn = real !== null && turning(real);
      const pos = turn ? loop!.from : at;
      const t = turn ? clock!.toTime(loop!.from) : real;
      // The tape on the notation's tempo alone (still lining up) still follows the cue.
      const tapeT = real ?? (pos !== null && notationClock ? notationClock.toTime(pos) : null);
      // The words: during Play's lead-in second, the cued moment's line (the one shown paused).
      const l = lead.current;
      const lt = t !== null && live.current && l?.time != null && t < l.time && t > l.time - 1.3 ? lyricTime(t, l.time) : t;
      // (A jump on the page layout brings its row back in sight, however short the jump.)
      const n = seeksNow.current();
      tab.current?.moveCursor(pos, n !== seeksShown.current);
      seeksShown.current = n;
      tape.current?.moveTo(tapeT);
      const bar = pos === null ? -1 : barOf(pos);
      const beat = pos === null ? -1 : Math.floor(pos - score.measures[bar].start);
      let ev = -1;
      if (pos !== null) for (let i = 0; i < events.length && events[i].t <= pos + 1e-6; i++) if (!events[i].rest && pos < events[i].t + events[i].dur) ev = i;
      // The words being sung now, in either mode: the synth's beat maps to the record's time too.
      const { line, word } = lyrics && lt !== null ? lyricAt(lyrics, lt) : { line: -1, word: -1 };
      const { line: near, sung } = lyrics && lt !== null ? lineAt(lyrics, lt) : { line: -1, sung: false };
      const chord = chords && t !== null ? chordAt(chords, t) : -1;
      const section = sectionAt(t, bar);
      const key = `${bar}|${beat}|${ev}|${line}|${word}|${near}|${sung}|${section}|${chord}|${live.current}`;
      if (key !== last.current) {
        last.current = key;
        // Highlights go straight to the DOM: re-rendering hundreds of notes per beat is wasted work.
        tab.current?.highlight(ev, chord, live.current);
        tape.current?.highlight(ev, line, word, near, chord, live.current);
        setNow({ bar, beat, ev, line, word, at: near, sung, section });
      }
    },
    [clock, notationClock, turning, loop, barOf, score, events, lyrics, chords, sectionAt],
  );
  /** Show a moment of the recording (in or out of the tab). */
  const showTime = useCallback((t: number) => show(inTab(t) && clock ? Math.max(0, clock.toBeat(t)) : null, t), [show, inTab, clock]);

  /* recording */
  // The loop turns back where play runs over its end; a jump past it (the timeline, a lyric
  // outside the tab) plays on from there instead of bouncing back.
  // Ran over, not jumped (see loopWraps): a seek in between is a jump, anything else is playback.
  const prevT = useRef<{ t: number; seeks: number } | null>(null);
  // Synth guitar over backing: plays the tab's exact Karplus-Strong notes locked to rec.now(), in
  // place of the matched stem (guitar, or vocals on a vocal-melody arrangement), so what you
  // see on the tab is literally what you hear over the band (once that stem can be silenced).
  const synthGuitarOn = synthGuitar && !!clock && rec.stems.active && !rec.stems.loading;

  const lastPlucked = useRef<{ idx: number; seeks: number }>({ idx: -1, seeks: -1 });
  useEffect(() => {
    if (!rec.playing || !synthGuitarOn) lastPlucked.current = { idx: -1, seeks: -1 };
  }, [rec.playing, synthGuitarOn]);

  useFrames(useRec && rec.playing, () => {
    if (!clock) return;
    const t = rec.now();
    const seeks = rec.seeks();
    const p = prevT.current;
    prevT.current = { t, seeks };
    // Play has reached the moment it was started for: the lead-in is over.
    if (lead.current?.time != null && t >= lead.current.time) lead.current = null;
    // (A loop on the song's last bars turns back a hair before the recording runs out.)
    if (loop && loopWraps(p, t, seeks, Math.min(clock.toTime(loop.to), rec.duration ? rec.duration - 0.12 : Infinity))) {
      const back = clock.toTime(loop.from) - LOOP_LEAD;
      rec.seek(back);
      prevT.current = { t: back, seeks: rec.seeks() };
      lastPlucked.current = { idx: -1, seeks: rec.seeks() };
      return;
    }
    if (inTab(t)) followed.current = Math.max(0, clock.toBeat(t));
    if (synthGuitarOn && eventTimes) {
      const lp = lastPlucked.current;
      // Find the latest sounding note whose time <= t + 0.02s
      let lo = 0;
      let hi = sounding.length - 1;
      let cur = -1;
      while (lo <= hi) {
        const mid = (lo + hi) >> 1;
        if (eventTimes[sounding[mid].i] <= t + 0.02) {
          cur = mid;
          lo = mid + 1;
        } else hi = mid - 1;
      }
      if (lp.seeks !== seeks || cur < lp.idx) {
        lastPlucked.current = { idx: cur, seeks };
      } else if (cur > lp.idx) {
        const from = Math.max(lp.idx + 1, cur - 3);
        const ctxA = audio();
        const at = ctxA.currentTime + 0.01;
        for (let k = from; k <= cur; k++) {
          const ev = sounding[k].e;
          if (Math.abs(t - eventTimes[sounding[k].i]) > 0.25) continue;
          const durSec = Math.max(0.18, Math.min(2.5, (ev.dur * (timing?.secondsPerBeat ?? 0.5)) / Math.max(0.25, rec.rate)));
          ev.notes.forEach((n, ni) => {
            if (n.tied) return;
            if (n.dead) return chuck(at, 0.3);
            const midi = soundingMidi(score, n);
            if (Number.isFinite(midi)) pluck(midi, at + ni * 0.012, 0.22, durSec);
          });
        }
        lastPlucked.current = { idx: cur, seeks };
      }
    }
    showTime(t);
  });
  useEffect(() => {
    if (!rec.playing) prevT.current = null;
  }, [rec.playing]);
  // It turns out that this part can't be lined up: the tab stands at the bar that was being played, not where it was opened.
  const followed = useRef<number | null>(null);
  useEffect(() => {
    if (!free || followed.current === null) return;
    const at = score.measures[barOf(followed.current)].start;
    followed.current = null;
    setCue(at, true);
    chosen.current = false;
    show(at);
  }, [free]); // eslint-disable-line react-hooks/exhaustive-deps
  // The record on its own (the tab not lined up): the words still follow it, through the chords'
  // checked alignment; the tab's cue stays where it was put.
  const lastFree = useRef('');
  useFrames(free && rec.playing && !!lyrics, () => {
    const t = rec.now();
    const { line, word } = lyricAt(lyrics!, t);
    const { line: at, sung } = lineAt(lyrics!, t);
    const section = sectionAtTime(t);
    const key = `${line}|${word}|${at}|${sung}|${section}`;
    if (key === lastFree.current) return;
    lastFree.current = key;
    setNow((n) => ({ bar: n?.bar ?? cueBar, beat: -1, ev: n?.ev ?? -1, line, word, at, sung, section }));
  });

  /* synth (the notation's own rhythm) */
  // A drag or swipe over the playing synth moves only the cue; it starts again once, when that settles, with no count-in.
  const playSynthRef = useRef<(from: number, countIn?: boolean) => void>(() => {});
  const scrub = useMemo(() => new Scrub<number>((b) => playSynthRef.current(b, false)), []);
  const stopSynth = useCallback(() => {
    scrub.cancel();
    if (player.current?.playing) hushStrings();
    player.current?.stop();
    setSynthPlaying(false);
    leaveFloor(floorRef.current);
  }, [scrub]);
  // Something else starts sounding: the synth pauses where it is, as if the button had been pressed.
  const pauseRef = useRef(stopSynth);
  const floorRef = useRef(() => pauseRef.current());
  const playSynth = useCallback(
    (from: number, countIn = true) => {
      scrub.cancel();
      player.current?.stop();
      takeFloor(floorRef.current, true);
      const p = new ScorePlayer(events, score.tuning.map((m) => m + (score.capo ?? 0)), score.totalBeats, score.beatsPerBar, { bpm, written: score.bpm, tempoMap: score.tempoMap, click: prefs.click, loop }, () => {
        leaveFloor(floorRef.current);
        setSynthPlaying(false);
        setNow(null);
      });
      player.current = p;
      // A count-in only when it's switched on (and the start asks for one: never after a scrub).
      p.start(from, countIn && prefs.countIn);
      setSynthPlaying(true);
    },
    [events, score, bpm, prefs.click, prefs.countIn, loop, scrub],
  );
  playSynthRef.current = playSynth;
  /** Part of a gesture over the playing synth: silent meanwhile (like a dragged tape), the cue follows. */
  const scrubSynth = useCallback(
    (b: number, settleByItself: boolean) => {
      player.current?.stop();
      scrub.move(b, settleByItself);
    },
    [scrub],
  );
  useEffect(() => {
    const p = player.current;
    if (!p) return;
    p.opts.click = prefs.click;
    p.setLoop(loop);
  }, [prefs.click, loop]);
  useEffect(() => {
    player.current?.setBpm(bpm);
  }, [bpm]);
  useEffect(
    () => () => {
      scrub.cancel();
      player.current?.stop();
      leaveFloor(floorRef.current);
    },
    [scrub],
  );
  // During the count-in the cue is still where it is; during a scrub, where the gesture is.
  useFrames(synthPlaying, () => {
    const pos = player.current?.position() ?? null;
    if (pos !== null && lead.current?.beat != null && pos >= lead.current.beat) lead.current = null;
    show(scrub.target ?? pos ?? cue);
    const left = leftAt.get(song);
    if (left && pos !== null) leftAt.set(song, { ...left, beat: pos });
  });
  // "play: synth" chosen: the recording stops.
  const recWas = useRef(recOn);
  useEffect(() => {
    if (recWas.current && !recOn) rec.pause();
    recWas.current = recOn;
  }, [recOn]); // eslint-disable-line react-hooks/exhaustive-deps
  const setSound = (k: Prefs['sound']) => {
    if (k === 'recording' && synthPlaying) toggle();
    // The synth goes on from the bar being heard.
    if (k === 'synth' && useRec && clock && rec.playing && inTab(rec.now())) {
      setCue(score.measures[Math.max(0, barOf(clock.toBeat(rec.now())))].start, true);
      chosen.current = false;
    }
    set('sound', k);
  };

  /*
   * With the recording, the paused audio is where the page is: every cue (a clicked note, a bar,
   * Esc, the timeline, a swipe) moves it there too, so the time, bar, section, timeline and words
   * all describe one instant, and play starts from it. On a fresh page that's the tab's first bar.
   */
  const placed = useRef<unknown>(null);
  useEffect(() => {
    if (!useRec) placed.current = null;
    if (!useRec || !clock || !rec.ready || placed.current === clock) return;
    placed.current = clock;
    // It is playing (it was, when the view or the part changed): only what's drawn is new.
    if (rec.playing) return;
    // Somebody was somewhere in this recording this visit (here, or on its chords): there again.
    const at = synthUsed.current ? null : rec.place();
    synthUsed.current = false;
    if (at !== null) {
      if (inTab(at)) {
        setCue(Math.min(score.totalBeats - 0.001, Math.max(0, clock.toBeat(at))), true);
        chosen.current = false;
      }
      last.current = '';
      showTime(at);
      return;
    }
    // (The tab's first bar is only where the page starts; any other was somebody's.)
    rec.seek(clock.toTime(cue), false, cue === 0);
    last.current = '';
    show(cue, clock.toTime(cue));
  }, [useRec, clock, rec.ready]); // eslint-disable-line react-hooks/exhaustive-deps
  const synthUsed = useRef(false);
  useEffect(() => {
    if (synthPlaying) synthUsed.current = true;
  }, [synthPlaying]);

  const start = useCallback(
    (beat: number) => {
      stepped.current = null;
      if (free) {
        rec.play();
        return;
      }
      // To a note somebody chose, a second of the song first, so it's heard coming; else exactly from
      // where the clock is. From the very end (the recording ran out), from the cue again.
      if (useRec && clock) {
        const t = rec.now();
        const at = rec.duration > 0 && t >= rec.duration - END_SLACK ? clock.toTime(beat) : t;
        const from = recPlayStart(clock.toTime(beat), t, rec.duration, chosen.current ? 1 : 0);
        lead.current = chosen.current ? { beat: inTab(at) ? Math.max(0, clock.toBeat(at)) : null, time: at } : null;
        chosen.current = false;
        if (Math.abs(from - t) > 0.005) rec.seek(from);
        rec.play();
      } else {
        lead.current = { beat, time: null };
        playSynth(Math.min(Math.max(0, beat), Math.max(0, score.totalBeats - 0.1)));
      }
    },
    [free, useRec, clock, rec, playSynth, inTab, score.totalBeats],
  );

  // Play was pressed while the recording was looked up: it starts now that it's here, or the synth when there is none.
  useEffect(() => {
    if (!pendingPlayRef.current || recordLoading || (recOn && !rec.ready)) return;
    armPendingPlay(false);
    if (!playing) start(cue);
  }, [recordLoading, recOn, rec.ready, cue, start, playing, armPendingPlay]);
  // The synth was playing when the part changed: this one plays on from there.
  useEffect(() => {
    if (handoff.current?.playing && handoff.current.sound === 'synth') playSynth(handoff.current.beat, false);
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  const toggle = useCallback(() => {
    stepped.current = null;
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
      // The record on its own: play / pause where it is; the tab's cue stays where you put it.
      if (rec.playing) rec.pause();
      else rec.play();
      return;
    }
    if (playing) {
      const l = lead.current;
      lead.current = null;
      const t = useRec && clock ? rec.now() : null;
      const pos = t !== null ? (turning(t) ? loop!.from : inTab(t) && clock ? Math.max(0, clock.toBeat(t)) : null) : (scrub.target ?? player.current?.position() ?? null);
      if (useRec) rec.pause();
      else stopSynth();
      // Paused, the cue goes back to the start of the bar being played (the audio too): play starts
      // there. In the lead-in second play hasn't reached the cue yet: it stays, and so does the audio.
      const next = pausedTabCue({ cue, from: l?.beat ?? null, pos, barStart: pos !== null ? score.measures[barOf(pos)].start : null });
      const inLead = !!l && (t !== null && l.time !== null ? t < l.time - 1e-3 : pos === null || (l.beat !== null && pos < l.beat));
      if (useRec && clock) {
        if (inLead && l?.time != null) rec.seek(l.time);
        else if (pos !== null) rec.seek(clock.toTime(next));
      }
      const wasChosen = inLead;
      if (next !== cue) setCue(next, true);
      // Paused before the note it was leading in to: the next Play leads in to it again.
      chosen.current = wasChosen;
    } else start(cue);
  }, [recordLoading, armPendingPlay, playing, free, useRec, rec, stopSynth, score, start, cue, clock, inTab, turning, loop, barOf, setCue, scrub]);

  pauseRef.current = () => (synthPlaying ? toggle() : stopSynth());

  const seek = useCallback(
    (e: ScoreEvent) => {
      stepped.current = null;
      setCue(e.t);
      // (The record on its own goes on: the tab isn't lined up with it, only the cue moves.)
      if (playing && !recordLoading && !free) {
        if (useRec && clock) rec.seek(clock.toTime(e.t) - 0.05);
        else playSynth(e.t);
        return;
      }
      if (useRec && clock) rec.seek(clock.toTime(e.t));
      show(e.t);
      if (playing) return;
      audio();
      const t = audio().currentTime + 0.02;
      e.notes.filter((n) => !n.tied).forEach((n) => (n.dead ? chuck(t, 0.35) : pluck(soundingMidi(score, n), t, 0.45, 1.4)));
    },
    [playing, recordLoading, free, useRec, clock, rec, playSynth, show, score, setCue],
  );

  // Clicking a chord name, a word or a line of the words jumps to that moment of the recording.
  const seekTime = useCallback(
    (t: number) => {
      stepped.current = null;
      // The record on its own: a line of the words goes there in the recording.
      if (free) return rec.seek(Math.max(0, t));
      if (!clock) return;
      lead.current = null;
      const beat = Math.min(score.totalBeats - 0.001, Math.max(0, clock.toBeat(t)));
      if (useRec) {
        const target = Math.max(0, playing ? t - 0.05 : t);
        rec.seek(target);
        if (inTab(t)) setCue(beat);
        showTime(target);
        return;
      }
      // The synth plays only the tab: a moment outside it goes to the tab's nearest end.
      setCue(beat);
      if (playing && !recordLoading) playSynth(beat);
    },
    [clock, score, playing, recordLoading, useRec, free, rec, playSynth, inTab, showTime, setCue],
  );

  /** Where the page is now: the recording's position (in the tab or not), or the synth's (paused, its cue). */
  const showHere = useCallback(() => {
    last.current = '';
    // Before the audio is put on the cue (it loads at 0:00), the page shows the cue, not 0:00.
    if (useRec && clock) showTime(rec.playing || placed.current === clock ? rec.now() : clock.toTime(cue));
    else show((synthPlaying ? (scrub.target ?? player.current?.position()) : null) ?? cue);
  }, [useRec, clock, rec, showTime, show, cue, synthPlaying, scrub]);
  // Another part, another layout, the real times: drawn at the place that's playing from its first picture on.
  useLayoutEffect(() => {
    if (playing) showHere();
  }, [layout, tapeClock]); // eslint-disable-line react-hooks/exhaustive-deps

  // A fresh tab view (layout switch, chords arriving) has no highlights yet: always redraw them.
  useEffect(() => {
    if (!playing) showHere();
  }, [cue, playing, layout, clock, chords, lyrics, useRec]); // eslint-disable-line react-hooks/exhaustive-deps

  /** The bar to step from: the one the page is in, or (outside the tab) the one before / after it. */
  const barNow = () => {
    if (now && now.bar >= 0) return now.bar;
    if (now && useRec && clock) return rec.now() < clock.start ? -1 : score.measures.length;
    return cueBar;
  };

  /** Go to a beat of the tab, playing or paused. */
  /** `scrubbing`: part of a drag ('drag') or a swipe ('swipe'): a playing synth only moves its cue until it settles. */
  const goBeat = useCallback(
    (b: number, leadIn = 0.05, countIn = true, holdLoop = false, scrubbing?: 'drag' | 'swipe') => {
      setCue(b, holdLoop);
      if (useRec && clock) {
        const target = Math.max(0, clock.toTime(b) - (playing ? leadIn : 0));
        rec.seek(target, !!scrubbing);
        show(b, target);
      } else if (free) {
        show(b);
      } else if (playing && !recordLoading) {
        if (scrubbing) scrubSynth(b, scrubbing === 'swipe');
        else playSynth(b, countIn);
      }
    },
    [useRec, free, clock, rec, playing, recordLoading, show, playSynth, scrubSynth, setCue],
  );

  const toBar = (d: number) => goBeat(score.measures[Math.max(0, Math.min(score.measures.length - 1, barNow() + d))].start);

  /* ---------- swipe sideways over the tab or the player ---------- */
  const [swipe, setSwipe] = useSwipeMode();
  const centre = useRef<HTMLDivElement>(null);
  // Note starts (a bar's start where a part has no notes to step through).
  const onsets = useMemo(() => {
    const ts = [...new Set(events.filter((e) => !e.rest && !e.notes.every((n) => n.tied)).map((e) => e.t))].sort((a, b) => a - b);
    return ts.length ? ts : score.measures.map((m) => m.start);
  }, [events, score]);
  // Where the last step went: quick steps build on it before the audio or the page catch up.
  const stepped = useRef<{ beat: number; at: number } | null>(null);
  const posNow = () => {
    if (useRec && clock) {
      const t = rec.now();
      return t > clock.end + 0.2 ? score.totalBeats + 1 : clock.toBeat(t);
    }
    return scrub.target ?? (synthPlaying ? (player.current?.position() ?? cue) : cue);
  };
  /** A finger moves the tape itself: the moment `t` under the playhead (the recording's, or the notation's own). */
  const tapeTo = (t: number) => {
    const c = tapeClock!;
    const lo = loop ? c.toTime(loop.from) : 0;
    const hi = loop ? c.toTime(loop.to) - 0.05 : useRec ? (rec.duration || c.end + 1) - 0.05 : c.end - 0.02;
    const at = Math.max(lo, Math.min(hi, t));
    if (loop && loopAt === null) setLoopAt(loopBar);
    if (useRec && clock) {
      rec.seek(at, true);
      if (inTab(at)) setCue(Math.min(score.totalBeats - 0.001, Math.max(0, clock.toBeat(at))), true);
      showTime(at);
    } else {
      const b = Math.min(score.totalBeats - 0.001, Math.max(0, c.toBeat(at)));
      setCue(b, true);
      if (synthPlaying) scrubSynth(b, false);
      show(b);
    }
    chosen.current = false;
    return at;
  };
  const tapeToRef = useRef(tapeTo);
  tapeToRef.current = tapeTo;
  /** Swiping notes, the tape comes to rest on one: slid there, not jumped. */
  const restOnNote = (from: number) => {
    const c = tapeClock!;
    if (from < c.start - 0.2 || from > c.end + 0.2) return rest();
    const b = c.toBeat(from);
    const near = onsets.reduce((a, o) => (Math.abs(o - b) < Math.abs(a - b) ? o : a), onsets[0]);
    const to = c.toTime(near);
    const t0 = performance.now();
    const go = () => {
      const k = Math.min(1, (performance.now() - t0) / 160);
      tapeToRef.current(k < 1 ? from + (to - from) * (1 - (1 - k) ** 2) : to + 0.002);
      if (k < 1) resting.current = requestAnimationFrame(go);
      else rest();
    };
    resting.current = requestAnimationFrame(go);
  };
  const resting = useRef(0);
  const rest = () => {
    resting.current = 0;
    if (recOn) rec.commitSeek();
    else scrub.settle();
  };
  const swipes: SwipeHandlers = {
    grab: () => {
      if (resting.current) cancelAnimationFrame(resting.current);
      resting.current = 0;
      stepped.current = null;
      // Silent while a finger has it, like a tape held by hand (not a record the tab isn't lined up with).
      if (useRec) rec.grab();
    },
    follow: (target) => {
      if (!target.closest('.stage') || !tapeClock) return null;
      const from = useRec ? rec.now() : tapeClock.toTime(posNow());
      let at = from;
      return {
        move: (px) => void (at = tapeToRef.current(tape.current?.pulled(from, px) ?? from - px / TAPE_PX)),
        end: () => (swipe === 'notes' ? restOnNote(at) : undefined),
      };
    },
    step: (n) => {
      let at = posNow();
      const s = stepped.current;
      // Build consecutive rapid swipe steps directly on the last stepped beat so changing direction
      // never jumps backwards to a lagging audio clock.
      if (s && performance.now() - s.at < 400) at = s.beat;
      // Inside a loop, steps stay inside it.
      const b = stepThrough(onsets, at, n, loop?.from ?? -Infinity, loop ? loop.to - 0.01 : Infinity);
      if (b === null) return;
      stepped.current = { beat: b, at: performance.now() };
      if (loop && loopAt === null) setLoopAt(loopBar);
      goBeat(b, 0, false, true, 'swipe');
    },
    seconds: (sec) => {
      stepped.current = null;
      if (free) {
        const hi = (rec.duration || Infinity) - 0.05;
        const t = Math.max(0, Math.min(hi, rec.now() + sec));
        rec.seek(t, true);
        return;
      }
      if (useRec && clock) {
        const lo = loop ? clock.toTime(loop.from) : 0;
        const hi = loop ? clock.toTime(loop.to) - 0.05 : (rec.duration || clock.end + 1) - 0.05;
        const t = Math.max(lo, Math.min(hi, rec.now() + sec));
        rec.seek(t, true);
        if (loop && loopAt === null) setLoopAt(loopBar);
        if (inTab(t)) setCue(Math.min(score.totalBeats - 0.001, Math.max(0, clock.toBeat(t))), true);
        showTime(t);
        return;
      }
      // The synth: seconds at its tempo. While it plays it restarts once the swipe settles.
      const lo = loop?.from ?? 0;
      const hi = (loop?.to ?? score.totalBeats) - 0.001;
      const b = Math.max(lo, Math.min(hi, posNow() + (sec * bpm) / 60));
      if (loop && loopAt === null) setLoopAt(loopBar);
      setCue(b, true);
      if (synthPlaying && !recordLoading) scrubSynth(b, true);
    },
    settle: () => {
      if (!resting.current) rest();
    },
  };
  useSwipe(centre, swipe, SWIPED, swipes);
  useFinger(centre, swipe, SWIPED, swipes);

  const mixing = recOn && rec.stems.active;
  useMixerKeys(rec.stems, mixing);
  useEffect(() => {
    const on = (e: KeyboardEvent) => {
      if (!pageKey(e)) return;
      if (e.code === 'Space') {
        e.preventDefault();
        // (Held down, it's still one press.)
        if (!e.repeat) toggle();
      } else if (e.key === 'ArrowRight') toBar(1);
      else if (e.key === 'ArrowLeft') toBar(-1);
      else if (e.key === 'Escape') {
        // Back to the start of the tab (with the recording, that moment of it).
        stopSynth();
        armPendingPlay(false);
        rec.pause();
        lead.current = null;
        setCue(0);
        chosen.current = false;
        if (useRec && clock) {
          rec.seek(clock.toTime(0));
          last.current = '';
          show(0, clock.toTime(0));
        }
      }
    };
    addEventListener('keydown', on);
    return () => removeEventListener('keydown', on);
  }, [toggle, toBar, stopSynth, armPendingPlay, rec, useRec, clock, show]);

  // The stages are memoised (hundreds of notes): hand them the same objects until these change.
  const tabChords = useMemo(() => (chords && clock ? { marks: chords, beatOf: clock.toBeat } : null), [chords, clock]);
  const tapeSpan = useMemo(() => (clock ? { from: clock.start, to: clock.end } : null), [clock]);
  const tapeLoop = useMemo(() => (loop && tapeClock ? { from: tapeClock.toTime(loop.from), to: tapeClock.toTime(loop.to) } : null), [loop, tapeClock]);

  // The song's set of views, as on its chords and tab pages: this transcription is its "full tab"
  // (or, for one of its other transcriptions, what that adds: "acoustic").
  const rel = useRelated(mine || hit || own ? null : artist, title);
  const [kept, off] = [useOwn(), useRefused()];
  const ssId = route.name === 'songsterr' ? route.id : null;
  const otherOne = rel?.songsterr?.others.find((o) => o.id === ssId);
  const views = useMemo(
    () => songViews({ title, entry, ug: rel?.views ?? [], songsterr: rel?.songsterr ?? null, own: ownViews(kept, entry, off), byEar: !!earPage(entry, off), outside: (h) => outside(kept, entry, h, off), current: { href, label: otherOne ? otherLabel(otherOne.title, title) : ear ? 'tab' : 'full tab' } }),
    [title, entry, rel, href, otherOne, kept, off],
  );
  viewHrefs.current = [href, ...[...views.main, ...views.more, ...(entry?.views ?? []), ...(entry?.alsoTabs ?? [])].map((v) => v.href), ...(mine ? [hrefFor.own(mine.id)] : [])];
  const flat = useMedia(FLAT);
  // On its side a big phone is as wide as a small desktop window, but the strings need its whole width.
  const roomy = useRails();
  const rails = flat ? 'none' : roomy;
  const wide = rails !== 'none';
  // Under the tape, the words panel shows two lines to come; in a short window (with the sung
  // pitch lane, the tape is taller) one, so the tape, the words and the player never overlap.
  const tapeAfter = useMedia(SHORT) && score.melody !== 'instrument' ? 1 : 2;
  const narrow = useMedia(NARROW);
  const phone = narrow || flat;
  const room = useRoom(centre);
  const tuned = !!hit?.tune;
  // A written tune has its words under its notes, a syllable each.
  const under = useMemo(() => (tuned && ear?.words && clock ? syllables(ear.words, sounding.map((s) => s.e), clock.toBeat) : null), [tuned, ear?.words, clock, sounding]);
  const page = useMemo(() => pageShape({ room, strings: score.tuning.length, chords: chordLane, words: lyricsOn && !under, under: lyricsOn && !!under }), [room, score.tuning.length, chordLane, lyricsOn, under]);
  const [setupOpen, toggleSetup] = useSetupRail(wide);
  const railRef = useRef<HTMLElement>(null);
  useWholeRail(railRef, `${wide}|${setupOpen}`);
  const [adjust, setAdjust] = useState(false);
  // One column: the "adjust" panel floats over the tab and ends above the player, scrolling inside.
  const panelRef = useRef<HTMLDivElement>(null);
  // (On its side it takes all the height there is: a row more.)
  useWholeRail(panelRef, `${wide}|${adjust}|${flat}`, () => (dockTop() ?? 0) + (flat ? 8 : 0) || null);
  // Esc or a click outside closes it, and focus goes back to "adjust".
  const adjustRef = useRef<HTMLButtonElement>(null);
  useDismiss(!wide && adjust, () => setAdjust(false), panelRef, adjustRef);
  // On a phone held upright it ends the views' line, where every view of a song has it.
  const compact = useCompact();
  const adjustButton = (
    <button ref={adjustRef} className={`text-btn adjust ${adjust ? 'on' : ''}`} onClick={() => setAdjust(!adjust)} aria-expanded={adjust}>
      {adjust ? 'done' : 'adjust'}
    </button>
  );
  const loopSaid = loopBars > 1 ? `Bars ${barName(score, loopBar)}–${barName(score, Math.min(score.measures.length - 1, loopBar + loopBars - 1))} repeat` : `Bar ${barName(score, loopBar)} repeats`;
  const loopFor = (n: number) => {
    // The bars being heard now, not the ones Play was pressed at.
    setLoopAt(n && playing ? Math.max(0, Math.min(score.measures.length - 1, barNow())) : null);
    setLoopBars(n);
  };
  const bar = now ? now.bar : cueBar;
  const sectionNow = now ? now.section : sectionAtBar(cueBar);
  // Said in the facts line: what follows what (src/lib/songs.ts shownFor). The synth chosen on purpose needs no word.
  const statusShown = prefs.sound === 'synth' && !shownState.pending ? null : shownState.status ? shownState : null;

  const parts = useMemo(() => partNames(score.tracks?.map((t) => t.name) ?? []), [score.tracks]);
  const partNow = score.part !== undefined && score.tracks ? parts[score.tracks.findIndex((t) => t.index === score.part)] ?? '' : '';
  const activeBarShare = useMemo(() => {
    if (!score.measures.length) return 1;
    const activeBars = score.measures.filter((m) => m.events.some((e) => !e.rest)).length;
    return activeBars / score.measures.length;
  }, [score.measures]);

  // Phrased as on the chords page: the key (sounding, from the chord sheet), the tempo, what
  // part/arrangement you're looking at, and the tuning only when it isn't standard.
  const sheetSong = sheet?.song;
  const key = ear ? ear.key : sheet?.song.key ? transposeKey(sheet.song.key, sheet.sounding) : null;
  // Spelled as chord sheets spell tunings (Eb, not D#), as the chords page shows them.
  const tuning = score.tuning.map((m) => pcName(m, true)).join(' ');
  const partFact = score.melody === 'voice'
    ? (
        <Hint key="role" text="A guitar arrangement of the sung melody (not a backing rhythm guitar track)." side="bottom">
          <span>melody arrangement</span>
        </Hint>
      )
    : partNow && activeBarShare < 0.55
      ? (
          <Hint key="role" text={`This track (${partNow}) only plays in ${Math.round(activeBarShare * 100)}% of bars; the empty bars are where it rests. Choose another part in the setup, or open chords for the whole song.`} side="bottom">
            <span>plays in {Math.round(activeBarShare * 100)}% of bars</span>
          </Hint>
        )
      : // The setup's "part" row (or the one-column summary) names it already; folded away, this line does.
        (wide && !setupOpen && partNow) || null;
  const lyricSyncFact =
    lyricSync?.status === 'cover-aligned'
      ? (
          <Hint key="lsync" text={lyricSync.note} side="bottom">
            <span>lyrics reconciled to vocals</span>
          </Hint>
        )
      : lyricSync && (lyricSync.status === 'instrumental' || lyricSync.status === 'mismatched')
        ? (
            <Hint key="lsync" text={lyricSync.note} side="bottom">
              <span>{lyricSync.status === 'instrumental' ? 'instrumental recording' : 'vocals differ from lyrics'}</span>
            </Hint>
          )
        : null;
  const recordLinks = mine ? {} : { tabUrl: route.name === 'songsterr' ? `https://www.songsterr.com/a/wsa/song-tab-s${route.id}t${score.part ?? 0}` : route.name === 'flat' ? `https://flat.io/score/${route.id}` : undefined };
  // One column: the setup, which says that it's the synth and offers the real recording, is folded away. Its words are here then.
  const synthNote = !wide && !recOn && !asking && wantsRecording(shownState, prefs.sound) && (
    <SynthNote brief={!!compact} key="synth" shown={shownState} artist={score.artist} title={ownTitle} links={recordLinks} onLineUp={synced.lineUp} />
  );
  const aside = (k: string, text: string, why: string) => (
    <Hint key={k} text={why} side="bottom">
      {/* (A Tab stop: what the hint says is said nowhere else.) */}
      <span className="by-ear" tabIndex={0}>
        {text}
      </span>
    </Hint>
  );
  const retune = !!ear?.heard?.cents && tuningTo(ear.heard.cents);
  const unchecked = !!compact && !!ear?.heard?.unproved;
  const capoFact = !!score.capo && `capo ${score.capo}`;
  const metreFact = score.metre ? score.metre !== '4/4' && score.metre : (score.beatsPerBar !== 4 || score.beatType !== 4) && `${score.beatsPerBar}/${score.beatType}`;
  // The tune's chords are named as they sound; the other views may have them as shapes behind a capo.
  const capoOff = !!hit?.tune?.capo && aside('capo-off', compact ? 'no capo' : 'chords without a capo', `The tune is for a guitar without a capo, and its chords are named as they sound. In the song’s other views they are shapes with a capo on fret ${hit.tune.capo}, so their names differ.`);
  // A phone's line has room for what the tab is, the key and the metre: the tempo stands in the player too, and whose sheet it is comes last.
  const tuneFirst = !!hit?.tune && !!compact;
  const facts = [
    hit ? <People key="ear" from={hit.from} sung={hit.sung} tab tune={hit.tune} brief={!!compact} said={tuneFirst} /> : ear && aside('ear', unchecked ? `arranged, ${UNPROVED.brief}` : compact ? ear.said.brief : ear.said.said, `${ear.said.why}${ear.heard?.fifths ? ` ${FIFTHS.why}` : ''}${unchecked ? ` ${UNPROVED.why}` : ''}`),
    // The frets are counted from it: without it they sound in another key. (Of a song by ear first, before what a line may have no room for.)
    !!ear && capoFact,
    ear?.heard?.unproved && !compact && aside('whose', UNPROVED.said, UNPROVED.why),
    retune && aside('tune-to', compact || own ? retune.brief : retune.said, retune.why),
    !!ear?.heard?.noGuitar && aside('bare', compact ? 'almost no guitar' : 'almost no guitar on the recording', 'The recording has little or no guitar to hear. This is a way to play its chords on one.'),
    !tuneFirst && synthNote,
    partFact,
    key && `key ${keyName(key)}${sheetSong?.keyFromSource ? '' : ' (est.)'}`,
    !ear && capoFact,
    tuneFirst && metreFact,
    tuneFirst && capoOff,
    tuneFirst && synthNote,
    useRec && timing ? `${Math.round(sheet?.sync.tempo ?? 60 / timing.secondsPerBeat)} bpm` : `${bpm} bpm`,
    useRec && shownState.meta,
    lyricSyncFact,
    !tuneFirst && metreFact,
    !tuneFirst && capoOff,
    tuning !== 'E A D G B E' && `tuning ${tuning}`,
    score.jumps && (
      <Hint key="jumps" text="This tab has a D.C., D.S. or coda. It is shown and played as it is written, without going back, so the song itself is longer." side="bottom">
        <span>jumps not played</span>
      </Hint>
    ),
    // (Last: a line too short for it all cuts its end, and the tuning, the key and the tempo are needed more.)
    ear?.heard?.fifths && aside('fifths', FIFTHS.said, FIFTHS.why),
    tuneFirst && hit && <People key="whose" from={hit.from} sung={hit.sung} tab tune={hit.tune} brief />,
  ].filter(Boolean);
  /** Said last, and the first to go (whole) where a phone's line is short: where the tab stands in the recording (one made from it is all of it), or that the synth plays it. */
  const leastFact =
    ear && useRec ? null : useRec && clock ? (
      <>
        {!flat && <span className="phone-hide">in the recording </span>}
        {fmt(clock.start)}–{fmt(clock.end)}
      </>
    ) : !synthNote && !recOn && !recordLoading && !statusShown ? (
      'synth plays the tab in time'
    ) : null;

  /* ---------- the timeline under the tab: the whole recording, or the notation for the synth ---------- */
  const chordAtTime = (t: number) => {
    const i = marks?.length ? chordAt(marks, t) : -1;
    return i >= 0 ? marks![i].name : null;
  };
  /** The synth's line is the tab alone: its own sections, or the sheet's that fall inside it (and the one it starts in). */
  const synthMarks = () => {
    if (score.sections?.length) return score.sections.map((sct) => ({ at: (score.measures[sct.measure]?.start ?? 0) / score.totalBeats, label: sct.label.toLowerCase() }));
    if (!clock || !sheetSections.length) return [];
    const first = sectionAtTime(clock.start);
    const inside = sheetSections.filter((sct) => sct.t > clock.start && sct.t < clock.end).map((sct) => ({ at: clock.toBeat(sct.t) / score.totalBeats, label: sct.label }));
    return first ? [{ at: 0, label: first }, ...inside] : inside;
  };
  const dur = rec.duration;
  const timeline: Timeline =
    free
      ? {
          // The record on its own: the line is its time; the tab's cue is moved by hand.
          duration: dur,
          ready: dur > 0,
          at: () => (dur ? rec.now() / dur : 0),
          seek: (f, scrubbing) => rec.seek(f * dur, !!scrubbing),
          settle: () => rec.commitSeek(),
          describe: (f) => fmt(f * dur),
          marks: [],
        }
      : useRec && clock
      ? {
          duration: dur,
          ready: dur > 0,
          at: () => (dur ? (placed.current === clock ? rec.now() : clock.toTime(cue)) / dur : 0),
          seek: (f, scrubbing) => {
            stepped.current = null;
            lead.current = null;
            const t = f * dur;
            rec.seek(t, !!scrubbing);
            // As a clicked note does: the cue (and a loop with it) moves there, playing or paused;
            // dragging before the tab resets the cue to bar 1 so resume never jumps back to an old bar.
            if (inTab(t)) setCue(Math.min(score.totalBeats - 0.001, Math.max(0, clock.toBeat(t))));
            else if (t < clock.start) setCue(0);
            // A moment, not a note: Play starts right there.
            chosen.current = false;
            showTime(t);
          },
          settle: () => rec.commitSeek(),
          describe: (f) => {
            const t = f * dur;
            const b = inTab(t) ? barOf(Math.max(0, clock.toBeat(t))) : -1;
            return [fmt(t), b >= 0 && `bar ${barName(score, b)}`, sectionAt(t, b), chordAtTime(t)].filter(Boolean).join(' · ');
          },
          marks: dur
            ? sheetSections.length
              ? sheetSections.map((sct) => ({ at: sct.t / dur, label: sct.label }))
              : (score.sections ?? []).map((sct) => ({ at: clock.toTime(score.measures[sct.measure]?.start ?? 0) / dur, label: sct.label.toLowerCase() }))
            : [],
          loop: loop && dur ? { from: clock.toTime(loop.from) / dur, to: clock.toTime(loop.to) / dur } : null,
          span: dur ? { from: clock.start / dur, to: clock.end / dur } : null,
        }
      : {
          duration: 0,
          // A stopped synth's clock runs on: paused, the cue is the place.
          at: () => (synthPlaying ? (scrub.target ?? player.current?.position() ?? cue) : cue) / score.totalBeats,
          seek: (f, scrubbing) => goBeat(Math.max(0, Math.min(score.totalBeats - 0.001, f * score.totalBeats)), 0, true, false, scrubbing ? 'drag' : undefined),
          settle: () => scrub.settle(),
          step: score.beatsPerBar / score.totalBeats,
          describe: (f) => {
            const b = barOf(f * score.totalBeats);
            return [`bar ${barName(score, b)}`, sectionAtBar(b), clock && chordAtTime(clock.toTime(f * score.totalBeats))].filter(Boolean).join(' · ');
          },
          marks: synthMarks(),
          loop: loop ? { from: loop.from / score.totalBeats, to: loop.to / score.totalBeats } : null,
        };

  // A catalog song's parts: the one its tab was lined up with first (the others are placed on its bar grid).
  const picks = useMemo(() => {
    const all = (score.tracks ?? []).map((t, k) => ({ index: t.index, name: parts[k] }));
    const pinned = detail?.chosen.tab?.source === 'songsterr' ? detail.chosen.tab.partIndex : null;
    if (pinned === null || !all.some((p) => p.index === pinned)) return all;
    return [...all.filter((p) => p.index === pinned), ...all.filter((p) => p.index !== pinned)];
  }, [score.tracks, parts, detail]);
  // Another part goes on from the same moment, playing if this one was.
  const handOver = () => {
    const beat = useRec && clock && playing ? Math.max(0, clock.toBeat(rec.now())) : synthPlaying ? (player.current?.position() ?? cue) : cue;
    partHandoff.set(songId, { beat, playing, bpm: prefs.bpm, sound: synthPlaying ? 'synth' : prefs.sound });
  };
  const toPart = (v: number) => {
    handOver();
    location.hash = mine ? hrefFor.own(mine.id, v) : hrefFor.songsterr(Number(songId), v);
  };
  // A guitarist's way in: the lead, rhythm, acoustic and bass parts by name (this transcription's, from /api/related).
  const partPicks = rel?.songsterr && rel.songsterr.id === ssId && rel.songsterr.picks.length > 1 ? rel.songsterr : null;
  const picksRow = partPicks && (
    <nav className="views parts" aria-label="Parts">
      {partPicks.picks.map((p) => (
        <Hint key={p.label} text={<>The {p.label} part: {partPicks.parts[p.index]?.name}.</>} side="bottom">
          <a
            href={hrefFor.songsterr(partPicks.id, p.index)}
            className={score.part === p.index ? 'on' : undefined}
            aria-current={score.part === p.index ? 'page' : undefined}
            onClick={(e) => {
              e.preventDefault();
              if (score.part !== p.index || refused) toPart(p.index);
            }}
          >
            {p.label}
          </a>
        </Hint>
      ))}
    </nav>
  );
  const partAt = score.tracks ? score.tracks.findIndex((t) => t.index === score.part) : -1;
  const onPick = !!partPicks?.picks.some((p) => p.index === score.part);
  const partSelect = score.tracks && score.tracks.length > 1 && (
    <PartSelect
      names={picks.map((p) => p.name)}
      values={picks.map((p) => p.index)}
      value={score.part ?? 0}
      onChange={toPart}
    />
  );
  const setup = (
    <div className="setup">
      <Group label="view" aside={wide ? <RailToggle open={setupOpen} onToggle={toggleSetup} /> : undefined}>
        {partSelect && (
          <Row label="part" wide hint={<>Which instrument's part of the song to show: the lead guitar riff, the rhythm guitar, the bass… Now: {score.tracks?.find((t) => t.index === score.part)?.name ?? partNow}.</>}>
            {partSelect}
          </Row>
        )}
        <Row label="layout" hint={<><p><b>Tape</b> · notes slide past a fixed line at the moment they're really played, showing how long each rings.</p><p><b>Page</b> · rows of tab with rhythm, turned like pages.</p></>}>
          <Seg label="Layout" options={['tape', 'page'] as const} value={layout} onChange={setLayout} />
        </Row>
        {free ? (
          <Row label="loop" hint="This tab isn’t lined up with the recording, so nothing says when a bar begins in it. The synth plays the tab itself and can repeat its bars: choose it at play, below.">
            <span className="srow-note">with the synth only</span>
          </Row>
        ) : (
          <Row label="loop" hint={<>Repeats a few bars from where you are, so you can practise a hard bit. Click a note first to choose where the loop starts{loopBars ? <> (now bar {barName(score, loopBar)})</> : null}.</>}>
            <Seg label="Loop" options={[0, 1, 2, 4] as const} value={loopBars as 0} onChange={loopFor} render={(n) => (n ? `${n}` : 'off')} />
          </Row>
        )}
        {chordsKnown && (
          <Row label="chords" hint="The song's chord names above the tab, where each chord really changes in the recording, as on its chords page. Click one to jump there.">
            <Switch label="Chord names" on={prefs.chords} onChange={(v) => set('chords', v)} />
          </Row>
        )}
        {lyricsKnown && (
          <Row label="lyrics" hint="The song's words a line at a time with the part of the song they're in, so you know where you are while you read the tab. Click a line to go there.">
            <Switch label="Lyrics" on={prefs.lyrics} onChange={(v) => set('lyrics', v)} />
          </Row>
        )}
        <SwipeRow mode={swipe} onChange={setSwipe} unit="note" />
      </Group>
      <Group label="sound" aside={recOn && <MixLink stems={rec.stems} />}>
        <Row label="play" hint={<><p><b>Record</b> · the real song, with the tab following it.</p><p><b>Synth</b> · the tab played note by note in the notation's rhythm, to hear exactly what's written.</p></>}>
          <Seg label="Play" options={['recording', 'synth'] as const} value={synced.status !== 'none' ? prefs.sound : 'synth'} disabled={synced.status === 'none' && !shownState.pending ? ['recording'] : undefined} onChange={setSound} render={(k) => (k === 'recording' ? 'record' : 'synth')} />
        </Row>
        {hit?.file && <FileRows file={hit.file} />}
        {recRows && !synthPlaying && <Mixer stems={rec.stems} waiting={!recOn} />}
        {useRec && rec.stems.active && (
          <Row
            label="synth guitar"
            hint={`Mutes the recording’s ${targetStem} stem and plays this tab’s exact synth notes in time with the band, so what you see is what you hear.`}
          >
            <Switch label="Synth guitar over backing" on={!!prefs.synthGuitar} onChange={(v) => set('synthGuitar', v)} />
          </Row>
        )}
        {!synthPlaying && !recRows && recPending && <MixPending />}
        {(synthPlaying || (!recRows && !recPending)) && (
          <>
            <Row label="click" hint="A metronome tick on every beat.">
              <Switch label="Click" on={prefs.click} onChange={(v) => set('click', v)} />
            </Row>
            <Row label="count-in" hint="Four clicks before the synth starts.">
              <Switch label="Count-in" on={prefs.countIn} onChange={(v) => set('countIn', v)} />
            </Row>
          </>
        )}
      </Group>
      <div className="setup-links">
        {mine ? (
          <YoursLink id={mine.id} />
        ) : ear ? (
          <>
            <Hint text="A tab you have, in place of this one. It is kept in this browser and nowhere else." side="right">
              <a className="link" href={hrefFor.add({ ...(hit || own ? {} : { song: ear.song }), title, artist })}>
                add your own
              </a>
            </Hint>
            {own && <MyFileLink id={own.entry.id} />}
          </>
        ) : (
          <Hint text={<>This tab on {score.source?.name}{score.arranger && <>, transcribed by {score.arranger}</>}.</>} side="right">
            {/* Named for where it lives ("songsterr ↗", "flat.io ↗"): short enough to keep the links on one line. */}
            <a className="link" href={score.source?.url} target="_blank" rel="noreferrer">
              {score.source?.name.toLowerCase() ?? 'tab source'} ↗
            </a>
          </Hint>
        )}
        <RecordingLine
          track={track}
          shown={shownState}
          artist={score.artist}
          title={ownTitle}
          view="tab"
          links={recordLinks}
          onLineUp={synced.lineUp}
        />
      </div>
    </div>
  );

  /** The part asked for that didn't come, by the name it was asked by. */
  const missing = refused && (partPicks?.picks.find((p) => p.index === refused.part)?.label ?? parts[score.tracks?.findIndex((t) => t.index === refused.part) ?? -1] ?? 'that part');

  const factsMain = useRef<HTMLSpanElement>(null);
  /** What the page is about, and what it has to say: a line under the settings, or (on its side) in the player's row. */
  const factsLine = (
    <>
      {/* A file over the page: the line says what dropping it does, in place of the facts (same line, nothing moves). */}
      {dragging ? (
        <span className="drop-note">{dragging}</span>
      ) : refused ? (
        <span className="drop-note">
          {missing}: {refused.why} ·{' '}
          <button
            className="link text-btn"
            disabled={refused.asking}
            onClick={() => {
              handOver();
              refused.retry();
            }}
          >
            {refused.asking ? 'asking again…' : 'try again'}
          </button>
        </span>
      ) : (
        <>
          <span className="facts-main" ref={factsMain}>
            {facts.map((f, i) => (
              <Fragment key={i}>
                {i > 0 && ' · '}
                {f}
              </Fragment>
            ))}
            {!synthNote && statusShown && <StatusNote shown={statusShown} />}
          </span>
          {leastFact && <span className="facts-least"> · {leastFact}</span>}
        </>
      )}
    </>
  );
  // (What a phone's line can't hold even so slides, fading where more waits.)
  useMoreAhead(factsMain, `${flat}|${!!dragging}|${!!refused}`);

  return (
    <div className={`screen song score layout-${layout} ${screenClass(rails, setupOpen, false)} ${phone && !wide && adjust ? 'adjusting' : ''} ${playing ? 'is-playing' : ''}`}>
      {wide && (setupOpen ? <aside className="rail rail-left" ref={railRef} {...railKeys}>{setup}</aside> : <aside className="rail rail-left folded"><RailToggle open={false} onToggle={toggleSetup} /></aside>)}
      <div className="center" ref={centre} style={{ '--page-gap': `${pageGap(room)}px` } as React.CSSProperties}>
      <div className="screen-top">
        <SongHeader title={title} artist={artist} views={views} current={href} aside={compact === 'upright' && adjustButton} />
        {!wide && !(compact === 'upright' && !picksRow && !partNow) && (
          <div className="config" role="toolbar" aria-label="Tab settings">
            {/* The part: its lead / rhythm / bass links, the lit one being this one; by name when it's none of them. */}
            <span className="summary">
              {!onPick && partNow && <b>{picksRow ? faceNames(parts, 10)[partAt] : partNow}</b>}
              {!onPick && partNow && picksRow && ' · '}
              {picksRow}
              {/* A phone has no room to say what's plain to see (the layout) or said by the player (the loop). */}
              {!phone && !compact && (
                <span className="summary-view">
                  {(picksRow || partNow) && ' · '}
                  {layout} · loop <b>{loopBars ? `${loopBars} bar${loopBars > 1 ? 's' : ''}` : 'off'}</b>
                </span>
              )}
            </span>
            {compact !== 'upright' && adjustButton}
          </div>
        )}
        {!wide && adjust && (
          <div className="setup-panel" ref={panelRef}>
            {setup}
          </div>
        )}
        {!flat && (
          <div className="facts-row">
            <p className="facts">{factsLine}</p>
            {wide && picksRow}
          </div>
        )}
      </div>

      {layout === 'page' && lyricsOn && !under && page.lines > 0 && (
        <LyricsView show={page.lines} lines={lyrics ?? []} at={now?.at ?? -1} sung={!!now?.sung} word={now?.word ?? -1} line={now?.line ?? -1} section={sectionNow} after={1} onSeek={seekTime} />
      )}
      {layout === 'tape' && eventTimes && barStarts ? (
        <div className="stage">
        <Tape
          ref={tape}
          lyrics={clock ? lyrics : null}
          tuned={tuned}
          score={score}
          events={events}
          times={eventTimes}
          bars={barStarts}
          contour={score.melody === 'instrument' || !timing || !timing.contour?.midi?.length ? null : timing.contour}
          voiceLane={voiceComing}
          onSeek={seek}
          loop={tapeLoop}
          chords={chords}
          chordLane={chordLane}
          wordsLane={(hit ?? own)?.words ?? (chordsKnown || lrcComing)}
          onChord={seekTime}
          onWord={seekTime}
          end={clock ? rec.duration : 0}
          span={tapeSpan}
          onJump={seekTime}
          compact={tapeAfter === 1}
          room={room}
          phone={phone}
          panel={lyricsKnown}
        />
        {lyricsOn ? (
          <LyricsView lines={lyrics ?? []} at={now?.at ?? -1} sung={!!now?.sung} word={now?.word ?? -1} line={now?.line ?? -1} section={sectionNow} after={tapeAfter} onSeek={seekTime} />
        ) : (
          // Switched off, the words keep their place empty: the staff doesn't move when they come and go.
          lyricsKnown && (
            <div className={`lyrics-view after-${tapeAfter} lv-off`} aria-hidden="true">
              <div className="lv-section" />
              <div className="lv-window" />
            </div>
          )
        )}
        </div>
      ) : (
        <ScoreTab ref={tab} score={score} loop={loop} onSeek={seek} chords={tabChords} chordLane={chordLane} onChord={seekTime} shape={page.shape} under={lyricsOn ? under : null} />
      )}

      <Player
        playing={playing}
        says={pendingPlay ? 'finding the recording…' : rec.says}
        waiting={pendingPlay || rec.waiting}
        onToggle={toggle}
        right={
          recOn ? (
            <>
              <MixTag stems={rec.stems} onReal={() => set('synthGuitar', false)} />
              <Rate rate={rec.rate} onRate={rec.setRate} />
            </>
          ) : (
            <Tempo bpm={bpm} onBpm={(b) => set('bpm', Math.max(30, Math.min(220, b)))} />
          )
        }
        timeline={timeline}
        section={sectionNow}
        keys={`Space plays or pauses. ← → move a bar. Esc goes back to the start of the tab. Click or drag the line above to move through the song, or click a word or a line of the lyrics to go there.${swipe !== 'off' ? ` Swipe sideways over the tab or here to move ${swipe === 'notes' ? 'a note at a time' : 'through it in seconds'}.` : ''}${mixing ? MIX_KEYS : ''} ? lists every key.`}
      >
        <span className={`now ${loopBars > 0 || (recOn && (rec.rate !== 1 || rec.stems.mixName !== 'full' || !!rec.stems.standIn)) ? 'busy' : ''}`}>
          <b className="bar-no">
            bar {bar >= 0 ? barName(score, bar) : '–'}
            <small> / {barTotal(score)}</small>
          </b>
          {/* Not following the recording: no beat is known, so no dots (their room is kept). */}
          <span className="beats" aria-hidden="true" style={free ? { visibility: 'hidden' } : undefined}>
            {Array.from({ length: score.beatsPerBar }, (_, i) => (
              <i key={i} className={playing && now?.beat === i && (!useRec || shownState.beats) ? 'on' : ''} />
            ))}
          </span>
          {loopBars > 0 && (
            <Hint title="loop" text={<>{loopSaid} (the amber stretch of the line above). Click to stop.</>} side="top">
              <button className="text-btn p-loop" onClick={() => loopFor(0)} aria-label={`${loopSaid}. Click to stop`}>
                loop {loopBars}
                <span className="phone-hide"> bar{loopBars > 1 ? 's' : ''}</span>
              </button>
            </Hint>
          )}
          {flat && <span className="facts">{factsLine}</span>}
        </span>
      </Player>
      </div>
    </div>
  );
}

/* ------------------------------------------------------------------ */

interface TapeHandle {
  moveTo: (time: number | null) => void;
  highlight: (ev: number, line: number, word: number, at: number, chord: number, live: boolean) => void;
  /** The moment under the playhead once the tape, at `from`, is pulled `px` to the right by a finger. */
  pulled: (from: number, px: number) => number;
}

/**
 * Marks the chord sounding now like the chords page does: filled while playing, underlined while
 * paused. Every copy of it: on the page layout each row repeats the chord it starts in.
 */
function markChord(root: HTMLElement, chord: number, live: boolean) {
  root.querySelectorAll('.ch.active, .ch.cued').forEach((n) => n.classList.remove('active', 'cued'));
  if (chord >= 0) root.querySelectorAll(`.ch[data-chord="${chord}"]`).forEach((n) => n.classList.add(live ? 'active' : 'cued'));
}

/**
 * Chord names along a tab, at `x` each; clicking one jumps to where it starts. Not tab stops
 * (a song has a hundred; ← → already move through it), and a click doesn't focus them, so
 * focus can never scroll the tab out from under its playhead.
 */
function ChordNames({ placed, marks, onChord }: { placed: { i: number; x: number }[]; marks: ChordMark[]; onChord: (t: number) => void }) {
  return (
    <div className="t-chords">
      {placed.map((p) => (
        <button
          key={p.i}
          type="button"
          tabIndex={-1}
          className="ch"
          data-chord={p.i}
          style={{ left: p.x }}
          onMouseDown={(e) => e.preventDefault()}
          onClick={() => onChord(marks[p.i].t)}
        >
          {marks[p.i].name}
        </button>
      ))}
    </div>
  );
}

/**
 * The part picker: the open list shows every part's full name. Closed, a name that doesn't fit
 * the control (no wider than ~200px) is said shorter, never cut (faceNames: "12-string acoustic
 * rhythm", "acoustic rhythm"). The closed text is a face laid over the select (whose own text is
 * hidden), so the list can keep the full names.
 */
function PartSelect({ names, values, value, onChange }: { names: string[]; values: number[]; value: number; onChange: (v: number) => void }) {
  const face = useRef<HTMLSpanElement>(null);
  const [fit, setFit] = useState(99);
  useLayoutEffect(() => {
    const el = face.current;
    if (!el) return;
    const measure = () => {
      const cs = getComputedStyle(el);
      const c = document.createElement('canvas').getContext('2d');
      if (!c) return;
      c.font = `${cs.fontSize} ${cs.fontFamily}`;
      const ch = c.measureText('mmmmmmmmmm').width / 10 || 7.8;
      setFit(Math.max(4, Math.floor(el.clientWidth / ch + 0.01)));
    };
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  const closed = useMemo(() => faceNames(names, fit), [names, fit]);
  const i = values.indexOf(value);
  return (
    <span className="select-wrap faced">
      <select className="select" aria-label={`Part: ${names[i] ?? ''}`} value={value} onChange={(e) => onChange(Number(e.target.value))}>
        {values.map((v, k) => (
          <option key={v} value={v}>
            {names[k]}
          </option>
        ))}
      </select>
      <span className="select-face" ref={face} aria-hidden="true">
        {closed[i] ?? ''}
      </span>
      <Chevron />
    </span>
  );
}

/** The tape is drawn in pieces this many seconds long, and only those near the playhead are there. */
const PIECE = 2;

/** What one piece of the tape holds, `x` counted from the piece's own left edge. */
interface TapePiece {
  k: number;
  events: TapeEvent[];
  bars: { b: number; x: number; section: string | null }[];
  words: { x: number; text: string; line: number; word: number; first: boolean }[];
  /** The sung line through it. */
  path: string;
  /** Something in it still rings until here. */
  until: number;
  /** The piece where the oldest note held through this one was struck. */
  from: number;
}

/** A piece's strings, bar lines and sung line: they lie under the playhead. */
const TapeStaff = memo(function TapeStaff({ p, left, width, shape, bottom, strings }: { p: TapePiece; left: number; width: number; shape: TapeShape; bottom: number; strings: number }) {
  return (
    <svg width={width} height={shape.height} style={{ left }}>
      <path d={p.path} className="contour" />
      {Array.from({ length: strings }, (_, s) => (
        <line key={s} x1={0} x2={width} y1={bottom - s * shape.row} y2={bottom - s * shape.row} className="t-line" />
      ))}
      {p.bars.map((b) => (
        <line key={b.b} x1={b.x} x2={b.x} y1={shape.top} y2={bottom} className="t-bar" />
      ))}
    </svg>
  );
});

/** A piece's notes, bar numbers and words: they pass over the playhead. */
const TapeNotes = memo(function TapeNotes({ p, left, width, scale, shape, bottom, score, dotY }: { p: TapePiece; left: number; width: number; scale: TapeScale; shape: TapeShape; bottom: number; score: Score; dotY: ((midi: number) => number) | null }) {
  const y = (s: number) => bottom - s * shape.row;
  const box = Math.min(shape.row - 2, Math.round(shape.font * 1.44));
  return (
    <svg width={width} height={shape.height} style={{ left }}>
      {p.bars.map((b) => (
        <text key={b.b} x={b.x + 4} y={shape.top - Math.max(12, box / 2 + 3)} className="t-num">
          {barName(score, b.b)}
          {b.section && (
            <tspan className="t-section" {...(shape.oneLine ? { dx: 8 } : { x: b.x + 4, dy: -13 })}>
              {b.section}
            </tspan>
          )}
        </text>
      ))}
      {p.events.map((e) => {
        const x = scale.x(e.t) - left;
        const ring = scale.x(e.end) - left - x;
        return (
          <g key={e.i} className={e.faint ? 'tn faint' : 'tn'} data-ev={e.i}>
            {e.notes.map((n) => {
              const sy = y(n.string);
              // A tie is the note before it still ringing: its ring runs on, with no head of its own.
              if (n.tied)
                return (
                  <g key={n.string} className="tied">
                    <rect x={x - 2} y={sy - 2} width={ring + 2} height={4} rx={2} className="ring" />
                  </g>
                );
              const half = n.w / 2;
              return (
                <g key={n.string} data-note={`${e.i}-${n.string}`}>
                  <rect x={x} y={sy - 2} width={ring} height={4} rx={2} className="ring" />
                  {n.slide && n.slide.dx > n.w + 8 && (
                    <line x1={x + half + 2} x2={x + n.slide.dx - half - 2} y1={sy + (n.slide.up ? 4 : -4)} y2={sy + (n.slide.up ? -4 : 4)} className="t-slide" />
                  )}
                  {n.bend && <Bend x={x + half} y={sy - box / 2 + 2} up={Math.min(shape.row - box, 13)} text={n.bend.text} back={n.bend.back} />}
                  <rect x={x - half} y={sy - box / 2} width={n.w} height={box} rx={5} className={n.bare ? 'head bare' : 'head'} />
                  <text x={x} y={sy + n.font * 0.36} textAnchor="middle" className="fret" style={{ fontSize: n.font }}>
                    {n.text}
                  </text>
                  {dotY && <circle cx={x} cy={dotY(n.midi)} r={3} className="dot" />}
                </g>
              );
            })}
          </g>
        );
      })}
      {shape.words !== null &&
        p.words.map((w) => (
          <text key={`${w.line}-${w.word}`} x={w.x} y={shape.words!} data-line={w.line} data-word={w.word} className={`word ${w.first ? 'first' : ''}`}>
            {w.text}
          </text>
        ))}
    </svg>
  );
});

/** A bend: a small rise from the number's corner to how far it goes ("full", "½"), and down again when it's let go. */
function Bend({ x, y, up, text, back }: { x: number; y: number; up: number; text: string; back: boolean }) {
  return (
    <g className="t-bend">
      <path d={`M${x} ${y} q7 0 7 ${-up + 2}${back ? ` q1 ${up - 2} 6 ${up - 2}` : ''}`} />
      <path d={`M${x + 4.5} ${y - up + 5} l2.5 -4 l2.5 4`} />
      <text x={x + (back ? 14 : 11)} y={y - up + 8}>
        {text}
      </text>
    </g>
  );
}

/** How wide a word is in the tape's words lane (styles.css .word), measured once each; again if the font comes in late. */
function useWordWidth(el: RefObject<HTMLElement>): (word: string) => number {
  const pen = useMemo(() => document.createElement('canvas').getContext('2d'), []);
  // (The width of a few letters says which font answered.)
  const [font, setFont] = useState({ css: '', wide: 0 });
  useLayoutEffect(() => {
    if (!el.current || !pen) return;
    const css = `14px ${getComputedStyle(el.current).getPropertyValue('--sans')}`;
    const look = () => {
      pen.font = css;
      const { width } = pen.measureText('gonna wander');
      setFont((f) => (f.css === css && f.wide === width ? f : { css, wide: width }));
    };
    look();
    void document.fonts?.ready.then(look);
  }, [el, pen]);
  return useMemo(() => {
    const known = new Map<string, number>();
    return (w) => {
      let n = known.get(w);
      if (n === undefined) {
        if (pen && font.css) pen.font = font.css;
        known.set(w, (n = pen && font.css ? pen.measureText(w).width : w.length * 8.2));
      }
      return n;
    };
  }, [pen, font]);
}

/**
 * Layout "tape": the tab runs right-to-left past a fixed playhead, every note
 * where it really sounds in the recording, held for as long as it really rings.
 * Above it, the sung pitch line, so the phrasing is visible.
 */
const Tape = memo(
  forwardRef<
    TapeHandle,
    {
      score: Score;
      events: ScoreEvent[];
      times: number[];
      bars: number[];
      contour: NoteSync['contour'] | null;
      /** A sung line belongs over this tab: its band is kept while it's still being looked up. */
      voiceLane: boolean;
      lyrics: LyricLine[] | null;
      /** It is a written tune: each of its syllables stands under its own note. */
      tuned: boolean;
      loop: { from: number; to: number } | null;
      onSeek: (e: ScoreEvent) => void;
      chords: ChordMark[] | null;
      chordLane: boolean;
      /** Words are on their way (from the chord sheet): keep their lane, so nothing moves when they land. */
      wordsLane: boolean;
      onChord: (t: number) => void;
      /** A click on a word: go to the moment it's sung (it lands under the playhead). */
      onWord: (t: number) => void;
      /** The recording's length: the tape runs the whole of it (chords and words before and after the tab too). */
      end: number;
      /** The tab's part of the recording: outside it a quiet note on the staff says where it is. */
      span: { from: number; to: number } | null;
      /** Go to a moment (the note's "tab starts at 0:49"). */
      onJump: (t: number) => void;
      /** A short window: the sung pitch lane is lower, so the tape and the words fit above the player. */
      compact?: boolean;
      /** The height there is between the top of the page and the player: the tape fits itself to it (tapeShape). */
      room: number;
      /** A phone, upright or on its side: tighter all round, and slower where it's narrow (tapeSpeed). */
      phone: boolean;
      /** The words panel follows under the tape. */
      panel: boolean;
    }
  >(function Tape({ score, events, times, bars, contour, voiceLane, lyrics, tuned, loop, onSeek, chords, chordLane, wordsLane, onChord, onWord, end, span, onJump, compact = false, room, phone, panel }, ref) {
    const strip = useRef<HTMLDivElement>(null);
    const staff = useRef<HTMLDivElement>(null);
    const box = useRef<HTMLDivElement>(null);
    const [width, setWidth] = useState(900);
    useLayoutEffect(() => {
      const el = box.current;
      if (!el) return;
      setWidth(el.clientWidth);
      const ro = new ResizeObserver(([e]) => setWidth(Math.round(e.contentRect.width)));
      ro.observe(el);
      return () => ro.disconnect();
    }, []);
    // The names' column, the fades at the two ends, and where the playhead stands past the column.
    const col = phone ? 22 : 36;
    const fadeIn = phone ? 14 : 40;
    const fadeOut = phone ? 28 : 60;
    const head = phone ? Math.round(Math.min(90, Math.max(40, width * 0.1))) : Math.round(Math.min(180, width * 0.18));
    const strings = score.tuning.length;
    const voice = !!contour || voiceLane;
    const words = !!lyrics || wordsLane;
    const shape = useMemo(() => tapeShape({ room, strings, chords: chordLane, voice, words, phone, compact, panel }), [room, strings, chordLane, voice, words, phone, compact, panel]);
    const { row, height: H, top } = shape;
    const bottom = top + (strings - 1) * row;
    const px = useMemo(
      () => (phone ? tapeSpeed({ ahead: width - col - head - fadeOut, bar: median(bars.slice(1).map((t, i) => t - bars[i])) }) : TAPE_PX),
      [phone, width, head, bars], // eslint-disable-line react-hooks/exhaustive-deps
    );
    const wordWidth = useWordWidth(box);
    /** The tune's syllables, in the order they are sung, with the room each has to have before it. */
    const sung = useMemo(
      () =>
        tuned && lyrics
          ? lyrics.flatMap((l, line) => l.words.flatMap((w, word) => (w.t < 0 ? [] : syllablesOf(w).map(({ t, text }, k) => ({ t, text, line, word, first: !word && !k, wide: wordWidth(text), gap: k ? 3 : 7 })))))
          : null,
      [tuned, lyrics, wordWidth],
    );
    // (Each stands at its note, and a chord's name over the one it comes with: where they are closer than they are wide, the tape is drawn wider there.)
    const scale = useMemo(
      () => stretched(px, [...(phone ? numberStretches(events, times, shape.font) : []), ...(sung && shape.words !== null ? wordStretches(sung) : []), ...(tuned && chords ? wordStretches(chords.map((c) => ({ t: c.t, wide: chordWidth(c.name), gap: 6 }))) : [])]),
      [phone, events, times, px, shape.font, shape.words === null, sung, tuned, chords], // eslint-disable-line react-hooks/exhaustive-deps
    );
    // The whole recording, so the page always says where you are: before and after the tab the
    // tape runs on by time, chords above an empty staff, the words under it.
    const t1 = Math.max((bars[bars.length - 1] ?? times[times.length - 1] ?? 0) + 8, end + 2);
    const { x } = scale;
    const total = x(t1);
    /** Where piece `k` begins. */
    const pieceX = (k: number) => x(k * PIECE);

    const notes = useMemo(() => tapeEvents(score, events, times, scale, shape.font, phone), [score, events, times, scale, shape.font, phone]);

    // Pitch lane: the sung line between the lowest and highest tab notes.
    // Scale to where most notes sit (10th-90th percentile), so the shape of the phrase shows.
    const dotY = useMemo(() => {
      if (!contour || !shape.voice) return null;
      const pitches = events.flatMap((e) => e.notes.map((n) => soundingMidi(score, n))).sort((a, b) => a - b);
      const lo = (pitches[Math.floor(pitches.length * 0.1)] ?? 50) - 2;
      const hi = Math.max(lo + 12, (pitches[Math.floor(pitches.length * 0.9)] ?? 70) + 2);
      return (m: number) => {
        // Fold octaves into the tab's range: the voice may sit an octave away.
        let v = m;
        while (v < lo) v += 12;
        while (v > hi) v -= 12;
        return shape.chords + 6 + (1 - (v - lo) / (hi - lo)) * (shape.voice - 12);
      };
    }, [contour, events, score, shape]);

    // Words under the strings, at the moment they're sung; nudged apart so they never overlap.
    const placedWords = useMemo(() => {
      if (sung) return sung.filter((w) => w.t <= t1).map(({ t, text, line, word, first }) => ({ x: x(t), t, text, line, word, first }));
      if (!lyrics) return [];
      const out: { x: number; t: number; text: string; line: number; word: number; first: boolean }[] = [];
      let right = -Infinity;
      lyrics.forEach((l, li) =>
        l.words.forEach((w, wi) => {
          if (w.t < 0 || w.t > t1) return;
          const wx = Math.max(x(w.t), right + (wi === 0 ? 18 : 7));
          out.push({ x: wx, t: w.t, text: w.text, line: li, word: wi, first: wi === 0 });
          right = wx + (phone ? wordWidth(w.text) : w.text.length * 8.2);
        }),
      );
      return out;
    }, [lyrics, sung, t1, scale, phone, wordWidth]); // eslint-disable-line react-hooks/exhaustive-deps

    /** The tape cut into pieces of PIECE seconds. */
    const pieces = useMemo(() => {
      const n = Math.ceil(t1 / PIECE);
      const at = (t: number) => Math.min(n - 1, Math.max(0, Math.floor(t / PIECE)));
      const out: TapePiece[] = Array.from({ length: n }, (_, k) => ({ k, events: [], bars: [], words: [], path: '', until: 0, from: k }));
      const pieceOf = new Map<number, number>();
      for (const e of notes) {
        const p = out[at(e.t)];
        p.events.push(e);
        p.until = Math.max(p.until, e.end);
        pieceOf.set(e.i, p.k);
        for (const h of e.holds) p.from = Math.min(p.from, pieceOf.get(h.i) ?? p.k);
      }
      bars.forEach((t, b) => {
        const p = out[at(t)];
        const section = score.sections?.find((s) => s.measure === b);
        p.bars.push({ b, x: x(t) - pieceX(p.k), section: section ? section.label.toLowerCase() : null });
      });
      for (const { t: _t, ...w } of placedWords) {
        const p = out[at(scale.t(w.x))];
        p.words.push({ ...w, x: w.x - pieceX(p.k) });
      }
      if (contour && dotY) {
        let prev: { t: number; y: number; k: number } | null = null;
        contour.midi.forEach((m, i) => {
          const t = i * contour.dt;
          if (m === null || t > t1) return void (prev = null);
          const k = at(t);
          const y = dotY(m);
          const to = (q: number, qy: number) => `${(x(q) - pieceX(k)).toFixed(1)} ${qy.toFixed(1)}`;
          // Don't draw a line across an octave fold; into a new piece the line is carried over.
          const on = prev !== null && Math.abs(y - prev.y) <= shape.voice * 0.45;
          out[k].path += on ? (prev!.k === k ? `L${to(t, y)}` : `M${to(prev!.t, prev!.y)}L${to(t, y)}`) : `M${to(t, y)}`;
          prev = { t, y, k };
        });
      }
      return out;
    }, [notes, bars, placedWords, contour, dotY, t1, scale, score, shape.voice]); // eslint-disable-line react-hooks/exhaustive-deps

    const placedChords = useMemo(() => {
      if (!chords) return [];
      const here = marksInRange(chords, 0, t1);
      const xs = spread(here.map((p) => ({ x: x(p.at) - 3, w: chordWidth(chords[p.i].name) })));
      return here.map((p, k) => ({ i: p.i, x: xs[k] }));
    }, [chords, t1, scale]); // eslint-disable-line react-hooks/exhaustive-deps
    const chordX = useMemo(() => new Map(placedChords.map((p) => [p.i, p.x])), [placedChords]);

    /* Which pieces are there: those in sight, with one more either side. A long part has thousands of
       notes; drawn whole, every highlight on a phone was a wait. */
    const at = useRef<number | null>(null);
    const [range, setRange] = useState({ a: 0, b: 4 });
    const shown = useRef(range);
    const inSight = (time: number) => {
      const tl = scale.t(x(time) - head);
      const last = pieces.length - 1;
      const b = Math.min(last, Math.floor(scale.t(x(time) + width - col - head) / PIECE));
      let a = Math.max(0, Math.min(b, Math.floor(tl / PIECE)));
      for (let k = a - 1; k >= 0 && k >= a - 8; k--) if (pieces[k].until > tl) a = k;
      for (let k = a; k <= b; k++) a = Math.min(a, pieces[k].from);
      return { a, b, last };
    };
    const cover = (time: number, afresh = false) => {
      const { a, b, last } = inSight(time);
      const r = shown.current;
      if (!afresh && (a > r.a || r.a === 0) && (b < r.b || r.b === last)) return;
      const next = { a: Math.max(0, a - 1), b: Math.min(last, b + 1) };
      if (next.a === r.a && next.b === r.b) return;
      shown.current = next;
      setRange(next);
    };
    const chordsIn = useMemo(() => {
      const from = pieceX(range.a);
      const to = pieceX(range.b + 1);
      return placedChords.filter((c, k) => c.x < to && (placedChords[k + 1]?.x ?? Infinity) > from);
    }, [placedChords, range, scale]); // eslint-disable-line react-hooks/exhaustive-deps

    // The sounding chord's name stays in sight: once the tab carries it past the lane's left edge
    // it stops there (like a sticky heading) until the next chord's name pushes it out.
    const shiftAt = useRef(0);
    const pinAt = fadeIn + 2;
    const stuck = useRef<HTMLElement | null>(null);
    const slide = () => {
      for (const el of [staff.current, strip.current]) if (el) el.style.transform = `translateX(${shiftAt.current}px)`;
    };
    const pin = () => {
      const root = strip.current;
      const i = lit.current.chord;
      const el = root && i >= 0 ? root.querySelector<HTMLElement>(`.ch[data-chord="${i}"]`) : null;
      if (stuck.current && stuck.current !== el) {
        stuck.current.style.transform = '';
        stuck.current.classList.remove('pinned');
      }
      stuck.current = el;
      const x0 = chordX.get(i);
      if (!el || x0 === undefined || !chords) return;
      const left = x0 + shiftAt.current;
      let off = Math.max(0, pinAt - left);
      const nx = chordX.get(i + 1);
      if (off && nx !== undefined) off = Math.max(0, Math.min(off, nx + shiftAt.current - 8 - chordWidth(chords[i].name) - left));
      el.style.transform = off ? `translateX(${off}px)` : '';
      el.classList.toggle('pinned', off > 0);
    };

    // So does the number of a note still ringing: once it has gone by, it stands at the left edge until
    // the note ends. One place for each string, that only shows and hides (nothing moves with it).
    const held = useRef<SVGSVGElement>(null);
    const byEvent = useMemo(() => new Map(notes.map((e) => [e.i, e])), [notes]);
    const ringing = useRef<{ x: number; note: TapeNote; key: string }[]>([]);
    const hold = () => {
      const svg = held.current;
      if (!svg) return;
      for (const g of svg.children) {
        const s = Number((g as SVGGElement).dataset.string);
        const r = ringing.current.find((q) => q.note.string === s && q.x + shiftAt.current < pinAt + q.note.w / 2);
        const key = r?.key ?? '';
        if ((g as SVGGElement).dataset.held === key) continue;
        const own = (k: string | undefined) => (k ? strip.current?.querySelector<SVGGElement>(`[data-note="${k}"]`) : null);
        own((g as SVGGElement).dataset.held)?.classList.remove('gone');
        (g as SVGGElement).dataset.held = key;
        if (!r) continue;
        own(key)?.classList.add('gone');
        const [rect, text] = [g.children[0], g.children[1] as SVGTextElement];
        rect.setAttribute('width', String(r.note.w));
        text.setAttribute('x', String(pinAt + r.note.w / 2));
        text.style.fontSize = `${r.note.font}px`;
        text.textContent = r.note.text;
      }
    };

    // Outside the tab's part of the recording, a quiet note on the empty staff says where the tab is.
    const note = useRef<HTMLDivElement>(null);
    const placeNote = (time: number | null) => {
      const el = note.current;
      if (!el) return;
      const where = time === null || !span ? '' : time < span.from - 0.3 ? 'before' : time > span.to + 0.3 ? 'after' : '';
      if (el.dataset.where !== where) el.dataset.where = where;
    };

    /** What sounds now, as last told: marked again on the pieces that come in later. */
    const lit = useRef({ ev: -1, line: -1, word: -1, at: -1, chord: -1, live: false });
    const mark = () => {
      const root = strip.current;
      if (!root) return;
      const { ev, line, word, at: cur, chord, live } = lit.current;
      markChord(root, chord, live);
      root.querySelectorAll('.on').forEach((n) => n.classList.remove('on'));
      const e = byEvent.get(ev);
      if (e) root.querySelector(`.tn[data-ev="${ev}"]`)?.classList.add('on');
      for (const h of e?.holds ?? []) root.querySelector(`[data-note="${h.i}-${h.string}"]`)?.classList.add('on');
      const struck = (i: number, s: number) => byEvent.get(i)?.notes.find((n) => n.string === s && !n.tied);
      ringing.current = e
        ? [...e.notes.filter((n) => !n.tied).map((n) => ({ i: ev, string: n.string })), ...e.holds].flatMap(({ i, string }) => {
            const n = struck(i, string);
            return n ? [{ x: x(byEvent.get(i)!.t), note: n, key: `${i}-${string}` }] : [];
          })
        : [];
      // Lines gone by faint, the line being sung: words sung amber, the word now bright, the rest dim.
      root.querySelectorAll<SVGTextElement>('.word').forEach((n) => {
        const li = Number(n.dataset.line);
        const k = Number(n.dataset.word);
        const now = li === line;
        n.classList.toggle('past', !now && li <= Math.max(line, cur));
        n.classList.toggle('sung', now && k < word);
        n.classList.toggle('on', now && k === word);
      });
      pin();
      hold();
    };

    // The playhead moves when the tape is resized: keep the same moment under it.
    useLayoutEffect(() => {
      const t = at.current ?? times[0] ?? 0;
      shiftAt.current = head - x(t);
      slide();
      cover(t, true);
      placeNote(at.current);
    }, [head, scale, pieces, width, span]); // eslint-disable-line react-hooks/exhaustive-deps
    useLayoutEffect(() => {
      // (A held note's own number, back on the tape with its piece, has to be hidden again.)
      held.current?.querySelectorAll<SVGGElement>('g').forEach((g) => (g.dataset.held = ''));
      mark();
    }, [range, pieces, chordsIn]); // eslint-disable-line react-hooks/exhaustive-deps

    useImperativeHandle(
      ref,
      () => ({
        moveTo(time) {
          at.current = time;
          if (!strip.current) return;
          const t = time ?? times[0] ?? 0;
          shiftAt.current = head - x(t);
          slide();
          pin();
          hold();
          placeNote(time);
          cover(t);
        },
        highlight(ev, line, word, cur, chord, live) {
          lit.current = { ev, line, word, at: cur, chord, live };
          mark();
        },
        pulled: (from, by) => scale.t(x(from) - by),
      }),
      [head, times, scale, pieces, width, chordX, span, byEvent], // eslint-disable-line react-hooks/exhaustive-deps
    );

    /** A note, a word, or (for a thumb) the note nearest the tap: go there. */
    const onTap = (e: React.MouseEvent<HTMLDivElement>) => {
      const el = e.target as Element;
      if (el.closest('.ch')) return;
      const w = el.closest<SVGElement>('.word');
      if (w) return onWord(lyrics![Number(w.dataset.line)].words[Number(w.dataset.word)].t);
      const tn = el.closest<SVGElement>('.tn');
      if (tn) return onSeek(events[Number(tn.dataset.ev)]);
      if (!matchMedia('(pointer: coarse)').matches) return;
      const r = e.currentTarget.getBoundingClientRect();
      const y = e.clientY - r.top;
      if (y < top - row / 2 || y > bottom + row / 2) return;
      const t = scale.t(e.clientX - r.left - shiftAt.current);
      const near = nearestNote(notes, t, (bottom - y) / row, scale, row);
      if (near !== null) onSeek(events[near]);
    };

    const labels = score.tuning.map((m, i) => (i === strings - 1 ? pcName(m, true).toLowerCase() : pcName(m, true)));
    const here = pieces.slice(range.a, range.b + 1);
    const pieceWidth = (k: number) => Math.min(total, pieceX(k + 1)) - pieceX(k);
    const headH = Math.min(row - 2, Math.round(shape.font * 1.44));

    return (
      <div className={`tape ${phone ? 'near' : ''}`} ref={box} style={{ height: H, '--col': `${col}px`, '--in': `${fadeIn}px`, '--out': `${fadeOut}px` } as React.CSSProperties}>
        {/* The staff, moving with the notes, lies under the playhead; the notes and words pass over it:
            the line is whole, and the fret being played is never struck through. */}
        <div className="tape-view" aria-hidden="true">
          <div className="tape-strip" ref={staff} style={{ height: H }}>
            {loop && <div className="tape-loop" style={{ left: x(loop.from), width: x(loop.to) - x(loop.from) }} />}
            {here.map((p) => (
              <TapeStaff key={p.k} p={p} left={pieceX(p.k)} width={pieceWidth(p.k)} shape={shape} bottom={bottom} strings={strings} />
            ))}
          </div>
        </div>
        <div className="playhead" style={{ left: head + col }} />
        {/* Only the transform moves the tape: anything that scrolls this box (focus, find) is undone. */}
        <div className="tape-view" onClick={onTap} onScroll={(e) => (e.currentTarget.scrollLeft = e.currentTarget.scrollTop = 0)}>
          <div className="tape-strip" ref={strip} style={{ height: H }}>
            {here.map((p) => (
              <TapeNotes key={p.k} p={p} left={pieceX(p.k)} width={pieceWidth(p.k)} scale={scale} shape={shape} bottom={bottom} score={score} dotY={dotY} />
            ))}
            {chords && <ChordNames placed={chordsIn} marks={chords} onChord={onChord} />}
          </div>
          <svg className="tape-held" height={H} ref={held} aria-hidden="true">
            {Array.from({ length: strings }, (_, s) => (
              <g key={s} data-string={s} data-held="">
                <rect x={pinAt} y={bottom - s * row - headH / 2} height={headH} rx={5} />
                <text y={bottom - s * row + shape.font * 0.36} textAnchor="middle" />
              </g>
            ))}
          </svg>
        </div>
        <div className="tape-labels">
          {/* What each band is: on a phone there's only room for the strings' own names. */}
          {chordLane && !phone && (
            <span className="lane" style={{ top: 5 }}>
              chords
            </span>
          )}
          {labels.map((l, s) => (
            <span key={s} style={{ top: bottom - s * row - 8 }}>
              {l}
            </span>
          ))}
          {contour && !phone && shape.voice > 0 && (
            <span className="lane" style={{ top: shape.chords + 4 }}>
              voice
            </span>
          )}
          {shape.words !== null && !phone && (
            <span className="lane" style={{ top: shape.words - 12 }}>
              words
            </span>
          )}
        </div>
        {span && (
          <div className="tape-note" ref={note} data-where="" style={{ left: head + col + 16, top: (top + bottom) / 2 - 14 }}>
            <button type="button" className="text-btn tn-before" onClick={() => onJump(span.from)}>
              tab starts at {fmt(span.from)} →
            </button>
            <button type="button" className="text-btn tn-after" onClick={() => onJump(span.from)}>
              tab ended at {fmt(span.to)} · back to {fmt(span.from)}
            </button>
          </div>
        )}
      </div>
    );
  }),
);

/* ------------------------------------------------------------------ */

interface TabHandle {
  moveCursor: (beat: number | null, jumped?: boolean) => void;
  highlight: (ev: number, chord: number, live: boolean) => void;
}

const LEFT = 26;
/** The size of the words under a row's notes. */
const UNDER_FONT = 12.5;

/** A word's syllables as they stand under notes: "Ama-", "zing". */
function syllablesOf(w: LyricLine['words'][number]): { t: number; text: string }[] {
  const parts = w.parts ?? [[0, w.t]];
  return parts.map(([from, t], k) => {
    const text = w.text.slice(from, parts[k + 1]?.[0]);
    return { t, text: k < parts.length - 1 && !/[-–]$/.test(text) ? `${text}-` : text };
  });
}
/** Each syllable with the note it is sung to. (One that stands under a rest goes to the note nearest to it.) */
function syllables(lines: LyricLine[], notes: ScoreEvent[], toBeat: (t: number) => number): Map<ScoreEvent, string> {
  const out = new Map<ScoreEvent, string>();
  let i = 0;
  for (const { t, text } of lines.flatMap((l) => l.words.flatMap(syllablesOf))) {
    const beat = toBeat(t);
    while (i < notes.length - 1 && Math.abs(notes[i + 1].t - beat) <= Math.abs(notes[i].t - beat)) i++;
    const had = out.get(notes[i]);
    out.set(notes[i], had ? `${had} ${text}` : text);
  }
  return out;
}

const ScoreTab = memo(
  forwardRef<
    TabHandle,
    {
      score: Score;
      loop: { from: number; to: number } | null;
      onSeek: (e: ScoreEvent) => void;
      chords: { marks: ChordMark[]; beatOf: (time: number) => number } | null;
      chordLane: boolean;
      onChord: (t: number) => void;
      /** How tightly the rows are drawn (pageShape: two of them in sight where they can be). */
      shape: PageShape;
      /** The words' syllables, each under the note it is sung to. */
      under: Map<ScoreEvent, string> | null;
    }
  >(function ScoreTab({ score, loop, onSeek, chords, chordLane, onChord, shape, under }, ref) {
    const wrap = useRef<HTMLDivElement>(null);
    const cursors = useRef<(HTMLDivElement | null)[]>([]);
    const lastRow = useRef(-1);
    const [width, setWidth] = useState(720);

    useEffect(() => {
      const el = wrap.current;
      if (!el) return;
      const ro = new ResizeObserver(([e]) => setWidth(Math.round(e.contentRect.width)));
      ro.observe(el);
      return () => ro.disconnect();
    }, []);

    const wordWidth = useWordWidth(wrap);
    const rows = useMemo(() => layoutScore(score, width, LEFT, under ? new Map([...under].map(([e, text]) => [e, (wordWidth(text) * UNDER_FONT) / 14 + 5])) : undefined), [score, width, under, wordWidth]);
    const events = useMemo(() => score.measures.flatMap((m) => m.events), [score]);
    const indexOf = useMemo(() => new Map(events.map((e, i) => [e, i])), [events]);
    const strings = score.tuning.length;
    const top = shape.head - 8 + (chordLane ? shape.chords : 0);
    const y = (s: number) => top + 8 + (strings - 1 - s) * shape.row;
    const staffBottom = y(0);
    const stemTop = staffBottom + shape.drop;
    const height = stemTop + shape.stem + shape.foot;
    const labels = score.tuning.map((m, i) => (i === strings - 1 ? pcName(m, true).toLowerCase() : pcName(m, true)));

    // Each chord name in the row where it falls (the one already sounding at the top is carried in).
    const rowChords = useMemo(() => {
      if (!chords) return null;
      const all = marksInRange(chords.marks, 0, score.totalBeats, (m) => chords.beatOf(m.t));
      // A chord a hair before a row's end is the next row's first (it's sung on that bar line).
      const HAIR = 0.25;
      return rows.map((row, r) => {
        const here = all.filter((p) => p.at >= row.from - (r > 0 ? HAIR : 0) && p.at < row.to - (r < rows.length - 1 ? HAIR : 0));
        const w = here.map((p) => chordWidth(chords.marks[p.i].name));
        const xs = spread(here.map((p, k) => ({ x: (xOfBeat(row, Math.max(row.from, p.at)) ?? LEFT) - 3, w: w[k] })));
        // None runs past the row's end, where it would be cut.
        for (let k = xs.length - 1, end = width; k >= 0; k--) end = (xs[k] = Math.min(xs[k], end - w[k])) - 6;
        return here.map((p, k) => ({ i: p.i, x: xs[k] }));
      });
    }, [chords, rows, score.totalBeats, width]);

    // Cursor on the row holding `beat`; a new row turns the page. Re-placed when the rows reflow.
    // (`reveal`: play was pressed, or the place moved by hand: a row scrolled out of sight comes back.)
    const beatAt = useRef<number | null>(null);
    const playing = useRef(false);
    const placeCursor = (beat: number | null, reveal = false) => {
      let rowHit = -1;
      rows.forEach((row, i) => {
        const el = cursors.current[i];
        if (!el) return;
        const x = beat === null ? null : xOfBeat(row, beat);
        if (x === null) el.style.opacity = '0';
        else {
          rowHit = i;
          el.style.opacity = '1';
          el.style.transform = `translateX(${x}px)`;
        }
      });
      const row = cursors.current[rowHit]?.parentElement;
      const box = wrap.current;
      if (!row || !box) return;
      const seen = row.offsetTop >= box.scrollTop - 1 && row.offsetTop + row.offsetHeight <= box.scrollTop + box.clientHeight + 1;
      if (rowHit !== lastRow.current || (reveal && !seen)) {
        // Page turn inside the tab window: the playing row sits near the top, the next one under it.
        // (Rows just drawn open at their place: a glide there from the first row would be the whole song going by.)
        box.scrollTo({ top: row.offsetTop, behavior: lastRow.current < 0 ? 'auto' : scrollBehavior() });
        lastRow.current = rowHit;
      }
    };
    useLayoutEffect(() => {
      lastRow.current = -1;
      placeCursor(beatAt.current);
    }, [rows]); // eslint-disable-line react-hooks/exhaustive-deps

    // Whole rows only: the window ends on a row's edge (page turns land on one too), so no staff is
    // ever cut by the window; the room left over goes below it, above the player.
    useLayoutEffect(() => {
      const el = wrap.current;
      if (!el) return;
      const fit = () => {
        el.style.maxHeight = '';
        const all = el.querySelectorAll<HTMLElement>('.score-row');
        if (!all.length) return;
        const h = all[0].offsetHeight;
        const pitch = all.length > 1 ? all[1].offsetTop - all[0].offsetTop : h;
        const room = el.clientHeight;
        const n = Math.max(1, Math.floor((room - h + 1) / pitch) + 1);
        const fits = n * pitch - (pitch - h);
        // (max-height counts the border kept under the meta line: add it back.)
        if (fits < room - 1) el.style.maxHeight = `${fits + el.offsetHeight - el.clientHeight}px`;
        el.classList.toggle('more', el.scrollHeight > el.clientHeight + 1);
      };
      fit();
      const ro = new ResizeObserver(fit);
      // The room changes with the window, and when the words above come or go.
      const mo = new MutationObserver(fit);
      if (el.parentElement) {
        ro.observe(el.parentElement);
        mo.observe(el.parentElement, { childList: true });
      }
      addEventListener('resize', fit);
      return () => {
        ro.disconnect();
        mo.disconnect();
        removeEventListener('resize', fit);
      };
    }, [rows, height]);

    useImperativeHandle(
      ref,
      () => ({
        highlight(ev, chord, live) {
          const root = wrap.current;
          if (!root) return;
          markChord(root, chord, live);
          if (live && !playing.current) placeCursor(beatAt.current, true);
          playing.current = live;
          root.querySelectorAll('.ev.on').forEach((n) => n.classList.remove('on'));
          if (ev >= 0) root.querySelectorAll(`.ev[data-ev="${ev}"]`).forEach((n) => n.classList.add('on'));
        },
        moveCursor(beat, jumped = false) {
          // Playing it creeps along; anything else is a jump.
          const by = (beat ?? 0) - (beatAt.current ?? 0);
          beatAt.current = beat;
          placeCursor(beat, jumped || (playing.current ? by < -0.01 || by > 1.5 : by !== 0));
        },
      }),
      [rows],
    );

    return (
      <div className="score-tab" ref={wrap} style={{ '--foot': `${Math.min(8, shape.foot)}px` } as React.CSSProperties}>
        {rows.map((row, ri) => (
          <div key={ri} className="score-row">
            <StaffSvg row={row} width={width} height={height} top={top} y={y} strings={strings} staffBottom={staffBottom} loop={loop} />
            <div className="cursor" ref={(el) => (cursors.current[ri] = el)} style={{ top: top - 2, height: staffBottom - top + 12 }} />
            {chords && rowChords && <ChordNames placed={rowChords[ri]} marks={chords.marks} onChord={onChord} />}
            <RowSvg row={row} width={width} height={height} top={top} y={y} labels={labels} stemTop={stemTop} stem={shape.stem} indexOf={indexOf} onSeek={onSeek} under={under} />
          </div>
        ))}
      </div>
    );
  }),
);

/** What lies under the cursor: the strings, the bar lines, the slides, the loop's stretch. */
function StaffSvg({ row, width, height, top, y, strings, staffBottom, loop }: { row: TabRow; width: number; height: number; top: number; y: (s: number) => number; strings: number; staffBottom: number; loop: { from: number; to: number } | null }) {
  const end = row.measures[row.measures.length - 1];
  const right = end.x + end.w;
  const placed = row.measures.flatMap((m) => m.events);
  return (
    <svg className="staff" width={width} height={height} viewBox={`0 0 ${width} ${height}`} aria-hidden="true">
      {loop &&
        row.measures
          .filter((p) => p.m.start >= loop.from && p.m.start < loop.to)
          .map((p) => <rect key={'l' + p.m.index} x={p.x} y={top - 4} width={p.w} height={staffBottom - top + 16} className="loop-bg" />)}
      {Array.from({ length: strings }, (_, s) => (
        <line key={'s' + s} x1={LEFT} x2={right} y1={y(s)} y2={y(s)} className="t-line" />
      ))}
      {row.measures.map((p) => (
        <line key={'m' + p.m.index} x1={p.x} x2={p.x} y1={y(strings - 1)} y2={staffBottom} className="t-bar" />
      ))}
      <line x1={right} x2={right} y1={y(strings - 1)} y2={staffBottom} className="t-bar" />

      {/* Slides: a line to the next note on the same string. */}
      {placed.flatMap((p, i) =>
        p.e.notes
          .filter((n) => n.slide)
          .map((n) => {
            const to = placed.slice(i + 1).find((q) => q.e.notes.some((m) => m.string === n.string));
            if (!to) return null;
            const target = to.e.notes.find((m) => m.string === n.string)!;
            const up = target.fret > n.fret;
            return <line key={`sl${i}-${n.string}`} x1={p.x + 9} x2={to.x - 9} y1={y(n.string) + (up ? 3 : -3)} y2={y(n.string) + (up ? -3 : 3)} className="t-slide" />;
          }),
      )}
    </svg>
  );
}

/** What the cursor passes behind: the frets, the bar numbers, the rhythm. */
function RowSvg({
  row,
  width,
  height,
  top,
  y,
  labels,
  stemTop,
  stem,
  indexOf,
  onSeek,
  under,
}: {
  row: TabRow;
  width: number;
  height: number;
  top: number;
  y: (s: number) => number;
  labels: string[];
  stemTop: number;
  stem: number;
  indexOf: Map<ScoreEvent, number>;
  onSeek: (e: ScoreEvent) => void;
  under: Map<ScoreEvent, string> | null;
}) {
  const end = row.measures[row.measures.length - 1];
  const placed = row.measures.flatMap((m) => m.events);

  const click = (ev: React.MouseEvent<SVGSVGElement>) => {
    const r = ev.currentTarget.getBoundingClientRect();
    const x = ((ev.clientX - r.left) * width) / r.width;
    const hit = placed.filter((p) => !p.e.rest).reduce<(typeof placed)[number] | null>((b, p) => (!b || Math.abs(p.x - x) < Math.abs(b.x - x) ? p : b), null);
    if (hit) onSeek(hit.e);
  };

  return (
    <svg width={width} height={height} viewBox={`0 0 ${width} ${height}`} onClick={click} role="img" aria-label={`Tab, bars ${row.measures[0].m.number} to ${end.m.number}`}>
      {labels.map((l, s) => (
        <text key={'n' + s} x={8} y={y(s) + 3.5} className="t-label">
          {l}
        </text>
      ))}
      {row.measures.map((p) => (
        <text key={'m' + p.m.index} x={p.x + 3} y={top - 6} className="t-num">
          {p.m.number}
        </text>
      ))}

      {placed.map((p, i) => {
        return (
          <g key={'e' + i} className={p.e.faint ? 'ev faint' : 'ev'} data-ev={indexOf.get(p.e)}>
            {p.e.notes.map((n) => {
              const label = n.tied ? `(${fretText(n)})` : fretText(n);
              const w = label.length * 7.2 + 3;
              return (
                <g key={n.string} className={n.tied ? 'tied' : ''}>
                  {!!n.bend && !n.tied && <Bend x={p.x + w / 2 - 1} y={y(n.string) - 3} up={11} text={bendText(n.bend)} back={!!n.bendBack} />}
                  <rect x={p.x - w / 2} y={y(n.string) - 6.5} width={w} height={13} className="t-mask" />
                  <text x={p.x} y={y(n.string) + 4} textAnchor="middle" className="t-fret">
                    {label}
                  </text>
                </g>
              );
            })}
            <Rhythm e={p.e} x={p.x} before={placed[i - 1]} next={placed[i + 1]} top={stemTop} stem={stem} />
            {under?.has(p.e) && (
              <text x={p.x - 4} y={height - 5} className="t-under" style={{ fontSize: UNDER_FONT }}>
                {under.get(p.e)}
              </text>
            )}
          </g>
        );
      })}
      {threes(row).map((x) => (
        <text key={'3' + x} x={x} y={stemTop + stem - 6} textAnchor="middle" className="t-three">
          3
        </text>
      ))}
    </svg>
  );
}

const flagsOf = (e: ScoreEvent) => (e.type === 'eighth' ? 1 : e.type === '16th' ? 2 : e.type === '32nd' ? 3 : 0);
/** Rhythm under the tab: stems, beams, flags, dots and simple rests. */
function Rhythm({ e, x, before, next, top, stem }: { e: ScoreEvent; x: number; before?: { e: ScoreEvent; x: number }; next?: { e: ScoreEvent; x: number }; top: number; stem: number }) {
  const bottom = top + stem;
  const flags = flagsOf(e);
  if (e.rest) {
    if (e.type === 'whole' || e.type === 'half')
      return <rect x={x - 5} y={top + (e.type === 'whole' ? 6 : 9)} width={10} height={4} className="r-fill" />;
    if (flags) return <path d={`M${x - 3} ${top + 7} q3 3 6 -1 l-4 11`} className="r-line" />;
    return <path d={`M${x - 2} ${top + 2} l4 5 l-4 4 l4 5 q-5 -2 -3 3`} className="r-line" />;
  }
  const beamOn = flags && (e.beam === 'begin' || e.beam === 'continue') && next;
  // Two notes share the beams both have; one that is shorter than those beside it has the rest as stubs.
  const on = beamOn ? Math.min(flags, flagsOf(next.e) || flags) : 0;
  const from = before && (e.beam === 'end' || e.beam === 'continue') ? Math.min(flags, flagsOf(before.e) || flags) : 0;
  const stub = on || from ? Array.from({ length: flags - Math.max(on, from) }, (_, k) => Math.max(on, from) + k) : [];
  return (
    <g className="rhythm">
      {e.type !== 'whole' && <line x1={x} x2={x} y1={e.type === 'half' ? top + stem / 2 : top} y2={bottom} />}
      {beamOn &&
        Array.from({ length: on }, (_, k) => (
          <line key={k} x1={x} x2={next!.x} y1={bottom - k * 4} y2={bottom - k * 4} className="beam" />
        ))}
      {stub.map((k) => (
        <line key={`s${k}`} x1={x} x2={from ? x - 6 : x + 6} y1={bottom - k * 4} y2={bottom - k * 4} className="beam" />
      ))}
      {flags > 0 &&
        !beamOn &&
        e.beam !== 'end' &&
        Array.from({ length: flags }, (_, k) => <path key={k} d={`M${x} ${bottom - k * 4} q5 -2 6 -8`} className="flag" />)}
      {Array.from({ length: e.dots }, (_, k) => (
        <circle key={k} cx={x + 4 + k * 3.5} cy={on || from ? bottom - flags * 4 - 1 : bottom - 1} r={1.3} className="dot" />
      ))}
    </g>
  );
}

/**
 * The words, a line at a time, so you know where you are in the song while reading the tab:
 * the section, the line before, the line being sung now, and `after` lines to come. Lines are a
 * fixed height and the column slides a line at a time, so nothing reflows. The line is the one
 * whose start times bracket the moment (`at`); in a gap (an instrumental, a solo) it stays in
 * place but looks past, like the lines before it, until the next one starts.
 *
 * The same highlight language as the tape's words lane, one zoom level out: words already sung
 * in the amber "played" tone, the word being sung bright, words to come in the one dim grey;
 * lines gone by fainter still. Each line is a click away (pointer only: ← → and the headings
 * already reach every part by keyboard).
 */
/**
 * Under the tape in a short window the words show what fits above the player, in whole lines: first
 * their section's name goes (the player says it), then lines, the one being sung last. With no room
 * for one, the tape's own words lane is what's left.
 */
function useClearOfPlayer(view: RefObject<HTMLElement>, after: number) {
  useLayoutEffect(() => {
    const el = view.current;
    const player = el?.closest('.center')?.querySelector('.player');
    if (!el || !player || !el.closest('.stage')) return;
    const all = after + 2;
    const say = (lines: number, section: boolean) => {
      el.style.setProperty('--lv-n', String(lines));
      el.style.setProperty('--lv-before', lines > 2 ? '1' : '0');
      el.classList.toggle('no-section', !section);
      el.classList.toggle('no-room', lines < 1);
    };
    const over = () => el.getBoundingClientRect().bottom + 6 > player.getBoundingClientRect().top;
    const fit = () => {
      say(all, true);
      if (!over()) return;
      for (let n = all; n >= 1; n--) {
        say(n, false);
        if (!over()) return;
      }
      say(0, false);
    };
    fit();
    const ro = new ResizeObserver(fit);
    ro.observe(el.closest('.center')!);
    const tape = el.closest('.stage')!.querySelector('.tape');
    if (tape) ro.observe(tape);
    return () => ro.disconnect();
  }, [view, after]);
}

/**
 * Keeps a line that's wider than its room whole: said smaller, down to 12px; one still too long at
 * that size moves sideways while it's sung, so the word being sung is always in sight. Lines that
 * fit (nearly all, on a wide screen) are left alone.
 */
function useLineFit(win: RefObject<HTMLElement>, lines: LyricLine[]) {
  const [room, setRoom] = useState({ w: 0, base: 16, sung: 16, family: 'sans-serif' });
  useLayoutEffect(() => {
    const el = win.current;
    if (!el) return;
    const measure = () => {
      const cs = getComputedStyle(el);
      setRoom({ w: el.clientWidth, base: parseFloat(cs.getPropertyValue('--lv-fs')) || 16, sung: parseFloat(cs.getPropertyValue('--lv-fs-now')) || 16, family: cs.getPropertyValue('--sans') || cs.fontFamily });
    };
    measure();
    void document.fonts?.ready.then(measure);
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    return () => ro.disconnect();
  }, [win]);
  /** How wide each line is per pixel of its size, as it's sung (a little bolder), and up to each word. */
  const widths = useMemo(() => {
    const c = document.createElement('canvas').getContext('2d');
    if (!c || !room.w) return null;
    c.font = `500 100px ${room.family}`;
    return lines.map((l) => {
      const words = l.words.map((w) => w.text);
      return { all: c.measureText(words.join(' ')).width / 100, upTo: (k: number) => c.measureText(words.slice(0, k + 1).join(' ')).width / 100 };
    });
  }, [lines, room]); // (measured again once the font is in: same room, other widths)
  return (i: number, word: number): React.CSSProperties | undefined => {
    const w = widths?.[i];
    const size = word >= 0 ? room.sung : room.base;
    if (!w || w.all * size <= room.w - 2) return;
    const small = Math.max(12, Math.floor(((room.w - 2) / w.all) * 10) / 10);
    // Still too long: kept so the word being sung ends at about two thirds of the way across.
    const over = w.all * small - room.w + 2;
    const back = word >= 0 && over > 0 ? Math.min(over, Math.max(0, w.upTo(word) * small - room.w * 0.66)) : 0;
    return { fontSize: small, ...(back ? { textIndent: -back, textOverflow: 'clip' } : {}) };
  };
}

const LyricsView = memo(function LyricsView({
  lines,
  at,
  sung,
  line,
  word,
  section,
  after,
  show,
  onSeek,
}: {
  lines: LyricLine[];
  at: number;
  sung: boolean;
  line: number;
  word: number;
  section: string | null;
  after: number;
  /** Over the page layout: only this many lines (three are the whole panel, with the section's name). */
  show?: number;
  onSeek: (t: number) => void;
}) {
  const click = useClickNotDrag();
  const pos = Math.max(0, at);
  // Line by line it glides; a jump (a seek, a fresh page) is instant rather than a fast scroll.
  const prev = useRef<number | null>(null);
  const glide = prev.current !== null && Math.abs(pos - prev.current) <= 1;
  useEffect(() => {
    prev.current = pos;
  });
  const now = (i: number) => i === at && sung && i === line;
  const view = useRef<HTMLDivElement>(null);
  useClearOfPlayer(view, after);
  const win = useRef<HTMLDivElement>(null);
  const fit = useLineFit(win, lines);
  const cls = (i: number) => (now(i) ? 'lv-now' : at >= 0 && i <= at ? 'lv-past' : 'lv-soon');
  return (
    <div className={`lyrics-view after-${after} ${show && show < 3 ? 'no-section' : ''}`} style={show ? ({ '--lv-n': show, '--lv-before': show < 3 ? 0 : 1 } as React.CSSProperties) : undefined} ref={view} onPointerDown={click.onPointerDown} aria-label="Lyrics">
      <div className="lv-section">{section ?? ''}</div>
      <div className="lv-window" ref={win}>
        <div className={`lv-lines ${glide ? 'glide' : ''}`} style={{ transform: `translateY(calc((var(--lv-before, 1) - ${pos}) * var(--lv-lh)))` }}>
          {lines.map((l, i) => (
            <p key={i} className={`lv-line ${cls(i)}`} style={fit(i, now(i) ? word : -1)} onClick={(e) => click.isClick(e) && onSeek(l.start)}>
              {now(i)
                ? l.words.map((w, k) => (
                    <span key={k} className={k < word ? 'sung' : k === word ? 'on' : ''}>
                      {w.text}{' '}
                    </span>
                  ))
                : l.words.map((w) => w.text).join(' ')}
            </p>
          ))}
        </div>
      </div>
    </div>
  );
});

/** Where each labelled section of a chord sheet starts in the recording (its first chord's change). */
function sectionTimes(sections: Section[], changes: (number | null)[]): { t: number; label: string }[] {
  const seq = chordSequence(sections);
  const out: { t: number; label: string }[] = [];
  let i = 0;
  for (const sec of sections) {
    const ids = new Set(sec.lines.flatMap((l) => (l.kind === 'pair' || l.kind === 'chords' ? l.chords.map((c) => c.id) : [])));
    while (i < seq.length && !ids.has(seq[i].id)) i++;
    let j = i;
    while (j < seq.length && ids.has(seq[j].id) && changes[j] == null) j++;
    const t = j < seq.length && ids.has(seq[j].id) ? changes[j] : null;
    if (t != null && sec.label) out.push({ t, label: sec.label.toLowerCase() });
  }
  return out;
}
