import { useEffect, useRef, useState } from 'react';
import { hand, handSound, isAudio } from '../lib/pasted';
import { hrefFor } from '../lib/routes';
import { session } from '../lib/session';

/** A file dropped anywhere on the page. Answers whether one is being held over it now. */
export function useFileDrop(on: boolean, take: (file: File, all: File[]) => void): boolean {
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
      const all = [...(e.dataTransfer?.files ?? [])];
      if (all.length) latest.current(all[0], all);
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

/** Sound files taken to the page that has them heard in this browser, where that is offered (src/lib/hear). `song`: what they were looked for as. */
export function hearFiles(files: File[], { title, artist }: Record<string, string> = {}): boolean {
  const sound = files.filter(isAudio);
  if (!sound.length || !session().me?.hear) return false;
  handSound(sound);
  location.hash = hrefFor.hear({ ...(title ? { title } : {}), ...(artist ? { artist } : {}) });
  return true;
}

/** A file taken to the page that adds tabs, read there and sent nowhere. `song`: what it is a tab of, as that page's address says it. */
export function addDropped(f: File, song: Record<string, string> = {}, all: File[] = [f]) {
  if (hearFiles(all, song)) return;
  hand(f);
  location.hash = hrefFor.add(song);
}

/** The same, for a file dropped anywhere on a page that has no other use for one. Answers whether one is being held over it. */
export const useTabDrop = (song: Record<string, string> = {}): boolean => useFileDrop(true, (f, all) => addDropped(f, song, all));

/** What the page says meanwhile. */
export const ADD_WORDS = 'drop it to add your own tab';
export const DROP_ANY = 'drop it here: a tab, or a song to hear';
