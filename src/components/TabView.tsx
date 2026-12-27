import { useEffect, useMemo, useRef, useState } from 'react';
import { audio, hushStrings, pluck } from '../lib/audio';
import { leaveFloor, takeFloor } from '../lib/floor';
import { TabPlayer } from '../lib/practice';
import { parseTab, splitSystems } from '../lib/tabs';
import { pcName } from '../lib/music';

interface Props {
  lines: string[];
  tuning: number[];
  bpm: number;
  playing: boolean;
  onToggle: (on: boolean) => void;
  onEnd: () => void;
}

const COL = 9.5; // px per tab column
const ROW = 17; // px between strings
const PAD_L = 30;

/** ASCII tab drawn as a proper staff, playable with a moving cursor. */
export default function TabView({ lines, tuning, bpm, playing, onToggle, onEnd }: Props) {
  const tab = useMemo(() => parseTab(lines), [lines]);
  const wrap = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(700);
  const [cursor, setCursor] = useState<number | null>(null);
  const player = useRef<TabPlayer | null>(null);
  const endRef = useRef(onEnd);
  endRef.current = onEnd;
  const toggleRef = useRef(onToggle);
  toggleRef.current = onToggle;

  useEffect(() => {
    const el = wrap.current;
    if (!el) return;
    const ro = new ResizeObserver(([e]) => setWidth(e.contentRect.width));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  // A label the text got wrong ("B|" written for the top string too: two neighbours never share a
  // name) is the sheet tuning's.
  const labels = tab.labels.map((l, i) => (l && !(i > 0 && l.toLowerCase() === tab.labels[i - 1]?.toLowerCase()) ? l : pcName(tuning[i] ?? 40)));
  const strings = tab.rows.length;
  const tunings = strings === tuning.length ? tuning : tuning.slice(-strings);

  useEffect(() => {
    if (!playing) {
      player.current?.stop();
      return;
    }
    const p = new TabPlayer(
      tab,
      { bpm, colsPerBeat: 4, tuning: tunings, loop: false, click: false },
      (c) => setCursor(c),
      () => {
        setCursor(null);
        endRef.current();
      },
    );
    player.current = p;
    // One thing sounds at a time: whatever else starts stops this one.
    const stop = () => toggleRef.current(false);
    takeFloor(stop, true);
    p.start(cursor && cursor < tab.width - 1 ? cursor : 0);
    return () => {
      p.stop();
      hushStrings();
      leaveFloor(stop);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [playing, tab]);

  useEffect(() => {
    if (player.current) player.current.opts.bpm = bpm;
  }, [bpm]);

  const maxCols = Math.max(16, Math.floor((width - PAD_L - 8) / COL));
  const systems = splitSystems(tab, maxCols);

  const audition = (col: number) => {
    audio();
    const ev = tab.events.reduce((best, e) => (Math.abs(e.col - col) < Math.abs(best.col - col) ? e : best), tab.events[0]);
    if (!ev) return;
    setCursor(ev.col);
    const t = audio().currentTime + 0.02;
    ev.notes.forEach((n) => pluck((tunings[n.string] ?? 40) + n.fret, t, 0.45, 1.6));
  };

  return (
    <div className={`tab-block ${playing ? 'playing' : ''}`} ref={wrap}>
      <div className="tab-tools">
        <button className="link accent" onClick={() => onToggle(!playing)} aria-label={playing ? 'Pause tab' : 'Play tab'}>
          {playing ? 'pause' : 'play'}
        </button>
        <span>click a note to hear it</span>
        {tab.repeat > 1 && <span className="tab-repeat">plays ×{tab.repeat}</span>}
      </div>
      {systems.map((sys, si) => {
        const cols = sys.to - sys.from;
        // Justify full lines to the box width; leave a short last line at natural spacing.
        const fill = (width - PAD_L - 8) / cols;
        const cw = si < systems.length - 1 || fill < COL * 1.25 ? Math.min(COL * 1.8, Math.max(COL, fill)) : COL;
        const w = PAD_L + cols * cw + 8;
        const h = ROW * (strings - 1) + 28;
        const y = (s: number) => 14 + ROW * (strings - 1 - s);
        const x = (c: number) => PAD_L + (c - sys.from) * cw + cw / 2;
        const events = tab.events.filter((e) => e.col >= sys.from && e.col < sys.to);
        const cursorHere = cursor !== null && cursor >= sys.from && cursor < sys.to;
        return (
          <svg
            key={si}
            className="tab-svg"
            width={w}
            height={h}
            viewBox={`0 0 ${w} ${h}`}
            onClick={(e) => {
              const r = e.currentTarget.getBoundingClientRect();
              const col = Math.floor(((e.clientX - r.left) * (w / r.width) - PAD_L) / cw) + sys.from;
              audition(col);
            }}
            role="img"
            aria-label="Guitar tablature"
          >
            {labels.map((l, s) => (
              <text key={'l' + s} x={10} y={y(s) + 4} className="tab-label" textAnchor="middle">
                {l}
              </text>
            ))}
            {Array.from({ length: strings }, (_, s) => (
              <line key={'s' + s} x1={PAD_L - 6} x2={w - 6} y1={y(s)} y2={y(s)} className="tab-line" />
            ))}
            <line x1={PAD_L - 6} x2={PAD_L - 6} y1={y(strings - 1)} y2={y(0)} className="tab-bar" />
            {tab.bars
              .filter((b) => b >= sys.from && b < sys.to)
              .map((b) => (
                <line key={'b' + b} x1={x(b)} x2={x(b)} y1={y(strings - 1)} y2={y(0)} className="tab-bar" />
              ))}
            {cursorHere && <rect x={x(cursor!) - cw * 0.7} y={4} width={cw * 1.4} height={h - 8} rx={4} className="tab-cursor" />}
            {events.map((e) =>
              e.notes.map((n) => {
                const label = String(n.fret);
                const on = cursor === e.col;
                const nw = label.length > 1 ? 17 : 12;
                return (
                  <g key={`${e.col}-${n.string}`} className={on ? 'tab-note on' : 'tab-note'}>
                    <rect x={x(e.col) - nw / 2 + (label.length > 1 ? cw / 2 : 0)} y={y(n.string) - 7.5} width={nw} height={15} rx={4} />
                    <text x={x(e.col) + (label.length > 1 ? cw / 2 : 0)} y={y(n.string) + 4} textAnchor="middle">
                      {label}
                    </text>
                    {n.tech && (
                      <text x={x(e.col) + (label.length > 1 ? cw * 1.5 : cw) + 2} y={y(n.string) - 6} className="tab-tech" textAnchor="middle">
                        {n.tech}
                      </text>
                    )}
                  </g>
                );
              }),
            )}
          </svg>
        );
      })}
    </div>
  );
}
