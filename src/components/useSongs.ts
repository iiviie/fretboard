import { useEffect, useState } from 'react';
import { gaveSound } from '../lib/ownSound';
import { lastCatalog, loadCatalog, type CatalogEntry } from '../lib/songs';

/** What a list shows: not a song that came from somebody else's sound and that nothing tells to be the one it is called. (It has its page for who has the link.) */
export const listed = (songs: CatalogEntry[]) => songs.filter((s) => !s.unproved || gaveSound(s.id));

/** The catalog's songs: as last known at once, then as asked now. Null until the first answer; none when it can't be had. */
export function useSongs(): CatalogEntry[] | null {
  const [songs, setSongs] = useState<CatalogEntry[] | null>(() => (lastCatalog() ? listed(lastCatalog()!.songs) : null));
  useEffect(() => {
    let live = true;
    loadCatalog().then((c) => live && setSongs(listed(c.songs)), () => live && setSongs((s) => s ?? []));
    return () => void (live = false);
  }, []);
  return songs;
}
