import { forwardRef, memo, useCallback, useEffect, useImperativeHandle, useMemo, useRef, useState } from 'react';
import { learningFor } from '../data/library';
import { audio, pluck } from '../lib/audio';
import { scoreFromFlat, type Score, type ScoreEvent } from '../lib/flat';
import { pcName } from '../lib/music';
import { ScorePlayer } from '../lib/practice';
import { hrefFor } from '../lib/routes';
import { layoutScore, xOfBeat, type Row } from '../lib/scoreLayout';
import { pushRecent, saveSongPrefs, songPrefs } from '../lib/storage';
import { Player } from './SongPage';
import SongHeader from './SongHeader';
import YouTube from './YouTube';

function useScore(id: string, key?: string) {
  const [score, setScore] = useState<Score | null>(null);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    const ctl = new AbortController();
    fetch(`/api/flat?id=${encodeURIComponent(id)}${key ? `&key=${encodeURIComponent(key)}` : ''}`, { signal: ctl.signal })
      .then(async (r) => {
        const body = await r.json();
        if (!r.ok) throw new Error(body.error || `request failed (${r.status})`);
        setScore(scoreFromFlat(id, body.meta, body.score));
      })
      .catch((e) => !ctl.signal.aborted && setError(e.message));
    return () => ctl.abort();
  }, [id, key]);
  return { score, error };
}

export default function ScorePage({ id, sharingKey }: { id: string; sharingKey?: string }) {
  const { score, error } = useScore(id, sharingKey);
  if (error)
    return (
      <div className="page">
        <p className="note">couldn’t open this score: {error}</p>
      </div>
    );
  if (!score)
    return (
      <div className="page">
        <p className="note pulse">loading…</p>
      </div>
    );
  return <ScoreView score={score} href={hrefFor.flat(id, sharingKey)} />;
}

interface Prefs {
  bpm: number | null;
  click: boolean;
}

const SPEEDS = [0.5, 0.75, 1];

