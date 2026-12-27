/**
 * The app's few controls, all plain text: size and shade make the hierarchy, a chosen word is
 * lit, the rest are dim. Explanations wait in a Hint until you hover a while.
 */
import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';

/* ---------- hover hints ---------- */

const HINT_DELAY = 700;
const CONTROL = 'button, a, select, input, [role="slider"]';
// Once one hint has shown, neighbours appear straight away (like menus do) for a moment.
let warmUntil = 0;

/**
 * Explains what something does, after a pause, so it never gets in the way of
 * people who already know. Also shows on keyboard focus.
 */
type Side = 'right' | 'left' | 'top' | 'bottom';

export function Hint({ title, children, text, side = 'right', block = false, off = false }: { title?: string; text: React.ReactNode; children: React.ReactNode; side?: Side; block?: boolean; /** Nothing to say now (and what it said closes). */ off?: boolean }) {
  const anchor = useRef<HTMLSpanElement>(null);
  const [open, setOpen] = useState(false);
  const timer = useRef(0);
  // Pressing the control means it's understood: its card goes, and stays away until the pointer has left.
  const used = useRef(false);
  const finger = useRef(false);
  const hide = () => {
    clearTimeout(timer.current);
    timer.current = 0;
    if (open) warmUntil = Date.now() + 600;
    setOpen(false);
  };
  // A hint inside another one (a row's, say) speaks for its own part: over it, the outer one waits.
  const show = (e: React.SyntheticEvent) => {
    const own = (e.target as Element).closest?.('.hint-anchor') === anchor.current;
    if (!own) return hide();
    if (open || timer.current || used.current || off) return;
    timer.current = window.setTimeout(() => {
      timer.current = 0;
      setOpen(true);
    }, Date.now() < warmUntil ? 120 : HINT_DELAY);
  };
  useEffect(
    () => () => {
      clearTimeout(timer.current);
      timer.current = 0;
    },
    [],
  );
  // The card is placed once: when what it speaks of scrolls away under it, or a finger goes elsewhere
  // (which leaves nothing, as a pointer would), it closes.
  useEffect(() => {
    if (!open) return;
    const scrolled = (e: Event) => (e.target as Node).contains(anchor.current) && hide();
    const pressed = (e: PointerEvent) => e.pointerType === 'touch' && !anchor.current?.contains(e.target as Node) && hide();
    addEventListener('scroll', scrolled, { capture: true, passive: true });
    addEventListener('pointerdown', pressed, true);
    return () => {
      removeEventListener('scroll', scrolled, { capture: true });
      removeEventListener('pointerdown', pressed, true);
    };
  }, [open]); // eslint-disable-line react-hooks/exhaustive-deps
  return (
    <span
      className={`hint-anchor ${block ? 'block' : ''}`}
      ref={anchor}
      onMouseOver={show}
      onMouseLeave={() => {
        used.current = false;
        hide();
      }}
      onFocus={show}
      onBlur={hide}
      onPointerDownCapture={(e) => {
        finger.current = e.pointerType === 'touch';
        if (!(e.target as Element).closest(CONTROL)) return;
        used.current = true;
        hide();
      }}
      // A finger doesn't rest on a word to ask about it: its tap opens the card, and closes it again.
      onClick={(e) => {
        const at = e.target as Element;
        if (!finger.current || off || at.closest(CONTROL) || at.closest('.hint-anchor') !== anchor.current) return;
        clearTimeout(timer.current);
        timer.current = 0;
        setOpen(!open);
      }}
    >
      {children}
      {open && !off && anchor.current && createPortal(<HintCard anchor={anchor.current} title={title} text={text} side={side} />, document.body)}
    </span>
  );
}

