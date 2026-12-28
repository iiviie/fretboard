/**
 * The tab under a video: six still strings and a playhead, and one strip of fret numbers sliding
 * past it, each where it's played in the video. Drag it (a finger does too) or click a note to go
 * there. While it plays only the strip's transform changes; the notes sounding light up.
 */
import { forwardRef, memo, useImperativeHandle, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { bendWord, fretWidth, links, paceOf, stringNames, type Link, type Strike, type VideoNote } from '../lib/videoTab';

export interface VideoTapeHandle {
  moveTo: (t: number) => void;
}

export interface Loop {
  from: number;
  /** null: its end isn't chosen yet. */
  to: number | null;
}

/** Room over the highest string (bends, hammer-ons) and under the lowest (the seconds). */
const ABOVE = 30;
const BELOW = 30;
/** The strip is drawn in pieces this wide: lighting a note repaints its own piece, not the whole tab. */
const PIECE = 1600;
/** A press that moves less than this is a click. */
const CLICK_PX = 5;

interface Look {
  /** Seconds → px on the strip, and a string → px from the top. */
  x: (t: number) => number;
  y: (s: number) => number;
  gap: number;
}

/** How far a slide's line slants, px either side of its string. */
const SLANT = 5;

/** "h" or "p" over an arc from the note before. A slide out of nowhere: a short slanted stroke. */
function LinkMark({ l, k }: { l: Link; k: Look }) {
  const y = k.y(l.string);
  const x1 = k.x(l.to);
  const x0 = l.from === null ? x1 - 22 : k.x(l.from);
  if (l.how === 'slide') {
    // From a note: that note's own line slants into this one (Note).
    if (l.from !== null) return null;
    const b = x1 - l.w1 / 2 - 3;
    return <path className="vt-link" d={`M${b - 13} ${y + SLANT}L${b} ${y - SLANT}`} />;
  }
  const mid = l.from === null ? x1 : (x0 + x1) / 2;
  const h = Math.min(k.gap * 0.32, 9);
  return (
    <>
      {l.from !== null && <path className="vt-link" d={`M${x0} ${y - 9}Q${mid} ${y - 9 - h} ${x1} ${y - 9}`} />}
      <text className="vt-mark" x={mid} y={y - 11 - h / 2}>
        {l.how === 'hammer' ? 'h' : 'p'}
      </text>
    </>
  );
}

/** From one point to another in waves some 9 px long: a string that swings. */
function wavy(x0: number, y0: number, x1: number, y1: number): string {
  const n = Math.max(2, Math.round((x1 - x0) / 4.5));
  const [dx, dy] = [(x1 - x0) / n, (y1 - y0) / n].map((d) => Math.round(d * 100) / 100);
  return `M${x0} ${y0}q${dx / 2} ${dy / 2 - 5} ${dx} ${dy}${`t${dx} ${dy}`.repeat(n - 1)}`;
}

/** A fret number, and a line for as long as it rings: level, slanting into the note it slides to, or in waves with vibrato. */
function Note({ n, t, end, slide, k }: { n: VideoNote; t: number; end: number; slide?: Link; k: Look }) {
  const x = k.x(t);
  const y = k.y(n.string);
  const w = fretWidth(n);
  const ring = x + w / 2 + 3;
  const top = y - Math.min(k.gap * 0.8, 24);
  const word = bendWord(n);
  const lean = slide ? (slide.up ? SLANT : -SLANT) : 0;
  // Too close for a line between them: a short stroke over the gap.
  const stop = slide ? Math.max(k.x(slide.to) - slide.w1 / 2 - 3, ring + 4) : k.x(end);
  return (
    <g className={`vt-note ${n.conf !== undefined && n.conf < 0.5 ? 'faint' : ''}`}>
      {stop > ring + (slide ? 2 : 7) && <path className="vt-ring" d={n.vibrato ? wavy(ring, y + lean, stop, y - lean) : `M${ring} ${y + lean}L${stop} ${y - lean}`} />}
      <text className="vt-fret" x={x} y={y + 5.4}>
        {n.fret}
      </text>
      {n.how === 'bend' && (
        <>
          <path className="vt-link" d={`M${x + w / 2 + 2} ${y - 3}Q${x + w / 2 + 11} ${y - 4} ${x + w / 2 + 11} ${top + 1}m-3 4l3 -4l3 4`} />
          <text className={`vt-mark ${word.endsWith('½') ? 'half' : ''}`} x={x + w / 2 + 11} y={top - 3}>
            {word}
          </text>
        </>
      )}
      {n.how === 'tap' && (
        <text className="vt-mark" x={x} y={y - 11}>
          t
        </text>
      )}
    </g>
  );
}

interface Piece {
  at: number;
  notes: { n: VideoNote; t: number; end: number; slide?: Link }[];
  links: Link[];
}

/** When each note's line stops: as it goes quiet, or where the next one on its string begins. */
function endsOf(list: readonly Strike[]): Map<VideoNote, number> {
  const next = new Map<number, number>();
  const ends = new Map<VideoNote, number>();
  for (let i = list.length - 1; i >= 0; i--)
    for (const n of list[i].notes) {
      ends.set(n, Math.min(n.off, next.get(n.string) ?? Infinity));
      next.set(n.string, list[i].t - 0.03);
    }
  return ends;
}

function pieces(list: readonly Strike[], x: (t: number) => number): Piece[] {
  const ends = endsOf(list);
  const out = new Map<number, Piece>();
  const of = (t: number) => {
    const at = Math.floor(x(t) / PIECE);
    if (!out.has(at)) out.set(at, { at, notes: [], links: [] });
    return out.get(at)!;
  };
  const marks = links(list);
  const slides = new Map(marks.filter((l) => l.how === 'slide' && l.from !== null).map((l) => [`${l.string}|${l.from}`, l]));
  for (const s of list) for (const n of s.notes) of(s.t).notes.push({ n, t: s.t, end: ends.get(n)!, slide: slides.get(`${n.string}|${s.t}`) });
  for (const l of marks) of(l.to).links.push(l);
  return [...out.values()].sort((a, b) => a.at - b.at);
}

/** Everything that slides. Drawn once for a tab and a size; never while it plays. */
const Strip = memo(function Strip({ list, strings, seconds, pace, gap }: { list: readonly Strike[]; strings: number; seconds: number; pace: number; gap: number }) {
  const k: Look = useMemo(() => ({ x: (t) => Math.round(t * pace * 10) / 10, y: (s) => ABOVE + (strings - 1 - s) * gap, gap }), [strings, pace, gap]);
  const drawn = useMemo(() => pieces(list, k.x), [list, k]);
  const height = ABOVE + (strings - 1) * gap + BELOW;
  // Under the strings, the seconds: every one of them, or every other when they'd crowd.
  const every = pace < 70 ? 2 : 1;
  const marks = Array.from({ length: Math.floor(seconds / every) + 1 }, (_, i) => i * every);
  return (
    <>
      <svg className="vt-seconds" width={Math.ceil(seconds * pace)} height={height}>
        {marks.map((s) => (
          <text key={s} className="vt-second" x={k.x(s)} y={height - 6}>
            {Math.floor(s / 60)}:{String(s % 60).padStart(2, '0')}
          </text>
        ))}
      </svg>
      {drawn.map((p) => (
        <svg key={p.at} className="vt-piece" width={PIECE} height={height} viewBox={`${p.at * PIECE} 0 ${PIECE} ${height}`} style={{ left: p.at * PIECE }}>
          {p.links.map((l, i) => (
            <LinkMark key={i} l={l} k={k} />
          ))}
          {p.notes.map((d) => (
            <Note key={`${d.t}|${d.n.string}`} {...d} k={k} />
          ))}
        </svg>
      ))}
    </>
  );
});

/** The beats, when they're known: thin lines that slide under the playhead, so it's never crossed out. */
const Beats = memo(function Beats({ beats, seconds, pace, top, height }: { beats: readonly number[]; seconds: number; pace: number; top: number; height: number }) {
  return (
    <svg width={Math.ceil(seconds * pace)} height={top + height}>
      <path className="vt-beat" d={beats.map((b) => `M${Math.round(b * pace * 10) / 10} ${top}v${height}`).join('')} />
    </svg>
  );
});

export const VideoTape = forwardRef<
  VideoTapeHandle,
  {
    list: readonly Strike[];
    tuning: readonly number[];
    beats: readonly number[];
    seconds: number;
    loop: Loop | null;
    onLoop: (l: Loop) => void;
    /** Go to a moment; `dragging` while the tape is still held. */
    onSeek: (t: number, dragging: boolean) => void;
    onGrab: () => void;
    onDrop: () => void;
  }
>(function VideoTape({ list, tuning, beats, seconds, loop, onLoop, onSeek, onGrab, onDrop }, ref) {
  const box = useRef<HTMLDivElement>(null);
  const strip = useRef<HTMLDivElement>(null);
  const under = useRef<HTMLDivElement>(null);
  const [size, setSize] = useState({ w: 0, h: 0 });
  useLayoutEffect(() => {
    const el = box.current!;
    const measure = () => setSize({ w: el.clientWidth, h: el.clientHeight });
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  const strings = tuning.length;
  const gap = Math.max(17, Math.min(34, Math.floor((size.h - ABOVE - BELOW) / (strings - 1))));
  const head = Math.round(Math.min(230, Math.max(76, size.w * 0.24)));
  const pace = useMemo(() => paceOf(list, size.w < 640 ? 165 : 220), [list, size.w < 640]); // eslint-disable-line react-hooks/exhaustive-deps
  const flat = useMemo(() => {
    const ends = endsOf(list);
    return list.flatMap((s) => s.notes.map((n) => ({ t: s.t, off: ends.get(n)! })));
  }, [list]);
  const longest = useMemo(() => flat.reduce((m, n) => Math.max(m, n.off - n.t), 0), [flat]);

  /* ---------- moving ---------- */
  const at = useRef(0);
  const notes = useRef<Element[]>([]);
  const lit = useRef(new Set<number>());
  const light = (t: number) => {
    const on = new Set<number>();
    let lo = 0;
    let hi = flat.length;
    while (lo < hi) {
      const mid = (lo + hi) >> 1;
      if (flat[mid].t <= t + 0.005) lo = mid + 1;
      else hi = mid;
    }
    for (let i = lo - 1; i >= 0 && flat[i].t >= t - longest; i--) if (flat[i].off > t) on.add(i);
    for (const i of lit.current) if (!on.has(i)) notes.current[i]?.classList.remove('on');
    for (const i of on) if (!lit.current.has(i)) notes.current[i]?.classList.add('on');
    lit.current = on;
  };
  const moveTo = (t: number) => {
    at.current = t;
    for (const el of [strip.current, under.current]) if (el) el.style.transform = `translate3d(${head - t * pace}px,0,0)`;
    light(t);
  };
  useImperativeHandle(ref, () => ({ moveTo }));
  // Another tab or size: the same moment stays under the playhead.
  useLayoutEffect(() => {
    notes.current = [...strip.current!.querySelectorAll('.vt-note')];
    lit.current = new Set();
    moveTo(at.current);
  }, [list, gap, pace, head]); // eslint-disable-line react-hooks/exhaustive-deps

  /* ---------- a click, or a drag ---------- */
  const grab = useRef<{ id: number; x: number; t: number; moved: boolean } | null>(null);
  const within = (t: number) => Math.min(seconds, Math.max(0, t));
  const down = (e: React.PointerEvent) => {
    if (grab.current || (e.pointerType === 'mouse' && e.button !== 0)) return;
    box.current!.setPointerCapture(e.pointerId);
    grab.current = { id: e.pointerId, x: e.clientX, t: at.current, moved: false };
  };
  const move = (e: React.PointerEvent) => {
    const g = grab.current;
    if (!g || g.id !== e.pointerId) return;
    const dx = e.clientX - g.x;
    if (!g.moved && Math.abs(dx) < CLICK_PX) return;
    if (!g.moved) {
      g.moved = true;
      // From here on it follows the finger exactly.
      g.x = e.clientX;
      g.t = at.current;
      onGrab();
      return;
    }
    onSeek(within(g.t - dx / pace), true);
  };
  const up = (e: React.PointerEvent) => {
    const g = grab.current;
    if (!g || g.id !== e.pointerId) return;
    grab.current = null;
    if (g.moved) return onDrop();
    if (e.type !== 'pointerup') return;
    const t = at.current + (e.clientX - box.current!.getBoundingClientRect().left - head) / pace;
    // On a number, or near it: exactly there.
    const near = list.reduce<Strike | null>((best, s) => (Math.abs(s.t - t) * pace < 18 && (!best || Math.abs(s.t - t) < Math.abs(best.t - t)) ? s : best), null);
    onSeek(within(near ? near.t : t), false);
  };

  /* ---------- the loop's two ends ---------- */
  const edge = (which: 'from' | 'to') => {
    const pull = (e: React.PointerEvent<HTMLElement>) => {
      if (!e.currentTarget.hasPointerCapture(e.pointerId) || !loop || loop.to === null) return;
      const t = within(at.current + (e.clientX - box.current!.getBoundingClientRect().left - head) / pace);
      onLoop(which === 'from' ? { from: Math.min(t, loop.to - 0.3), to: loop.to } : { from: loop.from, to: Math.max(t, loop.from + 0.3) });
    };
    return (
      <i
        className={`vt-edge ${which}`}
        onPointerDown={(e) => (e.stopPropagation(), e.currentTarget.setPointerCapture(e.pointerId))}
        onPointerMove={pull}
        onPointerUp={(e) => e.stopPropagation()}
      />
    );
  };

  const height = ABOVE + (strings - 1) * gap + BELOW;
  const y = (s: number) => ABOVE + (strings - 1 - s) * gap;
  return (
    <div className="vt-tape" ref={box} role="group" aria-label="The tab. Drag it to move through the video." onPointerDown={down} onPointerMove={move} onPointerUp={up} onPointerCancel={up}>
      <div className="vt-staff" style={{ height }}>
        {tuning.map((_, s) => (
          <i key={s} className="vt-string" style={{ top: y(s) }} />
        ))}
        {beats.length > 0 && (
          <div className="vt-strip" ref={under}>
            <Beats beats={beats} seconds={seconds} pace={pace} top={ABOVE} height={(strings - 1) * gap} />
          </div>
        )}
        <i className="vt-head" style={{ left: head, top: ABOVE - 14, height: (strings - 1) * gap + 28 }} />
        <div className="vt-strip" ref={strip} style={{ width: Math.ceil(seconds * pace) }}>
          {loop && (
            <div className="vt-loop" style={{ left: loop.from * pace, width: loop.to === null ? 2 : (loop.to - loop.from) * pace }}>
              {loop.to !== null && edge('from')}
              {loop.to !== null && edge('to')}
            </div>
          )}
          <Strip list={list} strings={strings} seconds={seconds} pace={pace} gap={gap} />
        </div>
        {/* What has been played, dimmed by one still veil rather than note by note. */}
        <i className="vt-past" style={{ width: head - 12 }} />
        <i className="vt-far" />
        <div className="vt-names" aria-hidden="true">
          {stringNames(tuning).map((name, s) => (
            <span key={s} style={{ top: y(s) }}>
              {name}
            </span>
          ))}
        </div>
      </div>
    </div>
  );
});