function ScoreView({ score, href }: { score: Score; href: string }) {
  const learning = learningFor(href);
  const title = learning?.title ?? score.title.replace(/\s+tabs?$/i, '');
  const artist = learning?.artist ?? score.artist;
  const [prefs, setPrefs] = useState<Prefs>(() => songPrefs('flat:' + score.id, { bpm: null, click: false }));
  useEffect(() => saveSongPrefs('flat:' + score.id, prefs), [score.id, prefs]);
  useEffect(() => pushRecent({ href, title, artist, type: 'tab' }), [href, title, artist]);
  const bpm = prefs.bpm ?? score.bpm;
  // Looping is for the moment, so it isn't remembered.
  const [loopBars, setLoopBars] = useState(0);

  const [cue, setCue] = useState(0);
  const [playing, setPlaying] = useState(false);
  const [now, setNow] = useState<{ bar: number; beat: number; ev: number } | null>(null);
  const [showVideo, setShowVideo] = useState(false);
  const tab = useRef<TabHandle>(null);
  const player = useRef<ScorePlayer | null>(null);

  const events = useMemo(() => score.measures.flatMap((m) => m.events), [score]);
  const cueBar = Math.max(0, score.measures.findIndex((m) => cue >= m.start && cue < m.start + m.beats));
  const loop = useMemo(() => {
    if (!loopBars) return null;
    const from = score.measures[cueBar].start;
    const last = score.measures[Math.min(score.measures.length - 1, cueBar + loopBars - 1)];
    return { from, to: last.start + last.beats };
  }, [loopBars, cueBar, score]);

  const stop = useCallback(() => {
    player.current?.stop();
    setPlaying(false);
  }, []);

  const play = useCallback(
    (from: number) => {
      player.current?.stop();
      const p = new ScorePlayer(events, score.tuning, score.totalBeats, score.beatsPerBar, { bpm, click: prefs.click, loop }, () => {
        setPlaying(false);
        setNow(null);
        tab.current?.moveCursor(null);
      });
      player.current = p;
      p.start(from);
      setPlaying(true);
    },
    [events, score, bpm, prefs.click, loop],
  );

  // Live option changes while playing.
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

  // Follow the audio clock: move the cursor every frame, re-render only when the note changes.
  useEffect(() => {
    if (!playing) return;
    let raf = 0;
    let last = '';
    const frame = () => {
      const pos = player.current?.position() ?? null;
      tab.current?.moveCursor(pos);
      if (pos !== null) {
        const bar = Math.max(0, score.measures.findIndex((m) => pos >= m.start && pos < m.start + m.beats));
        const beat = Math.floor(pos - score.measures[bar].start);
        let ev = -1;
        for (let i = 0; i < events.length && events[i].t <= pos + 1e-6; i++) if (!events[i].rest && pos < events[i].t + events[i].dur) ev = i;
        const key = `${bar}|${beat}|${ev}`;
        if (key !== last) {
          last = key;
          setNow({ bar, beat, ev });
        }
      }
      raf = requestAnimationFrame(frame);
    };
    raf = requestAnimationFrame(frame);
    return () => cancelAnimationFrame(raf);
  }, [playing, score, events]);

  const toggle = useCallback(() => {
    if (playing) {
      const pos = player.current?.position();
      stop();
      if (pos != null) setCue(score.measures[Math.max(0, score.measures.findIndex((m) => pos >= m.start && pos < m.start + m.beats))].start);
    } else play(cue);
  }, [playing, stop, play, cue, score]);

  const seek = useCallback(
    (e: ScoreEvent) => {
      setCue(e.t);
      if (playing) play(e.t);
      else {
        tab.current?.moveCursor(e.t);
        setNow(null);
        audio();
        const t = audio().currentTime + 0.02;
        e.notes.filter((n) => !n.tied).forEach((n) => pluck((score.tuning[n.string] ?? 40) + n.fret, t, 0.45, 1.4));
      }
    },
    [playing, play, score.tuning],
  );

  useEffect(() => {
    if (!playing) tab.current?.moveCursor(cue);
  }, [cue, playing]);

  const toBar = useCallback(
    (d: number) => {
      const i = Math.max(0, Math.min(score.measures.length - 1, cueBar + d));
      const start = score.measures[i].start;
      setCue(start);
      if (playing) play(start);
    },
    [cueBar, score, playing, play],
  );

  useEffect(() => {
    const on = (e: KeyboardEvent) => {
      if ((e.target as HTMLElement).closest('input, select, textarea') || e.metaKey || e.ctrlKey) return;
      if (e.code === 'Space') {
        e.preventDefault();
        toggle();
      } else if (e.key === 'ArrowRight') toBar(1);
      else if (e.key === 'ArrowLeft') toBar(-1);
      else if (e.key === 'Escape') {
        stop();
        setCue(0);
        setNow(null);
      }
    };
    addEventListener('keydown', on);
    return () => removeEventListener('keydown', on);
  }, [toggle, toBar, stop]);

  const set = <K extends keyof Prefs>(k: K, v: Prefs[K]) => setPrefs((p) => ({ ...p, [k]: v }));
  const views = learning?.views ?? [];
  const bar = now?.bar ?? cueBar;
  const speed = bpm / score.bpm;

  return (
    <div className={`page song score ${playing ? 'is-playing' : ''}`}>
      <SongHeader title={title} artist={artist} views={views} current={href} />

      <div className="config" role="toolbar" aria-label="Score settings">
        <span className="opt step">
          speed
          {SPEEDS.map((s) => (
            <button key={s} className={Math.abs(speed - s) < 0.01 ? 'on' : ''} onClick={() => set('bpm', s === 1 ? null : Math.round(score.bpm * s))}>
              {s * 100}%
            </button>
          ))}
        </span>
        <span className="opt step">
          loop
          {[0, 1, 2, 4].map((n) => (
            <button key={n} className={loopBars === n ? 'on' : ''} onClick={() => setLoopBars(n)} title={n ? `Repeat ${n} bar${n > 1 ? 's' : ''} from bar ${cueBar + 1}` : 'No loop'}>
              {n ? `${n} bar${n > 1 ? 's' : ''}` : 'off'}
            </button>
          ))}
        </span>
        <button className={`opt ${prefs.click ? 'on' : ''}`} onClick={() => set('click', !prefs.click)} aria-pressed={prefs.click}>
          click
        </button>
      </div>

      <p className="facts">
        {score.bpm} bpm · {score.beatsPerBar}/{score.beatType} · {score.measures.length} bars · tuning {score.tuning.map((m) => pcName(m)).join(' ')}
        {score.subtitle && <span className="quote"> · “{score.subtitle.replace(/^\(|\)$/g, '').replace(/\s*:\)\s*$/, '')}”</span>}
      </p>
      <p className="tip">
        <span className="tip-label">how</span> click any note to hear it and start there · ← → move a bar · pick a loop to repeat a hard bit
      </p>

      <ScoreTab ref={tab} score={score} current={now?.ev ?? null} loop={loop} onSeek={seek} />

      <p className="source">
        tab {score.arranger ? `by ${score.arranger} ` : ''}on{' '}
        <a href={`https://flat.io/score/${score.id}`} target="_blank" rel="noreferrer">
          flat.io ↗
        </a>
      </p>

      {showVideo && <YouTube query={`${artist} ${title} official audio`} onClose={() => setShowVideo(false)} />}

      <Player playing={playing} onToggle={toggle} bpm={bpm} onBpm={(b) => set('bpm', Math.max(30, Math.min(220, b)))} video={showVideo} onVideo={() => setShowVideo(!showVideo)} options={null}>
        <span className="now">
          <b className="bar-no">
            bar {bar + 1}
            <small> / {score.measures.length}</small>
          </b>
          <span className="beats" aria-hidden="true">
            {Array.from({ length: score.beatsPerBar }, (_, i) => (
              <i key={i} className={playing && now?.beat === i ? 'on' : ''} />
            ))}
          </span>
          {!playing && <span className="next">space to play</span>}
        </span>
      </Player>
    </div>
  );
}

