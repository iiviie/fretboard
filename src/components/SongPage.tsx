import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { learningFor, type View } from '../data/library';
import { demoById } from '../data/demos';
import { fetchTab } from '../lib/api';
import { audio, strum } from '../lib/audio';
import { capoSuggestions, keyName, prefersFlats, simplifyChord, transposeChord, transposeKey } from '../lib/music';
import { PlayAlong } from '../lib/practice';
import { hrefFor } from '../lib/routes';
import { chordSequence, type ChordAt } from '../lib/sheet';
import { COMMON_PATTERNS, songFromUG, type Song, type StrumPattern, type Stroke } from '../lib/song';
import { pushRecent, saveSongPrefs, songPrefs } from '../lib/storage';
import { shapeNotes, voicingsFor, type Shape } from '../lib/voicings';
import ChordDiagram from './ChordDiagram';
import { score, viewLabel } from './SearchPage';
import Sheet from './Sheet';
import SongHeader from './SongHeader';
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
  loop: boolean;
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
};

function useSong(source: Source) {
  const [song, setSong] = useState<Song | null>(null);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    if (source.kind === 'demo') {
      const s = demoById(source.id);
      if (s) setSong(s);
      else setError('that song is not in the library');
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
  if (!song)
    return (
      <div className="page">
        <p className="note pulse">loading…</p>
      </div>
    );
  return <SongView song={song} href={href} />;
}

/** chords / tab / bass… : the hand-picked links for songs being learned, else the best UG version of each kind. */
function viewsFor(song: Song, href: string): View[] {
  const learning = learningFor(href);
  if (learning) return learning.views;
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

const ARROW: Record<Stroke, string> = { D: '↓', U: '↑', d: '↓', u: '↑', '-': '·' };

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
  const title = learningFor(href)?.title ?? song.title;
  useEffect(
    () => pushRecent({ href, title, artist: song.artist, type: viewLabel(song.type), key: song.key ? keyName(song.key) : undefined }),
    [href, song, title],
  );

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
    countIn: true,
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

  const playChord = useCallback(
    (name: string) => {
      const s = shapeFor(name);
      if (s) strum(shapeNotes(s, song.tuning).map((m) => m + capo), audio().currentTime + 0.02, 'D', 0.34);
    },
    [shapeFor, song.tuning, capo],
  );

  const onChordClick = useCallback(
    (c: ChordAt, name: string) => {
      const idx = Math.max(0, sequence.findIndex((s) => s.id === c.id));
      if (playing) return start(idx);
      setStartIdx(idx);
      setPlayIdx(null);
      playChord(name);
    },
    [sequence, playing, start, playChord],
  );

  const activeSeq = playIdx !== null ? sequence[playIdx] : !playing ? sequence[startIdx] : undefined;
  const activeId = activeSeq?.id ?? null;
  const current = activeSeq ? display(activeSeq.chord) : null;
  const next = playIdx !== null && sequence[playIdx + 1] ? display(sequence[playIdx + 1].chord) : null;

  /* Keep the playing chord in view. */
  useEffect(() => {
    if (!playing || activeId === null) return;
    const el = document.querySelector(`[data-chord-id="${activeId}"]`);
    if (!el) return;
    const r = el.getBoundingClientRect();
    const h = window.innerHeight;
    if (r.top < h * 0.2 || r.bottom > h * 0.6) window.scrollTo({ top: window.scrollY + r.top - h * 0.33, behavior: 'smooth' });
  }, [activeId, playing]);

  /* ---------- keyboard ---------- */
  useEffect(() => {
    const on = (e: KeyboardEvent) => {
      if ((e.target as HTMLElement).closest('input, select, textarea') || e.metaKey || e.ctrlKey) return;
      if (e.code === 'Space') {
        e.preventDefault();
        togglePlay();
      } else if (e.key === ']') set('transpose', prefs.transpose + 1);
      else if (e.key === '[') set('transpose', prefs.transpose - 1);
      else if (e.key === 'Escape') {
        stop();
        setPlayIdx(null);
        setStartIdx(0);
      }
    };
    addEventListener('keydown', on);
    return () => removeEventListener('keydown', on);
  }, [togglePlay, prefs.transpose, set, stop]);

  const [showVideo, setShowVideo] = useState(false);
  const [more, setMore] = useState(false);
  const active = playing || playingTab !== null;

  const sameKind = song.source.kind === 'ug' ? song.source.versions.filter((v) => viewLabel(v.type) === viewLabel(song.type)) : [];
  const facts = [
    soundingKey && `key ${keyName(soundingKey).toLowerCase()}${song.keyFromSource ? '' : ' (est.)'}`,
    `${song.bpm} bpm`,
    song.beatsPerBar !== 4 && `${song.beatsPerBar}/4`,
    song.tuningName.replace(/\s+/g, ' ') !== 'E A D G B E' && `tuning ${song.tuningName}`,
    song.difficulty && song.difficulty.toLowerCase(),
  ].filter(Boolean);

  return (
    <div className={`page song ${active ? 'is-playing' : ''}`} style={{ ['--fs' as string]: prefs.font }}>
      <SongHeader title={title} artist={song.artist} views={views} current={href} />

      <div className="config" role="toolbar" aria-label="Song settings">
        {!isTabSong && (
          <>
            <Step label="transpose" value={prefs.transpose > 0 ? `+${prefs.transpose}` : String(prefs.transpose)} onDown={() => set('transpose', prefs.transpose - 1)} onUp={() => set('transpose', prefs.transpose + 1)} />
            <Step label="capo" value={String(capo)} onDown={() => set('capo', Math.max(0, capo - 1))} onUp={() => set('capo', Math.min(9, capo + 1))} />
            <button className={`opt ${prefs.simplify ? 'on' : ''}`} onClick={() => set('simplify', !prefs.simplify)} aria-pressed={prefs.simplify} title="Plain major and minor chords only">
              simplify
            </button>
          </>
        )}
        <Step label="text" value="" onDown={() => set('font', Math.max(0.8, +(prefs.font - 0.1).toFixed(1)))} onUp={() => set('font', Math.min(1.6, +(prefs.font + 0.1).toFixed(1)))} />
        <button className={`opt ${more ? 'on' : ''}`} onClick={() => setMore(!more)} aria-expanded={more}>
          more
        </button>
      </div>
      {more && (
        <div className="config sub">
          {!isTabSong && (
            <button className={`opt ${prefs.lefty ? 'on' : ''}`} onClick={() => set('lefty', !prefs.lefty)} aria-pressed={prefs.lefty}>
              left-handed
            </button>
          )}
          {sameKind.length > 1 && (
            <label className="opt select">
              version
              <select value={song.id} onChange={(e) => (location.hash = hrefFor.ug(e.target.value))}>
                {sameKind.map((v) => (
                  <option key={v.url} value={v.url}>
                    {v.version} · ★{v.rating.toFixed(1)} ({v.votes})
                  </option>
                ))}
              </select>
            </label>
          )}
          {(prefs.transpose !== 0 || prefs.capo !== null) && (
            <button className="opt" onClick={() => setPrefs((p) => ({ ...p, transpose: 0, capo: null }))}>
              reset key
            </button>
          )}
          {song.source.kind === 'ug' && (
            <a className="opt" href={song.source.url} target="_blank" rel="noreferrer">
              source ↗
            </a>
          )}
        </div>
      )}

      <p className="facts">
        {facts.join(' · ')}
        {capo > 0 && <span className="capo-note"> · capo {capo}</span>}
      </p>
      {tip && (
        <p className="tip">
          <span className="tip-label">easier</span> capo {tip.capo} and play {tip.shapes.slice(0, 5).join(' ')}
          <button className="link accent" onClick={() => setPrefs((p) => ({ ...p, capo: tip.capo, transpose: 0 }))}>
            use this
          </button>
        </p>
      )}

      {shown.length > 0 && !isTabSong && (
        <div className="shapes" aria-label="Chord shapes">
          {shown.map((c) => (
            <button
              key={c}
              className={`shape ${current === c && active ? 'on' : ''}`}
              onClick={() => playChord(c)}
              onContextMenu={(e) => {
                e.preventDefault();
                setVariant((v) => ({ ...v, [c]: (v[c] ?? 0) + 1 }));
              }}
              title="Click to hear it · right-click for another shape"
            >
              <span className="shape-name">{c}</span>
              <ChordDiagram name={c} shape={shapeFor(c)} size={0.85} lefty={prefs.lefty} showFingers={false} />
            </button>
          ))}
        </div>
      )}

      {!isTabSong && pattern && (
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
      )}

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
      </article>

      {showVideo && <YouTube query={`${song.artist} ${song.title} official audio`} onClose={() => setShowVideo(false)} />}

      <Player
        playing={active}
        onToggle={togglePlay}
        bpm={bpm}
        onBpm={(b) => set('bpm', Math.max(30, Math.min(240, b)))}
        video={showVideo}
        onVideo={() => setShowVideo(!showVideo)}
        options={
          isTabSong ? null : (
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
          )
        }
      >
        {isTabSong ? (
          <span className="now-hint">{playingTab !== null ? `tab ${playingTab + 1} of ${tabCount}` : 'plays the tab with a cursor'}</span>
        ) : (
          <span className="now">
            <b className={counting ? 'count' : ''}>{counting ? (beat ?? 0) + 1 : current ?? '–'}</b>
            {next && !counting && <span className="next">→ {next}</span>}
            {!playing && !counting && <span className="next">space to play</span>}
            <span className="beats" aria-hidden="true">
              {Array.from({ length: song.beatsPerBar }, (_, i) => (
                <i key={i} className={beat === i ? 'on' : ''} />
              ))}
            </span>
          </span>
        )}
      </Player>
    </div>
  );
}

function countLabel(i: number, division: number) {
  const perBeat = Math.max(1, division / 4);
  if (i % perBeat === 0) return String(Math.floor(i / perBeat) + 1);
  return perBeat === 4 ? ['', 'e', '&', 'a'][i % 4] : '&';
}

function Step({ label, value, onDown, onUp }: { label: string; value: string; onDown: () => void; onUp: () => void }) {
  return (
    <span className="opt step">
      {label}
      <button onClick={onDown} aria-label={`${label} down`}>
        −
      </button>
      {value && <span className="val">{value}</span>}
      <button onClick={onUp} aria-label={`${label} up`}>
        +
      </button>
    </span>
  );
}

/** The slim bar at the bottom: play, what's sounding now, tempo, and a few options behind "⋯". */
export function Player({
  playing,
  onToggle,
  bpm,
  onBpm,
  bpmLabel = 'bpm',
  video,
  onVideo,
  options,
  children,
}: {
  playing: boolean;
  onToggle: () => void;
  bpm: number;
  onBpm: (bpm: number) => void;
  bpmLabel?: string;
  video: boolean;
  onVideo: () => void;
  options: React.ReactNode;
  children: React.ReactNode;
}) {
  const [open, setOpen] = useState(false);
  return (
    <div className="player" role="region" aria-label="Player">
      {open && (
        <div className="pop">
          {options}
          <div className="pop-row">
            <button className={`opt ${video ? 'on' : ''}`} onClick={onVideo} aria-pressed={video}>
              original recording
            </button>
          </div>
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
      <span className="tempo">
        <button onClick={() => onBpm(bpm - 5)} aria-label="Slower">
          −
        </button>
        <span>
          {bpm}
          <small> {bpmLabel}</small>
        </span>
        <button onClick={() => onBpm(bpm + 5)} aria-label="Faster">
          +
        </button>
      </span>
      <button className={`more ${open ? 'on' : ''}`} onClick={() => setOpen(!open)} aria-label="Player options" aria-expanded={open}>
        ⋯
      </button>
    </div>
  );
}
