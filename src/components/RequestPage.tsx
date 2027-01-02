/**
 * Request a song (#/request): artist, title and, if you have them, the links (a chord sheet, a
 * tab, a recording or an audio file dropped anywhere on the page). Then the five stages as they
 * happen, and at the end the views to open, or what couldn't be done and what would fix it, with
 * the form still there to give it. A request takes about 5 minutes; the page can be left and come
 * back to (#/request?job=<id>).
 */
import { useCallback, useEffect, useRef, useState, type FormEvent } from 'react';
import { catalogPoll, poll } from '../lib/poll';
import { hrefFor } from '../lib/routes';
import { earPage, jobHref, lastJobs, loadCatalog, loose, rememberJob, requestSong, uploadAudio, type CatalogEntry, type JobView } from '../lib/songs';
import { Hint } from './Controls';
import { EAR_WAIT, JobStages, useJob, waitLine } from './JobStages';
import Meant from './Meant';
import { ViewA } from './SongHeader';
import { inOrder, viewWord } from '../lib/songViews';
import { useWait } from './SongState';
import { useSongs } from './useSongs';
import { outside, useOwn } from '../lib/ownTabs';
import { useMe, useRefused } from '../lib/session';
import { gave, gaveSound, keepSound } from '../lib/ownSound';
import { refusedWords } from '../lib/sites';
import { siteOf } from '../lib/routes';
import { onTouch } from '../lib/touch';

type Field = 'artist' | 'title' | 'chordsUrl' | 'tabUrl' | 'audioUrl';
interface Upload {
  name: string;
  progress: number;
  token?: string;
  /** Null when the server can't measure the file (the public site). */
  durationSec?: number | null;
  error?: string;
}

const LABELS: Record<Field, string> = { artist: 'artist', title: 'title', chordsUrl: 'chords', tabUrl: 'tab', audioUrl: 'recording' };
const PLACEHOLDERS: Record<Field, string> = {
  artist: '',
  title: '',
  chordsUrl: 'ultimate guitar link · optional',
  tabUrl: 'songsterr or flat.io link · optional',
  audioUrl: 'youtube or soundcloud link · optional',
};
/** Which field a request's failure is about, so the form marks it there (its words stay as given). */
export function fieldOfError(error: string | undefined): Field | null {
  if (!error) return null;
  if (/chord sheet|Ultimate Guitar|readable text/i.test(error)) return 'chordsUrl';
  if (/tab link|Songsterr|flat\.io/i.test(error)) return 'tabUrl';
  if (/recording|YouTube|download|upload|audio|file/i.test(error)) return 'audioUrl';
  return null;
}

/** A failure's few words under its field (the whole sentence is on the line above). */
function shortError(e: string): string {
  if (/is ".*", not ".*"/.test(e)) return 'that link is another song · not used';
  if (/different song/i.test(e)) return 'that recording looks like another song';
  if (/YouTube is refusing/i.test(e)) return 'YouTube is refusing this network · see above';
  return e.length > 70 ? 'this one couldn’t be used · see above' : e;
}

/** What requesting a song that's already in the list does, in its own case. */
function knownLine(note: string | null): string {
  if (note === 'no recording') return 'already in your songs, without a recording · add one below';
  if (note === 'recording looks wrong') return 'already in your songs, with a recording that looks wrong · add another below';
  if (note === 'tab not lined up') return 'already in your songs, its tab not lined up · another tab might be';
  if (note === 'chords not lined up') return 'already in your songs, its chords not lined up · another sheet might be';
  if (note === 'not lined up') return 'already in your songs, not lined up · another sheet or tab might be';
  return 'already in your songs · a link here is tried, and kept only if it lines up better';
}
/** It has nothing but its chords by ear. */
const byItself = (e: CatalogEntry) => e.views[0]?.href === hrefFor.ear(e.id);
const mmss = (secs: number) => {
  const s = Math.round(secs);
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
};

