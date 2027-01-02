import { useEffect, useLayoutEffect, useMemo, useRef, useState, type FormEvent } from 'react';
import { inOrder, viewWord } from '../lib/songViews';
import { useWholeRows } from './layout';
import { LEARNING } from '../data/library';
import { destinationFor, hrefFor, splitQuery } from '../lib/routes';
import { catalogPoll, poll } from '../lib/poll';
import { nameOf, openedIds, ownRows, recentSongs, withOwn } from '../lib/recent';
import { outside, useOwn } from '../lib/ownTabs';
import { pasteTab } from '../lib/pasted';
import { dismissJob, filterSongs, jobHref, lastCatalog, loadCatalog, orderSongs, removeSongById, rowNote, type CatalogEntry, type JobView } from '../lib/songs';
import { useMe, useRefused } from '../lib/session';
import { getRecent, type SongRef } from '../lib/storage';
import { heardRow, isHeardHere, useHearing, useHeard, useUndone } from '../lib/heard';
import { onTouch } from '../lib/touch';
import { trail, type Place } from '../lib/trail';
import { Hint } from './Controls';
import { ADD_WORDS, DROP_ANY, useTabDrop } from './fileDrop';
import HearLink from './HearLink';
import { ViewA } from './SongHeader';
import { notHeard } from '../lib/oldHits';
import { useHits } from './useHits';
import { listed } from './useSongs';

/** The catalog, asked again every few seconds while a request is being worked on. */
function useCatalog() {
  // Coming back, the list as last known is there at once, while it's asked again.
  const [cat, setCat] = useState<{ songs: CatalogEntry[]; jobs: JobView[] } | null>(lastCatalog);
  const [offline, setOffline] = useState(false);
  const [nonce, setNonce] = useState(0);
  useEffect(() => {
    let stop = false;
    // Not while the page is hidden; slower while nothing changes (src/lib/poll.ts).
    const end = poll(
      () =>
        loadCatalog(true).then(
          (c) => {
            if (stop) return null;
            setCat(c);
            setOffline(false);
            return catalogPoll(c.jobs, c);
          },
          () => {
            if (!stop) setOffline(true);
            return null;
          },
        ),
      3000,
    );
    return () => {
      stop = true;
      end();
    };
  }, [nonce]);
  const shown = useMemo(() => cat && { ...cat, songs: listed(cat.songs) }, [cat]);
  return { cat: shown, offline, reload: () => setNonce((n) => n + 1) };
}

/** How many rows of a scrolling list are below its visible part. */
function useHiddenRows(ref: React.RefObject<HTMLElement>, key: unknown): number {
  const [n, setN] = useState(0);
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const count = () => {
      const bottom = el.getBoundingClientRect().bottom + 4; // a row's last pixel or border may poke out
      setN([...el.children].filter((c) => c.getBoundingClientRect().bottom > bottom).length);
    };
    count();
    const ro = new ResizeObserver(count);
    ro.observe(el);
    el.addEventListener('scroll', count, { passive: true });
    return () => {
      ro.disconnect();
      el.removeEventListener('scroll', count);
    };
  }, [ref, key]);
  return n;
}

const DOING_EAR: Record<string, string> = { chords: 'hearing the chords', tab: 'making the tab', words: 'placing the words' };
const DOING: Record<string, string> = { reference: 'looking it up', recording: 'finding a recording', stems: 'splitting parts', chords: 'lining up chords', tab: 'lining up the tab' };
/** A request's few words for its row: where it is (the request page says more). */
export function jobNote(j: JobView): string {
  if (j.state === 'queued') return j.position > 0 ? `waiting · ${j.position} ahead` : 'starting';
  if (j.state === 'failed') return 'couldn’t be finished';
  const active = (Object.keys(j.stages) as (keyof JobView['stages'])[]).find((k) => j.stages[k]?.state === 'active');
  return active ? ((j.ear && DOING_EAR[active]) || DOING[active]) : 'starting';
}