function HintCard({ anchor, title, text, side }: { anchor: HTMLElement; title?: string; text: React.ReactNode; side: Side }) {
  const card = useRef<HTMLDivElement>(null);
  const [pos, setPos] = useState<{ left: number; top: number } | null>(null);
  useLayoutEffect(() => {
    // Beside the whole panel the anchor sits in (a rail), not on top of its neighbours.
    const panel = anchor.closest('.rail, .setup-panel') as HTMLElement | null;
    const r = anchor.getBoundingClientRect();
    const p = panel?.getBoundingClientRect();
    // Above something in the player: above the whole player, clear of its timeline.
    const dock = side === 'top' ? anchor.closest('.player')?.getBoundingClientRect() : undefined;
    const a = { left: p && side === 'left' ? p.left : r.left, right: p && side === 'right' ? p.right : r.right, top: dock ? dock.top : r.top, bottom: r.bottom, width: r.width, height: r.height };
    const c = card.current!.getBoundingClientRect();
    const across = side === 'right' || side === 'left';
    let left = side === 'right' ? a.right + 14 : side === 'left' ? a.left - 14 - c.width : r.left + r.width / 2 - c.width / 2;
    let top = across ? a.top + a.height / 2 - c.height / 2 : side === 'top' ? a.top - c.height - 10 : a.bottom + 10;
    if (across && (left + c.width > innerWidth - 12 || left < 12)) {
      left = r.left + r.width / 2 - c.width / 2;
      top = a.bottom + 10;
    }
    left = Math.max(12, Math.min(left, innerWidth - c.width - 12));
    top = Math.max(12, Math.min(top, innerHeight - c.height - 12));
    setPos({ left, top });
  }, [anchor, side]);
  return (
    <div ref={card} className={`hint-card ${pos ? 'in' : ''}`} style={pos ?? { left: -9999, top: -9999 }} role="tooltip">
      {title && <b>{title}</b>}
      <div>{text}</div>
    </div>
  );
}

/* ---------- controls: plain text, lit when chosen ---------- */

/**
 * A choice of a few words (flow · focus, off 1 2 4…): the chosen one is lit, the others dim.
 * No box: the words are the control.
 */
export function Seg<T extends string | number>({
  options,
  value,
  onChange,
  label,
  render,
  disabled,
}: {
  options: readonly T[];
  value: T;
  onChange: (v: T) => void;
  label?: string;
  render?: (v: T) => React.ReactNode;
  /** Words that can't be chosen now (no recording): shown, but quieter and not clickable. */
  disabled?: readonly T[];
}) {
  // One Tab stop, and the arrows go through the words (as a screen reader says of a radio group).
  const usable = options.filter((o) => !disabled?.includes(o));
  const onKey = (e: React.KeyboardEvent<HTMLDivElement>) => {
    const d = { ArrowRight: 1, ArrowDown: 1, ArrowLeft: -1, ArrowUp: -1 }[e.key];
    if (!d || !(e.target as Element).matches(':focus-visible')) return;
    e.preventDefault();
    const next = usable[(Math.max(0, usable.indexOf(value)) + d + usable.length) % usable.length];
    if (next === undefined || next === value) return;
    onChange(next);
    e.currentTarget.querySelectorAll<HTMLElement>('[role="radio"]')[options.indexOf(next)]?.focus();
  };
  const stop = usable.includes(value) ? value : usable[0];
  return (
    <div className="opts" role="radiogroup" aria-label={label} onKeyDown={onKey}>
      {options.map((o) => (
        <button key={String(o)} role="radio" aria-checked={o === value} tabIndex={o === stop ? 0 : -1} className={o === value ? 'on' : ''} disabled={disabled?.includes(o)} onClick={() => onChange(o)}>
          {render ? render(o) : String(o)}
        </button>
      ))}
    </div>
  );
}

/** An on/off switch: a slim track, amber when on. The button itself is a 28px-tall hit area. */
export function Switch({ on, onChange, label }: { on: boolean; onChange: (on: boolean) => void; label: string }) {
  return (
    <button className={`switch ${on ? 'on' : ''}`} role="switch" aria-checked={on} aria-label={label} onClick={() => onChange(!on)}>
      <i />
    </button>
  );
}

/**
 * ‹ value › — for stepping through keys, capo frets or mixes. The value keeps a steady width
 * (`width`, in ch), so the left arrow never moves under the pointer while stepping.
 * `onValue`: the value itself is a button too (the mix: back to full).
 */
