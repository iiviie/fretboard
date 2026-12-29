import { useEffect, useState } from 'react';
import { fetchRelated } from '../lib/api';
import type { Related } from '../lib/related';
import { useRefused } from '../lib/session';

/** Answers kept for this visit: every view of a song asks once, and going between them shows the set at once. */
const known = new Map<string, Promise<Related | null>>();
const keyOf = (artist: string, song: string) => `${artist}|${song}`.normalize('NFKC').toLowerCase().replace(/\s+/g, ' ').trim();

/** The song's other views and its tempo (/api/related), or null until known (and when it can't be had). */
export function useRelated(artist: string | null | undefined, song: string | null | undefined): Related | null {
  // Both are read from Ultimate Guitar and Songsterr: with neither, there is nothing to ask.
  const refused = useRefused();
  const k = artist && song && !(refused.includes('ug') && refused.includes('songsterr')) ? keyOf(artist, song) : '';
  const [got, setGot] = useState<{ k: string; r: Related | null } | null>(null);
  useEffect(() => {
    if (!k) return;
    let live = true;
    let p = known.get(k);
    if (!p) {
      // A failure isn't kept: the next page asks again.
      p = fetchRelated(artist!, song!).catch(() => {
        known.delete(k);
        return null;
      });
      known.set(k, p);
    }
    p.then((r) => live && setGot({ k, r }));
    return () => {
      live = false;
    };
  }, [k]); // eslint-disable-line react-hooks/exhaustive-deps
  return got && got.k === k ? got.r : null;
}
