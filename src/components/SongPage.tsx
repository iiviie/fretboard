import { memo, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { learningBySong, learningFor, type View } from '../data/library';
import { demoById } from '../data/demos';
import { fetchTab } from '../lib/api';
import { audio, strum } from '../lib/audio';
import { capoSuggestions, keyName, prefersFlats, simplifyChord, transposeChord, transposeKey } from '../lib/music';
import { PlayAlong } from '../lib/practice';
import { hrefFor } from '../lib/routes';
import { chordSequence, type ChordAt, type Line, type Section } from '../lib/sheet';
import { COMMON_PATTERNS, songFromUG, type Song, type StrumPattern, type Stroke } from '../lib/song';
import { load, pushRecent, save, saveSongPrefs, songPrefs } from '../lib/storage';
import { audioUrl, chordSyncRequest, downbeatPhase, indexAt, pulseAt, strumSlot, type ChordSync } from '../lib/track';
import { shapeNotes, voicingsFor, type Shape } from '../lib/voicings';
import ChordDiagram from './ChordDiagram';
import { Group, Hint, Row, Seg, Stepper, Switch } from './Controls';
import { useFrames, useRecording, useSyncedTrack } from './recording';
import { score, viewLabel } from './SearchPage';
import Sheet from './Sheet';
import SongHeader from './SongHeader';

type Source = { kind: 'demo'; id: string } | { kind: 'ug'; url: string };

interface Prefs {
  transpose: number;
  capo: number | null;
  font: number;
  simplify: boolean;
  lefty: boolean;
  bpm: number | null;
  beatsPerChord: number | null;
  pattern: number;
  strum: boolean;
  drums: boolean;
  click: boolean;
  loop: boolean;
  /** What plays: the real recording (when found) or the built-in synth band. */
  sound: 'recording' | 'synth';
}

const DEFAULT_PREFS: Prefs = {
  transpose: 0,
  capo: null,
  font: 1,
  simplify: false,
  lefty: false,
  bpm: null,
  beatsPerChord: null,
  pattern: 0,
  strum: true,
  drums: false,
  click: true,
  loop: false,
  sound: 'recording',
};

/** A/B: the whole sheet moving in a window ("flow"), or only the lines around the current one ("focus"). */
export type Layout = 'flow' | 'focus';

/** Loads a song. While the next one loads, the current one stays on screen (no flash). */
function useSong(source: Source) {
  const [song, setSong] = useState<Song | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  useEffect(() => {
    setError(null);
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
      .then((raw) => setSong(songFromUG(raw)))
      .catch((e) => !ctl.signal.aborted && setError(e.message))
      .finally(() => !ctl.signal.aborted && setLoading(false));
    return () => ctl.abort();
  }, [source.kind === 'demo' ? source.id : source.url]); // eslint-disable-line react-hooks/exhaustive-deps
  return { song, error, loading };
}

/** The shape of a song page before it has loaded, so nothing jumps when it arrives. */
export function ScreenSkeleton({ rails }: { rails: boolean }) {
  const wide = useWide();
  return (
    <div className={`screen song ${wide && rails ? 'wide' : ''}`} aria-busy="true">
      {wide && rails && <aside className="rail rail-left" />}
      <div className="center">
        <div className="sk sk-title" />
        <div className="sk sk-sub" />
        <div className="sk sk-line" />
        <div className="sk sk-line short" />
        <div className="sk sk-line" />
      </div>
      {wide && rails && <aside className="rail rail-right" />}
    </div>
  );
}

export function LoadingBar({ on }: { on: boolean }) {
  return <div className={`loading-bar ${on ? 'on' : ''}`} aria-hidden="true" />;
}

export default function SongPage({ source }: { source: Source }) {
  const { song, error, loading } = useSong(source);
  const href = source.kind === 'demo' ? hrefFor.demo(source.id) : hrefFor.ug(source.url);
  if (error)
    return (
      <div className="page">
        <p className="note">couldn’t open this song: {error}</p>
        <a className="link" href="#/">
          ← home
        </a>
      </div>
    );
  if (!song) return <ScreenSkeleton rails />;
  return (
    <>
      <LoadingBar on={loading} />
      <SongView key={song.id} song={song} href={song.source.kind === 'ug' ? hrefFor.ug(song.source.url) : href} />
    </>
  );
}

/** chords / tab / bass… : the hand-picked links for songs being learned, else the best UG version of each kind. */
function viewsFor(song: Song, href: string): View[] {
  const learning = learningFor(href) ?? learningBySong(song.artist, song.title);
  // Another version of a song being learned: keep its links, but point this view here.
  if (learning) return learning.views.map((v) => (v.label === viewLabel(song.type) ? { ...v, href } : v));
  if (song.source.kind !== 'ug') return [];
  const best = new Map<string, { url: string; s: number }>();
  for (const v of song.source.versions) {
    const label = viewLabel(v.type);
    const s = v.url === song.source.url ? Infinity : score(v);
    if (!best.has(label) || s > best.get(label)!.s) best.set(label, { url: v.url, s });
  }
  return ['chords', 'tab', 'bass', 'ukulele']
    .filter((l) => best.has(l))
    .map((label) => ({ label, href: hrefFor.ug(best.get(label)!.url), from: 'ultimate guitar' }));
}

const noop = () => {};
const ARROW: Record<Stroke, string> = { D: '↓', U: '↑', d: '↓', u: '↑', '-': '·' };
const RATES = [1, 0.75, 0.5];

/** Wide enough for the setup rail on the left and the chord rail on the right. */
export function useWide(min = 1180) {
  const [wide, setWide] = useState(() => matchMedia(`(min-width: ${min}px)`).matches);
  useEffect(() => {
    const mq = matchMedia(`(min-width: ${min}px)`);
    const on = () => setWide(mq.matches);
    mq.addEventListener('change', on);
    return () => mq.removeEventListener('change', on);
  }, [min]);
  return wide;
}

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

function SongView({ song, href }: { song: Song; href: string }) {
  const [prefs, setPrefs] = useState<Prefs>(() => songPrefs(song.id, DEFAULT_PREFS));
  const set = useCallback(<K extends keyof Prefs>(k: K, v: Prefs[K]) => setPrefs((p) => ({ ...p, [k]: v })), []);
  useEffect(() => saveSongPrefs(song.id, prefs), [song.id, prefs]);
  const [layout, setLayout] = useLayout();

  const capo = prefs.capo ?? song.capo;
  const shift = prefs.transpose + (song.capo - capo);
  const bpm = prefs.bpm ?? song.bpm;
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
  const shown = useMemo(() => [...new Set(sequence.map((c) => display(c.chord)))], [sequence, display]);
  const tabCount = useMemo(() => song.sections.reduce((n, s) => n + s.lines.filter((l) => l.kind === 'tab').length, 0), [song]);
  // A tab page is about the tab: chords mentioned in it are only labels.
  const isTabSong = tabCount > 0 && (sequence.length === 0 || viewLabel(song.type) === 'tab');

  /* A capo tip, only when it makes the song clearly easier. */
  const tip = useMemo(() => {
    if (!sequence.length || isTabSong) return null;
    const opts = capoSuggestions(sequence.map((c) => transposeChord(c.chord, prefs.transpose + song.capo, false)));
    const now = opts.find((o) => o.capo === capo);
    const best = opts[0];
    if (!now || best.capo === capo || best.easy - now.easy < 0.25) return null;
    return best;
  }, [sequence, prefs.transpose, song.capo, capo, isTabSong]);

  const patterns: StrumPattern[] = useMemo(() => {
    const common = song.beatsPerBar === 3 ? COMMON_PATTERNS.filter((p) => p.strokes.length === 6) : COMMON_PATTERNS.filter((p) => p.strokes.length % 4 === 0);
    return [...song.strumming, ...common];
  }, [song]);
  const patternIdx = Math.min(prefs.pattern, patterns.length - 1);
  const pattern = patterns[patternIdx];
  const beatsPerChord = prefs.beatsPerChord ?? song.beatsPerBar;

  const views = useMemo(() => viewsFor(song, href), [song, href]);
  // Songs on the learning list keep the name they have there, on every view.
  const title = (learningFor(href) ?? learningBySong(song.artist, song.title))?.title ?? song.title;
  useEffect(
    () => pushRecent({ href, title, artist: song.artist, type: viewLabel(song.type), key: song.key ? keyName(song.key) : undefined }),
    [href, song, title],
  );

  /* ---------- the real recording, lined up with the chords ---------- */
  const chordReq = useMemo(() => (isTabSong || !sequence.length ? null : chordSyncRequest(song)), [isTabSong, sequence, song]);
  const synced = useSyncedTrack<ChordSync>(song.artist, song.title, chordReq);
  const useRec = prefs.sound === 'recording' && synced.status === 'ready' && !!synced.sync;
  const rec = useRecording(useRec && synced.track ? audioUrl(synced.track.id) : null);
  const sync = synced.sync;
  const phase = useMemo(() => (sync ? downbeatPhase(sync.beats, sync.changes, song.beatsPerBar) : 0), [sync, song.beatsPerBar]);

  /* ---------- what is playing now (from the recording or the synth) ---------- */
  const [synthPlaying, setSynthPlaying] = useState(false);
  const [playIdx, setPlayIdx] = useState<number | null>(null);
  const [startIdx, setStartIdx] = useState(0);
  const [slot, setSlot] = useState<number | null>(null);
  const [beat, setBeat] = useState<number | null>(null);
  const [counting, setCounting] = useState(false);
  const engine = useRef<PlayAlong | null>(null);
  const seqNotes = useRef<{ notes: number[] }[]>([]);
  const progress = useRef<HTMLDivElement>(null);
  const playing = useRec ? rec.playing : synthPlaying;

  seqNotes.current = useMemo(
    () =>
      sequence.map((c) => {
        const s = shapeFor(display(c.chord));
        return { notes: s ? shapeNotes(s, song.tuning).map((m) => m + capo) : [] };
      }),
    [sequence, shapeFor, display, song.tuning, capo],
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
    countIn: true,
    loop: prefs.loop,
  };
  if (engine.current) Object.assign(engine.current.opts, opts);

  const stopSynth = useCallback(() => {
    engine.current?.stop();
    setSynthPlaying(false);
    setSlot(null);
    setBeat(null);
    setCounting(false);
  }, []);

  const startSynth = useCallback(
    (from: number) => {
      audio();
      engine.current?.stop();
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
        },
      });
      engine.current = e;
      e.start(from);
      setSynthPlaying(true);
    },
    // opts is rebuilt every render; the engine reads live opts via Object.assign above.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [stopSynth, song],
  );
  useEffect(() => () => engine.current?.stop(), []);
  // Switching sound source stops whatever was playing.
  useEffect(() => {
    stopSynth();
    rec.pause();
  }, [useRec]); // eslint-disable-line react-hooks/exhaustive-deps

  // Follow the recording: chord, beat and strum slot, re-rendering only when one changes.
  const last = useRef('');
  const followRecording = useCallback(() => {
    if (!sync) return;
    const t = rec.now();
    const idx = indexAt(sync.changes, t);
    const p = pulseAt(sync.beats, phase, song.beatsPerBar, t);
    const sl = pattern ? strumSlot(p, pattern.division, pattern.strokes.length) : -1;
    const key = `${idx}|${p.beat}|${sl}`;
    if (key !== last.current) {
      last.current = key;
      setPlayIdx(idx >= 0 ? idx : null);
      setBeat(p.beat >= 0 ? p.beat : null);
      setSlot(sl >= 0 ? sl : null);
    }
    if (progress.current && rec.duration) progress.current.style.transform = `scaleX(${t / rec.duration})`;
  }, [sync, rec, phase, song.beatsPerBar, pattern]);
  useFrames(useRec && rec.playing, followRecording);

  const [playingTab, setPlayingTab] = useState<number | null>(null);
  // Stable callbacks so the (memoised) sheet only re-renders when the chord changes.
  const onTabPlay = useCallback(
    (i: number | null) => {
      if (i !== null) stopSynth();
      setPlayingTab(i);
    },
    [stopSynth],
  );
  const onTabEnd = useCallback((i: number) => setPlayingTab(isTabSong && i + 1 < tabCount ? i + 1 : null), [isTabSong, tabCount]);

  const changeAt = (i: number) => {
    const c = sync?.changes;
    if (!c) return null;
    for (let j = i; j < c.length; j++) if (c[j] !== null) return c[j];
    return null;
  };

  const togglePlay = useCallback(() => {
    if (isTabSong) {
      setPlayingTab((t) => (t === null ? 0 : null));
      return;
    }
    if (useRec) {
      if (rec.playing) {
        rec.pause();
        if (playIdx !== null) setStartIdx(playIdx);
      } else {
        // Start a beat before the cued chord so you hear it coming.
        const at = changeAt(startIdx);
        const t = rec.now();
        if (at !== null && (startIdx !== (playIdx ?? -1) || t < at - 4 || t > at + 30)) rec.seek(Math.max(0, at - (sync ? 60 / sync.tempo : 0.5)));
        rec.play();
      }
      return;
    }
    if (synthPlaying) stopSynth();
    else startSynth(playIdx ?? startIdx);
  }, [isTabSong, useRec, rec, playIdx, startIdx, synthPlaying, stopSynth, startSynth, sync]); // eslint-disable-line react-hooks/exhaustive-deps

  const playChord = useCallback(
    (name: string) => {
      const s = shapeFor(name);
      if (s) strum(shapeNotes(s, song.tuning).map((m) => m + capo), audio().currentTime + 0.02, 'D', 0.34);
    },
    [shapeFor, song.tuning, capo],
  );

  const jumpTo = useCallback(
    (idx: number) => {
      idx = Math.max(0, Math.min(sequence.length - 1, idx));
      if (useRec) {
        const at = changeAt(idx);
        setStartIdx(idx);
        if (at !== null) {
          rec.seek(Math.max(0, at - 0.05));
          if (!rec.playing) {
            setPlayIdx(idx);
            followRecording();
          }
        }
        return;
      }
      if (synthPlaying) return startSynth(idx);
      setStartIdx(idx);
      setPlayIdx(null);
    },
    [sequence.length, useRec, rec, synthPlaying, startSynth, followRecording], // eslint-disable-line react-hooks/exhaustive-deps
  );

  const onChordClick = useCallback(
    (c: ChordAt, name: string) => {
      const idx = Math.max(0, sequence.findIndex((s) => s.id === c.id));
      jumpTo(idx);
      if (!playing) playChord(name);
    },
    [sequence, jumpTo, playing, playChord],
  );

  const activeSeq = playIdx !== null && (playing || useRec) ? sequence[playIdx] : !playing ? sequence[startIdx] : undefined;
  const activeIdx = activeSeq ? sequence.indexOf(activeSeq) : -1;
  const activeId = activeSeq?.id ?? null;
  const current = activeSeq ? display(activeSeq.chord) : null;
  const next = activeIdx >= 0 && sequence[activeIdx + 1] ? display(sequence[activeIdx + 1].chord) : null;

  /* ---------- keyboard ---------- */
  useEffect(() => {
    const on = (e: KeyboardEvent) => {
      if ((e.target as HTMLElement).closest('input, select, textarea') || e.metaKey || e.ctrlKey) return;
      if (e.code === 'Space') {
        e.preventDefault();
        togglePlay();
      } else if (e.key === ']') set('transpose', prefs.transpose + 1);
      else if (e.key === '[') set('transpose', prefs.transpose - 1);
      else if (e.key === 'ArrowRight' && !isTabSong) {
        e.preventDefault();
        jumpTo(activeIdx + 1);
      } else if (e.key === 'ArrowLeft' && !isTabSong) {
        e.preventDefault();
        jumpTo(activeIdx - 1);
      } else if (e.key === 'Escape') {
        stopSynth();
        rec.pause();
        rec.seek(0);
        setPlayIdx(null);
        setStartIdx(0);
      }
    };
    addEventListener('keydown', on);
    return () => removeEventListener('keydown', on);
  }, [togglePlay, prefs.transpose, set, stopSynth, rec, jumpTo, activeIdx, isTabSong]);

  const [more, setMore] = useState(false);
  const wide = useWide();
  const active = playing || playingTab !== null;
  const shapesRow = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const row = shapesRow.current;
    const el = row?.querySelector('.shape.on, .shape.cued') as HTMLElement | null;
    if (!row || !el) return;
    if (el.offsetLeft < row.scrollLeft || el.offsetLeft + el.offsetWidth > row.scrollLeft + row.clientWidth - 40)
      row.scrollTo({ left: el.offsetLeft - 8, behavior: 'smooth' });
  }, [current, active]);
  const sameKind = useMemo(() => (song.source.kind === 'ug' ? song.source.versions.filter((v) => viewLabel(v.type) === viewLabel(song.type)) : []), [song]);
  const facts = [
    // The key lives in the setup; mention it here only when it's a guess.
    soundingKey && !song.keyFromSource && `key ${keyName(soundingKey).toLowerCase()} (est.)`,
    useRec && sync ? `${Math.round(sync.tempo)} bpm` : `${song.bpm} bpm`,
    song.beatsPerBar !== 4 && `${song.beatsPerBar}/4`,
    song.tuningName.replace(/\s+/g, ' ') !== 'E A D G B E' && `tuning ${song.tuningName}`,
    song.difficulty && song.difficulty.toLowerCase(),
  ].filter(Boolean);

  // Section starts on the progress bar.
  const marks = useMemo(() => {
    if (!sync || !rec.duration) return [];
    const out: { at: number; label: string }[] = [];
    let i = 0;
    for (const s of song.sections) {
      const ids = new Set(s.lines.flatMap((l) => (l.kind === 'pair' || l.kind === 'chords' ? l.chords.map((c) => c.id) : [])));
      while (i < sequence.length && !ids.has(sequence[i].id)) i++;
      const at = i < sequence.length ? changeAt(i) : null;
      if (at !== null && s.label) out.push({ at: at / rec.duration, label: s.label.toLowerCase() });
    }
    return out;
  }, [sync, rec.duration, song.sections, sequence]); // eslint-disable-line react-hooks/exhaustive-deps

  const status =
    isTabSong || prefs.sound === 'synth'
      ? null
      : synced.status === 'finding'
        ? 'finding the recording…'
        : synced.status === 'syncing'
          ? 'lining the chords up with the recording…'
          : synced.status === 'none'
            ? 'no recording found · playing a synth band'
            : null;

  const keyLabel = soundingKey ? keyName(soundingKey) : prefs.transpose ? (prefs.transpose > 0 ? `+${prefs.transpose}` : String(prefs.transpose)) : 'original';
  const originalKey = song.key ? keyName(transposeKey(song.key, song.capo)) : null;
  const setup = useMemo(() => isTabSong ? null : (
    <div className="setup">
      <Group>
        <Row
          label="key"
          hint={
            <>
              Moves every chord up or down, so the song sits better for your voice.
              {originalKey && <> The recording always plays in {originalKey}, so play along with it at the original key.</>}
            </>
          }
        >
          {prefs.transpose !== 0 && (
            <button className="reset" onClick={() => set('transpose', 0)} title={`Back to ${originalKey ?? 'the original key'}`} aria-label="Reset key">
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
      </Group>

      {tip && (
        <Hint title={`Capo on fret ${tip.capo}`} text={<>With the capo there, you play {tip.shapes.join(', ')}: mostly open chords, no barres. It sounds exactly the same.</>}>
          <button className="suggest" onClick={() => setPrefs((p) => ({ ...p, capo: tip.capo, transpose: 0 }))}>
            <span>
              <b>easier</b> with capo {tip.capo}
            </span>
            <span className="suggest-go">use</span>
          </button>
        </Hint>
      )}

      <Group>
        <Row label="simplify" hint="Turns fancy chords into plain major or minor ones (Cmaj7 → C, Asus4 → A). Easier to play, a little less colour.">
          <Switch label="Simplify chords" on={prefs.simplify} onChange={(v) => set('simplify', v)} />
        </Row>
        <Row label="left-handed" hint="Mirrors the chord diagrams, for playing with the neck to your right.">
          <Switch label="Left-handed diagrams" on={prefs.lefty} onChange={(v) => set('lefty', v)} />
        </Row>
      </Group>

      <Group>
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
        {sameKind.length > 1 && (
          <Row label="version" hint="Other people's transcriptions of this song, best rated first. They can differ in chords, key and detail.">
            <select className="select" value={song.id} onChange={(e) => (location.hash = hrefFor.ug(e.target.value))} aria-label="Version">
              {sameKind.map((v, i) => (
                <option key={v.url} value={v.url}>
                  {i + 1} · ★ {v.rating.toFixed(1)}
                </option>
              ))}
            </select>
          </Row>
        )}
      </Group>

      <div className="setup-links">
        {song.source.kind === 'ug' && (
          <a className="link" href={song.source.url} target="_blank" rel="noreferrer">
            tab source ↗
          </a>
        )}
        {synced.track && (
          <a className="link" href={synced.track.source.url} target="_blank" rel="noreferrer" title={synced.track.source.title}>
            recording ↗
          </a>
        )}
      </div>
    </div>
  ),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [isTabSong, prefs, layout, tip, keyLabel, capo, sameKind, song, synced.track, originalKey],
  );

  const strumRow = !isTabSong && pattern && (
    <div className="strum" title="Click to try another strumming pattern">
      <span className="label">strum</span>
      <button className="strum-row" onClick={() => set('pattern', (patternIdx + 1) % patterns.length)} aria-label={`Strumming: ${pattern.name}. Click for another pattern`}>
        {pattern.strokes.map((s, i) => (
          <span key={i} className={`stroke ${s === '-' ? 'rest' : ''} ${s === 'd' || s === 'u' ? 'mute' : ''} ${playing && slot === i ? 'on' : ''}`}>
            <b>{ARROW[s]}</b>
            <i>{countLabel(i, pattern.division)}</i>
          </span>
        ))}
      </button>
      <span className="strum-name">{patternIdx < song.strumming.length ? 'from the tab' : pattern.name.split(' (')[0].toLowerCase()}</span>
    </div>
  );

  const shapeButton = (c: string, size: number) => (
    <button
      key={c}
      className={`shape ${current === c ? (active ? 'on' : 'cued') : ''} ${next === c && active && c !== current ? 'next' : ''}`}
      onClick={() => playChord(c)}
      onContextMenu={(e) => {
        e.preventDefault();
        setVariant((v) => ({ ...v, [c]: (v[c] ?? 0) + 1 }));
      }}
      title="Click to hear it · right-click for another shape"
    >
      <span className="shape-name">{c}</span>
      <ChordDiagram name={c} shape={shapeFor(c)} size={size} lefty={prefs.lefty} showFingers={false} />
    </button>
  );

  // eslint-disable-next-line react-hooks/exhaustive-deps
  const shapeGrid = useMemo(() => shown.map((c) => shapeButton(c, 0.55)), [shown, current, next, active, shapeFor, prefs.lefty]);

  return (
    <div className={`screen song layout-${layout} ${wide ? 'wide' : ''} ${active ? 'is-playing' : ''}`} style={{ ['--fs' as string]: prefs.font }}>
      {wide && setup && <aside className="rail rail-left">{setup}</aside>}
      <div className="center">
      <div className="screen-top">
        <SongHeader title={title} artist={song.artist} views={views} current={href} />

        {!wide && setup && (
          <div className="config" role="toolbar" aria-label="Song settings">
            <span className="summary">
              key <b>{keyLabel}</b> · capo <b>{capo || 'none'}</b>
              {prefs.simplify && ' · simplified'}
            </span>
            <button className={`pill ${more ? 'on' : ''}`} onClick={() => setMore(!more)} aria-expanded={more}>
              {more ? 'done' : 'adjust'}
            </button>
          </div>
        )}
        {!wide && more && setup && <div className="setup-panel">{setup}</div>}

        <p className="facts">
          {facts.join(' · ')}
          {status && <span className={synced.status === 'none' ? '' : 'pulse'}> · {status}</span>}
        </p>
        {!wide && tip && !more && (
          <button className="suggest inline" onClick={() => setPrefs((p) => ({ ...p, capo: tip.capo, transpose: 0 }))}>
            <span>
              <b>easier</b> with capo {tip.capo}: {tip.shapes.slice(0, 5).join(' ')}
            </span>
            <span className="suggest-go">use</span>
          </button>
        )}

        {!wide && shown.length > 0 && !isTabSong && (
          <div className="shapes" aria-label="Chord shapes" ref={shapesRow}>
            {shown.map((c) => shapeButton(c, 0.78))}
          </div>
        )}
        {!wide && strumRow}
      </div>

      {layout === 'focus' && !isTabSong ? (
        <FocusSheet sections={song.sections} activeId={activeId} display={display} shapeFor={shapeFor} live={playing} onChord={onChordClick} lefty={prefs.lefty} tuning={song.tuning} current={wide ? null : current} next={wide ? null : next} />
      ) : (
        <SheetWindow activeId={activeId} follow={playing || activeId !== null}>
          <Sheet
            sections={song.sections}
            display={display}
            shapeFor={shapeFor}
            activeId={activeId}
            live={playing}
            onChord={onChordClick}
            tuning={song.tuning}
            lefty={prefs.lefty}
            tabBpm={bpm}
            playingTab={playingTab}
            onTabPlay={onTabPlay}
            onTabEnd={onTabEnd}
          />
        </SheetWindow>
      )}

      <Player
        playing={active}
        onToggle={togglePlay}
        tempo={
          useRec ? (
            <button className="rate" onClick={() => rec.setRate(RATES[(RATES.indexOf(rec.rate) + 1) % RATES.length])} title="Playback speed (keeps the pitch)">
              {rec.rate === 1 ? '1×' : `${rec.rate}×`}
              <small> speed</small>
            </button>
          ) : (
            <Tempo bpm={bpm} onBpm={(b) => set('bpm', Math.max(30, Math.min(240, b)))} />
          )
        }
        progress={
          useRec
            ? {
                bar: progress,
                marks,
                onSeek: (f) => {
                  rec.seek(f * rec.duration);
                  if (!rec.playing) followRecording();
                },
              }
            : undefined
        }
        options={
          isTabSong ? null : (
            <>
              <div className="pop-row">
                <span className="label">play</span>
                {(['recording', 'synth'] as const).map((k) => (
                  <button
                    key={k}
                    className={`opt ${prefs.sound === k ? 'on' : ''}`}
                    onClick={() => set('sound', k)}
                    disabled={k === 'recording' && synced.status === 'none'}
                    title={k === 'recording' ? 'The real song, with the chords following it' : 'A built-in guitar and drums at a steady tempo'}
                  >
                    {k === 'recording' ? 'the recording' : 'synth band'}
                  </button>
                ))}
              </div>
              {!useRec && (
                <>
                  <div className="pop-row">
                    <span className="label">sound</span>
                    {(['strum', 'drums', 'click'] as const).map((k) => (
                      <button key={k} className={`opt ${prefs[k] ? 'on' : ''}`} onClick={() => set(k, !prefs[k])} aria-pressed={prefs[k]}>
                        {k === 'strum' ? 'guitar' : k}
                      </button>
                    ))}
                  </div>
                  <div className="pop-row">
                    <span className="label">each chord</span>
                    {[1, 2, 4, 8].map((n) => (
                      <button key={n} className={`opt ${beatsPerChord === n ? 'on' : ''}`} onClick={() => set('beatsPerChord', n)}>
                        {n}
                      </button>
                    ))}
                    <span className="label">beats</span>
                  </div>
                  <div className="pop-row">
                    <button className={`opt ${prefs.loop ? 'on' : ''}`} onClick={() => set('loop', !prefs.loop)} aria-pressed={prefs.loop}>
                      loop song
                    </button>
                  </div>
                </>
              )}
            </>
          )
        }
      >
        {isTabSong ? (
          <span className="now-hint">{playingTab !== null ? `tab ${playingTab + 1} of ${tabCount}` : 'plays the tab with a cursor'}</span>
        ) : (
          <span className="now">
            <b className={counting ? 'count' : ''}>{counting ? (beat ?? 0) + 1 : current ?? '–'}</b>
            {next && !counting && <span className="next">→ {next}</span>}
            <span className="beats" aria-hidden="true">
              {Array.from({ length: song.beatsPerBar }, (_, i) => (
                <i key={i} className={playing && beat === i ? 'on' : ''} />
              ))}
            </span>
            {!playing && !counting && <span className="next hint">space</span>}
          </span>
        )}
      </Player>
      </div>
      {wide && !isTabSong && (
        <aside className="rail rail-right">
          <div className="now-next" aria-label="Now and next">
            {current ? (
              <div className={`nn now ${active ? 'live' : ''}`}>
                <span>{current}</span>
                <ChordDiagram name={current} shape={shapeFor(current)} size={1.25} lefty={prefs.lefty} />
              </div>
            ) : null}
            {next && next !== current && (
              <div className="nn soon">
                <span>then {next}</span>
                <ChordDiagram name={next} shape={shapeFor(next)} size={0.8} lefty={prefs.lefty} showFingers={false} />
              </div>
            )}
          </div>
          {strumRow}
          <div className="label">all chords</div>
          <div className="shape-grid">{shapeGrid}</div>
        </aside>
      )}
    </div>
  );
}

/* ------------------------------------------------------------------ */

/** Layout A: the whole sheet in a window that glides to keep the current line in place. */
function SheetWindow({ activeId, follow, children }: { activeId: number | null; follow: boolean; children: React.ReactNode }) {
  const win = useRef<HTMLDivElement>(null);
  const userAt = useRef(0);
  useEffect(() => {
    const el = win.current;
    if (!el || !follow || activeId === null || Date.now() - userAt.current < 3500) return;
    const target = el.querySelector(`[data-chord-id="${activeId}"]`)?.closest('.line, .chord-row') as HTMLElement | null;
    if (!target) return;
    const top = target.offsetTop - el.clientHeight * 0.3;
    el.scrollTo({ top: Math.max(0, top), behavior: 'smooth' });
  }, [activeId, follow]);
  return (
    <div
      className="sheet-window"
      ref={win}
      onWheel={() => (userAt.current = Date.now())}
      onTouchMove={() => (userAt.current = Date.now())}
    >
      {children}
    </div>
  );
}

/** Layout B: only the line being played, one before and three after, large; plus the chord to play now and next. */
const FocusSheet = memo(function FocusSheet({
  sections,
  activeId,
  display,
  shapeFor,
  live,
  onChord,
  lefty,
  tuning,
  current,
  next,
}: {
  sections: Section[];
  activeId: number | null;
  display: (c: string) => string;
  shapeFor: (c: string) => Shape | undefined;
  live: boolean;
  onChord: (c: ChordAt, name: string) => void;
  lefty: boolean;
  tuning: number[];
  current: string | null;
  next: string | null;
}) {
  const lines = useMemo(() => {
    const out: { label: string; line: Line; ids: number[] }[] = [];
    for (const s of sections)
      for (const l of s.lines) {
        if (l.kind === 'blank' || l.kind === 'tab') continue;
        out.push({ label: s.label ?? '', line: l, ids: l.kind === 'pair' || l.kind === 'chords' ? l.chords.map((c) => c.id) : [] });
      }
    return out;
  }, [sections]);
  let at = lines.findIndex((l) => activeId !== null && l.ids.includes(activeId));
  if (at < 0) at = 0;
  const from = Math.max(0, at - 1);
  // Only rebuild the window (and re-render the sheet) when the line changes, not every beat.
  const view: Section[] = useMemo(() => lines.slice(from, at + 4).map((l) => ({ label: '', lines: [l.line] })), [lines, from, at]);
  const rowClass = useCallback((i: number) => (i + from === at ? 'now' : i + from < at ? 'past' : 'soon'), [from, at]);
  const label = lines[at]?.label;
  return (
    <div className="focus">
      <div className="focus-lines" key={from}>
        {label && <div className="focus-label">{label.toLowerCase()}</div>}
        <Sheet
          sections={view}
          display={display}
          shapeFor={shapeFor}
          activeId={activeId}
          live={live}
          onChord={onChord}
          tuning={tuning}
          lefty={lefty}
          tabBpm={0}
          playingTab={null}
          onTabPlay={noop}
          onTabEnd={noop}
          rowClass={rowClass}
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

export function Tempo({ bpm, onBpm, label = 'bpm' }: { bpm: number; onBpm: (b: number) => void; label?: string }) {
  return (
    <span className="tempo">
      <button onClick={() => onBpm(bpm - 5)} aria-label="Slower">
        −
      </button>
      <span>
        {bpm}
        <small> {label}</small>
      </span>
      <button onClick={() => onBpm(bpm + 5)} aria-label="Faster">
        +
      </button>
    </span>
  );
}

/** The slim bar at the bottom: play, what's sounding now, tempo or speed, a progress line, and options behind "⋯". */
export function Player({
  playing,
  onToggle,
  tempo,
  progress,
  options,
  children,
}: {
  playing: boolean;
  onToggle: () => void;
  tempo: React.ReactNode;
  progress?: { bar: React.RefObject<HTMLDivElement>; marks: { at: number; label: string }[]; onSeek: (fraction: number) => void };
  options: React.ReactNode;
  children: React.ReactNode;
}) {
  const [open, setOpen] = useState(false);
  return (
    <div className="player" role="region" aria-label="Player">
      {open && options && <div className="pop">{options}</div>}
      {progress && (
        <div
          className="progress"
          onClick={(e) => {
            const r = e.currentTarget.getBoundingClientRect();
            progress.onSeek((e.clientX - r.left) / r.width);
          }}
          title="Click to jump"
        >
          <div className="progress-fill" ref={progress.bar} />
          {progress.marks.map((m, i) => (
            <i key={i} style={{ left: `${m.at * 100}%` }} title={m.label} />
          ))}
        </div>
      )}
      <button className="play" onClick={onToggle} aria-label={playing ? 'Pause' : 'Play'} title="space">
        {playing ? (
          <svg viewBox="0 0 16 16" width="14" height="14" aria-hidden="true">
            <rect x="3" y="2" width="3.5" height="12" rx="1" fill="currentColor" />
            <rect x="9.5" y="2" width="3.5" height="12" rx="1" fill="currentColor" />
          </svg>
        ) : (
          <svg viewBox="0 0 16 16" width="14" height="14" aria-hidden="true">
            <path d="M4 2.5v11a.6.6 0 0 0 .9.5l9-5.5a.6.6 0 0 0 0-1l-9-5.5a.6.6 0 0 0-.9.5z" fill="currentColor" />
          </svg>
        )}
      </button>
      <div className="player-now">{children}</div>
      {tempo}
      {options && (
        <button className={`more ${open ? 'on' : ''}`} onClick={() => setOpen(!open)} aria-label="Player options" aria-expanded={open}>
          ⋯
        </button>
      )}
    </div>
  );
}
