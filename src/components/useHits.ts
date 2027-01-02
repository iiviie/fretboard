import { useCallback, useEffect, useMemo, useState } from 'react';
import { entryOf, hitIndex, notIn, searchHits, type HitRow } from '../lib/oldHits';
import type { CatalogEntry } from '../lib/songs';

export interface Hits {
  /** Those the words may mean. Null while their names aren't here. */
  hits: CatalogEntry[] | null;
  /** Their names couldn't be fetched. They are asked for again with the next letter, or by `again`. */
  failed: boolean;
  again: () => void;
}

/** The old hits (src/lib/oldHits.ts) that typed words may mean, as the lists take songs, without those of `songs`. Their names are fetched with the first word typed. */
export function useHits(q: string, songs: CatalogEntry[] | null, most = 8): Hits {
  const [rows, setRows] = useState<HitRow[] | null>(null);
  const [failed, setFailed] = useState(false);
  const [asked, setAsked] = useState(0);
  const typed = q.trim().length > 1;
  const word = typed ? q : '';
  useEffect(() => {
    if (!word || rows) return;
    let live = true;
    hitIndex().then(
      (r) => live && (setRows(r), setFailed(false)),
      () => live && setFailed(true),
    );
    return () => void (live = false);
  }, [word, rows, asked]);
  const hits = useMemo(() => (!typed ? [] : rows && songs ? notIn(searchHits(rows, q, most + songs.length), songs).slice(0, most).map((r) => entryOf(r)) : null), [typed, rows, q, songs, most]);
  return { hits, failed: failed && typed, again: useCallback(() => (setFailed(false), setAsked((n) => n + 1)), []) };
}
