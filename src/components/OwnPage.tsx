/**
 * The pages that show a tab the visitor added (src/lib/ownTabs.ts): its own address, and the address of a
 * song's view whose site doesn't let itself be read, where the visitor's tab stands in for it, or else the
 * song's chords by ear (EarPage). Either way it is the same chords page or tab page as any other (SongPage, ScorePage).
 */
import { Component, useEffect, useMemo, useState, type ReactNode } from 'react';
import { openOwn, type Opened } from '../lib/ownFile';
import { own, ownAt, ownWord, useOwn, type Own } from '../lib/ownTabs';
import { nameOf } from '../lib/recent';
import { hrefFor, parseRoute, samePage, siteOf, type Route } from '../lib/routes';
import { useRefused } from '../lib/session';
import { earPage, matchPage, type CatalogEntry } from '../lib/songs';
import { viewWord } from '../lib/songViews';
import { viewLabel } from '../lib/ugSearch';
import { kindInUrl } from '../lib/ugUrl';
import EarPage from './EarPage';
import { ADD_WORDS, useTabDrop } from './fileDrop';
import { Closed, nameOfPage } from './Missing';
import { ScoreView } from './ScorePage';
import { LoadingBar, ScreenSkeleton, SongView } from './SongPage';
import { useSongs } from './useSongs';

function Gone({ why, id }: { why: string; id?: string }) {
  const over = useTabDrop();
  return (
    <div className="page">
      <p className="note">{why}</p>
      <a className="link" href={hrefFor.add(id ? { own: id } : {})}>
        {over ? ADD_WORDS : id ? 'rename or remove it' : 'add your own'}
      </a>
    </div>
  );
}

/** A kept tab that can't be drawn takes only its own page with it, never the app: `instead` stands there. */
class Guard extends Component<{ instead: ReactNode; children: ReactNode }, { failed: boolean }> {
  state = { failed: false };
  static getDerivedStateFromError = () => ({ failed: true });
  render() {
    return this.state.failed ? this.props.instead : this.props.children;
  }
}

/** What was kept, read and shown. While another part of it is read, the one before stays. `instead`: the page when it can't be, told why. */
function Show({ mine, part, href, entry, label, instead }: { mine: Own; part?: number; href: string; entry: CatalogEntry | null; label: string; instead: (why: string) => ReactNode }) {
  const [got, setGot] = useState<{ of: string; it: Opened } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const { id, title, artist, kind } = mine;
  const of = `${id}|${part ?? 0}|${title}|${artist}`;
  useEffect(() => {
    let live = true;
    own
      .data(id)
      .then((d) => {
        if (!d) {
          // Removed in another window, probably: the list is looked at again, and the page is the song's own once more.
          void own.load();
          throw new Error('It isn’t in this browser any more.');
        }
        return openOwn({ id, title, artist, kind }, d.data, part);
      })
      .then(
        (it) => live && (setGot({ of, it }), setError(null)),
        (e: Error) => live && setError(e.message),
      );
    return () => void (live = false);
  }, [of]); // eslint-disable-line react-hooks/exhaustive-deps
  const why = (e: string) => `“${title}” couldn’t be opened: ${e}`;
  if (error) return instead(why(error));
  if (!got || !got.of.startsWith(`${id}|`)) return <ScreenSkeleton chordRail={mine.view === 'chords'} />;
  return (
    <Guard key={got.of} instead={instead(why('the page couldn’t draw it.'))}>
      <LoadingBar on={got.of !== of} />
      {'song' in got.it ? (
        <SongView key={got.it.song.id} song={got.it.song} href={href} mine={mine} label={label} />
      ) : (
        <ScoreView key={got.it.score.id} score={got.it.score} href={href} known={entry} refused={null} mine={mine} />
      )}
    </Guard>
  );
}

/** #/own/<id> */
export default function OwnPage({ id, part }: { id: string; part?: number }) {
  const all = useOwn();
  const songs = useSongs();
  const refused = useRefused();
  const mine = all?.find((o) => o.id === id) ?? null;
  if (!all || (mine?.song && !songs)) return <ScreenSkeleton chordRail />;
  if (!mine) return <Gone why="That tab isn’t in this browser. One you add is kept only where you added it." />;
  const entry = songs?.find((s) => s.id === mine.song) ?? null;
  // Among its song's views it stands for the one that can't be read, or for itself.
  const theirs = entry?.views.find((v) => v.label === mine.view);
  const site = theirs ? siteOf(theirs.href) : null;
  return <Show mine={mine} part={part} href={hrefFor.own(id, part)} entry={entry} label={theirs && site && refused.includes(site) ? viewWord(theirs) : ownWord(mine)} instead={(why) => <Gone why={why} id={id} />} />;
}

/** The address of a sheet or tab on a site that doesn't let itself be read. */
export function ClosedPage({ route }: { route: Extract<Route, { name: 'ug' | 'songsterr' | 'flat' }> }) {
  const all = useOwn();
  const songs = useSongs();
  const refused = useRefused();
  const href = route.name === 'ug' ? hrefFor.ug(route.url) : route.name === 'flat' ? hrefFor.flat(route.id, route.key) : hrefFor.songsterr(route.id, route.part);
  const label = route.name === 'ug' ? viewLabel(kindInUrl(route.url)) : 'full tab';
  const named = useMemo(() => nameOfPage(href), [href]);
  if (!all || !songs) return <ScreenSkeleton chordRail={label === 'chords'} />;
  const source = route.name === 'ug' ? ({ kind: 'ug', url: route.url } as const) : route.name === 'flat' ? ({ kind: 'flat', id: route.id } as const) : ({ kind: 'songsterr', id: route.id } as const);
  const entry = matchPage(songs, source, named?.artist ?? '', named?.title ?? '')?.entry ?? null;
  const view = label === 'chords' ? 'chords' : 'tab';
  // Added to this song; or, for a song that isn't in the catalog, one of the same name.
  const mine = ownAt(all, songs, href, refused) ?? (!entry && named ? all.find((o) => o.view === view && nameOf(o) === nameOf(named)) : null) ?? null;
  const theirs = entry?.views.find((v) => samePage(v.href, href));
  const closed = (broken?: { why: string; id: string }) => <Closed key={href} site={route.name} href={href} label={label} entry={entry} named={named} broken={broken} />;
  // One that can't be opened doesn't take the song's page with it: the recording and the ways on stay.
  if (mine) return <Show key={mine.id} mine={mine} href={href} entry={entry} label={theirs ? viewWord(theirs) : label} instead={(why) => closed({ why, id: mine.id })} />;
  // Its own chords by ear, where it has them.
  const ear = entry && earPage(entry, refused);
  if (ear && samePage(ear, href)) return <EarPage key={entry.id} entry={entry} href={href} instead={closed} />;
  // A tab that can't be read, of a song whose chords can: the tab made from those, else the chords, not a page that
  // leads nowhere. (Either one's header has the way to the full tab on its own site.)
  const arranged = view === 'tab' && !['bass', 'ukulele'].includes(label) ? entry?.views.find((v) => parseRoute(v.href).name === 'earTab') : undefined;
  if (ear) return <Onward to={arranged?.href ?? ear} />;
  return closed();
}

/** Another page in this one's place: Back doesn't return here. */
function Onward({ to }: { to: string }) {
  const rail = parseRoute(to).name !== 'earTab';
  useEffect(() => location.replace(to), [to]);
  return <ScreenSkeleton chordRail={rail} />;
}
