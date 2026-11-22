import { forwardRef, memo, useCallback, useEffect, useImperativeHandle, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { learningFor } from '../data/library';
import { audio, pluck } from '../lib/audio';
import { scoreFromFlat, type Score, type ScoreEvent } from '../lib/flat';
import { closedNames, partNames, scoreFromSongsterr } from '../lib/songsterr';
import { chordAt, chordTimeline, marksInRange, sheetLyrics, soundingNames, spread, type ChordMark } from '../lib/chordTimeline';
import { keyName, pcName, transposeKey } from '../lib/music';
import { ScorePlayer } from '../lib/practice';
import { hrefFor } from '../lib/routes';
import { chordSequence, type Section } from '../lib/sheet';
import { barAt, barName, barTimes, barTotal, layoutScore, xOfBeat, type Row as TabRow } from '../lib/scoreLayout';
import { load, pushRecent, save, saveSongPrefs, songPrefs } from '../lib/storage';
import { audioUrl, beatClock, isPageUrl, type NoteSync } from '../lib/track';
import { useChordSheet } from './chordSheet';
import { Chevron, Group, Hint, RailToggle, Row, Seg, Switch } from './Controls';
import { dockTop, scrollBehavior, useDismiss, useRails, useSetupRail, useWholeRail } from './layout';
import { MIX_KEYS, Mixer, MixLink, MixPending, MixTag, useMixerKeys } from './Mixer';
import { useFrames, useRecording, useSyncedTrack } from './recording';
import { lyricAt, type LyricLine } from '../lib/lyrics';
import { clock as fmt, Player, Rate, Tempo, type Timeline } from './Player';
import { LoadingBar, ScreenSkeleton, screenClass } from './SongPage';
import SongHeader from './SongHeader';

export type ScoreSource = { kind: 'flat'; id: string; key?: string } | { kind: 'songsterr'; id: number; part?: number };

function useScore(source: ScoreSource) {
  const [score, setScore] = useState<Score | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const k = JSON.stringify(source);
  useEffect(() => {
    const ctl = new AbortController();
    setLoading(true);
    setError(null);
    const url =
      source.kind === 'flat'
        ? `/api/flat?id=${encodeURIComponent(source.id)}${source.key ? `&key=${encodeURIComponent(source.key)}` : ''}`
        : `/api/songsterr?id=${source.id}${source.part !== undefined ? `&part=${source.part}` : ''}`;
    fetch(url, { signal: ctl.signal })
      .then(async (r) => {
        const body = await r.json();
        if (!r.ok) throw new Error(body.error || `request failed (${r.status})`);
        setScore(source.kind === 'flat' ? scoreFromFlat(source.id, body.meta, body.score) : scoreFromSongsterr(body.meta, body.part, body.partIndex));
      })
      .catch((e) => !ctl.signal.aborted && setError(e.message))
      .finally(() => !ctl.signal.aborted && setLoading(false));
    return () => ctl.abort();
  }, [k]); // eslint-disable-line react-hooks/exhaustive-deps
  return { score, error, loading };
}

export default function ScorePage({ source }: { source: ScoreSource }) {
  const { score, error, loading } = useScore(source);
  if (error)
    return (
      <div className="page">
        <p className="note">couldn’t open this score: {error}</p>
      </div>
    );
  if (!score) return <ScreenSkeleton chordRail={false} />;
  const href = source.kind === 'flat' ? hrefFor.flat(source.id, source.key) : hrefFor.songsterr(source.id, source.part ?? score.part);
  return (
    <>
      <LoadingBar on={loading} />
      <ScoreView key={score.id} score={score} href={href} />
    </>
  );
}

interface Prefs {
  bpm: number | null;
  click: boolean;
  sound: 'recording' | 'synth';
  /** The song's chord names above the tab. */
  chords: boolean;
}

/** A/B for tabs: rows that turn like pages, or a tape that runs past a fixed playhead. */
type TabLayout = 'page' | 'tape';

/** Height kept above the tab for chord names, so the staff never moves when they arrive. */
const CHORD_LANE = 26;
/** Extra room between the chord names and the sung pitch line under them. */
const VOICE_GAP = 10;
/** About how wide a chord name is (mono, 14.5px, with its chip's 3px either side), for keeping neighbours apart. */
const chordWidth = (name: string) => name.length * 8.8 + 12;

function ScoreView({ score, href }: { score: Score; href: string }) {
  const learning = learningFor(href);
  const title = learning?.title ?? score.title.replace(/\s+tabs?$/i, '');
  const artist = learning?.artist ?? score.artist;
  const [prefs, setPrefs] = useState<Prefs>(() => songPrefs<Prefs>('flat:' + score.id, { bpm: null, click: false, sound: 'recording', chords: true }));
  useEffect(() => saveSongPrefs('flat:' + score.id, prefs), [score.id, prefs]);
  useEffect(() => pushRecent({ href, title, artist, type: 'tab' }), [href, title, artist]);
  const [layout, setLayoutState] = useState<TabLayout>(() => load<TabLayout>('tabLayout', 'tape'));
  const setLayout = (l: TabLayout) => {
    save('tabLayout', l);
    setLayoutState(l);
  };
  const set = <K extends keyof Prefs>(k: K, v: Prefs[K]) => setPrefs((p) => ({ ...p, [k]: v }));
  const bpm = prefs.bpm ?? score.bpm;
  const [loopBars, setLoopBars] = useState(0);

  const events = useMemo(() => score.measures.flatMap((m) => m.events), [score]);
  const sounding = useMemo(() => events.map((e, i) => ({ e, i })).filter((x) => !x.e.rest), [events]);

  /* ---------- the recording, with every tab note placed where it's really played ---------- */
  const notesReq = useMemo(
    () => ({
      kind: 'notes',
      melody: score.melody ?? 'voice',
      // Only a full transcription's tempo is the record's tempo.
      bpm: score.tempoIsReal ? score.bpm : undefined,
      barStarts: score.measures.map((m) => m.start),
      beatsPerBar: score.beatsPerBar,
      notes: sounding.map(({ e }) => ({
        t: e.t,
        dur: e.dur,
        midi: e.notes.map((n) => score.tuning[n.string] + n.fret),
        tied: e.notes.every((n) => n.tied),
      })),
    }),
    [sounding, score],
  );
  const synced = useSyncedTrack<NoteSync>(artist, learning?.title.replace(/\//g, ' ') ?? title, notesReq);
  const sync = synced.sync;
  const useRec = prefs.sound === 'recording' && synced.status === 'ready' && !!sync;
  // While another part of the same song lines up, the recording's rows (the mixer) hold.
  const recRows = useRec || (prefs.sound === 'recording' && synced.status !== 'none' && !!synced.track);
  // Still looking for the recording: the mixer's row keeps its place meanwhile.
  const recPending = prefs.sound === 'recording' && synced.status !== 'none' && !synced.track;
  const rec = useRecording(useRec && synced.track ? audioUrl(synced.track.id) : null, recRows && synced.track ? synced.track.id : null);

  // Beat ⇄ second map through every placed note and bar line.
  const clock = useMemo(() => {
    if (!sync) return null;
    const pts = sounding.map(({ e }, k) => ({ beat: e.t, time: sync.times[k] }));
    sync.bars.forEach((t, b) => score.measures[b] && pts.push({ beat: score.measures[b].start, time: t }));
    const end = sync.bars[sync.bars.length - 1] + (score.measures[score.measures.length - 1]?.beats ?? score.beatsPerBar) * sync.secondsPerBeat;
    pts.push({ beat: score.totalBeats, time: end });
    return beatClock(pts);
  }, [sync, sounding, score]);
  // Real start time of every event (rests included), for the tape.
  const eventTimes = useMemo(() => (clock ? events.map((e) => clock.toTime(e.t)) : null), [clock, events]);
  // And of every bar line, on the same map: the bar the playhead is in is the bar the player names.
  const barStarts = useMemo(() => (clock ? barTimes(score, clock.toTime) : null), [clock, score]);

  const [cue, setCue] = useState(0);
  const [synthPlaying, setSynthPlaying] = useState(false);
  const [now, setNow] = useState<{ bar: number; beat: number; ev: number; line: number; word: number } | null>(null);

  /* ---------- the song's chord sheet on the same recording: its words, chords and key ---------- */
  const chordsHref = learning?.views.find((v) => v.label === 'chords')?.href;
  const sheet = useChordSheet(synced.track?.id ?? null, artist, learning?.title ?? title, chordsHref);
  const lyrics = useMemo(() => (sheet ? sheetLyrics(sheet.song.sections, sheet.sync.changes) : null), [sheet]);
  // The sheet's chords at sounding pitch (its capo undone, no transposing): the tab is at real pitch.
  const marks = useMemo(() => {
    if (!sheet) return null;
    const { sections, capo, key } = sheet.song;
    return chordTimeline(soundingNames(chordSequence(sections).map((c) => c.chord), capo, key), sheet.sync.changes);
  }, [sheet]);
  const chords = prefs.chords && marks?.length && clock ? marks : null;
  // Room for the names is kept from the start whenever they're expected, so the staff stays put.
  const chordsKnown = !!chordsHref || !!marks?.length;
  const chordLane = prefs.chords && chordsKnown;
  const tab = useRef<TabHandle>(null);
  const tape = useRef<TapeHandle>(null);
  const player = useRef<ScorePlayer | null>(null);
  const playing = useRec ? rec.playing : synthPlaying;
  const live = useRef(false);
  live.current = playing;

  // Past the tab's last note the last bar is still the bar (not the first): the tape still shows it.
  const barOf = useCallback((beat: number) => barAt(score, beat), [score]);
  const cueBar = barOf(cue);
  const loop = useMemo(() => {
    if (!loopBars) return null;
    const from = score.measures[cueBar].start;
    const last = score.measures[Math.min(score.measures.length - 1, cueBar + loopBars - 1)];
    return { from, to: last.start + last.beats };
  }, [loopBars, cueBar, score]);

  /** Show a beat position everywhere: cursor, tape, bar counter, highlighted note and chord. */
  const last = useRef('');
  const show = useCallback(
    (pos: number | null, time?: number) => {
      const t = time ?? (pos !== null && clock ? clock.toTime(pos) : null);
      tab.current?.moveCursor(pos);
      tape.current?.moveTo(t);
      if (pos === null) return;
      const bar = barOf(pos);
      const beat = Math.floor(pos - score.measures[bar].start);
      let ev = -1;
      for (let i = 0; i < events.length && events[i].t <= pos + 1e-6; i++) if (!events[i].rest && pos < events[i].t + events[i].dur) ev = i;
      // The words being sung now, in either mode: the synth's beat maps to the record's time too.
      const { line, word } = lyrics && t !== null ? lyricAt(lyrics, t) : { line: -1, word: -1 };
      const chord = chords && t !== null ? chordAt(chords, t) : -1;
      const key = `${bar}|${beat}|${ev}|${line}|${word}|${chord}|${live.current}`;
      if (key !== last.current) {
        last.current = key;
        // Highlights go straight to the DOM: re-rendering hundreds of notes per beat is wasted work.
        tab.current?.highlight(ev, chord, live.current);
        tape.current?.highlight(ev, line, word, chord, live.current);
        setNow({ bar, beat, ev, line, word });
      }
    },
    [clock, barOf, score, events, lyrics, chords],
  );

  /* recording */
  useFrames(useRec && rec.playing, () => {
    if (!clock) return;
    const t = rec.now();
    if (loop && t >= clock.toTime(loop.to)) {
      rec.seek(clock.toTime(loop.from) - 0.05);
      return;
    }
    show(t < clock.start - 0.2 ? null : clock.toBeat(t), t);
  });

  /* synth (the notation's own rhythm) */
  const stopSynth = useCallback(() => {
    player.current?.stop();
    setSynthPlaying(false);
  }, []);
  const playSynth = useCallback(
    (from: number) => {
      player.current?.stop();
      const p = new ScorePlayer(events, score.tuning, score.totalBeats, score.beatsPerBar, { bpm, click: prefs.click, loop }, () => {
        setSynthPlaying(false);
        setNow(null);
        show(null);
      });
      player.current = p;
      p.start(from);
      setSynthPlaying(true);
    },
    [events, score, bpm, prefs.click, loop, show],
  );
  useEffect(() => {
    const p = player.current;
    if (!p) return;
    p.opts.click = prefs.click;
    p.opts.loop = loop;
  }, [prefs.click, loop]);
  useEffect(() => {
    player.current?.setBpm(bpm);
  }, [bpm]);
  useEffect(() => () => player.current?.stop(), []);
  useFrames(!useRec && synthPlaying, () => show(player.current?.position() ?? null));
  useEffect(() => {
    stopSynth();
    rec.pause();
  }, [useRec]); // eslint-disable-line react-hooks/exhaustive-deps

  const start = useCallback(
    (beat: number) => {
      if (useRec && clock) {
        // A second of the song first, so you hear where you are.
        rec.seek(Math.max(0, clock.toTime(beat) - 1));
        rec.play();
      } else playSynth(beat);
    },
    [useRec, clock, rec, playSynth],
  );

  const toggle = useCallback(() => {
    if (playing) {
      if (useRec) rec.pause();
      else stopSynth();
      if (now) setCue(score.measures[now.bar].start);
    } else start(cue);
  }, [playing, useRec, rec, stopSynth, now, score, start, cue]);

  const seek = useCallback(
    (e: ScoreEvent) => {
      setCue(e.t);
      if (playing) {
        if (useRec && clock) rec.seek(clock.toTime(e.t) - 0.05);
        else playSynth(e.t);
        return;
      }
      show(e.t);
      audio();
      const t = audio().currentTime + 0.02;
      e.notes.filter((n) => !n.tied).forEach((n) => pluck((score.tuning[n.string] ?? 40) + n.fret, t, 0.45, 1.4));
    },
    [playing, useRec, clock, rec, playSynth, show, score.tuning],
  );

  // Clicking a chord name jumps to where it starts.
  const seekTime = useCallback(
    (t: number) => {
      if (!clock) return;
      const beat = Math.max(0, clock.toBeat(t));
      setCue(beat);
      if (playing) {
        if (useRec) rec.seek(t - 0.05);
        else playSynth(beat);
      }
    },
    [clock, playing, useRec, rec, playSynth],
  );

  // A fresh tab view (layout switch, chords arriving) has no highlights yet: always redraw them.
  useEffect(() => {
    last.current = '';
    if (!playing) show(cue);
  }, [cue, playing, layout, clock, chords]); // eslint-disable-line react-hooks/exhaustive-deps

  const toBar = useCallback(
    (d: number) => {
      const i = Math.max(0, Math.min(score.measures.length - 1, (now?.bar ?? cueBar) + d));
      const b = score.measures[i].start;
      setCue(b);
      if (playing) {
        if (useRec && clock) rec.seek(clock.toTime(b) - 0.05);
        else playSynth(b);
      }
    },
    [now, cueBar, score, playing, useRec, clock, rec, playSynth],
  );

  const mixing = useRec && rec.stems.active;
  useMixerKeys(rec.stems, mixing);
  useEffect(() => {
    const on = (e: KeyboardEvent) => {
      if ((e.target as Element | null)?.closest?.('input, select, textarea') || e.metaKey || e.ctrlKey) return;
      if (e.code === 'Space') {
        e.preventDefault();
        toggle();
      } else if (e.key === 'ArrowRight') toBar(1);
      else if (e.key === 'ArrowLeft') toBar(-1);
      else if (e.key === 'Escape') {
        stopSynth();
        rec.pause();
        setCue(0);
        setNow(null);
      }
    };
    addEventListener('keydown', on);
    return () => removeEventListener('keydown', on);
  }, [toggle, toBar, stopSynth, rec]);

  const views = learning?.views ?? [];
  const rails = useRails();
  const wide = rails !== 'none';
  const [setupOpen, toggleSetup] = useSetupRail(wide);
  const railRef = useRef<HTMLElement>(null);
  useWholeRail(railRef, `${wide}|${setupOpen}`);
  const [adjust, setAdjust] = useState(false);
  // One column: the "adjust" panel floats over the tab and ends above the player, scrolling inside.
  const panelRef = useRef<HTMLDivElement>(null);
  useWholeRail(panelRef, `${wide}|${adjust}`, dockTop);
  // Esc or a click outside closes it, and focus goes back to "adjust".
  const adjustRef = useRef<HTMLButtonElement>(null);
  useDismiss(!wide && adjust, () => setAdjust(false), panelRef, adjustRef);
  const bar = now?.bar ?? cueBar;
  const status =
    prefs.sound === 'synth'
      ? null
      : synced.status === 'finding'
        ? 'finding the recording…'
        : synced.status === 'syncing'
          ? 'placing every note on the recording (about a minute the first time)…'
          : synced.status === 'none'
            ? 'no recording found · synth plays the notation'
            : null;

  // Phrased as on the chords page: the key (sounding, from the chord sheet), the tempo, and the tuning only when it isn't standard.
  const sheetSong = sheet?.song;
  const key = sheetSong?.key ? transposeKey(sheetSong.key, sheetSong.capo) : null;
  const tuning = score.tuning.map((m) => pcName(m)).join(' ');
  const facts = [
    key && `key ${keyName(key)}${sheetSong?.keyFromSource ? '' : ' (est.)'}`,
    useRec && sync ? `${Math.round(sheet?.sync.tempo ?? 60 / sync.secondsPerBeat)} bpm` : `${bpm} bpm`,
    score.beatsPerBar !== 4 && `${score.beatsPerBar}/4`,
    tuning !== 'E A D G B E' && `tuning ${tuning}`,
    useRec && clock && `in the recording ${fmt(clock.start)}–${fmt(clock.end)}`,
  ].filter(Boolean);

  /* ---------- the timeline under the tab: the whole recording, or the notation for the synth ---------- */
  // Where the chord sheet's sections start in the recording (a tab has none of its own, mostly).
  const sheetSections = useMemo(() => (sheet ? sectionTimes(sheet.song.sections, sheet.sync.changes) : []), [sheet]);
  const sectionAtTime = (t: number) => {
    let label: string | null = null;
    for (const sct of sheetSections) if (sct.t <= t + 1e-3) label = sct.label;
    return label;
  };
  const sectionAtBar = (b: number) => {
    if (score.sections?.length) {
      let label: string | null = null;
      for (const sct of score.sections) if (sct.measure <= b) label = sct.label.toLowerCase();
      return label;
    }
    return clock && sheetSections.length ? sectionAtTime(clock.toTime(score.measures[b].start)) : null;
  };
  const chordAtTime = (t: number) => {
    const i = marks?.length ? chordAt(marks, t) : -1;
    return i >= 0 ? marks![i].name : null;
  };
  const dur = rec.duration;
  const timeline: Timeline =
    useRec && clock
      ? {
          duration: dur,
          at: () => (dur ? rec.now() / dur : 0),
          seek: (f) => {
            const t = f * dur;
            rec.seek(t);
            if (rec.playing) return;
            const inTab = t >= clock.start - 0.2;
            // Play starts from here, then (a second before it, as from a clicked note).
            if (inTab) setCue(Math.max(0, clock.toBeat(t)));
            show(inTab ? clock.toBeat(t) : null, t);
          },
          describe: (f) => {
            const t = f * dur;
            const inTab = t >= clock.start - 0.2 && t <= clock.end + 0.2;
            const b = inTab ? barOf(Math.max(0, clock.toBeat(t))) : -1;
            const section = sheetSections.length ? sectionAtTime(t) : b >= 0 ? sectionAtBar(b) : null;
            return [fmt(t), b >= 0 && `bar ${barName(score, b)}`, section, chordAtTime(t)].filter(Boolean).join(' · ');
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
          at: () => (player.current?.position() ?? cue) / score.totalBeats,
          seek: (f) => {
            const b = Math.max(0, Math.min(score.totalBeats - 0.001, f * score.totalBeats));
            setCue(b);
            if (playing) playSynth(b);
          },
          describe: (f) => {
            const b = barOf(f * score.totalBeats);
            return [`bar ${barName(score, b)}`, sectionAtBar(b), clock && chordAtTime(clock.toTime(f * score.totalBeats))].filter(Boolean).join(' · ');
          },
          marks: (score.sections ?? []).map((sct) => ({ at: (score.measures[sct.measure]?.start ?? 0) / score.totalBeats, label: sct.label.toLowerCase() })),
          loop: loop ? { from: loop.from / score.totalBeats, to: loop.to / score.totalBeats } : null,
        };

  const parts = useMemo(() => partNames(score.tracks?.map((t) => t.name) ?? []), [score.tracks]);
  const partNow = score.part !== undefined && score.tracks ? parts[score.tracks.findIndex((t) => t.index === score.part)] ?? '' : '';
  const partSelect = score.tracks && score.tracks.length > 1 && (
    <PartSelect
      names={parts}
      values={score.tracks.map((t) => t.index)}
      value={score.part ?? 0}
      onChange={(v) => (location.hash = hrefFor.songsterr(Number(score.id.split('-')[1]), v))}
    />
  );
  const setup = (
    <div className="setup">
      <Group label="view" aside={wide ? <RailToggle open={setupOpen} onToggle={toggleSetup} /> : undefined}>
        {partSelect && (
          <Row label="part" wide hint={<>Which instrument's part of the song to show: the lead guitar riff, the rhythm guitar, the bass… Now: {partNow}.</>}>
            {partSelect}
          </Row>
        )}
        <Row label="layout" hint={<><p><b>Tape</b> · notes slide past a fixed line at the moment they're really played, showing how long each rings.</p><p><b>Page</b> · rows of tab with rhythm, turned like pages.</p></>}>
          <Seg label="Layout" options={['tape', 'page'] as const} value={layout} onChange={setLayout} />
        </Row>
        <Row label="loop" hint={<>Repeats a few bars from where you are, so you can practise a hard bit. Click a note first to choose where the loop starts{loopBars ? <> (now bar {barName(score, cueBar)})</> : null}.</>}>
          <Seg label="Loop" options={[0, 1, 2, 4] as const} value={loopBars as 0} onChange={(n) => setLoopBars(n)} render={(n) => (n ? `${n}` : 'off')} />
        </Row>
        {chordsKnown && (
          <Row label="chords" hint="The song's chord names above the tab, where each chord really changes in the recording, as written on the chord sheet. Click one to jump there.">
            <Switch label="Chord names" on={prefs.chords} onChange={(v) => set('chords', v)} />
          </Row>
        )}
      </Group>
      <Group label="sound" aside={useRec && <MixLink stems={rec.stems} />}>
        <Row label="play" hint={<><p><b>Record</b> · the real song, with the tab following it.</p><p><b>Synth</b> · the tab played note by note in the notation's rhythm, to hear exactly what's written.</p></>}>
          <Seg label="Play" options={['recording', 'synth'] as const} value={useRec || synced.status !== 'none' ? prefs.sound : 'synth'} onChange={(k) => set('sound', k)} render={(k) => (k === 'recording' ? 'record' : 'synth')} />
        </Row>
        {recRows && <Mixer stems={rec.stems} waiting={!useRec} />}
        {!recRows && recPending && <MixPending />}
        {!recRows && !recPending && (
          <Row label="click" hint="A metronome tick on every beat.">
            <Switch label="Click" on={prefs.click} onChange={(v) => set('click', v)} />
          </Row>
        )}
      </Group>
      <div className="setup-links">
        <Hint text={<>This tab on {score.source?.name}{score.arranger && <>, transcribed by {score.arranger}</>}.</>} side="right">
          {/* Named for where it lives ("songsterr ↗", "flat.io ↗"): short enough to keep the links on one line. */}
          <a className="link" href={score.source?.url} target="_blank" rel="noreferrer">
            {score.source?.name.toLowerCase() ?? 'tab source'} ↗
          </a>
        </Hint>
        {synced.track && isPageUrl(synced.track.source.url) && (
          <Hint text={<>The recording that plays: {synced.track.source.title}{synced.track.source.uploader && <> · {synced.track.source.uploader}</>}</>} side="right">
            <a className="link" href={synced.track.source.url} target="_blank" rel="noreferrer">
              recording ↗
            </a>
          </Hint>
        )}
      </div>
    </div>
  );

  return (
    <div className={`screen song score layout-${layout} ${screenClass(rails, setupOpen, false)} ${playing ? 'is-playing' : ''}`}>
      {wide && (setupOpen ? <aside className="rail rail-left" ref={railRef}>{setup}</aside> : <aside className="rail rail-left folded"><RailToggle open={false} onToggle={toggleSetup} /></aside>)}
      <div className="center">
      <div className="screen-top">
        <SongHeader title={title} artist={artist} views={views} current={href} />
        {!wide && (
          <div className="config" role="toolbar" aria-label="Tab settings">
            <span className="summary">
              {partNow && <><b>{partNow}</b> · </>}
              {layout} · loop <b>{loopBars ? `${loopBars} bar${loopBars > 1 ? 's' : ''}` : 'off'}</b>
            </span>
            <button ref={adjustRef} className={`text-btn adjust ${adjust ? 'on' : ''}`} onClick={() => setAdjust(!adjust)} aria-expanded={adjust}>
              {adjust ? 'done' : 'adjust'}
            </button>
          </div>
        )}
        {!wide && adjust && (
          <div className="setup-panel" ref={panelRef}>
            {setup}
          </div>
        )}
        <p className="facts">
          {facts.join(' · ')}
          {status && <span className={synced.status === 'none' ? '' : 'pulse'}> · {status}</span>}
          {!useRec && !status && <span> · synth plays the notation’s rhythm</span>}
        </p>
      </div>

      {layout === 'page' && (lyrics || chordsKnown) && <Words lines={lyrics ?? []} line={now?.line ?? -1} word={now?.word ?? -1} />}
      {layout === 'tape' && eventTimes && barStarts && sync ? (
        <Tape
          ref={tape}
          lyrics={lyrics}
          score={score}
          events={events}
          times={eventTimes}
          bars={barStarts}
          contour={score.melody === 'instrument' ? null : sync.contour}
          onSeek={seek}
          loop={loop && clock ? { from: clock.toTime(loop.from), to: clock.toTime(loop.to) } : null}
          chords={chords}
          chordLane={chordLane}
          wordsLane={chordsKnown}
          onChord={seekTime}
        />
      ) : (
        <ScoreTab ref={tab} score={score} loop={loop} onSeek={seek} chords={chords && clock ? { marks: chords, beatOf: clock.toBeat } : null} chordLane={chordLane} onChord={seekTime} />
      )}

      <Player
        playing={playing}
        onToggle={toggle}
        right={
          useRec ? (
            <>
              <MixTag stems={rec.stems} />
              <Rate rate={rec.rate} onRate={rec.setRate} />
            </>
          ) : (
            <Tempo bpm={bpm} onBpm={(b) => set('bpm', Math.max(30, Math.min(220, b)))} />
          )
        }
        timeline={timeline}
        section={sectionAtBar(bar)}
        keys={`Space plays or pauses. ← → move a bar. Esc goes back to the start. Click or drag the line above to move through the song.${mixing ? MIX_KEYS : ''}`}
      >
        <span className="now">
          <b className="bar-no">
            bar {barName(score, bar)}
            <small> / {barTotal(score)}</small>
          </b>
          <span className="beats" aria-hidden="true">
            {Array.from({ length: score.beatsPerBar }, (_, i) => (
              <i key={i} className={playing && now?.beat === i ? 'on' : ''} />
            ))}
          </span>
        </span>
      </Player>
      </div>
    </div>
  );
}

/* ------------------------------------------------------------------ */

interface TapeHandle {
  moveTo: (time: number | null) => void;
  highlight: (ev: number, line: number, word: number, chord: number, live: boolean) => void;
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

/** Where the sounding chord's name stops on the tape once the tab carries it off to the left (px into the view, past its fade). */
const PIN = 37;

/**
 * The part picker: the open list shows every part's full name. Closed, the name is cut at its
 * end (CSS ellipsis) in a control no wider than ~200px; where that cut would make two parts read
 * the same, the words they share are shortened instead ("ac. gtr (left)"). The closed text is a
 * face laid over the select (whose own text is hidden), so the list can keep the full names.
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
  const closed = useMemo(() => closedNames(names, fit), [names, fit]);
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

const PX_PER_SEC = 118;
const T_ROW = 28;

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
      lyrics: LyricLine[] | null;
      loop: { from: number; to: number } | null;
      onSeek: (e: ScoreEvent) => void;
      chords: ChordMark[] | null;
      chordLane: boolean;
      /** Words are on their way (from the chord sheet): keep their lane, so nothing moves when they land. */
      wordsLane: boolean;
      onChord: (t: number) => void;
    }
  >(function Tape({ score, events, times, bars, contour, lyrics, loop, onSeek, chords, chordLane, wordsLane, onChord }, ref) {
    const strip = useRef<HTMLDivElement>(null);
    const box = useRef<HTMLDivElement>(null);
    const [width, setWidth] = useState(900);
    useEffect(() => {
      const el = box.current;
      if (!el) return;
      const ro = new ResizeObserver(([e]) => setWidth(Math.round(e.contentRect.width)));
      ro.observe(el);
      return () => ro.disconnect();
    }, []);
    const head = Math.round(Math.min(180, width * 0.18));
    const strings = score.tuning.length;
    const t0 = Math.max(0, (times[0] ?? 0) - 4);
    const t1 = (bars[bars.length - 1] ?? times[times.length - 1] ?? 0) + 8;
    const x = (t: number) => (t - t0) * PX_PER_SEC;
    const total = x(t1);

    // Pitch lane: the sung line between the lowest and highest tab notes.
    // Scale to where most notes sit (10th-90th percentile), so the shape of the phrase shows.
    const pitches = events.flatMap((e) => e.notes.map((n) => score.tuning[n.string] + n.fret)).sort((a, b) => a - b);
    const lo = (pitches[Math.floor(pitches.length * 0.1)] ?? 50) - 2;
    const hi = Math.max(lo + 12, (pitches[Math.floor(pitches.length * 0.9)] ?? 70) + 2);
    const LANE = contour ? 110 : 24;
    // Chord names ride along the top in a band of their own, clear of the voice's line below.
    const CH = chordLane ? CHORD_LANE + (contour ? VOICE_GAP : 0) : 0;
    const py = (m: number) => {
      // Fold octaves into the tab's range: the voice may sit an octave away.
      let v = m;
      while (v < lo) v += 12;
      while (v > hi) v -= 12;
      return CH + 6 + (1 - (v - lo) / (hi - lo)) * (LANE - 12);
    };
    const path = useMemo(() => {
      let d = '';
      let pen = false;
      let prev: number | null = null;
      contour?.midi.forEach((m, k) => {
        const t = k * contour.dt;
        if (t < t0 || t > t1 || m === null) {
          pen = false;
          prev = null;
          return;
        }
        const yy = py(m);
        // Don't draw a line across an octave fold.
        if (prev !== null && Math.abs(yy - prev) > LANE * 0.45) pen = false;
        d += `${pen ? 'L' : 'M'}${x(t).toFixed(1)} ${yy.toFixed(1)}`;
        pen = true;
        prev = yy;
      });
      return d;
    }, [contour, t0, t1, CH]); // eslint-disable-line react-hooks/exhaustive-deps

    const placedChords = useMemo(() => {
      if (!chords) return [];
      const here = marksInRange(chords, t0, t1);
      const xs = spread(here.map((p) => ({ x: x(p.at) - 3, w: chordWidth(chords[p.i].name) })));
      return here.map((p, k) => ({ i: p.i, x: xs[k] }));
    }, [chords, t0, t1]); // eslint-disable-line react-hooks/exhaustive-deps
    const chordX = useMemo(() => new Map(placedChords.map((p) => [p.i, p.x])), [placedChords]);

    // The sounding chord's name stays in sight: once the tab carries it past the lane's left edge
    // it stops there (like a sticky heading) until the next chord's name pushes it out.
    const shiftAt = useRef(0);
    const sounding = useRef(-1);
    const stuck = useRef<HTMLElement | null>(null);
    const pin = () => {
      const root = strip.current;
      const i = sounding.current;
      const el = root && i >= 0 ? root.querySelector<HTMLElement>(`.ch[data-chord="${i}"]`) : null;
      if (stuck.current && stuck.current !== el) {
        stuck.current.style.transform = '';
        stuck.current.classList.remove('pinned');
      }
      stuck.current = el;
      const x0 = chordX.get(i);
      if (!el || x0 === undefined || !chords) return;
      const left = x0 + shiftAt.current;
      let off = Math.max(0, PIN - left);
      const nx = chordX.get(i + 1);
      if (off && nx !== undefined) off = Math.max(0, Math.min(off, nx + shiftAt.current - 8 - chordWidth(chords[i].name) - left));
      el.style.transform = off ? `translateX(${off}px)` : '';
      el.classList.toggle('pinned', off > 0);
    };

    const sy = (s: number) => CH + LANE + 26 + (strings - 1 - s) * T_ROW;
    const WORDS_Y = sy(0) + 40;
    const H = lyrics || wordsLane ? WORDS_Y + 22 : sy(0) + 26;
    // Words under the strings, at the moment they're sung; nudged apart so they never overlap.
    const placedWords = useMemo(() => {
      if (!lyrics) return [];
      const out: { x: number; text: string; line: number; word: number; first: boolean }[] = [];
      let right = -Infinity;
      lyrics.forEach((l, li) =>
        l.words.forEach((w, wi) => {
          if (w.t < t0 || w.t > t1) return;
          const wx = Math.max(x(w.t), right + (wi === 0 ? 18 : 7));
          out.push({ x: wx, text: w.text, line: li, word: wi, first: wi === 0 });
          right = wx + w.text.length * 8.2;
        }),
      );
      return out;
    }, [lyrics, t0, t1]); // eslint-disable-line react-hooks/exhaustive-deps
    const labels = score.tuning.map((m, i) => (i === strings - 1 ? pcName(m).toLowerCase() : pcName(m)));

    // The playhead moves when the tape is resized: keep the same moment under it.
    const at = useRef<number | null>(null);
    useLayoutEffect(() => {
      shiftAt.current = head - x(at.current ?? times[0] ?? 0);
      if (strip.current) strip.current.style.transform = `translateX(${shiftAt.current}px)`;
      pin();
    }, [head, chordX]); // eslint-disable-line react-hooks/exhaustive-deps

    useImperativeHandle(
      ref,
      () => ({
        moveTo(time) {
          at.current = time;
          if (!strip.current) return;
          const tt = time ?? times[0] ?? 0;
          shiftAt.current = head - x(tt);
          strip.current.style.transform = `translateX(${shiftAt.current}px)`;
          pin();
        },
        highlight(ev, line, word, chord, live) {
          const root = strip.current;
          if (!root) return;
          markChord(root, chord, live);
          sounding.current = chord;
          pin();
          root.querySelectorAll('.tn.on').forEach((n) => n.classList.remove('on'));
          if (ev >= 0) root.querySelector(`.tn[data-ev="${ev}"]`)?.classList.add('on');
          root.querySelectorAll('.word.line, .word.sung').forEach((n) => n.classList.remove('line', 'sung'));
          if (line >= 0)
            root.querySelectorAll<SVGTextElement>(`.word[data-line="${line}"]`).forEach((n) => n.classList.add(Number(n.dataset.word) <= word ? 'sung' : 'line'));
        },
      }),
      [head, times, t0, chordX], // eslint-disable-line react-hooks/exhaustive-deps
    );

    return (
      <div className="tape" ref={box} style={{ height: H }}>
        {/* Only the transform moves the tape: anything that scrolls this box (focus, find) is undone. */}
        <div className="tape-view" onScroll={(e) => (e.currentTarget.scrollLeft = e.currentTarget.scrollTop = 0)}>
        <div className="tape-strip" ref={strip} style={{ width: total }}>
          <svg width={total} height={H} viewBox={`0 0 ${total} ${H}`}>
            {loop && <rect x={x(loop.from)} y={0} width={x(loop.to) - x(loop.from)} height={H} className="loop-bg" />}
            <path d={path} className="contour" />
            {Array.from({ length: strings }, (_, s) => (
              <line key={s} x1={0} x2={total} y1={sy(s)} y2={sy(s)} className="t-line" />
            ))}
            {bars.map((t, b) => {
              const section = score.sections?.find((s) => s.measure === b);
              return (
                <g key={b}>
                  <line x1={x(t)} x2={x(t)} y1={sy(strings - 1)} y2={sy(0)} className="t-bar" />
                  <text x={x(t) + 4} y={sy(strings - 1) - 8} className="t-num">
                    {barName(score, b)}
                  </text>
                  {section && (
                    <text x={x(t) + 4} y={sy(strings - 1) - 22} className="t-section">
                      {section.label.toLowerCase()}
                    </text>
                  )}
                </g>
              );
            })}
            {events.map((e, i) => {
              if (e.rest) return null;
              const t = times[i];
              const nextT = times.slice(i + 1).find((_, k) => !events[i + 1 + k].rest) ?? t + 1;
              const ring = Math.max(0.12, Math.min(nextT, t + e.dur * 1.6) - t);
              return (
                <g key={i} className="tn" data-ev={i} onClick={() => onSeek(e)}>
                  {e.notes.map((n) => {
                    const label = String(n.fret);
                    const w = label.length * 7.6 + 8;
                    const m = score.tuning[n.string] + n.fret;
                    return (
                      <g key={n.string} className={n.tied ? 'tied' : ''}>
                        <rect x={x(t)} y={sy(n.string) - 2} width={x(t + ring) - x(t)} height={4} rx={2} className="ring" />
                        <rect x={x(t) - w / 2} y={sy(n.string) - 9} width={w} height={18} rx={5} className="head" />
                        <text x={x(t)} y={sy(n.string) + 4.5} textAnchor="middle" className="fret">
                          {n.tied ? '·' : label}
                        </text>
                        {!n.tied && contour && <circle cx={x(t)} cy={py(m)} r={3} className="dot" />}
                      </g>
                    );
                  })}
                </g>
              );
            })}
            {placedWords.map((w, i) => (
              <text
                key={i}
                x={w.x}
                y={WORDS_Y}
                data-line={w.line}
                data-word={w.word}
                className={`word ${w.first ? 'first' : ''}`}
              >
                {w.text}
              </text>
            ))}
          </svg>
          {chords && <ChordNames placed={placedChords} marks={chords} onChord={onChord} />}
        </div>
        </div>
        <div className="tape-labels">
          {chordLane && (
            <span className="lane" style={{ top: 5 }}>
              chords
            </span>
          )}
          {labels.map((l, s) => (
            <span key={s} style={{ top: sy(s) - 8 }}>
              {l}
            </span>
          ))}
          {contour && (
            <span className="lane" style={{ top: CH + 4 }}>
              voice
            </span>
          )}
          {(lyrics || wordsLane) && (
            <span className="lane" style={{ top: WORDS_Y - 12 }}>
              words
            </span>
          )}
        </div>
        <div className="playhead" style={{ left: head + 36 }} />
      </div>
    );
  }),
);

/* ------------------------------------------------------------------ */

interface TabHandle {
  moveCursor: (beat: number | null) => void;
  highlight: (ev: number, chord: number, live: boolean) => void;
}

const LEFT = 26;
const TOP = 20;
const ROW = 14;
const STEM = 20;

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
    }
  >(function ScoreTab({ score, loop, onSeek, chords, chordLane, onChord }, ref) {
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

    const rows = useMemo(() => layoutScore(score, width, LEFT), [score, width]);
    const events = useMemo(() => score.measures.flatMap((m) => m.events), [score]);
    const indexOf = useMemo(() => new Map(events.map((e, i) => [e, i])), [events]);
    const strings = score.tuning.length;
    const top = TOP + (chordLane ? CHORD_LANE : 0);
    const y = (s: number) => top + 8 + (strings - 1 - s) * ROW;
    const staffBottom = y(0);
    const height = staffBottom + 14 + STEM + 10;
    const labels = score.tuning.map((m, i) => (i === strings - 1 ? pcName(m).toLowerCase() : pcName(m)));

    // Each chord name in the row where it falls (the one already sounding at the top is carried in).
    const rowChords = useMemo(() => {
      if (!chords) return null;
      const all = marksInRange(chords.marks, 0, score.totalBeats, (m) => chords.beatOf(m.t));
      return rows.map((row) => {
        const here = all.filter((p) => p.at >= row.from && p.at < row.to);
        const xs = spread(here.map((p) => ({ x: (xOfBeat(row, p.at) ?? LEFT) - 3, w: chordWidth(chords.marks[p.i].name) })));
        return here.map((p, k) => ({ i: p.i, x: xs[k] }));
      });
    }, [chords, rows, score.totalBeats]);

    // Cursor on the row holding `beat`; a new row turns the page. Re-placed when the rows reflow.
    const beatAt = useRef<number | null>(null);
    const placeCursor = (beat: number | null) => {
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
      if (rowHit >= 0 && rowHit !== lastRow.current) {
        lastRow.current = rowHit;
        // Page turn inside the tab window: the playing row sits near the top, the next one under it.
        const row = cursors.current[rowHit]?.parentElement;
        const box = wrap.current;
        if (row && box) box.scrollTo({ top: Math.max(0, row.offsetTop - 12), behavior: scrollBehavior() });
      }
    };
    useLayoutEffect(() => {
      lastRow.current = -1;
      placeCursor(beatAt.current);
    }, [rows]); // eslint-disable-line react-hooks/exhaustive-deps

    useImperativeHandle(
      ref,
      () => ({
        highlight(ev, chord, live) {
          const root = wrap.current;
          if (!root) return;
          markChord(root, chord, live);
          root.querySelectorAll('.ev.on').forEach((n) => n.classList.remove('on'));
          if (ev >= 0) root.querySelectorAll(`.ev[data-ev="${ev}"]`).forEach((n) => n.classList.add('on'));
        },
        moveCursor(beat) {
          beatAt.current = beat;
          placeCursor(beat);
        },
      }),
      [rows],
    );

    return (
      <div className="score-tab" ref={wrap}>
        {rows.map((row, ri) => (
          <div key={ri} className="score-row">
            {chords && rowChords && <ChordNames placed={rowChords[ri]} marks={chords.marks} onChord={onChord} />}
            <RowSvg row={row} width={width} height={height} top={top} y={y} labels={labels} strings={strings} staffBottom={staffBottom} indexOf={indexOf} loop={loop} onSeek={onSeek} />
            <div className="cursor" ref={(el) => (cursors.current[ri] = el)} style={{ top: top - 2, height: staffBottom - top + 12 }} />
          </div>
        ))}
      </div>
    );
  }),
);

function RowSvg({
  row,
  width,
  height,
  top,
  y,
  labels,
  strings,
  staffBottom,
  indexOf,
  loop,
  onSeek,
}: {
  row: TabRow;
  width: number;
  height: number;
  top: number;
  y: (s: number) => number;
  labels: string[];
  strings: number;
  staffBottom: number;
  indexOf: Map<ScoreEvent, number>;
  loop: { from: number; to: number } | null;
  onSeek: (e: ScoreEvent) => void;
}) {
  const end = row.measures[row.measures.length - 1];
  const right = end.x + end.w;
  const stemTop = staffBottom + 12;
  const placed = row.measures.flatMap((m) => m.events);

  const click = (ev: React.MouseEvent<SVGSVGElement>) => {
    const r = ev.currentTarget.getBoundingClientRect();
    const x = ((ev.clientX - r.left) * width) / r.width;
    const hit = placed.filter((p) => !p.e.rest).reduce<(typeof placed)[number] | null>((b, p) => (!b || Math.abs(p.x - x) < Math.abs(b.x - x) ? p : b), null);
    if (hit) onSeek(hit.e);
  };

  return (
    <svg width={width} height={height} viewBox={`0 0 ${width} ${height}`} onClick={click} role="img" aria-label={`Tab, bars ${row.measures[0].m.number} to ${end.m.number}`}>
      {loop &&
        row.measures
          .filter((p) => p.m.start >= loop.from && p.m.start < loop.to)
          .map((p) => <rect key={'l' + p.m.index} x={p.x} y={top - 4} width={p.w} height={staffBottom - top + 16} className="loop-bg" />)}
      {labels.map((l, s) => (
        <text key={'n' + s} x={8} y={y(s) + 3.5} className="t-label">
          {l}
        </text>
      ))}
      {labels.map((_, s) => (
        <line key={'s' + s} x1={LEFT} x2={right} y1={y(s)} y2={y(s)} className="t-line" />
      ))}
      {row.measures.map((p) => (
        <g key={'m' + p.m.index}>
          <line x1={p.x} x2={p.x} y1={y(strings - 1)} y2={staffBottom} className="t-bar" />
          <text x={p.x + 3} y={top - 6} className="t-num">
            {p.m.number}
          </text>
        </g>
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

      {placed.map((p, i) => {
        return (
          <g key={'e' + i} className="ev" data-ev={indexOf.get(p.e)}>
            {p.e.notes.map((n) => {
              const label = n.tied ? `(${n.fret})` : String(n.fret);
              const w = label.length * 7.2 + 3;
              return (
                <g key={n.string} className={n.tied ? 'tied' : ''}>
                  <rect x={p.x - w / 2} y={y(n.string) - 6.5} width={w} height={13} className="t-mask" />
                  <text x={p.x} y={y(n.string) + 4} textAnchor="middle" className="t-fret">
                    {label}
                  </text>
                </g>
              );
            })}
            <Rhythm e={p.e} x={p.x} next={placed[i + 1]} top={stemTop} />
          </g>
        );
      })}
    </svg>
  );
}

/** Rhythm under the tab: stems, beams, flags, dots and simple rests. */
function Rhythm({ e, x, next, top }: { e: ScoreEvent; x: number; next?: { e: ScoreEvent; x: number }; top: number }) {
  const bottom = top + STEM;
  const flags = e.type === 'eighth' ? 1 : e.type === '16th' ? 2 : e.type === '32nd' ? 3 : 0;
  if (e.rest) {
    if (e.type === 'whole' || e.type === 'half')
      return <rect x={x - 5} y={top + (e.type === 'whole' ? 6 : 9)} width={10} height={4} className="r-fill" />;
    if (flags) return <path d={`M${x - 3} ${top + 7} q3 3 6 -1 l-4 11`} className="r-line" />;
    return <path d={`M${x - 2} ${top + 2} l4 5 l-4 4 l4 5 q-5 -2 -3 3`} className="r-line" />;
  }
  const beamOn = flags && (e.beam === 'begin' || e.beam === 'continue') && next;
  return (
    <g className="rhythm">
      {e.type !== 'whole' && <line x1={x} x2={x} y1={e.type === 'half' ? top + STEM / 2 : top} y2={bottom} />}
      {beamOn &&
        Array.from({ length: flags }, (_, k) => (
          <line key={k} x1={x} x2={next!.x} y1={bottom - k * 4} y2={bottom - k * 4} className="beam" />
        ))}
      {flags > 0 &&
        !beamOn &&
        e.beam !== 'end' &&
        Array.from({ length: flags }, (_, k) => <path key={k} d={`M${x} ${bottom - k * 4} q5 -2 6 -8`} className="flag" />)}
      {Array.from({ length: e.dots }, (_, k) => (
        <circle key={k} cx={x + 4 + k * 3.5} cy={bottom - 1} r={1.3} className="dot" />
      ))}
    </g>
  );
}

/** Page layout: the line being sung, karaoke-style, and the next one. */
function Words({ lines, line, word }: { lines: LyricLine[]; line: number; word: number }) {
  // Before the first line (or in a gap), show what's coming.
  const nowIdx = line >= 0 ? line : -1;
  const cur = nowIdx >= 0 ? lines[nowIdx] : null;
  const next = lines[nowIdx + 1];
  return (
    <div className="words" aria-live="polite">
      <p className="words-now">
        {cur ? (
          cur.words.map((w, i) => (
            <span key={i} className={i <= word ? 'sung' : ''}>
              {w.text}{' '}
            </span>
          ))
        ) : (
          <span className="muted-line">…</span>
        )}
      </p>
      {next && <p className="words-next">{next.words.map((w) => w.text).join(' ')}</p>}
    </div>
  );
}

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
