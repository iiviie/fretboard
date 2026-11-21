import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { hrefFor } from '../App';
import { demoById } from '../data/demos';
import { fetchTab } from '../lib/api';
import { audio, setMix, strum } from '../lib/audio';
import { capoSuggestions, keyName, prefersFlats, simplifyChord, transposeChord, transposeKey } from '../lib/music';
import { PlayAlong } from '../lib/practice';
import { chordSequence, type ChordAt } from '../lib/sheet';
import { COMMON_PATTERNS, songFromUG, type Song, type StrumPattern } from '../lib/song';
import { getSaved, pushRecent, saveSongPrefs, songPrefs, toggleSaved, type SongRef } from '../lib/storage';
import { shapeNotes, voicingsFor, type Shape } from '../lib/voicings';
import ChordDiagram from './ChordDiagram';
import { Back, Drum, External, Metronome, Minus, Pause, Play, Plus, Repeat, Restart, Scroll, Sliders, Star, Video } from './Icons';
import { ChordsPanel, StrumPanel, TheoryPanel } from './Panels';
import { compact, Rating, typeClass } from './SearchPage';
import Sheet from './Sheet';
import YouTube from './YouTube';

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
  countIn: boolean;
  loop: boolean;
  scrollSpeed: number;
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
  drums: true,
  click: false,
  countIn: true,
  loop: false,
  scrollSpeed: 3,
};

function useSong(source: Source) {
  const [song, setSong] = useState<Song | null>(null);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    if (source.kind === 'demo') {
      const s = demoById(source.id);
      if (s) setSong(s);
      else setError('That song is not in the library.');
      return;
    }
    const ctl = new AbortController();
    fetchTab(source.url, ctl.signal)
      .then((raw) => setSong(songFromUG(raw)))
      .catch((e) => !ctl.signal.aborted && setError(e.message));
    return () => ctl.abort();
  }, [source.kind === 'demo' ? source.id : source.url]); // eslint-disable-line react-hooks/exhaustive-deps
  return { song, error };
}

export default function SongPage({ source }: { source: Source }) {
  const { song, error } = useSong(source);
  if (error)
    return (
      <div className="empty">
        <p>Couldn’t open this song: {error}</p>
        <p>
          <a href="#/">Back to search</a>
        </p>
      </div>
    );
  if (!song) return <SongSkeleton />;
  return <SongView song={song} href={source.kind === 'demo' ? hrefFor.demo(source.id) : hrefFor.ug(source.url)} />;
}

function SongSkeleton() {
  return (
    <div className="song-page">
      <div className="skeleton sk-title" />
      <div className="skeleton sk-sub" />
      <div className="skeleton sk-body" />
    </div>
  );
}

