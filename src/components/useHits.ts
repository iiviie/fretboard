import { useEffect, useMemo, useState } from 'react';
import { entryOf, hitIndex, notIn, searchHits, type HitRow } from '../lib/oldHits';
import type { CatalogEntry } from '../lib/songs';

/** The old hits (src/lib/oldHits.ts) that typed words may mean, as the lists take songs, without those of `songs`. Their names are fetched with the first word typed. Null while they aren't here. */
export function useHits(q: string, songs: CatalogEntry[] | null, most = 8): CatalogEntry[] | null {
  const [rows, setRows] = useState<HitRow[] | null>(null);
  const typed = q.trim().length > 1;
  useEffect(() => {
    if (!typed || rows) return;
    let live = true;
    void hitIndex().then((r) => live && setRows(r));
    return () => void (live = false);
  }, [typed, rows]);
  return useMemo(() => (!typed ? [] : rows && songs ? notIn(searchHits(rows, q, most + songs.length), songs).slice(0, most).map(entryOf) : null), [typed, rows, q, songs, most]);
}
