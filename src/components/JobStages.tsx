/** A request as it is worked on: followed until it ends, its stages, and how long it may take. Shared by the request's page and a song's while its chords are made. */
import { useEffect, useState } from 'react';
import { jobPoll, poll } from '../lib/poll';
import { EAR_STAGES, jobStatus, loadCatalog, STAGES, type JobView, type StageName } from '../lib/songs';
import { Hint } from './Controls';

const STAGE_WORDS: Record<StageName, string> = { reference: 'song', recording: 'recording', stems: 'parts', chords: 'chords', tab: 'tab', words: 'words' };
/** A song by ear, from nothing: nearly all of it is splitting the recording into its parts (docs/deploy.md, "What a song costs"). */
export const EAR_WAIT = 'about 20 min';

export function useJob(id: string | null) {
  const [job, setJob] = useState<JobView | null>(null);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    setJob(null);
    setError(null);
    if (!id) return;
    let stop = false;
    // Not while the page is hidden; slower while nothing changes, a queued job every 15 s at most (src/lib/poll.ts).
    const end = poll(
      () =>
        jobStatus(id).then(
          (j) => {
            if (stop) return null;
            setError(null);
            setJob(j);
            if (j.state === 'queued' || j.state === 'running') return jobPoll(j);
            void loadCatalog(true);
            return null;
          },
          (e: Error & { status?: number }) => {
            // A lost answer is asked for again, later each time; only a request that isn't there ends it.
            if (stop) return null;
            if (e.status !== 404) return { answer: 'lost' };
            setError(e.message);
            return null;
          },
        ),
      1500,
    );
    return () => {
      stop = true;
      end();
    };
  }, [id]);
  return { job, error };
}

export function JobStages({ job }: { job: JobView }) {
  return (
    <ol className="stages">
      {(job.ear ? EAR_STAGES : STAGES).map((s) => {
        const st = job.stages[s] ?? { state: 'waiting' as const, line: '' };
        // (Where the words take two lines, a "·" ends the first rather than starting the second.)
        const line = (st.line || (st.state === 'active' ? job.text : st.state === 'done' ? 'done' : st.state === 'failed' && job.ear ? 'couldn’t be done' : '')).replace(/ · /g, '\u00a0· ');
        return (
          <li key={s} className={`st ${st.state}`}>
            <span className="st-name">{STAGE_WORDS[s]}</span>
            {st.hint ? (
              <Hint text={st.hint} side="bottom">
                <span className="st-line">{line}</span>
              </Hint>
            ) : (
              <span className={`st-line ${st.state === 'active' ? 'pulse' : ''}`}>{line}</span>
            )}
          </li>
        );
      })}
    </ol>
  );
}

/** How long a request still waiting or worked on may take, and that nobody needs to stay for it. */
export function waitLine(job: JobView): string {
  const ahead = job.state === 'queued' ? job.position : 0;
  const songs = `waiting · ${ahead} song${ahead > 1 ? 's' : ''} ahead`;
  // (Songs by ear are made several at a time: the ones ahead don't add up.)
  if (job.ear) return `${ahead ? `${songs} · then ${EAR_WAIT}` : EAR_WAIT} · you can leave and come back`;
  return ahead ? `${songs} · ~${(ahead + 1) * 5} min · you can leave and come back` : 'about 5 min · you can leave this page and come back';
}
