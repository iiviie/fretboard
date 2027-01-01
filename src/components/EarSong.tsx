/**
 * #/chords/<song>: a song that has its chords by ear and nothing else (docs/deploy.md, "Any song"): while they are
 * made, how far that is; if they couldn't be, why and what to do; then its chords page (EarPage).
 */
import { useEffect, useState } from 'react';
import { hrefFor } from '../lib/routes';
import { useRefused } from '../lib/session';
import { earPage, lastCatalog, loadCatalog, type JobView } from '../lib/songs';
import { setTitle } from '../lib/title';
import EarPage from './EarPage';
import { JobStages, useJob, waitLine } from './JobStages';
import { ScreenSkeleton } from './SongPage';

export default function EarSong({ id }: { id: string }) {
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
  const [jobId, setJobId] = useState(found);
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

  const page = earPage(entry, refused) ?? entry?.views[0]?.href ?? null;
  const elsewhere = page && page !== hrefFor.ear(id) ? page : null;
  // It has a sheet or a tab by now: its page is there. (In this one's place: Back doesn't come here again.)
  useEffect(() => {
    if (elsewhere) location.replace(elsewhere);
  }, [elsewhere]);

  if (elsewhere) return <ScreenSkeleton chordRail />;
  if (entry && page) return <EarPage key={id} entry={entry} href={page} instead={() => <NotHere id={id} />} />;
  if (job && !done) return <Making job={job} />;
  if (asked === 'no answer') return <NotHere id={id} retry={() => (setAsked('not yet'), setAgain((n) => n + 1))} />;
  if (asked === 'yes' && !entry && ((!jobId && !found) || error || (done && since))) return <NotHere id={id} />;
  return <ScreenSkeleton chordRail />;
}

function Making({ job }: { job: JobView }) {
  const failed = job.state === 'failed';
  useEffect(() => setTitle(job.title, job.artist, 'chords'), [job.title, job.artist]);
  return (
    <div className="page request making">
      <h1 className="label">chords by ear, may be wrong in places</h1>
      <section className="req-job" aria-live="polite">
        <p className="req-song">
          <span className="row-title">{job.title}</span> <span className="row-sub">{job.artist}</span>
        </p>
        <JobStages job={job} />
        <p className="req-end">{failed ? <span className="req-bad">couldn’t be finished · {job.error}</span> : waitLine(job)}</p>
        {failed && (
          <p className="req-note">
            <a className="link accent" href={hrefFor.request({ job: job.id, focus: 'audio' })}>
              try again, or give a recording of it
            </a>
          </p>
        )}
      </section>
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
