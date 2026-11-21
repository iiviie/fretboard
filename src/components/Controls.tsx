/**
 * The app's few controls. One height, one radius, one way of looking pressable.
 * Labels are plain text; explanations wait in a Hint until you hover a while.
 */
import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { useTheme } from '../lib/theme';

/* ---------- hover hints ---------- */

const HINT_DELAY = 700;
// Once one hint has shown, neighbours appear straight away (like menus do) for a moment.
let warmUntil = 0;

/**
 * Explains what something does, after a pause, so it never gets in the way of
 * people who already know. Also shows on keyboard focus.
 */
export function Hint({ title, children, text, side = 'right', block = false }: { title?: string; text: React.ReactNode; children: React.ReactNode; side?: 'right' | 'top'; block?: boolean }) {
  const anchor = useRef<HTMLSpanElement>(null);
  const [open, setOpen] = useState(false);
  const timer = useRef(0);
  const show = () => {
    clearTimeout(timer.current);
    timer.current = window.setTimeout(() => setOpen(true), Date.now() < warmUntil ? 120 : HINT_DELAY);
  };
  const hide = () => {
    clearTimeout(timer.current);
    if (open) warmUntil = Date.now() + 600;
    setOpen(false);
  };
  useEffect(() => () => clearTimeout(timer.current), []);
  return (
    <span className={`hint-anchor ${block ? 'block' : ''}`} ref={anchor} onMouseEnter={show} onMouseLeave={hide} onFocus={show} onBlur={hide}>
      {children}
      {open && anchor.current && createPortal(<HintCard anchor={anchor.current} title={title} text={text} side={side} />, document.body)}
    </span>
  );
}

function HintCard({ anchor, title, text, side }: { anchor: HTMLElement; title?: string; text: React.ReactNode; side: 'right' | 'top' }) {
  const card = useRef<HTMLDivElement>(null);
  const [pos, setPos] = useState<{ left: number; top: number } | null>(null);
  useLayoutEffect(() => {
    // Beside the whole panel the anchor sits in, not on top of its controls.
    const panel = anchor.closest('.inspector, .pop') as HTMLElement | null;
    const r = anchor.getBoundingClientRect();
    const p = panel?.getBoundingClientRect();
    const a = p && side === 'right' ? { ...r.toJSON(), right: p.right, left: r.left, top: r.top, bottom: r.bottom, width: r.width, height: r.height } : r;
    const c = card.current!.getBoundingClientRect();
    let left = side === 'right' ? a.right + 14 : a.left + a.width / 2 - c.width / 2;
    // A panel on the right edge: explain to its left instead.
    if (side === 'right' && p && left + c.width > innerWidth - 12 && p.left - c.width - 14 > 12) left = p.left - c.width - 14;
    let top = side === 'right' ? a.top + a.height / 2 - c.height / 2 : a.top - c.height - 10;
    if (left + c.width > innerWidth - 12) {
      left = Math.max(12, a.left + a.width / 2 - c.width / 2);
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

/* ---------- controls ---------- */

export function Seg<T extends string | number>({
  options,
  value,
  onChange,
  label,
  render,
  title,
}: {
  options: readonly T[];
  value: T;
  onChange: (v: T) => void;
  label?: string;
  render?: (v: T) => React.ReactNode;
  title?: (v: T) => string | undefined;
}) {
  return (
    <div className="seg" role="radiogroup" aria-label={label}>
      {options.map((o) => (
        <button key={String(o)} role="radio" aria-checked={o === value} className={o === value ? 'on' : ''} onClick={() => onChange(o)} title={title?.(o)}>
          {render ? render(o) : String(o)}
        </button>
      ))}
    </div>
  );
}

/** On/off, written out: "off on", the chosen one lit. */
export function Switch({ on, onChange, label }: { on: boolean; onChange: (on: boolean) => void; label: string }) {
  return <Seg label={label} options={['off', 'on'] as const} value={on ? 'on' : 'off'} onChange={(v) => onChange(v === 'on')} />;
}

/** ‹ value › — for stepping through keys or capo frets. */
export function Stepper({ value, onDown, onUp, label, canDown = true, canUp = true }: { value: React.ReactNode; onDown: () => void; onUp: () => void; label: string; canDown?: boolean; canUp?: boolean }) {
  return (
    <div className="stepper" aria-label={label}>
      <button onClick={onDown} disabled={!canDown} aria-label={`${label} down`}>
        ‹
      </button>
      <span>{value}</span>
      <button onClick={onUp} disabled={!canUp} aria-label={`${label} up`}>
        ›
      </button>
    </div>
  );
}

/**
 * A settings row: name on the left, control on the right. Resting on the row
 * for a moment explains what it does, beside the panel.
 */
export function Row({ label, hint, children }: { label: string; hint?: React.ReactNode; children: React.ReactNode }) {
  const row = (
    <div className="srow">
      <span className="srow-label">{label}</span>
      <div className="srow-control">{children}</div>
    </div>
  );
  return hint ? (
    <Hint title={label} text={hint} block>
      {row}
    </Hint>
  ) : (
    row
  );
}

export function Group({ children }: { children: React.ReactNode }) {
  return <div className="sgroup">{children}</div>;
}

/**
 * Settings that are only needed now and then: a panel that slides over from
 * the right and leaves the page where it was. Esc, ×, or a click outside closes it.
 */
export function Inspector({ open, onClose, title, children }: { open: boolean; onClose: () => void; title: string; children: React.ReactNode }) {
  const panel = useRef<HTMLDivElement>(null);
  useEffect(() => {
    // Closed: out of the tab order and away from screen readers.
    if (panel.current) panel.current.inert = !open;
    if (!open) return;
    const key = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.stopPropagation();
        onClose();
      }
    };
    const down = (e: MouseEvent) => {
      const t = e.target as HTMLElement;
      if (panel.current && !panel.current.contains(t) && !t.closest('[data-opens-inspector]')) onClose();
    };
    addEventListener('keydown', key, true);
    addEventListener('mousedown', down);
    panel.current?.querySelector<HTMLElement>('button, select, [tabindex]')?.focus({ preventScroll: true });
    return () => {
      removeEventListener('keydown', key, true);
      removeEventListener('mousedown', down);
    };
  }, [open, onClose]);
  return (
    <aside ref={panel} className={`inspector ${open ? 'open' : ''}`} aria-label={title} aria-hidden={!open}>
      <div className="inspector-head">
        <span>{title}</span>
        <button className="reset" onClick={onClose} aria-label="Close">
          ×
        </button>
      </div>
      <div className="inspector-body">{children}</div>
    </aside>
  );
}

/** Phones have no room for the theme switch in the top bar, so it lives in setup there. */
export function PhoneThemeRow() {
  const [theme, setTheme] = useTheme();
  return (
    <div className="phone-only">
      <Group>
        <Row label="theme">
          <Seg label="Theme" options={['dark', 'light'] as const} value={theme} onChange={setTheme} />
        </Row>
      </Group>
    </div>
  );
}
