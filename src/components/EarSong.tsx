/**
 * #/chords/<song>, and #/tab/<song> for the tab made from them: a song that has its chords by ear and nothing else (docs/deploy.md, "Any song"): while they are
 * made, how far that is; if they couldn't be, why and what to do; then its chords page (EarPage).
 */
import { useEffect, useState } from 'react';
import { useMe, useRefused } from '../lib/session';
import { hrefFor, samePage } from '../lib/routes';
import { earPage, lastCatalog, recentJobs, loadCatalog, type CatalogEntry, type JobView } from '../lib/songs';
import { setTitle } from '../lib/title';
import EarPage from './EarPage';
import GiveSound from './GiveSound';
import { JobStages, useJob, waitLine } from './JobStages';
import { fieldOfError } from './RequestPage';
import { ScreenSkeleton } from './SongPage';
import { entryOf, hitIndex, inCatalog, loadHit, onlyHeard, writtenDown, type OldHit } from '../lib/oldHits';

export default function EarSong({ id, tab = false, strum = false }: { id: string; tab?: boolean; /** Of an old song that has its tune: the tab made from its chords instead. */ strum?: boolean }) {
  const refused = useRefused();
  const [cat, setCat] = useState(lastCatalog);
  /** Whether the server has said what there is now. (What is known from an earlier visit may be old.) */
  const [asked, setAsked] = useState<'not yet' | 'yes' | 'no answer'>('not yet');
  /** …and whether it was asked since the song was done: only then does a list without it mean that it isn't here. */
  const [since, setSince] = useState(false);
  const [again, setAgain] = useState(0);
  const entry = cat?.songs.find((s) => s.id === id) ?? null;
  const found = cat?.jobs.find((j) => j.songId === id)?.id ?? null;
  // Followed to its end, also when it fails for somebody else, and the list says nothing of it any more.
  // (The server lists one that failed only until the browser is closed: this one still knows what it asked for.)
  const [jobId, setJobId] = useState(() => found ?? recentJobs().find((j) => j.songId === id)?.id ?? null);
  useEffect(() => void (found && setJobId(found)), [found]);
  const { job, error } = useJob(entry ? null : jobId);
  const done = job?.state === 'done';
  useEffect(() => {
    let live = true;
    loadCatalog(true).then(
      (c) => live && (setCat(c), setAsked('yes'), setSince(!!done)),
      () => live && setAsked('no answer'),
    );
    return () => void (live = false);
  }, [id, done, again]);

  const here = tab ? hrefFor.earTab(id) : hrefFor.ear(id);
  const hitHere = (h: OldHit) => (strum && h.tune ? hrefFor.earTab(id, 'strum') : here);
  // (A song without a tab of these has its chords: nothing here could only say that there is none.)
  const page = entry?.views.find((v) => samePage(v.href, here))?.href ?? earPage(entry, refused) ?? entry?.views[0]?.href ?? null;
  const elsewhere = page && page !== here ? page : null;
  // It has a sheet or a tab by now: its page is there. (In this one's place: Back doesn't come here again.)
  useEffect(() => {
    if (elsewhere) location.replace(elsewhere);
  }, [elsewhere]);

  // None of the catalog's, or one that only a program heard: an old hit, whose chords come with the site, if there is one. (While it is being made here too, this is what there is of it.)
  const heard = !!entry && onlyHeard(entry);
  const { hit, failed: unread, retry: reread } = useHit(id, heard ? entry : null, asked !== 'not yet' && (!entry || heard));

  if (elsewhere) return <ScreenSkeleton chordRail={!tab} />;
  if (heard && hit) return <EarPage key={`${id} written`} entry={hit.entry} href={hitHere(hit.hit)} tab={tab} hit={hit.hit} instead={() => <NotHere id={id} />} />;
  // (Not one and then the other under somebody's hands.)
  if (heard && hit === undefined && !unread && asked !== 'no answer') return <ScreenSkeleton chordRail={!tab} />;
  if (entry && page) return <EarPage key={id} entry={entry} href={page} tab={tab} instead={() => <NotHere id={id} />} />;
  if (!entry && hit === undefined && !unread && asked !== 'not yet') return <ScreenSkeleton chordRail={!tab} />;
  if (!entry && hit) return <EarPage key={id} entry={hit.entry} href={hitHere(hit.hit)} tab={tab} hit={hit.hit} instead={() => <NotHere id={id} />} />;
  if (job && !done) return <Making key={job.songId} job={job} asked={(j) => (setJobId(j.id), setAgain((n) => n + 1))} />;
  if ((unread && !entry) || asked === 'no answer') return <NotHere id={id} retry={() => (reread(), setAsked('not yet'), setAgain((n) => n + 1))} />;
  if (asked === 'yes' && !entry && ((!jobId && !found) || error || (done && since))) return <NotHere id={id} />;
  return <ScreenSkeleton chordRail={!tab} />;
}

