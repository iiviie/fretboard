/**
 * A catalog song's chords at their own address, worked out from its recording by a program (src/lib/ear.ts),
 * while the site that has its sheet doesn't let itself be read: the chords page like any other (SongPage), which
 * says that they are by ear. The song's words come from the app's lyrics route, as on its tab's page.
 */
import { useCallback, useEffect, useMemo, useState, type ReactNode } from 'react';
import { EAR_SURE, readEar, type Ear } from '../lib/ear';
import { earSong, wordsOf } from '../lib/earSheet';
import type { LyricLine } from '../lib/lyrics';
import { playFor, type CatalogEntry, type Play } from '../lib/songs';
import type { Track } from '../lib/track';
import { songWords } from '../lib/words';
import { ScreenSkeleton, SongView } from './SongPage';

/** How long the page waits for the words before the chords stand in bars. (Words that come later take their place.) */
const PATIENCE = 2500;

/** `instead`: the page there is when the song has none after all, or they can't be had. */
export default function EarPage({ entry, href, instead }: { entry: CatalogEntry; href: string; instead: () => ReactNode }) {
  const { id, title, artist } = entry;
  const [got, setGot] = useState<{ play: Play; track: Track; ear: Ear } | null>(null);
  const [none, setNone] = useState(false);
  const [asked, setAsked] = useState(0);
  const again = useCallback(() => setAsked((n) => n + 1), []);
  useEffect(() => {
    const ctl = new AbortController();
    playFor(id, 'chords', undefined, ctl.signal)
      .then((play) => {
        if (!play.track) throw new Error('no recording');
        const ear = readEar(play.ear);
        if (!ctl.signal.aborted) setGot({ play, track: play.track, ear });
      })
      .catch(() => !ctl.signal.aborted && setNone(true));
    return () => ctl.abort();
  }, [id, asked]);

  /** Undefined until it is known whether there are any. */
  const [words, setWords] = useState<LyricLine[] | null>();
  useEffect(() => {
    if (!got) return;
    // None that surely go with this recording: nothing to ask for.
    if (!got.ear.words) return setWords(null);
    const ctl = new AbortController();
    const late = setTimeout(() => setWords((w) => w ?? null), PATIENCE);
    songWords(got.track, artist, title, ctl.signal)
      .then((r) => wordsOf(r?.lines ?? null, got.ear), () => null)
      .then((w) => {
        if (ctl.signal.aborted) return;
        clearTimeout(late);
        setWords(w);
      });
    return () => {
      ctl.abort();
      clearTimeout(late);
    };
  }, [got, artist, title]);

  const page = useMemo(() => {
    if (!got || words === undefined) return null;
    const { song, sync } = earSong(got.ear, { id, title, artist, sheet: href }, words);
    const beats = !!got.ear.bar && got.ear.bar.sure >= EAR_SURE;
    const play: Play = { ...got.play, sync, follow: beats ? 'synced' : 'beats-unreliable', why: null, unchecked: false, preparing: undefined, displayTranspose: 0 };
    return { song, ear: { song: id, play, again } };
  }, [got, words, id, title, artist, href, again]);

  if (none) return <>{instead()}</>;
  if (!page) return <ScreenSkeleton chordRail />;
  return <SongView key={words ? 'words' : 'bars'} song={page.song} href={href} ear={page.ear} />;
}
