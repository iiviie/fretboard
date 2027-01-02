/**
 * A catalog song's chords, worked out from its recording by a program (src/lib/ear.ts): at its sheet's address
 * while the site that has the sheet doesn't let itself be read, or at their own (components/EarSong.tsx). The chords page like any other (SongPage), which
 * says that they are by ear; or the tab made from them (src/lib/earScore.ts), on the tab page like any other (ScorePage). The song's words come from the app's lyrics route, as on its tab's page.
 */
import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { EAR_SURE, readEar, type Ear } from '../lib/ear';
import { hitEar, hitWords, moved, type OldHit } from '../lib/oldHits';
import { earBars, earScore, tabSaid } from '../lib/earScore';
import { earSong, restsOnFifths, wordsOf } from '../lib/earSheet';
import type { LyricLine } from '../lib/lyrics';
import { parseKey } from '../lib/music';
import { Backoff, pause } from '../lib/poll';
import { hrefFor, parseRoute, samePage, siteOf } from '../lib/routes';
import { playFor, type CatalogEntry, type Play } from '../lib/songs';
import type { Track } from '../lib/track';
import { loadTune, tuneScore, type Tune } from '../lib/tune';
import { soundHere } from '../lib/ownSound';
import { looseWords, songWords } from '../lib/words';
import Missing, { refusal } from './Missing';
import { usePlayedFile } from './playFile';
import { ScoreView } from './ScorePage';
import { ScreenSkeleton, SongView } from './SongPage';

/** How long the page waits for the words before the chords stand in bars. (Words that come later take their place.) */
const PATIENCE = 2500;
/** An answer that didn't come is asked for again after these waits; only then does the page say so. */
const AGAIN = [1000, 3000];

/** (Nothing was lined up, so nothing was measured of it.) */
const NO_MEASURE = { fit: 1, evenlySpread: 1, bestPossible: 1, skipped: 0 };

/** What is known of the song: the chords, and the recording they go with. */
interface Got {
  play: Play;
  track: Track;
  ear: Ear;
}

/** Its chords and their recording in what the server says it plays; null when it has none (any more), or they can't be read. */
function chordsIn(play: Play): Got | null {
  try {
    return play.track && { play, track: play.track, ear: readEar(play.ear) };
  } catch {
    return null;
  }
}

/** A recording that isn't kept online plays from the visitor's own copy, where this is the browser that gave it; else the page plays the chords itself. */
async function withSound(got: Got): Promise<Got> {
  const { track, play } = got;
  if (!track.notKept) return got;
  const audioSrc = await soundHere(track.id, track.notKept.of).catch(() => null);
  return { ...got, play: { ...play, track: audioSrc ? { ...track, audioSrc } : null } };
}
/** An old hit has all it is made of in its file: nothing is asked of the server but its words. */
function hitGot(id: string, hit: OldHit): Got {
  const track: Track = { id, duration: hit.seconds, source: { title: hit.title, uploader: '', url: '' }, stems: [] };
  return { track, ear: hitEar(hit), play: { track: null, sync: null, follow: 'synced', why: null, recording: 'ok' } };
}
/** A song of the visitor's own, heard in this browser from their file (src/lib/hear): all there is of it is here. */
export interface MyOwn {
  ear: Ear;
  /** Its file, to play; null where it isn't here any more. */
  src: string | null;
  /** The version whose words go under its chords: nobody can say when they are sung. */
  loose: { id: number; lines: number } | null;
  /** The browser wouldn't keep it: it is here until the page closes. */
  passing: boolean;
}
function myGot(id: string, { ear, src }: MyOwn): Got {
  const track: Track = { id, duration: ear.seconds, source: { title: '', uploader: '', url: '' }, stems: [], own: true, ...(src ? { audioSrc: src } : {}) };
  return { track, ear, play: { track: src ? track : null, sync: null, follow: 'synced', why: null, recording: 'ok' } };
}
const NO_SOUND = 'no recording here · the guitar plays it';
const GONE = 'your file isn’t in this browser any more · the guitar here plays it';
const NOT_KEPT = 'its recording isn’t kept · the guitar here plays it';

/** A tab that turns out to hold nothing: the song's chords, in this page's place. */
function ToChords({ id }: { id: string }) {
  useEffect(() => location.replace(hrefFor.ear(id)), [id]);
  return <ScreenSkeleton chordRail />;
}

