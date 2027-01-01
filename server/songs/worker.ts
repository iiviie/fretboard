/**
 * One song job, in its own process (started detached by the dev server's supervisor, see jobs.ts):
 *   vite-node -c scripts/song.config.ts server/songs/worker.ts <jobId>
 * It owns its job file while it runs and leaves it done or failed. The work itself is the
 * pipeline's: `requestSongScratch` (a scratch space: the live song is untouched until the result is
 * promoted, or discarded when keepsOld says the song keeps what it had) or `rebuildSong` (writes nothing).
 * Every progress line and any error (with its stack) goes to stdout/stderr, which is the job's log.
 */
import '../pipeline/quiet';
import { CACHE, whenOutOfMemory } from '../audio';
import { discardSong, requestSongScratch } from '../pipeline/scratch';
import { rebuildSong, SONGS, writeSong } from '../pipeline/song';
import { promoteLocked } from './promote';
import type { RefreshPart } from '../pipeline/resolve';
import { detailOf, keepsOld, readSong, stageLines, verdictsOf, worseVerdicts } from './catalog';
import { A_FILE, IN_A_ROOM, plainError, uploadFile } from './common';
import { earLines } from '../pipeline/ear';
import { activate, EAR_STAGES, failJob, finish, jobsDir, JobStore, progressText, STAGES, type Job, type StageName } from './jobs';

/**
 * Stage progress from the pipeline's onStage, kept moving forward only: the repairs and the final
 * build measure reference → recording again, and resolve checks a candidate's chords while it is
 * still choosing the recording. Those lines change the progress text, not the lit stage.
 */
export function forward(job: Job, stage: StageName, line: string): Job {
  const order: readonly StageName[] = job.ear ? EAR_STAGES : STAGES;
  const at = order.findIndex((s) => job.stages[s]?.state === 'active');
  const to = order.indexOf(stage);
  const reachedStems = at >= order.indexOf('stems');
  const may = to > at && (to <= order.indexOf('stems') || reachedStems);
  const text = progressText(line) ?? (may ? ((job.ear && EAR_TEXT[stage]) || STAGE_TEXT[stage]) : null);
  const j = may ? activate(job, stage) : job;
  return text ? { ...j, text } : j;
}

/** What a stage is doing, until a log line says more. */
const STAGE_TEXT: Record<StageName, string> = {
  reference: 'looking up the song’s known lengths',
  recording: 'looking for a recording',
  stems: 'splitting the recording into parts (a minute or two)',
  chords: 'lining the chords up',
  tab: 'lining the tab up',
  words: 'placing the words',
};

