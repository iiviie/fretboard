import { useEffect, useState } from 'react';
import { fetchTab, searchTabs } from '../lib/api';
import { parseRoute } from '../lib/routes';
import { songFromUG, type Song } from '../lib/song';
import { chordSyncRequest, syncRequest, type ChordSync } from '../lib/track';
import { groupHits } from '../lib/ugSearch';
import { matchSong } from '../lib/sheetMatch';

export interface ChordSheet {
  song: Song;
  sync: ChordSync;
}

/**
 * Where the sheet is: 'waiting' for the recording to be found (it's lined up with that), 'pending'
 * while it's fetched and lined up, 'ready', or 'failed' (no sheet, no recording, or the lookup or
 * the alignment went wrong). Space for its chords and words is kept only while it may still come.
 */
export type ChordSheetState = 'waiting' | 'pending' | 'ready' | 'failed';

/**
 * A tab's chord sheet, lined up with the same recording the tab plays: the
 * learning list's chords view when there is one, else the best Ultimate Guitar
 * chords of the same song by the same artist (lib/sheetMatch), else none. It asks the aligner exactly what the chords page asks, so the times
 * agree with that page (and come straight from the server's cache).
 * Nothing found is fine: it stays null, and says so (`state`). `noTrack`: the recording's lookup
 * is over and found nothing, so no sheet can be lined up.
 */
export function useChordSheet(
  trackId: string | null,
  artist: string,
  title: string,
  chordsHref?: string,
  noTrack = false,
): { sheet: ChordSheet | null; state: ChordSheetState } {
  const [sheet, setSheet] = useState<ChordSheet | null>(null);
  const [state, setState] = useState<ChordSheetState>('waiting');
  useEffect(() => {
    if (!trackId) {
      setState(noTrack ? 'failed' : 'waiting');
      return;
    }
    const ctl = new AbortController();
    setState('pending');
    (async () => {
      let url: string | undefined;
      const r = chordsHref ? parseRoute(chordsHref) : null;
      if (r?.name === 'ug') url = r.url;
      if (!url) {
        const { results } = await searchTabs(`${artist} ${title}`, 1, ctl.signal);
        // The same song by the same artist, or nothing: never another song's chords and words.
        url = matchSong(groupHits(results), artist, title)?.views.find((v) => v.label === 'chords')?.hit.url;
      }
      if (!url) {
        if (!ctl.signal.aborted) setState('failed');
        return;
      }
      const song = songFromUG(await fetchTab(url, ctl.signal));
      const sync = await syncRequest<ChordSync>({ track: trackId, ...chordSyncRequest(song) }, ctl.signal);
      if (ctl.signal.aborted) return;
      setSheet({ song, sync });
      setState('ready');
    })().catch(() => {
      // No chords is fine: say so, so nothing waits for them.
      if (!ctl.signal.aborted) setState('failed');
    });
    return () => ctl.abort();
  }, [trackId, artist, title, chordsHref, noTrack]);
  return { sheet, state };
}
