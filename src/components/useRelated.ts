import { useEffect, useState } from 'react';
import { fetchRelated } from '../lib/api';
import type { Related } from '../lib/related';

/** Answers kept for this visit: every view of a song asks once, and going between them shows the set at once. */
const known = new Map<string, Promise<Related | null>>();
const keyOf = (artist: string, song: string) => `${artist}|${song}`.normalize('NFKC').toLowerCase().replace(/\s+/g, ' ').trim();

/** The song's other views and its tempo (/api/related), or null until known (and when it can't be had). */
export function useRelated(artist: string | null | undefined, song: string | null | undefined): Related | null {
  const k = artist && song ? keyOf(artist, song) : '';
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
