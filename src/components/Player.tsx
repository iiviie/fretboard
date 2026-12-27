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
  /**
   * Jump to a point, 0..1 (while paused or playing). `scrubbing`: part of a drag (or key presses)
   * still going on; `settle` follows when it ends. A playing synth only moves its cue meanwhile.
   */
  seek: (fraction: number, scrubbing?: boolean) => void;
  /** The drag (or a run of key presses) ended: a playing synth starts again from the cue, once. */
  settle?: () => void;
  /** The line can be used (false while the recording's length isn't known yet). Default true. */
  ready?: boolean;
  /** How far ← → move with keyboard focus on the line, 0..1 (default 5 s, or 2% without a time). */
  step?: number;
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

/** What a screen reader says for a point: "1:42 of 4:50", or the readout's words without a time. */
const valueText = (t: Timeline, f: number) => (t.duration ? `${clock(f * t.duration)} of ${clock(t.duration)}` : t.describe(f));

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
    // The slider's value for assistive tech, kept in step without re-rendering.
    const b = box.current;
    if (b) {
      const now = String(cur.duration ? Math.floor(f * cur.duration) : Math.round(f * 100));
      if (b.getAttribute('aria-valuenow') !== now) {
        b.setAttribute('aria-valuenow', now);
        b.setAttribute('aria-valuetext', valueText(cur, f));
      }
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

  const usable = t.ready !== false;
  const at = (x: number) => {
    const r = box.current!.getBoundingClientRect();
    return clamp01((x - r.left) / r.width);
  };
  // One way out of a drag, however it ends: release, cancel, or the capture lost (window blur…).
  const dragging = useRef(false);
  const end = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!dragging.current) return;
    dragging.current = false;
    if (e.currentTarget.hasPointerCapture(e.pointerId)) e.currentTarget.releasePointerCapture(e.pointerId);
    setDrag(false);
    if (e.type !== 'pointerup' || e.pointerType !== 'mouse') setHover(null);
    tRef.current.settle?.();
  };
  // Keys (only with keyboard focus on the line): a run of presses settles like a drag does.
  const keyTimer = useRef(0);
  useEffect(() => () => clearTimeout(keyTimer.current), []);
  const onKey = (e: React.KeyboardEvent<HTMLDivElement>) => {
    if (!usable || !e.currentTarget.matches(':focus-visible')) return;
    const cur = clamp01(t.at());
    const step = t.step ?? (t.duration ? 5 / t.duration : 0.02);
    const f = e.key === 'ArrowRight' ? cur + step : e.key === 'ArrowLeft' ? cur - step : e.key === 'Home' ? 0 : e.key === 'End' ? 1 : null;
    if (f === null) return;
    // These keys move the line, not the song's own ← → (which stay the page's everywhere else).
    e.preventDefault();
    e.stopPropagation();
    t.seek(clamp01(f), true);
    paint();
    flashTimeline();
    clearTimeout(keyTimer.current);
    keyTimer.current = window.setTimeout(() => tRef.current.settle?.(), 300);
  };

  return (
    <div
      ref={box}
      className={`timeline ${hover !== null || drag ? 'hot' : ''} ${flash !== 'off' ? `swiped ${flash}` : ''} ${usable ? '' : 'waiting'}`}
      role="slider"
      tabIndex={usable ? 0 : -1}
      aria-label="Position in the song"
      aria-disabled={!usable || undefined}
      aria-valuemin={0}
      aria-valuemax={t.duration ? Math.floor(t.duration) : 100}
      onKeyDown={onKey}
      // A click never focuses the line (so ← → stay the page's); Tab does.
      onMouseDown={(e) => e.preventDefault()}
      onPointerDown={(e) => {
        if (e.button !== 0 || !usable) return;
        // No text selection and no focus from a drag.
        e.preventDefault();
        e.currentTarget.setPointerCapture(e.pointerId);
        dragging.current = true;
        setDrag(true);
        const f = at(e.clientX);
        setHover(f);
        t.seek(f, true);
        paint();
      }}
      onPointerMove={(e) => {
        if (!usable) return;
        const f = at(e.clientX);
        setHover(f);
        if (dragging.current && e.currentTarget.hasPointerCapture(e.pointerId)) {
          t.seek(f, true);
          paint();
        }
      }}
      onPointerUp={end}
      onPointerCancel={end}
      onLostPointerCapture={end}
      onPointerLeave={() => !dragging.current && setHover(null)}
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
  says = null,
  waiting = false,
  keys,
  children,
}: {
  playing: boolean;
  onToggle: () => void;
  right: React.ReactNode;
  timeline?: Timeline;
  section?: string | null;
  /** Why nothing is heard, in a few words beside the button that was pressed (in place of the beat and the section). */
  says?: string | null;
  /** …and it's on its way: the words breathe. */
  waiting?: boolean;
  /** The keyboard shortcuts, shown on the play button's hint. */
  keys: string;
  children: React.ReactNode;
}) {
  const elapsed = useRef<HTMLSpanElement>(null);
  return (
    <div className={`player ${says ? 'saying' : ''}`} role="region" aria-label="Player">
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
        {section && !says && <span className="p-section">{section}</span>}
        {timeline && timeline.duration > 0 && (
          <span className="p-time" aria-label="Time" style={{ '--digits': clock(timeline.duration).length } as React.CSSProperties}>
            <span ref={elapsed}>{clock(clamp01(timeline.at()) * timeline.duration)}</span>
            <span className="p-total"> / {clock(timeline.duration)}</span>
          </span>
        )}
        {says && (
          <span className={`p-says ${waiting ? 'pulse-soft' : ''}`} role="status">
            {says}
          </span>
        )}
        <div className="p-right">{right}</div>
      </div>
    </div>
  );
}

/** The synth's tempo: − 112 bpm +. */
export function Tempo({ bpm, onBpm, label = 'bpm', guess = false, source }: { bpm: number; onBpm: (b: number) => void; label?: string; guess?: boolean; source?: string }) {
  return (
    <Hint title="tempo" text={<>How fast the synth plays, in beats per minute. − and + change it by 5.{source && <> {source}</>}</>} side="top">
      <span className="tempo">
        <button className="text-btn" onClick={() => onBpm(bpm - 5)} aria-label="Slower">
          −
        </button>
        <span className={guess ? 'tempo-guess' : undefined}>
          {guess && '~'}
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
