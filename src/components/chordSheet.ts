import { useEffect, useState } from 'react';
import { fetchTab } from '../lib/api';
import { parseRoute, siteOf } from '../lib/routes';
import { useRefused } from '../lib/session';
import { songFromUG, type Song } from '../lib/song';
import { playFor, type CatalogEntry } from '../lib/songs';
import type { ChordSync } from '../lib/track';

export interface ChordSheet {
  song: Song;
  sync: ChordSync;
  /** Semitones from the written chords to the recording: the sheet's capo, plus the build's displayTranspose when the recording sits elsewhere. */
  sounding: number;
}

/**
 * Where the sheet is: 'waiting' (the tab doesn't follow the recording yet), 'pending' while it's
 * fetched, 'ready', or 'failed' (no sheet, or its chords aren't lined up with the recording).
 * Space for its chords and words is kept only while it may still come.
 */
export type ChordSheetState = 'waiting' | 'pending' | 'ready' | 'failed';

/** The sheets had this visit: another part of the song shows its own from the start, while it's asked for again. */
const known = new Map<string, ChordSheet>();

/**
 * A tab's chord sheet on the same recording: the catalog song's checked sheet with the alignment
 * its build measured (/api/songs/<id>/play?view=chords), so the chord names and words over the
 * tab are where the gates checked them. A song whose chords weren't lined up shows none.
 * `following`: the tab itself follows the recording (otherwise there is nothing to place them on);
 * `pending`: that isn't known yet.
 */
export function useChordSheet(entry: CatalogEntry | null, following: boolean, pending = false): { sheet: ChordSheet | null; state: ChordSheetState } {
  const id = entry?.id ?? null;
  const chords = entry?.views.find((v) => v.label === 'chords')?.href ?? null;
  const [sheet, setSheet] = useState<ChordSheet | null>(() => (following && known.get(`${id}|${chords}`)) || null);
  const [state, setState] = useState<ChordSheetState>(sheet ? 'ready' : 'waiting');
  const refused = useRefused();
  const site = chords ? siteOf(chords) : null;
  // A sheet whose site isn't read shows none, and isn't asked for.
  const usable = !!entry && !(site && refused.includes(site)) && ['synced', 'synced-beats-unreliable', 'synced-approx'].includes(entry.verdicts.chords);
  useEffect(() => {
    if (!id || !chords || !usable) {
      setSheet(null);
      setState(entry ? 'failed' : 'waiting');
      return;
    }
    if (!following) {
      // Still finding out whether the tab follows: keep the lanes' room. It doesn't: no lanes.
      setSheet(null);
      setState(pending ? 'waiting' : 'failed');
      return;
    }
    const ctl = new AbortController();
    const had = known.get(`${id}|${chords}`);
    if (had) setSheet(had);
    setState(had ? 'ready' : 'pending');
    (async () => {
      const r = parseRoute(chords);
      if (r.name !== 'ug') throw new Error('no sheet');
      const [play, raw] = await Promise.all([playFor(id, 'chords', undefined, ctl.signal), fetchTab(r.url, ctl.signal)]);
      if (ctl.signal.aborted) return;
      if (!play.sync || play.follow === 'none') {
        known.delete(`${id}|${chords}`);
        setSheet(null);
        return setState('failed');
      }
      const song = songFromUG(raw);
      const got = { song, sync: play.sync as ChordSync, sounding: song.capo + (play.displayTranspose ?? 0) };
      const same = JSON.stringify(had) === JSON.stringify(got);
      known.set(`${id}|${chords}`, same ? had! : got);
      if (!same) setSheet(got);
      setState('ready');
    })().catch(() => !ctl.signal.aborted && !had && setState('failed'));
    return () => ctl.abort();
  }, [id, chords, usable, following, pending]); // eslint-disable-line react-hooks/exhaustive-deps
  return { sheet, state };
}
