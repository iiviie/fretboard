import { useCallback, useEffect, useLayoutEffect, useState, type RefObject } from 'react';
import { load, save } from '../lib/storage';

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
      toggle();
    };
    addEventListener('keydown', on);
    return () => removeEventListener('keydown', on);
  }, [toggle, shown]);
  return [open, toggle];
}

/**
 * The setup rail, when its rows don't all fit (a song with every row and the mixer on a short
 * window): end it on a row boundary, so it scrolls rather than leaving a row half cut, and so
 * its bottom fade only falls on a row's empty margin.
 */
export function useWholeRail(ref: RefObject<HTMLElement>, key: unknown) {
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    // The fade is 16px: end the rail 8px past the row, so it fades over padding, never over text.
    const SLACK = 8;
    const fit = () => {
      el.style.height = '';
      if (el.scrollHeight <= el.clientHeight + 1) return;
      const top = el.getBoundingClientRect().top - el.scrollTop;
      const room = el.clientHeight - SLACK;
      let cut = 0;
      for (const r of el.querySelectorAll('.sgroup-head, .sgroup-box > *, .setup-links')) {
        const b = r.getBoundingClientRect().bottom - top;
        if (b <= room && b > cut) cut = b;
      }
      if (cut) el.style.height = `${Math.ceil(cut + SLACK)}px`;
    };
    fit();
    const ro = new ResizeObserver(fit);
    if (el.parentElement) ro.observe(el.parentElement);
    if (el.firstElementChild) ro.observe(el.firstElementChild);
    return () => ro.disconnect();
  }, [ref, key]);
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
      el.style.height = '';
      const first = el.firstElementChild as HTMLElement | null;
      if (!first) return;
      const gap = parseFloat(getComputedStyle(el).rowGap) || 0;
      const row = first.offsetHeight + gap;
      const bottom = parent.getBoundingClientRect().bottom - parseFloat(getComputedStyle(parent).paddingBottom);
      const rows = Math.max(1, Math.floor((bottom - el.getBoundingClientRect().top + gap) / row));
      if (el.scrollHeight > rows * row - gap + 1) el.style.height = `${rows * row - gap}px`;
      more();
    };
    fit();
    const ro = new ResizeObserver(fit);
    ro.observe(parent);
    el.addEventListener('scroll', more, { passive: true });
    return () => {
      ro.disconnect();
      el.removeEventListener('scroll', more);
    };
  }, [ref, key]);
}