function SongView({ song, href }: { song: Song; href: string }) {
  const [prefs, setPrefs] = useState<Prefs>(() => songPrefs(song.id, DEFAULT_PREFS));
  const set = useCallback(<K extends keyof Prefs>(k: K, v: Prefs[K]) => setPrefs((p) => ({ ...p, [k]: v })), []);
  useEffect(() => saveSongPrefs(song.id, prefs), [song.id, prefs]);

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
  const capoOptions = useMemo(
    () => capoSuggestions(sequence.map((c) => transposeChord(c.chord, prefs.transpose + song.capo, false))),
    [sequence, prefs.transpose, song.capo],
  );
  const tabCount = useMemo(() => song.sections.reduce((n, s) => n + s.lines.filter((l) => l.kind === 'tab').length, 0), [song]);
  const isTabSong = sequence.length === 0 && tabCount > 0;

  const patterns: StrumPattern[] = useMemo(() => {
    const common = song.beatsPerBar === 3 ? [...COMMON_PATTERNS].sort((a) => (a.strokes.length === 6 ? -1 : 1)) : COMMON_PATTERNS.filter((p) => p.strokes.length % 4 === 0);
    return [...song.strumming, ...common];
  }, [song]);
  const pattern = patterns[Math.min(prefs.pattern, patterns.length - 1)];
  const beatsPerChord = prefs.beatsPerChord ?? song.beatsPerBar;

  /* ---------- recent / saved ---------- */
  const ref: SongRef = useMemo(
    () => ({ href, title: song.title, artist: song.artist, type: song.type, key: song.key ? keyName(song.key) : undefined }),
    [href, song],
  );
  useEffect(() => pushRecent(ref), [ref]);
  const [saved, setSaved] = useState(() => getSaved().some((r) => r.href === href));

  /* ---------- play-along ---------- */
  const [playing, setPlaying] = useState(false);
  const [playIdx, setPlayIdx] = useState<number | null>(null);
  const [startIdx, setStartIdx] = useState(0);
  const [slot, setSlot] = useState<number | null>(null);
  const [beat, setBeat] = useState<number | null>(null);
  const [counting, setCounting] = useState(false);
  const engine = useRef<PlayAlong | null>(null);
  const seqNotes = useRef<{ notes: number[] }[]>([]);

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
    countIn: prefs.countIn,
    loop: prefs.loop,
  };
  if (engine.current) Object.assign(engine.current.opts, opts);

  const stop = useCallback(() => {
    engine.current?.stop();
    setPlaying(false);
    setSlot(null);
    setBeat(null);
    setCounting(false);
  }, []);

  const [playingTab, setPlayingTab] = useState<number | null>(null);

  const start = useCallback(
    (from: number) => {
      audio();
      engine.current?.stop();
      setPlayingTab(null);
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
          stop();
          setPlayIdx(null);
        },
      });
      engine.current = e;
      e.start(from);
      setPlaying(true);
    },
    // opts is rebuilt every render; the engine reads live opts via Object.assign above.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [stop, song],
  );

  useEffect(() => () => engine.current?.stop(), []);

  const togglePlay = useCallback(() => {
    if (isTabSong) {
      setPlayingTab((t) => (t === null ? 0 : null));
      return;
    }
    if (playing) stop();
    else start(playIdx ?? startIdx);
  }, [isTabSong, playing, stop, start, playIdx, startIdx]);

  const restart = () => {
    setPlayIdx(null);
    setStartIdx(0);
    if (isTabSong) {
      setPlayingTab(null);
      setTimeout(() => setPlayingTab(0), 30);
    } else start(0);
    window.scrollTo({ top: 0, behavior: 'smooth' });
  };

  const onChordClick = useCallback(
    (c: ChordAt, name: string) => {
      const idx = sequence.findIndex((s) => s.id === c.id);
      if (playing) {
        start(Math.max(0, idx));
        return;
      }
      setStartIdx(Math.max(0, idx));
      setPlayIdx(null);
      const s = shapeFor(name);
      if (s) strum(shapeNotes(s, song.tuning).map((m) => m + capo), audio().currentTime + 0.02, 'D', 0.34);
    },
    [sequence, playing, start, shapeFor, song.tuning, capo],
  );

  const playChordName = (name: string) => {
    const s = shapeFor(name);
    if (s) strum(shapeNotes(s, song.tuning).map((m) => m + capo), audio().currentTime + 0.02, 'D', 0.34);
  };

  const activeSeq = playIdx !== null ? sequence[playIdx] : !playing ? sequence[startIdx] : undefined;
  const activeId = activeSeq?.id ?? null;
  const current = activeSeq ? display(activeSeq.chord) : null;
  const next = playIdx !== null && sequence[playIdx + 1] ? display(sequence[playIdx + 1].chord) : null;

  /* ---------- follow + autoscroll ---------- */
  const [autoScroll, setAutoScroll] = useState(false);
  useEffect(() => {
    if (!playing || activeId === null) return;
    const el = document.querySelector(`[data-chord-id="${activeId}"]`);
    if (!el) return;
    const r = el.getBoundingClientRect();
    const band = window.innerHeight;
    if (r.top < band * 0.2 || r.bottom > band * 0.62) window.scrollTo({ top: window.scrollY + r.top - band * 0.32, behavior: 'smooth' });
  }, [activeId, playing]);

  useEffect(() => {
    if (!autoScroll) return;
    let raf = 0;
    let last = performance.now();
    let carry = 0;
    const step = (t: number) => {
      carry += ((t - last) / 1000) * prefs.scrollSpeed * 9;
      last = t;
      if (carry >= 1) {
        window.scrollBy(0, Math.floor(carry));
        carry -= Math.floor(carry);
      }
      if (window.innerHeight + window.scrollY >= document.body.scrollHeight - 2) setAutoScroll(false);
      else raf = requestAnimationFrame(step);
    };
    raf = requestAnimationFrame(step);
    return () => cancelAnimationFrame(raf);
  }, [autoScroll, prefs.scrollSpeed]);

  /* ---------- keyboard ---------- */
  useEffect(() => {
    const on = (e: KeyboardEvent) => {
      const t = e.target as HTMLElement;
      if (t.closest('input, select, textarea')) return;
      if (e.code === 'Space') {
        e.preventDefault();
        togglePlay();
      } else if (e.key === 's' && !e.metaKey && !e.ctrlKey) setAutoScroll((a) => !a);
      else if (e.key === ']') set('transpose', prefs.transpose + 1);
      else if (e.key === '[') set('transpose', prefs.transpose - 1);
    };
    addEventListener('keydown', on);
    return () => removeEventListener('keydown', on);
  }, [togglePlay, prefs.transpose, set]);

  /* ---------- side panel ---------- */
  const [panel, setPanel] = useState<'chords' | 'strum' | 'theory'>(isTabSong ? 'theory' : 'chords');
  const [showVideo, setShowVideo] = useState(false);
  const [moreOpen, setMoreOpen] = useState(false);

  const versions = song.source.kind === 'ug' ? song.source.versions : [];

  return (
    <div className="song-page" style={{ ['--fs' as string]: prefs.font }}>
      <div className="song-head">
        <button className="back" onClick={() => (history.length > 1 ? history.back() : (location.hash = '#/'))}>
          <Back size={16} /> Back
        </button>
        <div className="title-row">
          <div>
            <h1 className="song-title">{song.title}</h1>
            <div className="song-artist">{song.artist}</div>
          </div>
          <div className="head-actions">
            <button
              className={`icon-btn ${saved ? 'on' : ''}`}
              onClick={() => setSaved(toggleSaved(ref))}
              aria-label={saved ? 'Remove from saved' : 'Save song'}
              title={saved ? 'Saved' : 'Save'}
            >
              <Star filled={saved} />
            </button>
            {song.source.kind === 'ug' && (
              <a className="icon-btn" href={song.source.url} target="_blank" rel="noreferrer" title="Open the original page" aria-label="Open original">
                <External />
              </a>
            )}
          </div>
        </div>
        <div className="meta">
          <span className={`tag t-${typeClass(song.type)}`}>{song.type}</span>
          {soundingKey && (
            <span className="tag" title={song.keyFromSource ? 'Key from the tab' : 'Key worked out from the chords'}>
              Key {keyName(soundingKey)}
              {!song.keyFromSource && <span className="muted"> (est.)</span>}
            </span>
          )}
          <span className={`tag ${capo ? 'warn' : ''}`}>{capo ? `Capo ${capo}` : 'No capo'}</span>
          <span className="tag">{song.tuningName.replace(/\s+/g, ' ') === 'E A D G B E' ? 'Standard tuning' : song.tuningName}</span>
          <span className="tag">
            {song.bpm} BPM · {song.beatsPerBar}/4
          </span>
          {song.difficulty && <span className="tag">{song.difficulty}</span>}
          <Rating r={song.rating} votes={song.votes} />
          {versions.length > 1 && (
            <select className="version-select" value={song.id} onChange={(e) => (location.hash = hrefFor.ug(e.target.value))} aria-label="Other versions">
              {versions.map((v) => (
                <option key={v.url} value={v.url}>
                  {v.type} v{v.version} · ★{v.rating.toFixed(1)} ({compact(v.votes)})
                </option>
              ))}
            </select>
          )}
        </div>
      </div>

      <div className="toolbar" role="toolbar" aria-label="Song settings">
        <Stepper label="Transpose" value={prefs.transpose > 0 ? `+${prefs.transpose}` : String(prefs.transpose)} onMinus={() => set('transpose', prefs.transpose - 1)} onPlus={() => set('transpose', prefs.transpose + 1)} onReset={prefs.transpose ? () => set('transpose', 0) : undefined} />
        <Stepper label="Capo" value={String(capo)} onMinus={() => set('capo', Math.max(0, capo - 1))} onPlus={() => set('capo', Math.min(11, capo + 1))} onReset={capo !== song.capo ? () => set('capo', null) : undefined} />
        <Stepper label="Text" value={`${Math.round(prefs.font * 100)}%`} onMinus={() => set('font', Math.max(0.8, +(prefs.font - 0.1).toFixed(1)))} onPlus={() => set('font', Math.min(1.6, +(prefs.font + 0.1).toFixed(1)))} />
        <Toggle on={prefs.simplify} onClick={() => set('simplify', !prefs.simplify)} label="Simplify" title="Show plain major/minor chords" />
        <Toggle on={prefs.lefty} onClick={() => set('lefty', !prefs.lefty)} label="Left-handed" title="Mirror the chord diagrams" />
        <div className="tool scroll-tool">
          <button className={`toggle ${autoScroll ? 'on' : ''}`} onClick={() => setAutoScroll(!autoScroll)} title="Auto-scroll (S)">
            <Scroll size={15} /> Auto-scroll
          </button>
          <input type="range" min={1} max={10} value={prefs.scrollSpeed} onChange={(e) => set('scrollSpeed', Number(e.target.value))} aria-label="Auto-scroll speed" />
        </div>
      </div>

      {shown.length > 0 && (
        <div className="chord-strip" aria-label="Chords in this song">
          {shown.map((c) => (
            <button key={c} className={`strip-chord ${current === c ? 'active' : ''}`} onClick={() => playChordName(c)}>
              <span>{c}</span>
              <ChordDiagram name={c} shape={shapeFor(c)} size={0.8} lefty={prefs.lefty} showFingers={false} />
            </button>
          ))}
        </div>
      )}

      <div className="song-body">
        <article className="sheet-wrap">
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
            onTabPlay={(i) => {
              if (i !== null) stop();
              setPlayingTab(i);
            }}
            onTabEnd={(i) => setPlayingTab(isTabSong && i + 1 < tabCount ? i + 1 : null)}
          />
          <p className="source-note muted small-text">
            {song.source.kind === 'ug' ? 'Tab text from Ultimate Guitar contributors. Shown here without the ads.' : 'Public-domain song.'}
          </p>
        </article>

        <aside className="side">
          <div className="side-tabs" role="tablist">
            {(isTabSong ? (['theory'] as const) : (['chords', 'strum', 'theory'] as const)).map((p) => (
              <button key={p} role="tab" aria-selected={panel === p} className={panel === p ? 'on' : ''} onClick={() => setPanel(p)}>
                {p === 'chords' ? 'Chords' : p === 'strum' ? 'Strumming' : 'Theory'}
              </button>
            ))}
          </div>
          <div className="side-body">
            {panel === 'chords' && (
              <ChordsPanel
                chords={shown}
                shapeFor={shapeFor}
                variant={variant}
                onCycle={(c) => setVariant((v) => ({ ...v, [c]: (v[c] ?? 0) + 1 }))}
                onPlay={playChordName}
                lefty={prefs.lefty}
                activeChord={current}
              />
            )}
            {panel === 'strum' && pattern && (
              <StrumPanel patterns={patterns} selected={Math.min(prefs.pattern, patterns.length - 1)} onSelect={(i) => set('pattern', i)} activeSlot={playing ? slot : null} fromSong={song.strumming.length} />
            )}
            {panel === 'theory' && (
              <TheoryPanel writtenKey={song.key} shift={shift} capo={capo} chords={shown} capoOptions={capoOptions} onCapo={(c) => set('capo', c)} />
            )}
          </div>
        </aside>
      </div>

      {showVideo && <YouTube query={`${song.artist} ${song.title} official audio`} onClose={() => setShowVideo(false)} />}

      <div className={`dock ${moreOpen ? 'open' : ''}`} role="region" aria-label="Player">
        <div className="dock-main">
          <button className="play-btn" onClick={togglePlay} aria-label={playing || playingTab !== null ? 'Pause' : 'Play'} title="Play / pause (Space)">
            {playing || playingTab !== null ? <Pause size={22} /> : <Play size={22} />}
          </button>
          <button className="icon-btn" onClick={restart} aria-label="Play from the start" title="From the start">
            <Restart size={17} />
          </button>

          {!isTabSong && (
            <div className="now">
              <div className="now-chord">{counting ? <span className="count-in">{(beat ?? 0) + 1}</span> : current ?? '–'}</div>
              <div className="now-meta">
                <span className="muted">{counting ? 'Count-in' : next ? `Next: ${next}` : playing ? 'Last chord' : 'Click a chord to start there'}</span>
                <div className="beats" aria-hidden="true">
                  {Array.from({ length: song.beatsPerBar }, (_, i) => (
                    <i key={i} className={beat === i ? 'on' : ''} />
                  ))}
                </div>
              </div>
            </div>
          )}
          {isTabSong && <div className="now"><div className="now-meta"><span className="muted">Plays the tab with a moving cursor</span></div></div>}

          <div className="tempo">
            <button className="icon-btn small" onClick={() => set('bpm', Math.max(30, bpm - 4))} aria-label="Slower">
              <Minus size={14} />
            </button>
            <div className="tempo-val">
              <b>{bpm}</b>
              <span>BPM</span>
            </div>
            <button className="icon-btn small" onClick={() => set('bpm', Math.min(240, bpm + 4))} aria-label="Faster">
              <Plus size={14} />
            </button>
          </div>

          <div className="dock-extra">
            {!isTabSong && (
              <>
                <label className="mini-field" title="How long each chord lasts">
                  <span>Beats / chord</span>
                  <select value={beatsPerChord} onChange={(e) => set('beatsPerChord', Number(e.target.value))}>
                    {[1, 2, 3, 4, 6, 8].map((n) => (
                      <option key={n} value={n}>
                        {n}
                      </option>
                    ))}
                  </select>
                </label>
                <Toggle on={prefs.strum} onClick={() => set('strum', !prefs.strum)} label="Guitar" icon={<Sliders size={15} />} title="Strum the chords" />
                <Toggle on={prefs.drums} onClick={() => set('drums', !prefs.drums)} label="Drums" icon={<Drum size={15} />} title="Backing drums" />
                <Toggle on={prefs.click} onClick={() => set('click', !prefs.click)} label="Click" icon={<Metronome size={15} />} title="Metronome" />
                <Toggle on={prefs.loop} onClick={() => set('loop', !prefs.loop)} label="Loop" icon={<Repeat size={15} />} title="Loop the song" />
                <Mixer />
              </>
            )}
            <Toggle on={showVideo} onClick={() => setShowVideo(!showVideo)} label="Original" icon={<Video size={15} />} title="Play the original recording" />
          </div>
          <button className="icon-btn more-btn" onClick={() => setMoreOpen(!moreOpen)} aria-label="More player options" aria-expanded={moreOpen}>
            <Sliders size={17} />
          </button>
        </div>
      </div>
    </div>
  );
}

