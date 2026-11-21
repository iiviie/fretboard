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

/** The setup rail can be folded away (and back with S); remembered across songs. */
export function useSetupRail(): [boolean, () => void] {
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
    const on = (e: KeyboardEvent) => {
      if (e.key.toLowerCase() !== 's' || e.metaKey || e.ctrlKey || e.altKey) return;
      if ((e.target as HTMLElement).closest('input, select, textarea, [contenteditable]')) return;
      e.preventDefault();
      toggle();
    };
    addEventListener('keydown', on);
    return () => removeEventListener('keydown', on);
  }, [toggle]);
  return [open, toggle];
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
