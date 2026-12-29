import { useEffect, useState } from 'react';
import { lastCatalog, loadCatalog, type CatalogEntry } from '../lib/songs';

/** The catalog's songs: as last known at once, then as asked now. Null until the first answer; none when it can't be had. */
export function useSongs(): CatalogEntry[] | null {
  const [songs, setSongs] = useState<CatalogEntry[] | null>(() => lastCatalog()?.songs ?? null);
  useEffect(() => {
    let live = true;
    loadCatalog().then((c) => live && setSongs(c.songs), () => live && setSongs((s) => s ?? []));
    return () => void (live = false);
  }, []);
  return songs;
}
