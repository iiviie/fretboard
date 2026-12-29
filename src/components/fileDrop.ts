import { useEffect, useRef, useState } from 'react';
import { hand } from '../lib/pasted';
import { hrefFor } from '../lib/routes';

/** A file dropped anywhere on the page. Answers whether one is being held over it now. */
export function useFileDrop(on: boolean, take: (file: File) => void): boolean {
  const [over, setOver] = useState(false);
  const latest = useRef(take);
  latest.current = take;
  useEffect(() => {
    if (!on) return;
    // Entering a child fires before leaving its parent: count, so it doesn't flicker.
    let depth = 0;
    const files = (e: DragEvent) => !!e.dataTransfer && [...e.dataTransfer.types].includes('Files');
    const enter = (e: DragEvent) => {
      if (!files(e)) return;
      e.preventDefault();
      depth++;
      setOver(true);
    };
    const move = (e: DragEvent) => files(e) && e.preventDefault();
    const leave = () => {
      depth = Math.max(0, depth - 1);
      if (!depth) setOver(false);
    };
    const drop = (e: DragEvent) => {
      if (!files(e)) return;
      e.preventDefault();
      depth = 0;
      setOver(false);
      const f = e.dataTransfer?.files?.[0];
      if (f) latest.current(f);
    };
    addEventListener('dragenter', enter);
    addEventListener('dragover', move);
    addEventListener('dragleave', leave);
    addEventListener('drop', drop);
    return () => {
      removeEventListener('dragenter', enter);
      removeEventListener('dragover', move);
      removeEventListener('dragleave', leave);
      removeEventListener('drop', drop);
      setOver(false);
    };
  }, [on]);
  return over;
}

/** A file taken to the page that adds tabs, read there and sent nowhere. `song`: what it is a tab of, as that page's address says it. */
export function addDropped(f: File, song: Record<string, string> = {}) {
  hand(f);
  location.hash = hrefFor.add(song);
}

/** The same, for a file dropped anywhere on a page that has no other use for one. Answers whether one is being held over it. */
export const useTabDrop = (song: Record<string, string> = {}): boolean => useFileDrop(true, (f) => addDropped(f, song));

/** What the page says meanwhile. */
export const ADD_WORDS = 'drop to add it as a tab of your own';