function Stepper({ label, value, onMinus, onPlus, onReset }: { label: string; value: string; onMinus: () => void; onPlus: () => void; onReset?: () => void }) {
  return (
    <div className="tool stepper">
      <span className="tool-label">{label}</span>
      <button className="step" onClick={onMinus} aria-label={`${label} down`}>
        <Minus size={13} />
      </button>
      <button className="step-val" onClick={onReset} disabled={!onReset} title={onReset ? 'Reset' : undefined}>
        {value}
      </button>
      <button className="step" onClick={onPlus} aria-label={`${label} up`}>
        <Plus size={13} />
      </button>
    </div>
  );
}

function Toggle({ on, onClick, label, title, icon }: { on: boolean; onClick: () => void; label: string; title?: string; icon?: React.ReactNode }) {
  return (
    <button className={`toggle ${on ? 'on' : ''}`} onClick={onClick} aria-pressed={on} title={title}>
      {icon}
      {label}
    </button>
  );
}

function Mixer() {
  const [open, setOpen] = useState(false);
  const [v, setV] = useState({ guitar: 0.9, drums: 0.7, click: 0.6 });
  return (
    <div className="mixer">
      <button className={`toggle ${open ? 'on' : ''}`} onClick={() => setOpen(!open)} aria-expanded={open}>
        Mix
      </button>
      {open && (
        <div className="mixer-pop">
          {(['guitar', 'drums', 'click'] as const).map((k) => (
            <label key={k}>
              <span>{k}</span>
              <input
                type="range"
                min={0}
                max={1}
                step={0.05}
                value={v[k]}
                onChange={(e) => {
                  const val = Number(e.target.value);
                  setV((o) => ({ ...o, [k]: val }));
                  setMix(k, val);
                }}
              />
            </label>
          ))}
        </div>
      )}
    </div>
  );
}
