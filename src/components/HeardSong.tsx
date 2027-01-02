/**
 * #/chords/mine-… and #/tab/mine-…: a song of the visitor's own, heard in this browser from their file (src/lib/hear). The chords and tab pages like any other (EarPage); all of it
 * comes from the browser's database, and the server is asked for nothing but the words.
 */
import { useEffect, useMemo, useState } from 'react';
import { readEar, type Ear } from '../lib/ear';
import { heardEntry, useHeard } from '../lib/heard';
import { settle } from '../lib/hear/line';
import { shelf, type Shelved } from '../lib/hear/shelf';
import { askedAs } from '../lib/hear/words';
import { hrefFor } from '../lib/routes';
import EarPage, { type MyOwn } from './EarPage';
import { ScreenSkeleton } from './SongPage';

const earIn = (s: Shelved): Ear | null => {
  try {
    return readEar(s.ear);
  } catch {
    return null;
  }
};

export default function HeardSong({ id, tab }: { id: string; tab: boolean }) {
  const all = useHeard();
  const [got, setGot] = useState<{ song: Shelved; ear: Ear; src: string | null } | null>();
  // (It changes when it is renamed, or its words come: then it is looked at again.)
  const about = all.find((h) => h.id === id);
  const passing = !!about?.passing;
  const names = about && `${about.artist}|${about.title}`;
  const [settled, setSettled] = useState(0);
  useEffect(() => {
    let live = true;
    void (async () => {
      const song = await shelf.get(id);
      const ear = song && earIn(song);
      if (!live) return;
      if (!song || !ear) return setGot(null);
      const src = await shelf.src(id);
      if (!live) return;
      setGot({ song, ear, src });
      // Its words weren't looked for under the names it has now, or nobody answered then.
      if (song.words?.as === askedAs(song)) return;
      await settle(shelf, id).then(() => live && setSettled((n) => n + 1), () => {});
    })();
    return () => void (live = false);
  }, [id, names, settled]);
  const mine = useMemo<MyOwn | null>(() => (got ? { ear: got.ear, src: got.src, loose: got.song.words?.loose ?? null, passing } : null), [got, passing]);
  const entry = useMemo(() => got && heardEntry({ id, title: got.song.title, artist: got.song.artist, at: got.song.at, tab: !!got.ear.tab }), [id, got]);
  if (got === undefined) return <ScreenSkeleton chordRail={!tab} />;
  if (!mine || !entry) return <NotHere />;
  return <EarPage key={id} entry={entry} href={tab ? hrefFor.earTab(id) : hrefFor.ear(id)} tab={tab} mine={mine} instead={() => <NotHere />} />;
}

function NotHere() {
  return (
    <div className="page making">
      <p className="note">That song isn’t in this browser. It was heard from somebody’s own file, and is kept only where that was done.</p>
      <p className="note">
        <a className="link" href={hrefFor.hear()}>
          have a file of it?
        </a>
      </p>
    </div>
  );
}