/** …of a song made by ear, where nothing is lined up. */
const EAR_TEXT: Partial<Record<StageName, string>> = { chords: 'hearing the chords', tab: 'making the tab' };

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
    const changedStage = ([...STAGES, 'words'] as const).some((s) => j.stages[s]?.state !== job!.stages[s]?.state);
    job = j;
    // Progress text alone is written at most ~3 times a second (the last one always lands); anything else at once.
    if (force || changedStage || Date.now() - lastWrite > 300) flush();
    else trailing ??= setTimeout(flush, 300);
  };
  save({ ...job, state: 'running', pid: process.pid, startedAt: job.startedAt ?? Date.now() });
  const id = job.songId;
  // The job's log (.cache/jobs/<id>.log): every line, stamped, so a failure can be read afterwards.
  const t0 = Date.now();
  const logLine = (s: string) => console.log(`${((Date.now() - t0) / 1000).toFixed(1).padStart(6)}s ${s}`);
  logLine(`${job.kind} ${job.songId} (${job.artist} – ${job.title})${job.request ? ` ${JSON.stringify({ ...job.request, audioUpload: job.request.audioUpload ? 'yes' : undefined })}` : ''}`);
  const onStage = (stage: StageName, line: string) => {
    logLine(`[${stage}] ${line}`);
    save(forward(job!, stage, line), false);
  };

  // A build runs its programs here: what a machine too small for it measured is no result.
  whenOutOfMemory((why) => {
    logLine(why);
    save(failJob(job!, Date.now(), plainError(new Error(why))));
    process.exit(1);
  });
  try {
    save(activate(job, 'reference', job.kind === 'build' ? 'downloading the recording' : 'looking up the song’s known lengths'));
    if (job.kind === 'build') {
      // A catalog song's recipe built again (an empty cache); data/songs is never written.
      const { recipe, previous, report, migratedFrom } = await rebuildSong(id, logLine, onStage);
      const was = previous ? verdictsOf(recipe, previous) : null;
      const now = verdictsOf(recipe, report);
      if (migratedFrom !== undefined || (previous && previous.pipeline !== report.pipeline)) {
        // Checked under an older pipeline: this version's rules decide now. The new result is kept
        // when no verdict is worse; otherwise the song keeps its old files and says so.
        const worse = was ? worseVerdicts(was, now) : [];
        if (worse.length) {
          logLine(`rebuilt under this pipeline, worse: ${worse.join(', ')}; not written`);
          save(failJob(job, Date.now(), `checked again under this version of the pipeline it lines up less well (${worse.join(', ')}) · request the song again`));
          return;
        }
        writeSong(recipe, report);
        logLine(`rebuilt under pipeline ${report.pipeline}${migratedFrom !== undefined ? ` (recipe migrated from ${migratedFrom})` : ''}; written`);
        save(finish(job, Date.now(), now, stageLines(recipe, report), detailOf(recipe, report).fixes));
        return;
      }
      // Same or strictly better verdicts (e.g. synced-approx -> synced from cleaner htdemucs-rs
      // stems) are accepted; any regression is refused and named plainly.
      const worse = was ? worseVerdicts(was, now) : [];
      if (worse.length) {
        save(failJob(job, Date.now(), `checked again here, the result differs (${worse.join(', ')}) · it won't follow the recording until that's resolved`));
        return;
      }
      // The same verdicts, from this cache's own stems: the times those gates judged are the ones to follow here.
      const tabs = Object.fromEntries((report.alsoTabs ?? []).map((a) => [a.key, a.stage.measurements?.barTimes]));
      const gated = { changeTimes: report.stages.chords?.measurements?.changeTimes, barTimes: report.stages.tab?.measurements?.barTimes, tabs };
      save({ ...finish(job, Date.now(), now, stageLines(recipe, report), detailOf(recipe, previous ?? report).fixes), gated });
      return;
    }

    const r = job.request ?? { refresh: [] };
    // The song as it is now, if it's in the catalog: a request may not make it worse (keepsOld).
    const before = readSong(SONGS, id);
    const upload = r.audioUpload ? uploadFile(r.audioUpload) : null;
    if (r.audioUpload && !upload) throw new Error('the uploaded file is gone (uploads are kept 14 days) · drop it again');
    // In a scratch space: the live song (its recording, stems, alignments) is untouched while this runs.
    const { scratch, recipe, report, ear } = await requestSongScratch(
      job.artist,
      job.title,
      {
        chords: r.chordsUrl,
        tab: r.tabUrl,
        audio: upload?.file ?? r.audioUrl,
        // (Of a song made by ear alone the sound isn't kept online, nor what the visitor called the file: server/cloud/publish.ts.)
        audioName: upload && r.ear ? (r.take ? IN_A_ROOM : A_FILE) : upload?.name,
        refresh: r.refresh as RefreshPart[],
        ...(r.ear ? { ear: true } : {}),
      },
      logLine,
      onStage,
    );
    const kept = before ? keepsOld(before, { recipe, report }) : null;
    if (kept) {
      // Measured and shown, not kept: the scratch result goes, the song stays byte for byte as it was.
      discardSong(scratch);
      logLine(`kept out: ${kept}`);
      const d = detailOf(recipe, report);
      save({ ...finish(job, Date.now(), d.verdicts, stageLines(recipe, report), []), notes: [...(job.notes ?? []), kept] });
      return;
    }
    if (!recipe.chords && !recipe.tab && !ear) {
      discardSong(scratch);
      const lines = stageLines(recipe, report);
      save(failJob(finish(job, Date.now(), verdictsOf(recipe, report), lines, []), Date.now(), 'no chord sheet or tab found · paste a link to one'));
      return;
    }
    promoteLocked(scratch);
    logLine('promoted to the live song');
    const detail = detailOf(recipe, report);
    const lines = stageLines(recipe, report);
    save(finish(job, Date.now(), detail.verdicts, ear ? { reference: lines.reference, recording: lines.recording, stems: lines.stems, ...earLines(ear) } : lines, detail.fixes));
  } catch (e) {
    logLine('failed:');
    console.error(e instanceof Error ? e.stack ?? e.message : e);
    save(failJob(job, Date.now(), plainError(e)));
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
