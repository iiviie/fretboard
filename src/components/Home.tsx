import { useEffect, useLayoutEffect, useRef, useState, type FormEvent } from 'react';
import { viewWord } from '../lib/songViews';
import { useWholeRows } from './layout';
import { LEARNING } from '../data/library';
import { destinationFor, hrefFor, splitQuery } from '../lib/routes';
import { catalogPoll, poll } from '../lib/poll';
import { dismissJob, filterSongs, loadCatalog, loose, orderSongs, removeSongById, type CatalogEntry, type JobView } from '../lib/songs';
import { useMe } from '../lib/session';
import { getRecent } from '../lib/storage';
import { Hint } from './Controls';

/** The catalog, asked again every few seconds while a request is being worked on. */
function useCatalog() {
  const [cat, setCat] = useState<{ songs: CatalogEntry[]; jobs: JobView[] } | null>(null);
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
  return { cat, offline, reload: () => setNonce((n) => n + 1) };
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

const DOING: Record<string, string> = { reference: 'looking it up', recording: 'finding a recording', stems: 'splitting parts', chords: 'lining up chords', tab: 'lining up the tab' };
/** A request's few words for its row: where it is (the request page says more). */
export function jobNote(j: JobView): string {
  if (j.state === 'queued') return j.position > 0 ? `waiting · ${j.position} ahead` : 'starting';
  if (j.state === 'failed') return 'couldn’t be finished';
  const active = (Object.keys(j.stages) as (keyof JobView['stages'])[]).find((k) => j.stages[k].state === 'active');
  return active ? DOING[active] : 'starting';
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
  'recording looks wrong': 'The recording found doesn’t match the song, so nothing follows it. Its page says how to add another.',
};

/** What was typed, as the request form's names. */
function typed(q: string): Record<string, string> {
  if (!q.trim()) return {};
  const { artist, title } = splitQuery(q);
  return artist ? { artist, title } : { title };
}

/** "remove" on a song's row (on hover), asking once in place: "remove · sure?". */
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
      <a className="row-main" href={hrefFor.request({ job: j.id })}>
        {/* A request made with a link alone is named by it, without the parts every link has. */}
        <span className="row-title">{j.title.replace(/^https?:\/\/(www\.)?/, '')}</span>
        <span className="row-sub">{j.artist}</span>
      </a>
      <Note text={jobNote(j)} hint={working ? j.text : j.error} pending={j.state === 'running'} />
      <span className="row-views">
        <a href={hrefFor.request({ job: j.id })}>{working ? 'progress' : 'retry'}</a>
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

export default function Home() {
  const [q, setQ] = useState('');
  const { cat, offline, reload } = useCatalog();
  // Taking a song out of the catalog is for its keepers (admins) on the public site; locally, you.
  const { admin, videos } = useMe();
  const all: Omit<CatalogEntry, 'verdicts'>[] = cat?.songs ?? (offline ? LEARNING.map((s) => ({ id: s.title, artist: s.artist, title: s.title, views: s.views as CatalogEntry['views'], note: null, job: null, addedAt: '' })) : []);
  const known = new Set(all.flatMap((s) => s.views.map((v) => v.href)));
  const named = new Set(all.map((s) => `${loose(s.artist)}|${loose(s.title)}`));
  // Most recently opened first (a recent page of any of its versions counts), then newest added.
  const opened = getRecent()
    .map((r) => all.find((s) => s.views.some((v) => v.href === r.href) || (loose(s.artist) === loose(r.artist) && loose(s.title) === loose(r.title)))?.id)
    .filter((id): id is string => !!id);
  // Typing filters the list (Enter still searches the web).
  const songs = filterSongs(orderSongs(all, opened), q);
  // Requests: only the one being worked on gets a row above the songs; the waiting ones are one line;
  // the ones that couldn't be finished come after the songs, two at most. Songs always come first.
  const jobs = filterSongs((cat?.jobs ?? []).filter((j) => !all.some((s) => s.id === j.songId) && !hiddenJobs.has(j.id)), q);
  const allJobs = cat?.jobs ?? [];
  const running = jobs.find((j) => j.state === 'running') ?? null;
  const waitingN = allJobs.filter((j) => j.state === 'queued').length;
  const failed = jobs.filter((j) => j.state === 'failed');
  const jobState = (id: string | null) => allJobs.find((j) => j.id === id)?.state ?? null;
  // Recent songs that aren't in the list above (another version of one of them is: it's there).
  // Until the catalog is known, which recents are catalog songs isn't: show none rather than flash them.
  const recent = (cat || offline ? getRecent() : [])
    .filter((r) => !known.has(r.href) && !named.has(`${loose(r.artist)}|${loose(r.title)}`) && !jobs.some((j) => loose(j.artist) === loose(r.artist) && loose(j.title) === loose(r.title)))
    .slice(0, 5);
  const [tight, setTight] = useState(false);
  const list = useRef<HTMLDivElement>(null);
  // Anything above the list that comes or goes changes its room: size it again then.
  const listKey = `${songs.length}|${jobs.length}|${running?.id ?? ''}|${waitingN}|${recent.length}|${tight}|${videos.on}`;
  useWholeRows(list, listKey);
  const hidden = useHiddenRows(list, listKey);
  // The list takes the room first: with songs hidden, the search field gives up its air.
  useLayoutEffect(() => {
    if (hidden > 0 && !tight) setTight(true);
  }, [hidden, tight]);
  useEffect(() => {
    const on = () => setTight(false);
    addEventListener('resize', on);
    return () => removeEventListener('resize', on);
  }, []);
  const rows = useRef<HTMLDivElement>(null);
  useWholeRows(rows, recent.map((r) => r.href).join());

  const submit = (e: FormEvent) => {
    e.preventDefault();
    const to = destinationFor(q);
    if (to) location.hash = to;
  };

  return (
    <div className={`page home ${tight ? 'tight' : ''}`}>
      <form className="home-search" onSubmit={submit} role="search">
        <input autoFocus value={q} onChange={(e) => setQ(e.target.value)} placeholder="search a song…" aria-label="Search a song" spellCheck={false} />
        <span className="home-hint">enter ↵</span>
      </form>

      <section className="list songs">
        <h2 className="label">songs</h2>
        {/* One screen: rows that don't fit scroll here, under a soft fade, never the page. */}
        {running && <JobRow j={running} reload={reload} />}
        {waitingN > 0 && (
          <p className="row-line">
            <a className="link" href={hrefFor.request({ queue: '1' })}>
              {waitingN} waiting
            </a>
          </p>
        )}
        <div className="song-rows" ref={list}>
          {songs.map((s) => (
            <div key={s.id} className="row">
              <a className="row-main" href={s.views[0]?.href ?? '#/'}>
                <span className="row-title">{s.title}</span>
                <span className="row-sub">{s.artist}</span>
              </a>
              <Note text={s.job ? (jobState(s.job) === 'running' ? 'request running' : 'request waiting') : s.note} hint={s.note ? NOTE_HINTS[s.note] : undefined} pending={jobState(s.job) === 'running'} />
              <span className="row-views">
                {s.views.map((v) => (
                  <a key={v.label} href={v.href}>
                    {viewWord(v)}
                  </a>
                ))}
              </span>
              {!s.job && cat && admin ? <Remove id={s.id} title={s.title} onDone={reload} /> : <span />}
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
          {q.trim() && !songs.length && !jobs.length && (
            <div className="row empty">
              <span className="row-sub">nothing in your songs matches · enter searches the web</span>
            </div>
          )}
        </div>
        <p className="list-foot">
          {/* What was typed goes along. */}
          <a className="link" href={hrefFor.request(typed(q))}>
            not here? request a song
          </a>
          {hidden > 0 && (
            <button className="text-btn more-rows" onClick={() => list.current?.scrollBy({ top: list.current.clientHeight, behavior: 'smooth' })}>
              {hidden} more ↓
            </button>
          )}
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
      {recent.length > 0 && !tight && (
        <section className="list recent">
          <h2 className="label">recent</h2>
          {/* One screen: rows that don't fit scroll here, under a soft fade, never the page. */}
          <div className="recent-rows" ref={rows}>
            {recent.map((r) => (
              <div key={r.href} className="row">
                <a className="row-main" href={r.href}>
                  <span className="row-title">{r.title}</span>
                  <span className="row-sub">{r.artist}</span>
                </a>
                <span className="row-views">
                  <a href={r.href}>{r.type.toLowerCase()}</a>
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
          <kbd>↵</kbd> search the web
        </span>
      </footer>
    </div>
  );
}
