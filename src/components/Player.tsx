/**
 * The transport under the song, shared by the chords and the tab page: a thin timeline to click
 * or drag through (sections ticked on it, the loop drawn brighter, a readout of what's at the
 * pointer), and one row of text under it: play, what's sounding, the beat, the section, the time,
 * and the mix and speed (or the synth's tempo) at the right. No box: it belongs to the page.
 */
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { Hint } from './Controls';
import { useFrames } from './recording';

const RATES = [1, 0.75, 0.5];

/** 102 → "1:42". */
export const clock = (s: number) => {
  const t = Math.max(0, Math.floor(s));
  return `${Math.floor(t / 60)}:${String(t % 60).padStart(2, '0')}`;
};

export interface Timeline {
  /** Seconds the line stands for (the recording); 0 for the synth, which shows no time. */
  duration: number;
  /** Where playback is now, 0..1. Read every frame while playing, and on every render. */
  at: () => number;
  /** Jump to a point, 0..1 (while paused or playing). */
  seek: (fraction: number) => void;
  /** What is at a point, for the readout over the pointer ("1:42 · chorus · Bm"). */
  describe: (fraction: number) => string;
  /** Section starts, ticked on the line. */
  marks: { at: number; label: string }[];
  /** The loop, drawn brighter. */
  loop?: { from: number; to: number } | null;
  /** The stretch the page covers (a tab's part of the recording), a shade lighter than the rest. */
  span?: { from: number; to: number } | null;
}

const clamp01 = (v: number) => Math.min(1, Math.max(0, Number.isFinite(v) ? v : 0));

/** A swipe over the song moved the playhead: the timeline shows where to, as on hover. */
const SWIPED = 'fretboard:swiped';
export const flashTimeline = () => dispatchEvent(new Event(SWIPED));

/** The section the playhead is in: from its mark to the next one (or the end). */
function sectionSpan(marks: Timeline['marks'], f: number): { from: number; to: number } | null {
  let from = -1;
  let to = 1;
  for (const m of marks) {
    if (m.at <= f + 1e-9 && m.at > from) from = m.at;
  }
  if (from < 0) return null;
  for (const m of marks) if (m.at > from + 1e-9 && m.at < to) to = m.at;
  return { from, to };
}

/** The line: played part amber, sections ticked; scrub it with a click or a drag (pointer capture). */
function TimelineBar({ t, playing, elapsed }: { t: Timeline; playing: boolean; elapsed: React.RefObject<HTMLSpanElement> }) {
  const box = useRef<HTMLDivElement>(null);
  const fill = useRef<HTMLDivElement>(null);
  const dot = useRef<HTMLDivElement>(null);
  const read = useRef<HTMLDivElement>(null);
  /** The readout's text during a swipe: written each frame, outside React (it never renders children into it). */
  const readText = useRef<HTMLSpanElement>(null);
  const sec = useRef<HTMLElement>(null);
  const [hover, setHover] = useState<number | null>(null);
  const [drag, setDrag] = useState(false);
  // A swipe over the song: the dot and the readout show where it went, then fade.
  const [flash, setFlash] = useState<'off' | 'on' | 'fading'>('off');
  const tRef = useRef(t);
  tRef.current = t;
  const hoverRef = useRef(hover);
  hoverRef.current = hover;
  const flashRef = useRef(flash);
  flashRef.current = flash;

  // The readout stays inside the line's ends, however near an end the point is.
  const place = (f: number) => {
    const r = read.current;
    const b = box.current;
    if (!r || !b) return;
    const w = b.clientWidth;
    const half = r.offsetWidth / 2;
    r.style.left = `${Math.min(w - half, Math.max(half, f * w))}px`;
  };

  const paint = useCallback(() => {
    const cur = tRef.current;
    const f = clamp01(cur.at());
    if (fill.current) fill.current.style.transform = `scaleX(${f})`;
    if (dot.current) dot.current.style.left = `${f * 100}%`;
    if (sec.current) {
      const span = sectionSpan(cur.marks, f);
      sec.current.style.display = span ? '' : 'none';
      if (span) {
        sec.current.style.left = `${span.from * 100}%`;
        sec.current.style.width = `${(span.to - span.from) * 100}%`;
      }
    }
    if (elapsed.current && cur.duration) {
      const s = clock(f * cur.duration);
      if (elapsed.current.textContent !== s) elapsed.current.textContent = s;
    }
    if (flashRef.current !== 'off' && hoverRef.current === null && readText.current) {
      const s = cur.describe(f);
      if (readText.current.textContent !== s) readText.current.textContent = s;
      place(f);
    }
  }, [elapsed]);
  useFrames(playing || drag || flash !== 'off', paint);
  useLayoutEffect(paint);

  useEffect(() => {
    let fade = 0;
    let off = 0;
    const on = () => {
      clearTimeout(fade);
      clearTimeout(off);
      setFlash('on');
      fade = window.setTimeout(() => setFlash('fading'), 700);
      off = window.setTimeout(() => setFlash('off'), 1000);
    };
    addEventListener(SWIPED, on);
    return () => {
      removeEventListener(SWIPED, on);
      clearTimeout(fade);
      clearTimeout(off);
    };
  }, []);

  useLayoutEffect(() => {
    if (hover !== null) place(hover);
  }, [hover]);

  const at = (x: number) => {
    const r = box.current!.getBoundingClientRect();
    return clamp01((x - r.left) / r.width);
  };
  const end = (e: React.PointerEvent<HTMLDivElement>) => {
    if (e.currentTarget.hasPointerCapture(e.pointerId)) e.currentTarget.releasePointerCapture(e.pointerId);
    setDrag(false);
    if (e.type === 'pointercancel' || e.pointerType !== 'mouse') setHover(null);
  };

  return (
    <div
      ref={box}
      className={`timeline ${hover !== null || drag ? 'hot' : ''} ${flash !== 'off' ? `swiped ${flash}` : ''}`}
      onPointerDown={(e) => {
        if (e.button !== 0) return;
        e.currentTarget.setPointerCapture(e.pointerId);
        setDrag(true);
        const f = at(e.clientX);
        setHover(f);
        t.seek(f);
        paint();
      }}
      onPointerMove={(e) => {
        const f = at(e.clientX);
        setHover(f);
        if (drag && e.currentTarget.hasPointerCapture(e.pointerId)) {
          t.seek(f);
          paint();
        }
      }}
      onPointerUp={end}
      onPointerCancel={end}
      onPointerLeave={() => !drag && setHover(null)}
    >
      <div className="tl-line">
        {t.span && <i className="tl-span" style={{ left: `${t.span.from * 100}%`, width: `${(t.span.to - t.span.from) * 100}%` }} />}
        {t.marks.length > 0 && <i className="tl-sec" ref={sec} />}
        <div className="tl-fill" ref={fill} />
        {t.loop && <i className="tl-loop" style={{ left: `${t.loop.from * 100}%`, width: `${Math.max(0.004, t.loop.to - t.loop.from) * 100}%` }} />}
        {t.marks.map((m, i) => (
          <i key={i} className="tl-tick" style={{ left: `${m.at * 100}%` }} />
        ))}
      </div>
      <div className="tl-dot" ref={dot} />
      {(hover !== null || flash !== 'off') && (
        <div className="tl-read" ref={read} role="tooltip">
          {hover !== null ? t.describe(hover) : <span ref={readText} />}
        </div>
      )}
    </div>
  );
}