/** `instead`: the page there is when the song has none after all. */
export default function EarPage({ entry, href, tab = false, hit, mine, instead }: { entry: CatalogEntry; href: string; tab?: boolean; /** It is one of the old hits, and this its file (src/lib/oldHits.ts). */ hit?: OldHit; /** …or the visitor's own. */ mine?: MyOwn; instead: () => ReactNode }) {
  const { id, title, artist } = entry;
  const view = ['ear', 'earTab'].includes(parseRoute(href).name) ? 'ear' : 'chords';
  const [gotten, setGot] = useState<Got | null>(() => (hit ? hitGot(id, hit) : null));
  const got = useMemo(() => (mine ? myGot(id, mine) : gotten), [mine, id, gotten]);
  const file = usePlayedFile(id, hit && got ? got.ear : null);
  const [none, setNone] = useState(false);
  /** Why there was no answer, while there are no chords to show. */
  const [error, setError] = useState<string | null>(null);
  const [asking, setAsking] = useState(false);
  const [asked, setAsked] = useState(0);
  const again = useCallback(() => setAsked((n) => n + 1), []);
  const shown = useRef(false);
  shown.current = !!got;
  useEffect(() => {
    if (hit || mine) return;
    const ctl = new AbortController();
    const over = () => ctl.signal.aborted;
    const later = new Backoff(5000);
    void (async () => {
      setAsking(true);
      for (let tries = 0; !over(); tries++) {
        try {
          const found = chordsIn(await playFor(id, view, undefined, ctl.signal));
          const now = found && (await withSound(found));
          if (over()) return;
          setAsking(false);
          setError(null);
          if (!now) return setNone(true);
          // (The very same chords: the page made of them stays as it is.)
          return setGot((was) => (was && JSON.stringify(was.ear) === JSON.stringify(now.ear) ? { ...now, ear: was.ear } : now));
        } catch (e) {
          if (over()) return;
          // Only an answer says that there are none. Without one, what is on the page (and plays) stays.
          if ((e as { status?: number }).status === 404) return setNone(true);
          if (!shown.current && tries >= AGAIN.length) {
            setAsking(false);
            return setError((e as Error).message);
          }
          await pause(shown.current ? later.next('') : AGAIN[tries], ctl.signal);
        }
      }
    })();
    return () => ctl.abort();
  }, [id, view, asked, !mine]); // eslint-disable-line react-hooks/exhaustive-deps

  /** Undefined until it is known whether there are any. */
  const [words, setWords] = useState<LyricLine[] | null>();
  const [by, long] = [file.now?.by ?? 0, file.now?.seconds];
  const ear = useMemo(() => (got && hit && long ? moved(got.ear, by, long) : got?.ear), [got, hit, by, long]);
  const [trackId, seconds] = [got?.track.id, got?.track.duration];
  useEffect(() => {
    if (!ear || !trackId) return;
    // (An old song's come with its chords: nobody is asked.)
    const own = hit && hitWords(hit);
    if (own) return setWords(own);
    // None that surely go with this recording: nothing to ask for.
    if (!ear.words) return setWords(null);
    const ctl = new AbortController();
    const late = setTimeout(() => setWords((w) => w ?? null), PATIENCE);
    songWords({ id: trackId, duration: seconds! }, artist, title, ctl.signal, ear.words.id)
      .then((r) => wordsOf(r?.lines ?? null, ear, { title, artist }), () => null)
      .then((w) => {
        if (ctl.signal.aborted) return;
        clearTimeout(late);
        setWords(w);
      });
    return () => {
      ctl.abort();
      clearTimeout(late);
    };
  }, [ear, hit, trackId, seconds, artist, title]);

  // Words nobody can say the times of: they come when they come, after the chords.
  const untimed = hit?.loose ?? mine?.loose ?? null;
  const [loose, setLoose] = useState<string[][] | 'coming' | null>(untimed ? 'coming' : null);
  useEffect(() => {
    setLoose(untimed ? 'coming' : null);
    if (!untimed || tab) return;
    const ctl = new AbortController();
    looseWords(untimed, artist, title, ctl.signal).then((w) => !ctl.signal.aborted && setLoose(w), () => !ctl.signal.aborted && setLoose(null));
    return () => ctl.abort();
  }, [untimed?.id, untimed?.lines, tab, artist, title]); // eslint-disable-line react-hooks/exhaustive-deps

  const made = useMemo(() => (ear && words !== undefined ? earSong(ear, { id, title, artist, sheet: siteOf(href) ? href : null }, words) : null), [ear, words, id, title, artist, href]);
  // An old song's tune has a file of its own, asked for where its tab is opened.
  const route = parseRoute(href);
  const tuned = tab && !!hit?.tune && !(route.name === 'earTab' && route.part === 'strum');
  const [tune, setTune] = useState<Tune | null>(null);
  const [noTune, setNoTune] = useState<string | null>(null);
  const [tuneAsked, setTuneAsked] = useState(0);
  useEffect(() => {
    if (!tuned || tune) return;
    let live = true;
    setAsking(true);
    loadTune(id)
      .then((t) => live && (setTune(t), setNoTune(null)), (e) => live && setNoTune((e as Error).message))
      .finally(() => live && setAsking(false));
    return () => void (live = false);
  }, [tuned, tune, id, tuneAsked]);
  const score = useMemo(() => {
    if (!tab || !ear?.tab) return null;
    if (!tuned) return earScore(ear, ear.tab, { id, title, artist });
    return tune && { ...tuneScore(tune, ear, { id, title, artist }), made: [] };
  }, [tab, tuned, tune, ear, id, title, artist]);
  const given = useMemo(() => {
    if (!got || !made) return null;
    if (hit) {
      const own: Track | null = file.now && { ...got.track, id: `${id}-${file.now.of.slice(0, 8)}`, duration: file.now.seconds, audioSrc: file.now.src, own: true };
      const play: Play = { ...got.play, track: own, sync: score?.sync ?? made.sync, why: own ? null : NO_SOUND, whyShort: 'no recording here' };
      return { song: id, play, again, heard: {}, hit: { entry, file: hit.from === 'sheet' ? null : file, words: !!(got.ear.words || hit.sung), sung: !!hit.sung, from: hit.from, loose, played: !!hit.played, tune: tuned ? { left: tune?.left ?? 0, capo: got.ear.capo?.fret ?? 0 } : null } };
    }
    const beats = !!got.ear.bar && got.ear.bar.sure >= EAR_SURE;
    const play: Play = { ...got.play, sync: score?.sync ?? made.sync, follow: beats ? 'synced' : 'beats-unreliable', why: got.play.track ? null : mine ? GONE : NOT_KEPT, whyShort: mine ? 'your file is gone' : 'no sound kept', unchecked: false, preparing: undefined, displayTranspose: 0 };
    return { song: id, play, again, ...(mine ? { mine: { entry, words: !!got.ear.words, loose, passing: mine.passing } } : {}), heard: { ...got.ear, take: !!got.track.notKept?.take, unproved: !!entry.unproved, fifths: restsOnFifths(got.ear) } };
  }, [got, made, score, id, again, entry, hit, mine, file, loose, tuned, tune]);
  const tabGiven = useMemo(() => {
    if (!given || !made || !score || !ear?.tab) return null;
    return { ...given, sheet: { song: made.song, sync: { ...made.sync, quality: NO_MEASURE }, sounding: (ear.capo?.fret ?? 0) - (score.score.capo ?? 0) }, key: parseKey(ear.key), words: words ?? null, said: tabSaid(score, ear.tab, ear.unsure, mine && { bars: !!earBars(ear)?.known }) };
  }, [given, made, score, ear, words, mine]);

  if (none) return <>{instead()}</>;
  if (!got && error) return <Missing source={{ kind: 'ear', song: id }} href={href} label={tab ? 'tab' : 'chords'} opened={(r) => samePage(r, href)} why={refusal('Fretboard', error)} asking={asking} retry={again} />;
  if (tuned && !tune && noTune) return <Missing source={{ kind: 'ear', song: id }} href={href} label="tab" opened={(r) => samePage(r, href)} why={refusal('The tune', noTune)} asking={asking} retry={() => setTuneAsked((n) => n + 1)} />;
  if (!made || !given || (tuned && !score)) return <ScreenSkeleton chordRail={!tab} />;
  // (No key: words that come late take their place on the page there is, whatever the visitor is doing on it.)
  if (tab) return score && tabGiven ? <ScoreView key={score.score.id} score={score.score} href={href} known={entry} refused={null} ear={tabGiven} /> : <ToChords id={id} />;
  return <SongView song={made.song} href={href} ear={given} />;
}
