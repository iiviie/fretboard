import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { outside, ownAt, ownViews, useOwn } from '../lib/ownTabs';
import { hrefFor, parseRoute, samePage, sourceHref } from '../lib/routes';
import { useRefused } from '../lib/session';
import { refusedWords, SITE_NAME, type Site } from '../lib/sites';
import { earPage, loadCatalog, matchPage, type CatalogEntry, type PageSource } from '../lib/songs';
import { insteadOf, songViews, type ViewLink } from '../lib/songViews';
import { getRecent } from '../lib/storage';
import { audioUrl } from '../lib/track';
import { nameInUrl } from '../lib/ugUrl';
import { Group } from './Controls';
import { ADD_WORDS, useTabDrop } from './fileDrop';
import { pageKey, useCompact } from './layout';
import { MIX_KEYS, Mixer, MixLink, MixTag, useMixerKeys } from './Mixer';
import { clock, Player, Rate, type Timeline } from './Player';
import { stopHeld, useRecording, useSongSync } from './recording';
import SongHeader from './SongHeader';
import { RecordingLine } from './SongState';
import { useRelated } from './useRelated';

/** Why a page of a song didn't come, in plain words that end a sentence. `site`: where it lives, as a reader knows it. */
export function refusal(site: string, error: string): string {
  if (/isn’t answering/.test(error)) return `${site} isn’t answering`;
  if (/fetch|load failed|network/i.test(error)) return 'there’s no connection';
  return error.replace(/\.\s*$/, '');
}

const PAGE: Record<string, string> = { chords: 'The chords', bass: 'The bass tab', ukulele: 'The ukulele chords' };

/** The song a page is of, from when it was opened here before, or as its link spells it. */
export function nameOfPage(href: string): { title: string; artist: string } | null {
  const r = parseRoute(href);
  return getRecent().find((x) => samePage(x.href, href)) ?? (r.name === 'ug' ? nameInUrl(r.url) : null);
}

/** What to read meanwhile, in words. */
const instead = (v: ViewLink) => (
  <a className="link" href={v.href}>
    {v.label === 'chords' ? 'read the chords' : v.label === 'yours' ? 'open yours' : `open the ${v.label}`}
  </a>
);

/**
 * The page of a view its site won't hand over just now: the song's name and its other views (they come from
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
  const [all, refused] = [useOwn(), useRefused()];
  const views = useMemo(() => songViews({ title, entry, ug: rel?.views ?? [], songsterr: rel?.songsterr ?? null, own: ownViews(all, entry, refused), byEar: !!earPage(entry, refused), outside: (h) => outside(all, entry, h, refused), current: { href, label } }), [title, entry, rel, href, label, all, refused]);
  const other = insteadOf(views, href, /isn’t answering$/.test(why), refused, (h) => !!entry && (!!ownAt(all, [entry], h, refused) || h === earPage(entry, refused)));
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
              instead(other)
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

/**
 * The page of a view on a site that doesn't let Fretboard read its tabs (src/lib/sites.ts): that, in one
 * sentence, the way to it there, and the way to put one's own in its place. Asking again would change
 * nothing, so it isn't offered. A song in the catalog keeps its recording here, with its parts.
 * `broken`: the visitor's own that should stand here, and why it doesn't.
 */
