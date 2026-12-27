import { useEffect, useMemo, useState } from 'react';
import { loadCatalog, matchPage, type CatalogEntry, type PageSource } from '../lib/songs';
import { insteadOf, songViews } from '../lib/songViews';
import { getRecent } from '../lib/storage';
import { nameInUrl } from '../lib/ugUrl';
import { useCompact } from './layout';
import { stopHeld } from './recording';
import SongHeader from './SongHeader';
import { useRelated } from './useRelated';

/** Why a page of a song didn't come, in plain words that end a sentence. `site`: where it lives, as a reader knows it. */
export function refusal(site: string, error: string): string {
  if (/isn’t answering/.test(error)) return `${site} isn’t answering`;
  if (/fetch|load failed|network/i.test(error)) return 'there’s no connection';
  return error.replace(/\.\s*$/, '');
}

const PAGE: Record<string, string> = { chords: 'The chords', bass: 'The bass tab', ukulele: 'The ukulele chords' };

/**
 * The page of a view its site won't hand over: the song's name and its other views (they come from
 * elsewhere), what happened in plain words, a way to ask again, and the view to read meanwhile.
 *
 * `label`: which view this is ("chords", "tab", "full tab"…). `opened`: is a page opened before this one?
 */
export default function Missing({ source, href, label, opened, why, asking, retry }: { source: PageSource; href: string; label: string; opened: (recent: string) => boolean; why: string; asking: boolean; retry: () => void }) {
  // Coming from another view of the song, it played on meanwhile: not on a page with nothing to play.
  useEffect(stopHeld, []);
  const compact = useCompact();
  // Its name: from when it was opened here before, or as its link spells it, until the catalog says.
  const named = useMemo(() => getRecent().find((r) => opened(r.href)) ?? (source.kind === 'ug' ? nameInUrl(source.url) : null), []); // eslint-disable-line react-hooks/exhaustive-deps
  const [entry, setEntry] = useState<CatalogEntry | null>(null);
  useEffect(() => {
    let live = true;
    loadCatalog().then((c) => live && setEntry(matchPage(c.songs, source, named?.artist ?? '', named?.title ?? '')?.entry ?? null), () => {});
    return () => void (live = false);
  }, []); // eslint-disable-line react-hooks/exhaustive-deps
  const title = entry?.title ?? named?.title ?? '';
  const artist = entry?.artist ?? named?.artist ?? '';
  const rel = useRelated(artist, title);
  const views = useMemo(() => songViews({ title, entry, ug: rel?.views ?? [], songsterr: rel?.songsterr ?? null, current: { href, label } }), [title, entry, rel, href, label]);
  const other = insteadOf(views, href, /isn’t answering$/.test(why));
  return (
    <div className={`screen song ${label === 'full tab' ? 'score' : compact ? `compact ${compact}` : ''} missing`}>
      <div className="center">
        <div className="screen-top">{title && <SongHeader title={title} artist={artist} views={views} current={href} />}</div>
        <div className="missing-body">
          <p className="missing-why">
            {PAGE[label] ?? 'The tab'} couldn’t be opened: {why}.
          </p>
          <p className="missing-do">
            <button className="link text-btn" onClick={retry} disabled={asking}>
              {asking ? 'asking again…' : 'try again'}
            </button>
            {other ? (
              <a className="link" href={other.href}>
                {other.label === 'chords' ? 'read the chords' : `open the ${other.label}`}
              </a>
            ) : (
              <a className="link" href="#/">
                ← home
              </a>
            )}
          </p>
        </div>
      </div>
    </div>
  );
}