/** The old hit of this name (or of these names, where a song that was only `heard` has the address); undefined until it is known whether there is one, null when there is none. `failed`: it couldn't be fetched, which says nothing of whether there is. */
function useHit(id: string, heard: CatalogEntry | null, wanted: boolean): { hit: { entry: CatalogEntry; hit: OldHit } | null | undefined; failed: boolean; retry: () => void } {
  const [got, setGot] = useState<{ id: string; is: { entry: CatalogEntry; hit: OldHit } | null | undefined }>();
  const [asked, setAsked] = useState(0);
  useEffect(() => {
    if (!wanted) return;
    let live = true;
    const find = async () => {
      const rows = await hitIndex();
      const row = rows.find((r) => r[0] === id) ?? (heard && writtenDown(heard, rows));
      // (The catalog has it under another address: that is its page.)
      const theirs = row && inCatalog(row, lastCatalog()?.songs ?? [])?.views[0]?.href;
      if (theirs) location.replace(theirs);
      if (!row || theirs) return null;
      const hit = await loadHit(id);
      return { entry: entryOf(row, hit.tune), hit };
    };
    find().then((is) => live && setGot({ id, is }), () => live && setGot({ id, is: undefined }));
    return () => void (live = false);
  }, [id, wanted, asked]);
  const here = got?.id === id ? got : null;
  return { hit: here?.is, failed: !!here && here.is === undefined, retry: () => (setGot(undefined), setAsked((n) => n + 1)) };
}

function Making({ job, asked }: { job: JobView; asked: (j: JobView) => void }) {
  const failed = job.state === 'failed';
  const { uploads } = useMe();
  /** The job that was just given a recording: it says so itself when it is asked about next. */
  const [gaveTo, setGaveTo] = useState<string | null>(null);
  const given = !!job.request?.audioUpload || gaveTo === job.id;
  /** They are playing it, or it is on its way: nothing that becomes of the song meanwhile takes that from them. */
  const [busy, setBusy] = useState(false);
  // Where a recording is what it lacks; or, asked for from here, while it still waits and has none.
  const give = !uploads ? false : failed ? given || fieldOfError(job.error) === 'audioUrl' : job.state === 'queued' && !given && !job.request?.audioUrl && !!job.yours;
  useEffect(() => setTitle(job.title, job.artist, 'chords'), [job.title, job.artist]);
  return (
    <div className="page request making">
      <h1 className="label">chords and a tab by ear, may be wrong in places</h1>
      {/* (Only what becomes of the song is read out: a clock that runs while the microphone listens would be in what it hears.) */}
      <section className="req-job" aria-live="polite">
        <p className="req-song">
          <span className="row-title">{job.title}</span> <span className="row-sub">{job.artist}</span>
        </p>
        <JobStages job={job} />
        <p className="req-end">{failed ? <span className="req-bad">couldn’t be finished · {job.error}</span> : `${given && job.state === 'queued' ? 'it has your recording · ' : ''}${waitLine(job)}`}</p>
      </section>
      {(give || (busy && uploads)) && <GiveSound job={job} able={give} busy={setBusy} asked={(j) => (setGaveTo(j.id), asked(j))} />}
      {failed && (
        <p className="req-note">
          <a className={give ? 'link' : 'link accent'} href={hrefFor.request({ job: job.id, focus: 'audio' })}>
            {give ? 'try its names again, or give a link' : 'try again, or give a recording of it'}
          </a>
        </p>
      )}
    </div>
  );
}

/** No such song, or none any more; or nobody says (`retry`). The address still has its names, run together: enough to look for it. */
function NotHere({ id, retry }: { id: string; retry?: () => void }) {
  const words = id.startsWith('t-') ? '' : id.replace(/-/g, ' ');
  return (
    <div className="page making">
      <p className="note">{retry ? 'Fretboard isn’t answering just now.' : 'That song isn’t here.'}</p>
      <p className="note">
        {retry ? (
          <button type="button" className="link text-btn" onClick={retry}>
            try again
          </button>
        ) : words ? (
          <a className="link" href={hrefFor.search(words)}>
            look for “{words}”
          </a>
        ) : (
          <a className="link" href="#/">
            ← home
          </a>
        )}
      </p>
    </div>
  );
}
