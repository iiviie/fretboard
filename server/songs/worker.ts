/**
 * One song job, in its own process (started detached by the dev server's supervisor, see jobs.ts):
 *   vite-node -c scripts/song.config.ts server/songs/worker.ts <jobId>
 * It owns its job file while it runs and leaves it done or failed. The work itself is the
 * pipeline's: `requestSong` (writes data/songs only at the very end) or `rebuildSong` (writes nothing).
 */
import '../pipeline/quiet';
import { CACHE, stemStatus } from '../audio';
import { rebuildSong, requestSong, SONGS, writeSong } from '../pipeline/song';
import type { RefreshPart } from '../pipeline/resolve';
import { detailOf, keepsOld, readSong, stageLines, verdictsOf } from './catalog';
import { plainError, uploadFile } from './common';
import { activate, failJob, finish, jobsDir, JobStore, progressText, STAGES, type Job, type StageName } from './jobs';

/**
 * Stage progress from the pipeline's onStage, kept moving forward only: the repairs and the final
 * build measure reference → recording again, and resolve checks a candidate's chords while it is
 * still choosing the recording. Those lines change the progress text, not the lit stage.
 */
export function forward(job: Job, stage: StageName, line: string): Job {
  const at = STAGES.findIndex((s) => job.stages[s].state === 'active');
  const to = STAGES.indexOf(stage);
  const reachedStems = at >= STAGES.indexOf('stems');
  const may = to > at && (to <= STAGES.indexOf('stems') || reachedStems);
  const text = progressText(line) ?? (may ? STAGE_TEXT[stage] : null);
  const j = may ? activate(job, stage) : job;
  return text ? { ...j, text } : j;
}

/** What a stage is doing, until a log line says more. */
const STAGE_TEXT: Record<StageName, string> = {
  reference: 'looking up the song’s known lengths',
  recording: 'looking for a recording on SoundCloud',
  stems: 'splitting the recording into parts (a minute or two)',
  chords: 'lining the chords up',
  tab: 'lining the tab up',
};

async function main(jobId: string) {
  const store = new JobStore(jobsDir(CACHE));
  let job = store.read(jobId);
  if (!job) throw new Error(`no job ${jobId}`);
  let lastWrite = 0;
  let trailing: ReturnType<typeof setTimeout> | null = null;
  const flush = () => {
    if (trailing) clearTimeout(trailing);
    trailing = null;
    store.write(job!);
    lastWrite = Date.now();
  };
  const save = (j: Job, force = true) => {
    const changedStage = STAGES.some((s) => j.stages[s].state !== job!.stages[s].state);
    job = j;
    // Progress text alone is written at most ~3 times a second (the last one always lands); anything else at once.
    if (force || changedStage || Date.now() - lastWrite > 300) flush();
    else trailing ??= setTimeout(flush, 300);
  };
  save({ ...job, state: 'running', pid: process.pid, startedAt: job.startedAt ?? Date.now() });
  const id = job.songId;
  const onStage = (stage: StageName, line: string) => save(forward(job!, stage, line), false);

  // While the parts split, say how far along it is.
  const poll = setInterval(() => {
    const j = job!;
    if (j.stages.stems.state !== 'active') return;
    const st = stemStatus(id);
    if (st.state === 'running') save({ ...j, text: `splitting the recording into parts · ${Math.round(st.progress * 100)}%` }, false);
  }, 1500);

  try {
    save(activate(job, 'reference', job.kind === 'build' ? 'downloading the recording' : 'looking up the song’s known lengths'));
    if (job.kind === 'build') {
      // A catalog song's recipe built again (an empty cache); data/songs is never written.
      const { recipe, previous, report } = await rebuildSong(id, () => {}, onStage);
      // A committed report from another pipeline version is due a rebuild by the pipeline itself:
      // its numbers aren't comparable, so this one isn't followed until that lands.
      if (previous && previous.pipeline !== report.pipeline) {
        save(failJob(job, Date.now(), `this song's checks are from an older version of the pipeline · it follows again once they're rebuilt`));
        return;
      }
      const was = previous ? verdictsOf(recipe, previous) : null;
      const now = verdictsOf(recipe, report);
      const differ = was ? (['chords', 'tab', 'recording', 'stems'] as const).filter((k) => was[k] !== now[k]) : [];
      if (differ.length) {
        // Like verify: a different result is named, never accepted silently.
        save(failJob(job, Date.now(), `checked again here, the result differs (${differ.map((k) => `${k} ${was![k]} → ${now[k]}`).join(', ')}) · it won't follow the recording until that's resolved`));
        return;
      }
      save(finish(job, Date.now(), now, stageLines(recipe, report), detailOf(recipe, previous ?? report).fixes));
      return;
    }

    const r = job.request ?? { refresh: [] };
    // The song as it is now, if it's in the catalog: a request may not make it worse (keepsOld).
    const before = readSong(SONGS, id);
    const upload = r.audioUpload ? uploadFile(r.audioUpload) : null;
    if (r.audioUpload && !upload) throw new Error('the uploaded file is gone (uploads are kept 14 days) · drop it again');
    const { recipe, report } = await requestSong(
      job.artist,
      job.title,
      {
        chords: r.chordsUrl,
        tab: r.tabUrl,
        audio: upload?.file ?? r.audioUrl,
        audioName: upload?.name,
        referenceLinks: r.youtubeUrl ? [r.youtubeUrl] : undefined,
        refresh: r.refresh as RefreshPart[],
        // Written below, and only when there is something to learn from.
        dryRun: true,
      },
      () => {},
      onStage,
    );
    const kept = before ? keepsOld(before, { recipe, report }) : null;
    if (kept) {
      // Measured and shown, not written: the committed song stays as it was.
      const d = detailOf(recipe, report);
      save({ ...finish(job, Date.now(), d.verdicts, stageLines(recipe, report), []), notes: [...(job.notes ?? []), kept] });
      return;
    }
    if (!recipe.chords && !recipe.tab) {
      const lines = stageLines(recipe, report);
      save(failJob(finish(job, Date.now(), verdictsOf(recipe, report), lines, []), Date.now(), 'no chord sheet or tab found · paste a link to one'));
      return;
    }
    writeSong(recipe, report);
    const detail = detailOf(recipe, report);
    save(finish(job, Date.now(), detail.verdicts, stageLines(recipe, report), detail.fixes));
  } catch (e) {
    console.error(e);
    save(failJob(job, Date.now(), plainError(e)));
  } finally {
    clearInterval(poll);
  }
}

const jobId = process.argv[2] ?? '';
if (/^[0-9a-f]{16}$/.test(jobId))
  main(jobId).then(
    () => process.exit(0),
    (e) => {
      console.error(e);
      process.exit(1);
    },
  );