export function Stepper({
  value,
  onDown,
  onUp,
  label,
  canDown = true,
  canUp = true,
  width = 7,
  onValue,
  valueLabel,
}: {
  value: React.ReactNode;
  onDown: () => void;
  onUp: () => void;
  label: string;
  canDown?: boolean;
  canUp?: boolean;
  width?: number;
  onValue?: () => void;
  valueLabel?: string;
}) {
  return (
    <div className="stepper" role="group" aria-label={label}>
      <button className="step" onClick={onDown} disabled={!canDown} aria-label={`${label} down`}>
        ‹
      </button>
      {onValue ? (
        <button className="step-val" style={{ minWidth: `${width}ch` }} onClick={onValue} aria-label={valueLabel}>
          {value}
        </button>
      ) : (
        <span className="step-val" style={{ minWidth: `${width}ch` }}>
          {value}
        </span>
      )}
      <button className="step" onClick={onUp} disabled={!canUp} aria-label={`${label} up`}>
        ›
      </button>
    </div>
  );
}

/** The small chevron after a bare select's text: the list itself is the browser's own. */
export function Chevron() {
  return (
    <svg className="chev" viewBox="0 0 10 10" width="9" height="9" aria-hidden="true">
      <path d="M2.2 3.8 5 6.6l2.8-2.8" fill="none" stroke="currentColor" strokeWidth="1.3" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}

/**
 * A settings row: name on the left, control on the right. Resting on the row
 * for a moment explains what it does, beside the panel.
 */
export function Row({
  label,
  hint,
  wide = false,
  side,
  children,
}: {
  label: string;
  hint?: React.ReactNode;
  /** Where the hint opens (beside the panel by default). */
  side?: Side;
  /** The control takes the row's free width (a select with long names), right edge still aligned. */
  wide?: boolean;
  children: React.ReactNode;
}) {
  const row = (
    <div className="srow">
      <span className="srow-label">{label}</span>
      <div className={`srow-control ${wide ? 'wide' : ''}`}>{children}</div>
    </div>
  );
  return hint ? (
    <Hint title={label} text={hint} block side={side}>
      {row}
    </Hint>
  ) : (
    row
  );
}

/** A group of rows under a small dim heading. `aside` sits at the right of the heading (the rail's fold button). */
export function Group({ label, aside, children }: { label: string; aside?: React.ReactNode; children: React.ReactNode }) {
  return (
    <section className="sgroup" aria-label={label}>
      <div className="sgroup-head">
        <span className="sgroup-title">{label}</span>
        {aside}
      </div>
      <div className="sgroup-rows">{children}</div>
    </section>
  );
}

// The open and folded rails are different trees, so the toggle is a new button after a click:
// hand keyboard focus on to it rather than dropping it to the page.
let refocusToggle = false;

/** The S key folded the rail with focus inside it: the new toggle takes the focus, not the page. */
export function refocusRailToggle() {
  refocusToggle = true;
  requestAnimationFrame(() => (refocusToggle = false));
}

/** Folds the setup rail away and back (also the S key). */
export function RailToggle({ open, onToggle }: { open: boolean; onToggle: () => void }) {
  const button = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    if (!refocusToggle) return;
    refocusToggle = false;
    button.current?.focus();
  }, []);
  // Folded, the button sits beside the song's title: its hint goes above it (over the app bar), not on the title.
  return (
    <Hint
      title={open ? 'hide setup' : undefined}
      text={open ? <>Folds the settings away so the song gets the room. Shortcut: S.</> : <>Show setup · S</>}
      side={open ? 'right' : 'top'}
    >
      <button
        ref={button}
        className="text-btn rail-toggle"
        onClick={() => {
          refocusToggle = document.activeElement === button.current;
          onToggle();
          requestAnimationFrame(() => (refocusToggle = false));
        }}
        aria-label={open ? 'Hide setup' : 'Show setup'}
        aria-expanded={open}
      >
        <svg viewBox="0 0 16 16" width="14" height="14" aria-hidden="true">
          <rect x="1.75" y="2.75" width="12.5" height="10.5" rx="2" fill="none" stroke="currentColor" strokeWidth="1.3" />
          <line x1="6" x2="6" y1="3" y2="13" stroke="currentColor" strokeWidth="1.3" />
          {open ? <path d="M10.5 6.2 8.7 8l1.8 1.8" fill="none" stroke="currentColor" strokeWidth="1.3" strokeLinecap="round" strokeLinejoin="round" /> : <path d="M9 6.2 10.8 8 9 9.8" fill="none" stroke="currentColor" strokeWidth="1.3" strokeLinecap="round" strokeLinejoin="round" />}
        </svg>
      </button>
    </Hint>
  );
}