export default function RequestPage({ params }: { params: Record<string, string> }) {
  const jobId = params.job && /^[0-9a-f]{16}$/.test(params.job) ? params.job : null;
  const { job, error: jobError } = useJob(jobId);
  const [values, setValues] = useState<Record<Field, string>>({
    artist: params.artist ?? '',
    title: params.title ?? '',
    chordsUrl: params.chords ?? '',
    tabUrl: params.tab ?? '',
    audioUrl: '',
  });
  const refresh = (params.refresh ?? '').split(',').filter(Boolean);
  const [upload, setUpload] = useState<Upload | null>(null);
  // Every field that's wrong at once (and a problem with no field, under the submit line).
  const [problems, setProblems] = useState<{ field?: string; error: string }[]>([]);
  const setProblem = (p: { field?: string; error: string } | null) => setProblems(p ? [p] : []);
  const problem = problems.find((p) => !p.field) ?? null;
  const fileInput = useRef<HTMLInputElement>(null);
  const given = useRef<File | null>(null);
  // The server may have file uploads switched off: then only links are offered.
  const { uploads, anySong } = useMe();
  // A field for a site that doesn't let itself be read could only be refused; and with nowhere to look for
  // a song's chords or tab, a new song needs the link to one.
  const refused = useRefused();
  const all = useOwn();
  const shows = (f: Field) => f !== 'chordsUrl' || !refused.includes('ug');
  const placeholder = (f: Field) => (f !== 'tabUrl' || !refused.includes('songsterr') ? PLACEHOLDERS[f] : refused.includes('ug') && !anySong ? 'flat.io link' : 'flat.io link · optional');
  const waitWords = useWait();
  const songs = useSongs();
  const [sending, setSending] = useState(false);
  const [existing, setExisting] = useState<CatalogEntry | null>(null);
  const [dragging, setDragging] = useState(false);
  const inputs = useRef<Partial<Record<Field, HTMLInputElement | null>>>({});

  // A request being followed: its names fill the form (for a retry of one part).
  useEffect(() => {
    if (!job) return;
    // A request that couldn't be finished keeps its links in the form, ready to try again.
    setValues((v) => ({
      ...v,
      artist: job.artist,
      title: job.title,
      ...(job.state === 'failed' && job.request ? { chordsUrl: job.request.chordsUrl ?? '', tabUrl: job.request.tabUrl ?? '', audioUrl: job.request.audioUrl ?? '' } : {}),
    }));
  }, [job?.id, job?.state]); // eslint-disable-line react-hooks/exhaustive-deps

  // The field a link here was meant for (the song page's "add one") takes the focus.
  useEffect(() => {
    const f: Field | undefined = params.focus === 'audio' ? 'audioUrl' : params.focus === 'chords' ? 'chordsUrl' : params.focus === 'tab' ? 'tabUrl' : undefined;
    const first: Field = f ?? (!values.artist ? 'artist' : !values.title ? 'title' : 'chordsUrl');
    // On a phone only the field asked for comes into view: its keys wait for a tap.
    if (onTouch()) f && inputs.current[f]?.scrollIntoView({ block: 'nearest' });
    else if (!jobId || f) inputs.current[first]?.focus();
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  /* ---------- an audio file dropped anywhere on the page ---------- */
  const take = useCallback((file: File) => {
    given.current = file;
    setUpload({ name: file.name, progress: 0 });
    setValues((v) => ({ ...v, audioUrl: '' }));
    uploadAudio(file, (p) => setUpload((u) => (u ? { ...u, progress: p } : u))).then(
      (r) => setUpload({ name: r.name, progress: 1, token: r.upload, durationSec: r.durationSec }),
      (e) => setUpload({ name: file.name, progress: 0, error: e.message }),
    );
  }, []);
  useEffect(() => {
    if (!uploads) return;
    let depth = 0;
    const files = (e: DragEvent) => !!e.dataTransfer && [...e.dataTransfer.types].includes('Files');
    const enter = (e: DragEvent) => {
      if (!files(e)) return;
      e.preventDefault();
      depth++;
      setDragging(true);
    };
    const over = (e: DragEvent) => files(e) && e.preventDefault();
    const leave = () => {
      depth = Math.max(0, depth - 1);
      if (!depth) setDragging(false);
    };
    const drop = (e: DragEvent) => {
      if (!files(e)) return;
      e.preventDefault();
      depth = 0;
      setDragging(false);
      const f = e.dataTransfer?.files?.[0];
      if (f) take(f);
    };
    addEventListener('dragenter', enter);
    addEventListener('dragover', over);
    addEventListener('dragleave', leave);
    addEventListener('drop', drop);
    return () => {
      removeEventListener('dragenter', enter);
      removeEventListener('dragover', over);
      removeEventListener('dragleave', leave);
      removeEventListener('drop', drop);
    };
  }, [take, uploads]);

  const send = (e?: FormEvent, extraRefresh: string[] = []) => {
    e?.preventDefault();
    if (sending) return;
    if (upload && !upload.token && !upload.error) return setProblem({ field: 'audioUrl', error: 'the file is still going up' });
    setProblem(null);
    setExisting(null);
    setSending(true);
    const body = {
      artist: values.artist,
      title: values.title,
      ...(shows('chordsUrl') && values.chordsUrl.trim() ? { chordsUrl: values.chordsUrl.trim() } : {}),
      ...(values.tabUrl.trim() ? { tabUrl: values.tabUrl.trim() } : {}),
      ...(values.audioUrl.trim() ? { audioUrl: values.audioUrl.trim() } : {}),
      ...(upload?.token ? { audioUpload: upload.token } : {}),
      // Trying a failed request again re-runs only what failed when that was the recording.
      ...(() => {
        const again = failed && fieldOfError(job?.error) === 'audioUrl' ? ['recording'] : [];
        const all = [...new Set([...refresh, ...extraRefresh, ...again])];
        return all.length ? { refresh: all } : {};
      })(),
    };
    const sound = upload?.token ? given.current : null;
    requestSong(body)
      .then(async (r) => {
        if (r.job) {
          rememberJob(r.job);
          // (Made by ear, its sound isn't kept online: the page plays this browser's copy.)
          if (r.job.ear && body.audioUrl) gave(r.job.songId);
          if (r.job.ear && sound) await keepSound(r.job.songId, sound, sound.name, false);
          location.hash = jobHref(r.job);
        } else if (r.song) {
          const c = await loadCatalog(true);
          setExisting(c.songs.find((s) => s.id === r.song) ?? null);
        }
      })
      .catch((err: Error & { field?: string; errors?: { field: string; error: string }[]; status?: number }) => {
        const list = err.errors?.length ? err.errors : [{ field: err.field, error: err.message }];
        // A field the form doesn't show (the body, an unknown one) is said under the submit line.
        const here = (f?: string) => !!f && f in LABELS && shows(f as Field);
        setProblems(list.map((p) => (here(p.field) ? p : { error: p.error })));
        const first = list.find((p) => here(p.field));
        if (first) inputs.current[first.field as Field]?.focus();
      })
      .finally(() => setSending(false));
  };

  /* ---------- the five stages ---------- */
  const [entry, setEntry] = useState<CatalogEntry | null>(null);
  useEffect(() => {
    if (job?.state !== 'done' || !job.song) return setEntry(null);
    loadCatalog(true).then((c) => setEntry(c.songs.find((s) => s.id === job.song) ?? null), () => {});
  }, [job?.state, job?.song]);
  // A song already in the list: say so, and what giving links here does.
  const [known, setKnown] = useState<CatalogEntry | null>(null);
  useEffect(() => {
    if (job) return setKnown(null);
    const t = setTimeout(() => {
      loadCatalog().then((c) => setKnown(c.songs.find((s) => (!s.unproved || gaveSound(s.id)) && loose(s.artist) === loose(values.artist) && loose(s.title) === loose(values.title)) ?? null), () => {});
    }, 250);
    return () => clearTimeout(t);
  }, [values.artist, values.title, job]);
  const working = !!job && (job.state === 'queued' || job.state === 'running');
  // Measured, but kept out of the song: it keeps what it had (server: keepsOld).
  /** The site that keeps a song in the list from being lined up again: its sheet or tab is there. */
  const shut = known?.views.map((v) => siteOf(v.href)).find((s) => s && refused.includes(s)) ?? null;
  const needsLink = !anySong && refused.includes('ug') && refused.includes('songsterr') && !known && !job;
  /** As the form stands, the song would be made by ear: its names, and no tab to line up. */
  const byEar = anySong && !known && !values.tabUrl.trim();
  const kept = (job?.notes ?? []).find((n) => /the song keeps/.test(n)) ?? null;
  // After a finished request, "try with these" waits for something to try.
  const anything = !!(values.chordsUrl.trim() || values.tabUrl.trim() || values.audioUrl.trim() || upload?.token);
  const needs = new Set((job?.fixes ?? []).map((f) => f.needs));
  const failed = job?.state === 'failed';
  // After a request: the form stays for what would fix it (or a retry), with only those fields lit.
  // The queue view is just the queue (with a way to the form).
  const showForm = (!job && !params.queue) || failed || needs.size > 0;
  const lit = (f: Field) => !job || failed || (f === 'audioUrl' && needs.has('audio')) || (f === 'chordsUrl' && needs.has('chords')) || (f === 'tabUrl' && needs.has('tab'));

  const field = (f: Field) => {
    const isAudio = f === 'audioUrl';
    // A finished request's fields that wouldn't help: quiet, and out of the tab order.
    const off = !lit(f);
    // A finished request's failure about this field is said here too (until something is tried again).
    // (None when it was the search that found no recording: nothing given here was wrong.)
    const given = !job?.ear || !isAudio || !!(job.request?.audioUrl || job.request?.audioUpload);
    const jobErr = failed && given && !problems.length && fieldOfError(job?.error) === f ? shortError(job!.error!) : null;
    const chooser = isAudio && uploads && !upload && !off ? (
      <span id="req-audio-help" className="req-help">
        or{' '}
        <button type="button" className="text-btn req-choose" onClick={(e) => (e.preventDefault(), fileInput.current?.click())}>
          choose a file
        </button>
        <span className="by-key">, or drop one here</span> · 20 s – 20 min, up to 60 MB{byEar && ' · deleted once its chords are made'}
      </span>
    ) : null;
    const err = problems.find((p) => p.field === f || (isAudio && p.field === 'audioUpload'))?.error ?? (isAudio && upload?.error ? upload.error : null) ?? jobErr;
    const errId = `req-err-${f}`;
    return (
      <label key={f} className={`req-row ${off ? 'quiet' : ''} ${err ? 'bad' : ''} ${isAudio && dragging ? 'drop' : ''}`}>
        <span className="req-label">{LABELS[f]}</span>
        {isAudio && upload && !upload.error ? (
          <span className="req-file">
            {upload.name}
            <span className="dim-note">{upload.token ? (typeof upload.durationSec === 'number' ? ` · ${mmss(upload.durationSec)}` : ' · sent') : ` · going up ${Math.round(upload.progress * 100)}%`}</span>
            <button type="button" className="text-btn" onClick={() => setUpload(null)} aria-label="Remove the file">
              ×
            </button>
          </span>
        ) : (
          <input
            ref={(el) => (inputs.current[f] = el)}
            value={isAudio && dragging ? '' : values[f]}
            placeholder={isAudio && dragging ? 'drop it here' : placeholder(f)}
            onChange={(e) => setValues((v) => ({ ...v, [f]: e.target.value }))}
            disabled={!!job && !job.ear && (f === 'artist' || f === 'title')}
            spellCheck={false}
            autoComplete="off"
            maxLength={f === 'artist' || f === 'title' ? 120 : 500}
            aria-invalid={!!err}
            aria-describedby={err ? errId : isAudio ? 'req-audio-help' : undefined}
            tabIndex={off ? -1 : undefined}
          />
        )}
        <span className="req-err" id={errId} role={err ? 'alert' : undefined}>
          {err}
          {/* (What failed by ear is mended with a file as often as not: the way to give one stays beside the words.) */}
          {err && job?.ear && chooser && <> · {chooser}</>}
          {err ? null : chooser ?? (f === 'tabUrl' && needsLink ? (
            <span className="req-help req-why">Ultimate Guitar and Songsterr don’t let Fretboard read their tabs, so a new song needs a flat.io one</span>
          ) : f === 'tabUrl' && byEar && (!job || job.ear) ? (
            <span className="req-help req-why">without one, the chords are worked out by ear from the recording</span>
          ) : '')}
        </span>
      </label>
    );
  };

  return (
    <div className="page request">
      <h1 className="label">{job ? 'request' : params.queue ? 'requests' : 'request a song'}</h1>

      {job && (
        <section className="req-job" aria-live="polite">
          <p className="req-song">
            <span className="row-title">{job.title}</span> <span className="row-sub">{job.artist}</span>
          </p>
          <JobStages job={job} />
          <p className="req-end">
            {working && waitLine(job)}
            {failed && <span className="req-bad">couldn’t be finished · {job.error}</span>}
            {job.state === 'done' && entry && (
              <>
                {inOrder(entry.views).map((v, i) => (
                  <span key={v.label + v.href}>
                    {i > 0 && ' · '}
                    <ViewA className="link accent" href={v.href} out={outside(all, entry, v.href, refused)}>
                      open {viewWord(v)}
                    </ViewA>
                  </span>
                ))}
                <span className="dim-note">{kept ? ' · checked · the song keeps what it had, which lines up better' : ' · what each step found stays with the song'}</span>
              </>
            )}
            {job.state === 'done' && !entry && job.song === null && <span className="dim-note">done</span>}
          </p>
          {job.notes?.filter((n) => !/the song keeps/.test(n)).map((n) => (
            <p key={n} className="req-note">
              {n}
            </p>
          ))}
          {kept && (
            <p className="req-note">{kept}</p>
          )}
          {job.state === 'done' && (job.fixes ?? []).map((f) => (
            <p key={f.stage} className="req-note">
              {f.text}
            </p>
          ))}
        </section>
      )}
      {jobError && <p className="note">{jobError}</p>}
      {!job && params.queue && <Queue />}
      {!job && params.queue && (
        <p className="list-foot">
          <a className="link" href={hrefFor.request()}>
            request a song
          </a>
        </p>
      )}

      {showForm && (
        <form className="req-form" onSubmit={send} noValidate>
          {/* The keyboard / touch way to give a file (dropping one anywhere works too). */}
          <input
            ref={fileInput}
            type="file"
            accept="audio/*,video/mp4,.m4a,.mp3,.wav,.flac,.ogg,.aiff"
            hidden
            onChange={(e) => {
              const f = e.target.files?.[0];
              if (f) take(f);
              e.target.value = '';
            }}
          />
          {/* (A song by ear is found by its names alone: they may be what has to be put right.) */}
          {(!job || (failed && job.ear)) && field('artist')}
          {(!job || (failed && job.ear)) && field('title')}
          {!job && anySong && !values.artist.trim() && <Meant q={values.title} songs={songs ?? []} pick={(n) => setValues((v) => ({ ...v, ...n }))} />}
          {shows('chordsUrl') && field('chordsUrl')}
          {field('tabUrl')}
          {field('audioUrl')}
          <div className="req-actions">
            <button className="text-btn req-go" type="submit" disabled={sending || working || !values.artist.trim() || !values.title.trim() || (needsLink && !values.tabUrl.trim()) || (!!job && !failed && !anything)}>
              {failed ? 'try again' : job ? 'try with these' : 'request'}
            </button>
            {job?.state === 'done' && needs.has('audio') && (
              <Hint text="Look for a recording again, in case a copy that matches has appeared." side="bottom">
                <button type="button" className="text-btn" onClick={() => send(undefined, ['recording'])} disabled={sending}>
                  search again
                </button>
              </Hint>
            )}
            <span className="req-hint" role={problem ? 'alert' : undefined}>{problem ? problem.error : !job ? `${byEar ? EAR_WAIT : waitWords} · you can leave and come back` : ''}</span>
          </div>
          {known && !existing && (
            <p className="req-note req-known">
              {shut ? `already in your songs · ${refusedWords(shut)} So it can’t be lined up again` : byItself(known) ? 'already in your songs, its chords by ear · a tab given here is lined up with it' : knownLine(known.note)}
              {earPage(known, refused) && (
                <>
                  {' · '}
                  <a className="link" href={earPage(known, refused)!}>
                    read the chords
                  </a>
                </>
              )}
            </p>
          )}
          {existing && (
            <p className="req-note">
              already here ·{' '}
              {inOrder(existing.views).map((v, i) => (
                <span key={v.label + v.href}>
                  {i > 0 && ' · '}
                  <ViewA className="link accent" href={v.href} out={outside(all, existing, v.href, refused)}>
                    open {viewWord(v)}
                  </ViewA>
                </span>
              ))}
            </p>
          )}
        </form>
      )}
    </div>
  );
}

/** The requests being worked on, waiting, or that couldn't be finished (home links here). */
function Queue() {
  // Coming back, the list as last known is there at once, while it's asked again.
  const [jobs, setJobs] = useState<JobView[] | null>(lastJobs);
  useEffect(() => {
    let stop = false;
    const end = poll(
      () =>
        loadCatalog(true).then(
          (c) => {
            if (stop) return null;
            setJobs(c.jobs);
            return catalogPoll(c.jobs, c.jobs);
          },
          () => null,
        ),
      3000,
    );
    return () => {
      stop = true;
      end();
    };
  }, []);
  if (!jobs) return null;
  const order = { running: 0, queued: 1, failed: 2, done: 3 } as const;
  const list = [...jobs].sort((a, b) => order[a.state] - order[b.state] || a.position - b.position || a.createdAt - b.createdAt);
  return (
    <section className="list req-queue" aria-label="Requests">
      {!list.length && <p className="note">no requests waiting</p>}
      {list.map((j) => (
        <div key={j.id} className="row">
          <a className="row-main" href={jobHref(j)}>
            <span className="row-title">{j.title}</span>
            <span className="row-sub">{j.artist}</span>
          </a>
          <span className={`row-note ${j.state === 'running' ? 'pulse-soft' : ''}`}>{j.state === 'running' ? j.text : j.state === 'queued' ? `waiting · ${j.position} ahead` : 'couldn’t be finished'}</span>
        </div>
      ))}
    </section>
  );
}
