import { useCallback, useEffect, useLayoutEffect, useRef, useState, type FocusEvent, type RefObject } from 'react';
import { load, save } from '../lib/storage';
import { refocusRailToggle } from './Controls';

/**
 * How much room the song screen has for its rails:
 * full (setup left, chords right), compact (both, narrower) or none (one column, settings behind "adjust").
 */
export type Rails = 'full' | 'compact' | 'none';

const FULL = 1180;
const COMPACT = 900;

function railsNow(): Rails {
  return matchMedia(`(min-width: ${FULL}px)`).matches ? 'full' : matchMedia(`(min-width: ${COMPACT}px)`).matches ? 'compact' : 'none';
}

export function useRails(): Rails {
  const [rails, setRails] = useState<Rails>(railsNow);
  useEffect(() => {
    const qs = [FULL, COMPACT].map((w) => matchMedia(`(min-width: ${w}px)`));
    const on = () => setRails(railsNow());
    qs.forEach((q) => q.addEventListener('change', on));
    return () => qs.forEach((q) => q.removeEventListener('change', on));
  }, []);
  return rails;
}

/** Letter and number keys belong to a text field, or to a dialog such as the ⌘K palette, not to the page's shortcuts. */
export const typing = (t: EventTarget | null) =>
  !!(t as HTMLElement | null)?.closest?.('input, select, textarea, [contenteditable]') || !!document.querySelector('[role="dialog"]');

/** Smooth scrolling, unless the reader asked for less motion. */
export const scrollBehavior = (): ScrollBehavior => (matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth');

/**
 * The setup rail can be folded away (and back with S); remembered across songs.
 * `shown`: a rail is on screen now, so S has something to fold.
 */
export function useSetupRail(shown = true): [boolean, () => void] {
  const [open, setOpen] = useState(() => load<boolean>('setupRail', true));
  const toggle = useCallback(
    () =>
      setOpen((o) => {
        save('setupRail', !o);
        return !o;
      }),
    [],
  );
  useEffect(() => {
    if (!shown) return;
    const on = (e: KeyboardEvent) => {
      // e.key can be missing (Chrome's autofill sends keydowns without one).
      if (e.key?.toLowerCase() !== 's' || e.repeat || e.metaKey || e.ctrlKey || e.altKey || typing(e.target)) return;
      e.preventDefault();
      // Folding (or unfolding) swaps the rail's contents: focus there would drop to the page.
      if ((document.activeElement as HTMLElement | null)?.closest?.('.rail-left')) refocusRailToggle();
      toggle();
    };
    addEventListener('keydown', on);
    return () => removeEventListener('keydown', on);
  }, [toggle, shown]);
  return [open, toggle];
}

/** On a rail: marked `kbd` while the keyboard is in it (Tab, not a click), so it doesn't step back while the song plays. */
export const railKeys = {
  onFocus: (e: FocusEvent<HTMLElement>) => e.currentTarget.classList.toggle('kbd', e.target.matches(':focus-visible')),
  onBlur: (e: FocusEvent<HTMLElement>) => e.currentTarget.classList.remove('kbd'),
};

/**
 * The setup rail, when its rows don't all fit (a song with every row and the mixer on a short
 * window): end it on a row boundary, so it scrolls rather than leaving a row half cut, and so
 * its bottom fade only falls on a row's empty margin.
 */
export function useWholeRail(ref: RefObject<HTMLElement>, key: unknown, bottom?: () => number | null) {
  const bottomRef = useRef(bottom);
  bottomRef.current = bottom;
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    // The fade is 16px: end the rail 8px past the row, so it fades over padding, never over text.
    const SLACK = 8;
    const more = () => el.classList.toggle('more', el.scrollTop + el.clientHeight < el.scrollHeight - 2);
    const fit = () => {
      el.style.height = '';
      // A panel that has no column of its own (one-column "adjust") stops above the player.
      const b = bottomRef.current?.();
      if (bottomRef.current) el.style.maxHeight = b == null ? '' : `${Math.max(96, Math.floor(b - el.getBoundingClientRect().top))}px`;
      if (el.scrollHeight <= el.clientHeight + 1) return more();
      const top = el.getBoundingClientRect().top - el.scrollTop;
      const room = el.clientHeight - SLACK;
      let cut = 0;
      for (const r of el.querySelectorAll('.sgroup-head, .sgroup-rows > *, .setup-links')) {
        const rb = r.getBoundingClientRect().bottom - top;
        if (rb <= room && rb > cut) cut = rb;
      }
      if (cut) el.style.height = `${Math.ceil(cut + SLACK)}px`;
      more();
    };
    fit();
    const ro = new ResizeObserver(fit);
    if (el.parentElement) ro.observe(el.parentElement);
    if (el.firstElementChild) ro.observe(el.firstElementChild);
    addEventListener('resize', fit);

    // A click never scrolls the rail (Chrome scrolls a focused control into view, taking the
    // group's title and the fold button away): only the reader's own scrolling moves it.
    let lockAt = -1;
    let lockUntil = 0;
    const down = (e: PointerEvent) => {
      if (e.pointerType !== 'mouse' && e.pointerType !== 'pen') return;
      lockAt = el.scrollTop;
      lockUntil = Infinity;
    };
    const up = () => {
      if (lockUntil === Infinity) lockUntil = performance.now() + 400;
    };
    const scrolled = () => {
      if (lockAt >= 0 && performance.now() < lockUntil && el.scrollTop !== lockAt) el.scrollTop = lockAt;
      more();
    };
    const wheel = () => (lockUntil = 0);
    el.addEventListener('pointerdown', down, true);
    addEventListener('pointerup', up, true);
    addEventListener('pointercancel', up, true);
    el.addEventListener('scroll', scrolled, { passive: true });
    el.addEventListener('wheel', wheel, { passive: true });
    return () => {
      ro.disconnect();
      removeEventListener('resize', fit);
      el.removeEventListener('pointerdown', down, true);
      removeEventListener('pointerup', up, true);
      removeEventListener('pointercancel', up, true);
      el.removeEventListener('scroll', scrolled);
      el.removeEventListener('wheel', wheel);
    };
  }, [ref, key]);
}