export function Closed({ site, href, label, entry, named, broken }: { site: Site; href: string; label: string; entry: CatalogEntry | null; named: { title: string; artist: string } | null; broken?: { why: string; id: string } }) {
  const compact = useCompact();
  const title = entry?.title ?? named?.title ?? '';
  const artist = entry?.artist ?? named?.artist ?? '';
  const rel = useRelated(artist, title);
  const [all, refused] = [useOwn(), useRefused()];
  const views = useMemo(() => songViews({ title, entry, ug: rel?.views ?? [], songsterr: rel?.songsterr ?? null, own: ownViews(all, entry, refused), byEar: !!earPage(entry, refused), outside: (h) => outside(all, entry, h, refused), current: { href, label } }), [title, entry, rel, href, label, all, refused]);
  const other = insteadOf(views, href, false, refused, (h) => !!entry && (!!ownAt(all, [entry], h, refused) || h === earPage(entry, refused)));
  const there = sourceHref(href);
  const names = { ...(entry ? { song: entry.id } : {}), ...(title ? { title } : {}), ...(artist ? { artist } : {}) };
  const over = useTabDrop(names);

  /* ---------- the song's recording, with nothing to follow it ---------- */
  const synced = useSongSync({ kind: 'own', song: entry?.id ?? null }, label === 'chords' ? 'chords' : 'tab', artist, title, undefined, !!entry);
  const track = synced.track;
  const hrefs = useRef<string[]>([]);
  hrefs.current = [href, ...[...views.main, ...views.more].map((v) => v.href)];
  const looking = synced.state.kind === 'loading';
  const rec = useRecording(track ? audioUrl(track.id) : null, track?.id ?? null, { stays: (hash) => hrefs.current.some((v) => samePage(v, hash)), looking });
  // Coming from another view of the song, it plays on; not on a page with nothing to play.
  useEffect(() => {
    if (!looking && !track) stopHeld();
  }, [looking, track]);
  const toggle = useCallback(() => (rec.playing ? rec.pause() : rec.play()), [rec]);
  const mixing = !!track && rec.stems.active;
  useMixerKeys(rec.stems, mixing);
  useEffect(() => {
    if (!track) return;
    const on = (e: KeyboardEvent) => {
      if (!pageKey(e)) return;
      if (e.code === 'Space') {
        e.preventDefault();
        if (!e.repeat) toggle();
      } else if (e.key === 'Escape') {
        rec.pause();
        rec.seek(0);
      }
    };
    addEventListener('keydown', on);
    return () => removeEventListener('keydown', on);
  }, [track, toggle, rec]);
  const at = () => (rec.duration ? rec.now() / rec.duration : 0);
  const timeline: Timeline = { duration: rec.duration, ready: rec.duration > 0, at, seek: (f, scrubbing) => rec.seek(f * rec.duration, !!scrubbing), settle: () => rec.commitSeek(), describe: (f) => clock(f * rec.duration), marks: [] };

  return (
    <div className={`screen song ${compact ? `compact ${compact}` : ''} missing closed`}>
      <div className="center">
        <div className="screen-top">{title && <SongHeader title={title} artist={artist} views={views} current={href} />}</div>
        <div className="missing-body">
          {broken && (
            <p className="missing-why">
              {broken.why}{' '}
              <a className="link" href={hrefFor.add({ own: broken.id })}>
                rename or remove it
              </a>
            </p>
          )}
          <p className="missing-why">{refusedWords(site)}</p>
          <p className="missing-do">
            {other && instead(other)}
            {there && (
              <a className="link" href={there} target="_blank" rel="noreferrer">
                open it on {SITE_NAME[site]} ↗
              </a>
            )}
            <a className="link" href={hrefFor.add(names)}>
              {over ? ADD_WORDS : 'add your own'}
            </a>
          </p>
          {track && (
            <div className="setup">
              <Group label="recording" aside={<MixLink stems={rec.stems} />}>
                <Mixer stems={rec.stems} />
              </Group>
              <div className="setup-links">
                <RecordingLine track={track} shown={synced.shown} artist={artist} title={title} view="chords" links={{}} onLineUp={synced.lineUp} />
              </div>
            </div>
          )}
        </div>
        {track && (
          <Player
            playing={rec.playing}
            onToggle={toggle}
            right={
              <>
                <MixTag stems={rec.stems} onReal={() => {}} />
                <Rate rate={rec.rate} onRate={rec.setRate} />
              </>
            }
            timeline={timeline}
            says={rec.says}
            waiting={rec.waiting}
            keys={`Space plays or pauses. Esc goes back to the start.${mixing ? MIX_KEYS : ''} ? lists every key.`}
          >
            <span className="now-hint">the recording</span>
          </Player>
        )}
      </div>
    </div>
  );
}
