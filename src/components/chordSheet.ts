import { useEffect, useState } from 'react';
import { fetchTab, searchTabs } from '../lib/api';
import { parseRoute } from '../lib/routes';
import { songFromUG, type Song } from '../lib/song';
import { chordSyncRequest, syncRequest, type ChordSync } from '../lib/track';
import { groupHits } from './SearchPage';

export interface ChordSheet {
  song: Song;
  sync: ChordSync;
}

/**
 * A tab's chord sheet, lined up with the same recording the tab plays: the
 * learning list's chords view when there is one, else the best Ultimate Guitar
 * match. It asks the aligner exactly what the chords page asks, so the times
 * agree with that page (and come straight from the server's cache).
 * Nothing found is fine: it stays null.
 */
export function useChordSheet(trackId: string | null, artist: string, title: string, chordsHref?: string): ChordSheet | null {
  const [sheet, setSheet] = useState<ChordSheet | null>(null);
  useEffect(() => {
    if (!trackId) return;
    const ctl = new AbortController();
    (async () => {
      let url: string | undefined;
      const r = chordsHref ? parseRoute(chordsHref) : null;
      if (r?.name === 'ug') url = r.url;
      if (!url) {
        const { results } = await searchTabs(`${artist} ${title}`, 1, ctl.signal);
        const groups = groupHits(results);
        const g = groups.find((x) => x.artist.toLowerCase() === artist.toLowerCase()) ?? groups[0];
        url = g?.views.find((v) => v.label === 'chords')?.hit.url;
      }
      if (!url) return;
      const song = songFromUG(await fetchTab(url, ctl.signal));
      const sync = await syncRequest<ChordSync>({ track: trackId, ...chordSyncRequest(song) }, ctl.signal);
      if (!ctl.signal.aborted) setSheet({ song, sync });
    })().catch(() => {
      /* no chords is fine */
    });
    return () => ctl.abort();
  }, [trackId, artist, title, chordsHref]);
  return sheet;
}