/**
 * A floating panel (one-column "adjust") closes with Esc or a click / tap outside it, and hands
 * focus back to the button that opened it. Its Esc comes first: the page's own Esc (back to the
 * start) only runs when no panel is open.
 */
export function useDismiss(open: boolean, close: () => void, panel: RefObject<HTMLElement>, button: RefObject<HTMLElement>) {
  const closeRef = useRef(close);
  closeRef.current = close;
  useEffect(() => {
    if (!open) return;
    const done = (later = false) => {
      closeRef.current();
      const focus = () => button.current?.focus({ preventScroll: true });
      if (!later) return focus();
      // A press moves focus to what was pressed once the press is over: hand it back after that.
      const up = () => {
        removeEventListener('pointerup', up, true);
        removeEventListener('pointercancel', up, true);
        setTimeout(focus, 0);
      };
      addEventListener('pointerup', up, true);
      addEventListener('pointercancel', up, true);
    };
    const key = (e: KeyboardEvent) => {
      // A dialog over everything (the ⌘K palette) takes its own Esc.
      if (e.key !== 'Escape' || e.defaultPrevented || document.querySelector('[role="dialog"]')) return;
      e.preventDefault();
      e.stopPropagation();
      done();
    };
    const down = (e: PointerEvent) => {
      const t = e.target as Node | null;
      // The button toggles the panel by itself; hint cards float outside it but belong to it.
      if (!t || panel.current?.contains(t) || button.current?.contains(t) || (t as Element).closest?.('.hint-card') || document.querySelector('[role="dialog"]')) return;
      done(true);
    };
    // Capture: before the page's Esc handler (bubbling on window) and before anything else reacts.
    addEventListener('keydown', key, true);
    document.addEventListener('pointerdown', down, true);
    return () => {
      removeEventListener('keydown', key, true);
      document.removeEventListener('pointerdown', down, true);
    };
  }, [open, panel, button]);
}

/** Where a floating panel has to end: a little above the player docked under the song. */
export function dockTop(): number | null {
  const p = document.querySelector('.screen .player');
  return p ? p.getBoundingClientRect().top - 10 : null;
}

/**
 * Sizes a scrolling grid to the whole rows that fit above its parent's bottom edge,
 * so nothing rests half cut. Marks it `more` while rows wait below (for a soft fade).
 */
export function useWholeRows(ref: RefObject<HTMLElement>, key: unknown) {
  useLayoutEffect(() => {
    const el = ref.current;
    const parent = el?.parentElement;
    if (!el || !parent) return;
    const more = () => el.classList.toggle('more', el.scrollTop + el.clientHeight < el.scrollHeight - 2);
    const fit = () => {
      // Measured at its full height, a list scrolled near its end is pushed up: put it back after.
      const at = el.scrollTop;
      size();
      if (el.scrollTop !== at) el.scrollTop = at;
    };
    const size = () => {
      el.style.height = '';
      const first = el.firstElementChild as HTMLElement | null;
      if (!first) return;
      const gap = parseFloat(getComputedStyle(el).rowGap) || 0;
      const row = first.getBoundingClientRect().height + gap;
      const box = el.getBoundingClientRect();
      // With something under it (home's foot line), the list has the room the layout just left it.
      const bottom = el.nextElementSibling ? box.bottom : parent.getBoundingClientRect().bottom - parseFloat(getComputedStyle(parent).paddingBottom);
      const room = bottom - box.top;
      // Everything fits (rows can be fractional pixels tall): leave it be.
      if (el.scrollHeight <= room + 1) return more();
      const rows = Math.max(1, Math.floor((room + gap) / row));
      if (el.scrollHeight > rows * row - gap + 1) el.style.height = `${rows * row - gap}px`;
      more();
    };
    fit();
    const ro = new ResizeObserver(fit);
    ro.observe(parent);
    // The rows' own height too: it changes when the page's fonts arrive.
    if (el.firstElementChild) ro.observe(el.firstElementChild);
    el.addEventListener('scroll', more, { passive: true });
    return () => {
      ro.disconnect();
      el.removeEventListener('scroll', more);
    };
  }, [ref, key]);
}