/**
 * The transport. `children`: what is sounding (the chord and the next one, or the bar), with
 * the beat. `section`: the part of the song it's in, when known. `right`: mix, speed or tempo.
 */
export function Player({
  playing,
  onToggle,
  right,
  timeline,
  section,
  keys,
  children,
}: {
  playing: boolean;
  onToggle: () => void;
  right: React.ReactNode;
  timeline?: Timeline;
  section?: string | null;
  /** The keyboard shortcuts, shown on the play button's hint. */
  keys: string;
  children: React.ReactNode;
}) {
  const elapsed = useRef<HTMLSpanElement>(null);
  return (
    <div className="player" role="region" aria-label="Player">
      {timeline ? <TimelineBar t={timeline} playing={playing} elapsed={elapsed} /> : <div className="timeline idle" aria-hidden="true"><div className="tl-line" /></div>}
      <div className="transport">
        <Hint title={playing ? 'pause' : 'play'} text={keys} side="top">
          <button className="play" onClick={onToggle} aria-label={playing ? 'Pause' : 'Play'}>
            {playing ? (
              <svg viewBox="0 0 16 16" width="12" height="12" aria-hidden="true">
                <rect x="3.5" y="2.5" width="3" height="11" rx="1" fill="currentColor" />
                <rect x="9.5" y="2.5" width="3" height="11" rx="1" fill="currentColor" />
              </svg>
            ) : (
              <svg viewBox="0 0 16 16" width="12" height="12" aria-hidden="true">
                <path d="M5 2.8v10.4a.6.6 0 0 0 .9.5l8.3-5.2a.6.6 0 0 0 0-1L5.9 2.3a.6.6 0 0 0-.9.5z" fill="currentColor" />
              </svg>
            )}
          </button>
        </Hint>
        <div className="player-now">{children}</div>
        {section && <span className="p-section">{section}</span>}
        {timeline && timeline.duration > 0 && (
          <span className="p-time" aria-label="Time">
            <span ref={elapsed}>{clock(clamp01(timeline.at()) * timeline.duration)}</span>
            <span className="p-total"> / {clock(timeline.duration)}</span>
          </span>
        )}
        <div className="p-right">{right}</div>
      </div>
    </div>
  );
}

/** The synth's tempo: − 112 bpm +. */
export function Tempo({ bpm, onBpm, label = 'bpm' }: { bpm: number; onBpm: (b: number) => void; label?: string }) {
  return (
    <Hint title="tempo" text="How fast the synth plays, in beats per minute. − and + change it by 5." side="top">
      <span className="tempo">
        <button className="text-btn" onClick={() => onBpm(bpm - 5)} aria-label="Slower">
          −
        </button>
        <span>
          {bpm}
          <small> {label}</small>
        </span>
        <button className="text-btn" onClick={() => onBpm(bpm + 5)} aria-label="Faster">
          +
        </button>
      </span>
    </Hint>
  );
}

/** Playback speed of the recording: 1×, 0.75×, 0.5×, round and round. */
export function Rate({ rate, onRate }: { rate: number; onRate: (r: number) => void }) {
  return (
    <Hint title="speed" text="Slows the recording down without changing its pitch: 1×, 0.75×, 0.5×." side="top">
      <button className="text-btn rate" onClick={() => onRate(RATES[(RATES.indexOf(rate) + 1) % RATES.length])} aria-label={`Speed ${rate}×. Click for slower`}>
        {rate === 1 ? '1×' : `${rate}×`}
        <small> speed</small>
      </button>
    </Hint>
  );
}