/** What a song's row says beside it, dim; nothing at all for a song that follows its recording. */
function Note({ text, hint, pending }: { text: string | null; hint?: string; pending?: boolean }) {
  // Pulsing, its dimmest frame still reads (≥ 3:1): a gentler pulse than elsewhere.
  const span = <span className={`row-note ${pending ? 'pulse-soft' : ''}`}>{text ?? ''}</span>;
  return hint ? (
    <Hint text={hint} side="bottom">
      {span}
    </Hint>
  ) : (
    span
  );
}

const NOTE_HINTS: Record<string, string> = {
  'no recording': 'No recording of this song could be used, so it plays with the synth. Its page says how to add one.',
  'not lined up': 'The recording plays, but the sheet and tab are read by hand: they didn’t line up with it closely enough to trust.',
  'tab not lined up': 'The chords follow the recording; the tab is read by hand or played by the synth in time.',
  'chords not lined up': 'The tab follows the recording; the chords are read by hand.',
  recent: 'You opened it lately. It isn’t lined up with a recording yet; its page can ask for that.',
  yours: 'You added it. It is in this browser and nowhere else.',
  'recording looks wrong': 'The recording found doesn’t match the song, so nothing follows it. Its page says how to add another.',
};

/** What was typed, as the request form's names. */
function typed(q: string): Record<string, string> {
  if (!q.trim()) return {};
  const { artist, title } = splitQuery(q);
  return artist ? { artist, title } : { title };
}

/** "remove" on a song's row (on hover; to touch, after "edit"), asking once in place: "remove · sure?". */
function Remove({ id, title, onDone }: { id: string; title: string; onDone: () => void }) {
  const [asking, setAsking] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  useEffect(() => {
    if (!asking) return;
    const t = setTimeout(() => setAsking(false), 8000);
    return () => clearTimeout(t);
  }, [asking]);
  const go = () => {
    if (!asking) return setAsking(true);
    removeSongById(id).then(onDone, (e) => (setErr(e.message), setAsking(false)));
  };
  return (
    <Hint text={err ?? (asking ? 'Remove: click again to take it out of your songs, with everything kept for it.' : 'Take it out of your songs (it asks once).')} side="bottom">
      <button className={`text-btn row-remove ${asking ? 'asking' : ''}`} onClick={go} onBlur={() => setAsking(false)} aria-label={asking ? `Sure: remove ${title}` : `Remove ${title}`}>
        {asking ? 'sure?' : 'remove'}
      </button>
    </Hint>
  );
}

/** Requests dismissed here that the server wouldn't take off its list (someone else's): kept hidden. */
const hiddenJobs = new Set<string>();

/** A request's row: where it is, a way to it, and (finished) a way to dismiss it. */
function JobRow({ j, reload }: { j: JobView; reload: () => void }) {
  const working = j.state === 'queued' || j.state === 'running';
  // Not yours to dismiss (403): it just goes from this list, quietly.
  const dismiss = () =>
    dismissJob(j.id).then(reload, (e: { status?: number }) => {
      if (e.status === 403) hiddenJobs.add(j.id);
      reload();
    });
  return (
    <div className="row job-row">
      <a className="row-main" href={jobHref(j)}>
        {/* A request made with a link alone is named by it, without the parts every link has. */}
        <span className="row-title">{j.title.replace(/^https?:\/\/(www\.)?/, '')}</span>
        <span className="row-sub">{j.artist}</span>
      </a>
      <Note text={jobNote(j)} hint={working ? j.text : j.error} pending={j.state === 'running'} />
      <span className="row-views">
        <a href={working ? jobHref(j) : hrefFor.request({ job: j.id })}>{working ? 'progress' : 'retry'}</a>
      </span>
      {/* In the last column, where a song's "remove" is: the views line up on every row. */}
      {!working ? (
        <Hint text="Take it off the list." side="bottom">
          <button className="text-btn row-x" onClick={dismiss} aria-label={`Dismiss the request for ${j.title}`}>
            dismiss
          </button>
        </Hint>
      ) : (
        <span />
      )}
    </div>
  );
}

/** A window too short for one screen: the page scrolls (styles.css, "a short window"). */
const short = () => matchMedia('(max-height: 500px)').matches;

