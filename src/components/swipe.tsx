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
import { dragAxis, EDGE_PX, glide, liftSpeed, SWIPE_MODES, SwipeTracker, TOUCH, wheelPixels, type SwipeMode } from '../lib/swipe';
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
  /** A finger has taken hold of the song (settle follows when it, and its glide, are over). */
  grab?: () => void;
  /**
   * What lies under the finger moves with it (the tape), rather than going a step at a time: told how
   * far the finger has gone (px, right is positive), then that it's over, before `settle`.
   */
  follow?: (target: Element) => { move: (px: number) => void; end: () => void } | null;
  /** A finger going up or down reads on, a line at a time (where nothing scrolls): 1 is the next line. */
  line?: (dir: 1 | -1) => void;
}

/** These have a drag of their own. */
const OWN_DRAG = '.timeline, [role="slider"], input, select, textarea';
/** Something wider than its box, under the finger: that scrolls, then. */
function scrollsSideways(from: Element, root: Element): boolean {
  for (let e: Element | null = from; e && e !== root; e = e.parentElement) {
    if (e.scrollWidth > e.clientWidth + 1 && /auto|scroll/.test(getComputedStyle(e).overflowX)) return true;
  }
  return false;
}
/** How far up or down a finger goes for a line. */
const LINE_PX = 44;

/**
 * Listens for sideways wheel gestures on `root` whose target is inside `selector`. A sideways
 * gesture is taken (preventDefault: no page scroll, no browser back / forward); vertical
 * scrolling is left exactly as it was. Nothing at all while the mode is off. Fingers: useFinger.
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

/**
 * The same with a finger. Up and down stays the page's (styles.css: `touch-action: pan-y` on what is
 * swiped), a finger from the screen's side edge stays the browser's (back), and a tap stays a tap.
 * While a finger moves the song, the root says so (`data-swiping`).
 */
export function useFinger(root: RefObject<HTMLElement>, mode: SwipeMode, selector: string, handlers: SwipeHandlers) {
  const h = useRef(handlers);
  h.current = handlers;
  useEffect(() => {
    const el = root.current;
    if (!el) return;
    type Drag = { id: number; x: number; y: number; axis: 'x' | 'y' | null; target: Element; track: { x: number; t: number }[]; follow: ReturnType<NonNullable<SwipeHandlers['follow']>>; tracker: SwipeTracker; gone: number; lines: number };
    let d: Drag | null = null;
    let raf = 0;

    /** Move the song by `px` of finger (to the right: earlier). */
    const by = (g: Drag, px: number) => {
      if (!px) return;
      g.gone += px;
      flashTimeline();
      if (g.follow) return g.follow.move(g.gone);
      const out = g.tracker.push(-px, 0, performance.now());
      if (mode === 'notes') {
        if (out.steps) h.current.step(out.steps);
      } else if (out.seconds) h.current.seconds(out.seconds);
    };
    const over = (g: Drag) => {
      cancelAnimationFrame(raf);
      raf = 0;
      d = null;
      delete el.dataset.swiping;
      g.follow?.end();
      h.current.settle?.();
    };
    const down = (e: PointerEvent) => {
      if (e.pointerType === 'mouse') return;
      // A finger on a gliding song stops it there. A second finger (a pinch) is not a swipe.
      if (d?.axis === 'x') over(d);
      d = null;
      const t = e.target as Element | null;
      if (!e.isPrimary || !t?.closest?.(selector) || t.closest(OWN_DRAG) || scrollsSideways(t, el)) return;
      if (e.clientX < EDGE_PX || e.clientX > innerWidth - EDGE_PX) return;
      d = { id: e.pointerId, x: e.clientX, y: e.clientY, axis: null, target: t, track: [], follow: null, tracker: new SwipeTracker(TOUCH), gone: 0, lines: 0 };
    };
    const move = (e: PointerEvent) => {
      const g = d;
      if (!g || e.pointerId !== g.id || raf) return;
      const dx = e.clientX - g.x;
      const dy = e.clientY - g.y;
      if (!g.axis) {
        g.axis = dragAxis(dx, dy);
        if (!g.axis) return;
        if (g.axis === 'x' ? mode === 'off' : !h.current.line || !g.target.closest('.focus')) return void (d = null);
        // What it took to tell is not made up for: the song starts under the finger where it is now.
        g.x = e.clientX;
        g.y = e.clientY;
        // The element pressed may be gone before the finger lifts (a new line): the root hears the rest.
        el.setPointerCapture(e.pointerId);
        if (g.axis === 'x') {
          el.dataset.swiping = '';
          h.current.grab?.();
          g.follow = h.current.follow?.(g.target) ?? null;
        }
        return;
      }
      if (g.axis === 'x') {
        g.track.push({ x: e.clientX, t: performance.now() });
        g.x = e.clientX;
        return by(g, dx);
      }
      const n = Math.trunc(-dy / LINE_PX) - g.lines;
      if (n) {
        g.lines += Math.sign(n);
        h.current.line?.(Math.sign(n) as 1 | -1);
      }
    };
    const up = (e: PointerEvent) => {
      const g = d;
      if (!g || e.pointerId !== g.id) return;
      if (g.axis !== 'x') return void (d = null);
      let v = e.type === 'pointerup' ? liftSpeed(g.track, performance.now()) : 0;
      if (Math.abs(v) < 0.25 || matchMedia('(prefers-reduced-motion: reduce)').matches) return over(g);
      let last = performance.now();
      const go = () => {
        const now = performance.now();
        const s = glide(v, Math.min(50, now - last));
        last = now;
        v = s.v;
        if (!v) return over(g);
        by(g, s.px);
        raf = requestAnimationFrame(go);
      };
      raf = requestAnimationFrame(go);
    };
    el.addEventListener('pointerdown', down);
    el.addEventListener('pointermove', move);
    el.addEventListener('pointerup', up);
    el.addEventListener('pointercancel', up);
    return () => {
      if (d?.axis === 'x') over(d);
      cancelAnimationFrame(raf);
      el.removeEventListener('pointerdown', down);
      el.removeEventListener('pointermove', move);
      el.removeEventListener('pointerup', up);
      el.removeEventListener('pointercancel', up);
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
          <p>A sideways swipe over the song or the player (a finger, two on a trackpad, or shift + scroll) moves through it, like dragging the tape.</p>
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
