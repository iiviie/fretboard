/**
 * Sideways swipes over the song or the player move the playhead (see lib/swipe for the feel).
 * Both song pages use it the same way:
 *
 *   const [swipe, setSwipe] = useSwipeMode();          // 'notes' | 'seconds' | 'off', remembered
 *   useSwipe(centre, swipe, '.sheet-window, .player', { step: (n) => …, seconds: (s) => … });
 *   <SwipeRow mode={swipe} onChange={setSwipe} unit="chord" />   // in the setup's view group
 */
import { useEffect, useRef, useState, type RefObject } from 'react';
import { load, save } from '../lib/storage';
import { SWIPE_MODES, SwipeTracker, wheelPixels, type SwipeMode } from '../lib/swipe';
import { Row, Seg } from './Controls';
import { flashTimeline } from './Player';

export function useSwipeMode(): [SwipeMode, (m: SwipeMode) => void] {
  const [mode, setMode] = useState<SwipeMode>(() => {
    const m = load<SwipeMode>('swipe', 'notes');
    return SWIPE_MODES.includes(m) ? m : 'notes';
  });
  return [
    mode,
    (m) => {
      save('swipe', m);
      setMode(m);
    },
  ];
}

export interface SwipeHandlers {
  /** Move this many notes (or chords): -1 or 1. */
  step: (n: number) => void;
  /** Move this many seconds; called at most once an animation frame with what added up. */
  seconds: (s: number) => void;
  /** Called shortly after a sideways swipe gesture stops (e.g. to commit a coalesced audio seek). */
  settle?: () => void;
}

/**
 * Listens for sideways wheel gestures on `root` whose target is inside `selector`. A sideways
 * gesture is taken (preventDefault: no page scroll, no browser back / forward); vertical
 * scrolling is left exactly as it was. Nothing at all while the mode is off.
 */
export function useSwipe(root: RefObject<HTMLElement>, mode: SwipeMode, selector: string, handlers: SwipeHandlers) {
  const h = useRef(handlers);
  h.current = handlers;
  useEffect(() => {
    const el = root.current;
    if (!el || mode === 'off') return;
    // While a song takes sideways swipes, the browser's own back / forward swipe is held off for
    // the whole screen (a swipe that starts beside the song shouldn't leave it). Home, search and
    // swipe "off" keep the browser's gesture.
    document.documentElement.classList.add('swipe-lock');
    const tracker = new SwipeTracker();
    let pending = 0;
    let raf = 0;
    let timer = 0;
    let settleTimer = 0;
    const armSettle = () => {
      clearTimeout(settleTimer);
      settleTimer = window.setTimeout(() => {
        settleTimer = 0;
        flush();
        h.current.settle?.();
      }, 150);
    };
    // Seconds add up between frames and are applied once a frame (a timer stands in when frames
    // are held back, as in a background window), so the audio isn't sought on every event.
    const flush = () => {
      cancelAnimationFrame(raf);
      clearTimeout(timer);
      raf = timer = 0;
      const s = pending;
      pending = 0;
      if (s) h.current.seconds(s);
    };
    const on = (e: WheelEvent) => {
      // Pinch-zoom arrives as a wheel with ctrl held: never ours.
      if (e.ctrlKey || !(e.target as Element | null)?.closest?.(selector)) return;
      const { dx, dy } = wheelPixels(e);
      const out = tracker.push(dx, dy, performance.now());
      if (!out.horizontal) return;
      e.preventDefault();
      flashTimeline();
      armSettle();
      if (mode === 'notes') {
        if (out.steps) h.current.step(out.steps);
      } else if (out.seconds) {
        pending += out.seconds;
        if (!raf) {
          raf = requestAnimationFrame(flush);
          timer = window.setTimeout(flush, 50);
        }
      }
    };
    el.addEventListener('wheel', on, { passive: false });
    return () => {
      document.documentElement.classList.remove('swipe-lock');
      el.removeEventListener('wheel', on);
      cancelAnimationFrame(raf);
      clearTimeout(timer);
      clearTimeout(settleTimer);
    };
  }, [root, mode, selector]);
}

/** The setup row: swipe · notes seconds off. `unit` names what a step is on this page. */
export function SwipeRow({ mode, onChange, unit }: { mode: SwipeMode; onChange: (m: SwipeMode) => void; unit: 'chord' | 'note' }) {
  return (
    <Row
      label="swipe"
      hint={
        <>
          <p>A sideways swipe over the song or the player (two fingers on a trackpad, or shift + scroll) moves through it, like dragging the tape.</p>
          <p>
            <b>Notes</b> · a {unit} at a time{unit === 'note' ? ' (or a bar, where there are no single notes)' : ''}; a quick flick goes a few.
          </p>
          <p>
            <b>Seconds</b> · scrubs through the recording, further the faster you swipe.
          </p>
          <p>
            <b>Off</b> · sideways swipes are left to the browser (back and forward).
          </p>
        </>
      }
    >
      <Seg label="Swipe" options={SWIPE_MODES} value={mode} onChange={onChange} />
    </Row>
  );
}