/** (The same each time: what is made of it isn't made anew.) */
const NONE: CatalogEntry[] = [];

/** What home leaves behind for Back: what was typed, how far down the list was, and the order it had. */
interface HomePlace extends Place {
  q?: string;
  top?: number;
  recents?: SongRef[];
}

export default function Home() {
  const here = useRef(trail.place() as HomePlace).current;
  const [q, setQ] = useState(here.q ?? '');
  useEffect(() => void (here.q = q), [here, q]);
  // What was opened lately. Back to a list left part-way down finds the order it had: the song just
  // opened doesn't move to the top and shift the rest.
  const [recents] = useState(() => ((here.top || here.y) && here.recents) || getRecent());
  here.recents = recents;
  const { cat, offline, reload } = useCatalog();
  // Taking a song out of the catalog is for its keepers (admins) on the public site; locally, you.
  const { admin, videos, anySong, hear } = useMe();
  const heard = useHeard();
  const undone = useUndone().length;
  const hearing = useHearing() ?? (undone ? (undone > 1 ? `${undone} files of yours aren’t heard yet` : 'a file of yours isn’t heard yet') : null);
  // To touch there is no pointing at a row: "edit" at the list's heading brings the "remove"s out, "done" puts them away.
  const [editing, setEditing] = useState(false);
  // The visitor's own tabs: on their song's row, or on one of their own.
  const mine = useOwn();
  const refused = useRefused();
  /** Whether a search looks further than what is here: on Ultimate Guitar. */
  const web = !refused.includes('ug');
  const listed: Omit<CatalogEntry, 'verdicts'>[] = cat?.songs ?? (offline ? LEARNING.map((s) => ({ id: s.title, artist: s.artist, title: s.title, views: s.views as CatalogEntry['views'], note: null, job: null, addedAt: '' })) : []);
  const all = [...withOwn(listed, mine, refused), ...heard.map(heardRow)];
  // Requests: only the one being worked on gets a row above the songs; the waiting ones are one line;
  // the ones that couldn't be finished come after the songs, two at most. Songs always come first.
  const requests = (cat?.jobs ?? []).filter((j) => !all.some((s) => s.id === j.songId) && !hiddenJobs.has(j.id));
  const jobs = filterSongs(requests, q);
  const allJobs = cat?.jobs ?? [];
  const running = jobs.find((j) => j.state === 'running') ?? null;
  const waitingN = allJobs.filter((j) => j.state === 'queued').length;
  const failed = jobs.filter((j) => j.state === 'failed');
  const jobState = (id: string | null) => allJobs.find((j) => j.id === id)?.state ?? null;
  const [tight, setTight] = useState(short);
  // The very first visit, before the songs are known: everything where it will most likely be.
  const waiting = !cat && !offline;
  // Songs opened lately that aren't in the catalog (found by searching). With room to spare they have a
  // list of their own; without, a phone has them among the songs, in the same order: most recently opened
  // first. A desktop's list stays the catalog's (search and typing find the others).
  // Until the catalog is known, which recents are catalog songs isn't: show none rather than flash them.
  const opened = openedIds(all, recents);
  const others = cat || offline ? orderSongs(recentSongs(all, recents, ownRows(mine, all)), opened).filter((s) => s.note === 'yours' || !requests.some((j) => nameOf(j) === nameOf(s))) : [];
  /** Every one the visitor added, and five of the rest. */
  const few = (list: typeof others) => {
    const rest = list.filter((s) => s.note !== 'yours').slice(0, 5);
    return list.filter((s) => s.note === 'yours' || rest.includes(s));
  };
  const among = !tight ? [] : q.trim() ? others : onTouch() ? few(others) : others.filter((s) => s.note === 'yours');
  // Typing filters the list (Enter still searches further).
  const mineHere = filterSongs(orderSongs([...all, ...among], opened), q);
  // The old hits are in no list: they come when they are typed. (One opened lately too: it is what was looked for, not something else below.)
  const { hits, failed: unseen, again } = useHits(q, cat?.songs ?? (offline ? NONE : null), 5);
  const isHit = (s: { artist: string; title: string }) => !!hits?.some((h) => nameOf(h) === nameOf(s));
  const mineToo = notHeard(mineHere, hits).filter((s) => !(s.id.startsWith('recent:') && isHit(s)));
  const songs: typeof mineHere = [...mineToo, ...(hits ?? []).filter((h) => !mineToo.some((s) => !isHeardHere(s.id) && nameOf(s) === nameOf(h)))];
  const recent = tight ? [] : few(filterSongs(others, q)).filter((s) => !isHit(s));
  const list = useRef<HTMLDivElement>(null);
  // Anything above the list that comes or goes changes its room: size it again then.
  const listKey = `${!!hearing}|${songs.length}|${jobs.length}|${running?.id ?? ''}|${waitingN}|${recent.length}|${tight}|${videos.on}`;
  useWholeRows(list, listKey);
  const hidden = useHiddenRows(list, listKey);
  // The list takes the room first: with songs hidden, the search field gives up its air.
  useLayoutEffect(() => {
    if (hidden > 0 && !tight) setTight(true);
  }, [hidden, tight]);
  useEffect(() => {
    const on = () => setTight(short());
    addEventListener('resize', on);
    return () => removeEventListener('resize', on);
  }, []);
  const rows = useRef<HTMLDivElement>(null);
  useWholeRows(rows, recent.map((r) => r.id).join());
  // Where the list was left, put back as its rows are laid out (twice, when `tight`), before they are shown.
  const back = useRef(here.top ?? 0);
  useLayoutEffect(() => {
    if (back.current && list.current) list.current.scrollTop = back.current;
  }, [listKey]);
  useEffect(() => {
    const shown = requestAnimationFrame(() => (back.current = 0));
    return () => cancelAnimationFrame(shown);
  }, []);

  const over = useTabDrop(typed(q));

  const to = destinationFor(q, refused.includes('songsterr') ? cat?.songs ?? [] : []);
  const submit = (e: FormEvent) => {
    e.preventDefault();
    if (to) location.hash = to;
  };

  return (
    <div className={`page home ${tight || waiting ? 'tight' : ''} ${waiting ? 'waiting' : ''}`}>
      <form className="home-search" onSubmit={submit} role="search">
        {/* On a phone the field waits for a tap: its keys would cover the songs. */}
        <input
          autoFocus={!onTouch()}
          value={q}
          onChange={(e) => setQ(e.target.value)}
          onPaste={(e) => {
            if (pasteTab(e)) location.hash = hrefFor.add();
          }}
          placeholder="search a song…"
          aria-label="Search a song"
          enterKeyHint="search"
          autoCapitalize="none"
          autoCorrect="off"
          spellCheck={false}
        />
        <button type="submit" className="home-hint" tabIndex={-1}>
          <span className="by-key">enter ↵</span>
          <span className="by-touch">search</span>
        </button>
      </form>

      <section className={`list songs ${editing ? 'editing' : ''}`}>
        <div className="songs-head">
          <h2 className="label">songs</h2>
          {cat && admin && all.some((s) => !s.job) && (
            <button type="button" className="text-btn by-touch songs-edit" onClick={() => setEditing(!editing)} aria-label={editing ? 'Done taking songs out' : 'Edit: take songs out of the list'}>
              {editing ? 'done' : 'edit'}
            </button>
          )}
        </div>
        {/* One screen: rows that don't fit scroll here, under a soft fade, never the page. */}
        {running && <JobRow j={running} reload={reload} />}
        {hearing && (
          <p className="row-line">
            <a className="link" href={hrefFor.hear()}>
              {hearing}
            </a>
          </p>
        )}
        {waitingN > 0 && (
          <p className="row-line">
            <a className="link" href={hrefFor.request({ queue: '1' })}>
              {waitingN} waiting
            </a>
          </p>
        )}
        <div className="song-rows" ref={list} onScroll={(e) => (here.top = e.currentTarget.scrollTop)}>
          {songs.map((s) => (
            <div key={s.id} className="row">
              <a className="row-main" href={s.views[0]?.href ?? '#/'}>
                <span className="row-title">{s.title}</span>
                <span className="row-sub">{s.artist}</span>
              </a>
              <Note text={s.job ? (jobState(s.job) === 'running' ? 'request running' : 'request waiting') : rowNote(s, refused)} hint={NOTE_HINTS[rowNote(s, refused) ?? '']} pending={jobState(s.job) === 'running'} />
              <span className="row-views">
                {inOrder(s.views).map((v) => (
                  <ViewA key={v.label + v.href} href={v.href} out={outside(mine, s, v.href, refused)}>
                    {viewWord(v)}
                  </ViewA>
                ))}
              </span>
              {!s.job && cat && admin && !s.id.startsWith('recent:') && !isHeardHere(s.id) && !hits?.includes(s as CatalogEntry) ? <Remove key={String(editing)} id={s.id} title={s.title} onDone={reload} /> : <span />}
            </div>
          ))}
          {failed.slice(0, 2).map((j) => (
            <JobRow key={j.id} j={j} reload={reload} />
          ))}
          {failed.length > 2 && (
            <p className="row-line">
              <a className="link" href={hrefFor.request({ queue: '1' })}>
                {failed.length - 2} more couldn’t be finished
              </a>
            </p>
          )}
          {q.trim() && !songs.length && !jobs.length && (hits || unseen) && (
            <div className="row empty">
              <span className="row-sub">
                {unseen ? (
                  <>
                    couldn’t look through all the songs ·{' '}
                    <button type="button" className="link text-btn" onClick={again}>
                      try again
                    </button>
                  </>
                ) : (
                  'nothing in your songs matches'
                )}
                <span className="by-key"> · {web ? 'enter searches the web' : anySong ? 'enter looks for it' : 'enter says where to look'}</span>
              </span>
              <a className="link accent by-touch search-web" href={to ?? '#/'}>
                {web ? 'search the web for' : anySong ? 'look for' : 'look elsewhere for'} “{q.trim()}”
              </a>
              <HearLink song={typed(q)} className="link text-btn hear-link">
                have it as a file? get its chords
              </HearLink>
            </div>
          )}
        </div>
        {waiting && <p className="row-line pulse">loading…</p>}
        <p className="list-foot">
          {/* What was typed goes along. */}
          {!waiting && (
            <a className="link" href={hrefFor.request(typed(q))}>
              not here? request a song
            </a>
          )}
          {hidden > 0 && (
            <button className="text-btn more-rows" onClick={() => list.current?.scrollBy({ top: list.current.clientHeight, behavior: 'smooth' })}>
              {hidden} more ↓
            </button>
          )}
        </p>
        <p className="list-foot">
          <a className="link" href={hrefFor.add()}>
            {over ? (hear ? DROP_ANY : ADD_WORDS) : 'add your own tab'}
          </a>
        </p>
        {videos.on && (
          <p className="list-foot">
            <a className="link" href={hrefFor.video()}>
              have a video of it? get its tab
            </a>
          </p>
        )}
      </section>

      {/* Short of room, your songs come before what you glanced at recently. */}
      {recent.length > 0 && (
        <section className="list recent">
          <h2 className="label">recent</h2>
          {/* One screen: rows that don't fit scroll here, under a soft fade, never the page. */}
          <div className="recent-rows" ref={rows}>
            {recent.map((s) => (
              <div key={s.id} className="row">
                <a className="row-main" href={s.views[0].href}>
                  <span className="row-title">{s.title}</span>
                  <span className="row-sub">{s.artist}</span>
                </a>
                <span className="row-views">
                  {s.views.map((v) => (
                    <a key={v.label} href={v.href}>
                      {v.label}
                    </a>
                  ))}
                </span>
              </div>
            ))}
          </div>
        </section>
      )}

      {/* Only what works here. */}
      <footer className="keys">
        <span>
          <kbd>⌘K</kbd> or <kbd>/</kbd> search anywhere
        </span>
        <span>
          <kbd>↵</kbd> {web ? 'search the web' : 'search'}
        </span>
      </footer>
    </div>
  );
}