/* ------------------------------------------------------------------ */

interface TabHandle {
  moveCursor: (beat: number | null) => void;
}

const LEFT = 26;
const TOP = 20;
const ROW = 14;
const STEM = 20;

const ScoreTab = memo(
  forwardRef<TabHandle, { score: Score; current: number | null; loop: { from: number; to: number } | null; onSeek: (e: ScoreEvent) => void }>(function ScoreTab(
    { score, current, loop, onSeek },
    ref,
  ) {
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
    const currentEvent = current !== null ? events[current] : null;
    const strings = score.tuning.length;
    const y = (s: number) => TOP + 8 + (strings - 1 - s) * ROW;
    const staffBottom = y(0);
    const height = staffBottom + 14 + STEM + 10;
    const labels = score.tuning.map((m, i) => (i === strings - 1 ? pcName(m).toLowerCase() : pcName(m)));

    useImperativeHandle(
      ref,
      () => ({
        moveCursor(beat) {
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
            const el = cursors.current[rowHit]?.parentElement;
            if (el) {
              const r = el.getBoundingClientRect();
              if (r.top < 90 || r.bottom > innerHeight - 110) scrollTo({ top: scrollY + r.top - innerHeight * 0.3, behavior: 'smooth' });
            }
          }
        },
      }),
      [rows],
    );

    return (
      <div className="score-tab" ref={wrap}>
        {rows.map((row, ri) => (
          <div key={ri} className="score-row">
            <RowSvg row={row} width={width} height={height} y={y} labels={labels} strings={strings} staffBottom={staffBottom} current={currentEvent} loop={loop} onSeek={onSeek} />
            <div className="cursor" ref={(el) => (cursors.current[ri] = el)} style={{ top: TOP - 2, height: staffBottom - TOP + 12 }} />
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
  y,
  labels,
  strings,
  staffBottom,
  current,
  loop,
  onSeek,
}: {
  row: Row;
  width: number;
  height: number;
  y: (s: number) => number;
  labels: string[];
  strings: number;
  staffBottom: number;
  current: ScoreEvent | null;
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
          .map((p) => <rect key={'l' + p.m.index} x={p.x} y={TOP - 4} width={p.w} height={staffBottom - TOP + 16} className="loop-bg" />)}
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
          <text x={p.x + 3} y={TOP - 6} className="t-num">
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
        const on = current === p.e;
        return (
          <g key={'e' + i} className={on ? 'ev on' : 'ev'}>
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
