/**
 * A tab from a video (#/video): choose a video of someone playing guitar, answer one question, send
 * it. Its page opens once it's there, and says how far the tab is. Under it, the videos this
 * browser has sent before.
 */
import { useCallback, useEffect, useRef, useState } from 'react';
import { poll } from '../lib/poll';
import { hrefFor } from '../lib/routes';
import { useMe } from '../lib/session';
import { choose, clockWords, forgetVideo, jobWords, lengthOf, myVideos, noteEnded, plainName, problemWith, removeVideo, send, setAlone, sizeWords, unchoose, useSending, videoJob, videoType, type MyVideo, type Sending, type VideoJob } from '../lib/videos';
import { Hint, Seg } from './Controls';
import { useFileDrop } from './fileDrop';

export default function VideoPage() {
  const { videos } = useMe();
  const sending = useSending();
  const [reading, setReading] = useState<string | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const none = videos.left === 0;

  const take = useCallback(
    async (file: File) => {
      setProblem(null);
      const name = plainName(file.name);
      if (!videoType(file)) return setProblem(`${name} isn’t a video`);
      setReading(name);
      try {
        const seconds = await lengthOf(file);
        const wrong = problemWith(file, seconds, videos);
        if (wrong) setProblem(`${name}: ${wrong}`);
        else choose(file, seconds);
      } catch (e) {
        setProblem(`${name}: ${(e as Error).message}`);
      } finally {
        setReading(null);
      }
    },
    [videos],
  );
  const busy = sending?.progress != null;
  const over = useFileDrop(videos.on && !none && !busy, (f) => void take(f));
  const input = useRef<HTMLInputElement>(null);
  // Still on this page when it has arrived: on to its own. Elsewhere: it waits in the list.
  const here = useRef(true);
  useEffect(() => {
    here.current = true;
    return () => void (here.current = false);
  }, []);
  const go = () => void send().then((job) => job && here.current && (location.hash = hrefFor.video(job.id)));

  return (
    <div className="page vid">
      <h1 className="label">tab from a video</h1>
      {!videos.on ? (
        <p className="note">this site can’t read videos yet</p>
      ) : sending ? (
        <Chosen it={sending} left={videos.left} onSend={go} />
      ) : (
        <section className="vid-pick">
          <input
            ref={input}
            type="file"
            accept="video/*"
            hidden
            onChange={(e) => {
              const f = e.target.files?.[0];
              if (f) void take(f);
              e.target.value = '';
            }}
          />
          <button className={`vid-choose ${over ? 'over' : ''}`} onClick={() => input.current?.click()} disabled={none || !!reading}>
            {reading ? <span className="pulse-soft">looking at {reading}…</span> : over ? 'drop it here' : 'choose a video…'}
          </button>
          {problem && (
            <p className="vid-problem" role="alert">
              {problem}
            </p>
          )}
          <p className="vid-line">someone playing guitar, best with the neck and both hands in the picture</p>
          <p className="vid-line">
            {none ? videos.why || 'that’s all for today · more tomorrow' : `up to ${clockWords(videos.maxSec)} long and ${videos.maxMb} MB${videos.left !== null ? ` · ${videos.left} left today` : ''}`}
          </p>
          <p className="vid-line">you get its tab, moving along under it · our copy is deleted once it’s read</p>
        </section>
      )}
      <Mine />
    </div>
  );
}

/** The video chosen: a look at it, the one question, and off it goes. */
function Chosen({ it, left, onSend }: { it: Sending; left: number | null; onSend: () => void }) {
  const going = it.progress !== null;
  const [url, setUrl] = useState<string | null>(null);
  useEffect(() => {
    const u = URL.createObjectURL(it.file);
    setUrl(u);
    return () => URL.revokeObjectURL(u);
  }, [it.file]);
  const pct = Math.round((it.progress ?? 0) * 100);
  return (
    <section className="vid-chosen">
      {url && <video className="vid-look" src={`${url}#t=0.001`} muted playsInline preload="metadata" />}
      <p className="vid-name">
        <span className="row-title">{plainName(it.file.name)}</span> <span className="vid-size">{sizeWords(it.seconds, it.file.size)}</span>
      </p>
      {going ? (
        <div className="vid-going" aria-live="polite">
          <p>
            {pct < 100 ? `going up · ${pct}%` : <span className="pulse-soft">nearly there…</span>}
            <button className="text-btn vid-stop" onClick={unchoose}>
              stop
            </button>
          </p>
          <i className="vt-bar" aria-hidden="true">
            <b style={{ transform: `scaleX(${it.progress})` }} />
          </i>
          <p className="vid-line">keep fretboard open till it’s up · looking at other songs here is fine</p>
        </div>
      ) : (
        <>
          <div className="vid-ask">
            <Hint text="Yes skips taking the guitar out of the mix first: quicker, and right when nothing else is heard. No works for any video." side="bottom">
              <span>is it only a guitar?</span>
            </Hint>
            <Seg label="Is it only a guitar?" options={['yes', 'no'] as const} value={it.alone ? 'yes' : 'no'} onChange={(v) => setAlone(v === 'yes')} />
          </div>
          <p className="vid-line">{it.alone ? 'nobody talks, sings or plays along in it' : 'talking, singing or a band in it is fine · works for any video, a little slower'}</p>
          {it.error && (
            <p className="vid-problem" role="alert">
              {it.error}
            </p>
          )}
          <p className="vid-do">
            <button className="text-btn vid-go" onClick={onSend} disabled={left === 0}>
              {it.error ? 'try again' : 'get the tab'}
            </button>
            <button className="text-btn" onClick={unchoose}>
              another video
            </button>
          </p>
        </>
      )}
    </section>
  );
}

/** The videos this browser has sent: the ones still being read are asked about, the others just open. */
function Mine() {
  const [list, setList] = useState<MyVideo[]>(myVideos);
  const [jobs, setJobs] = useState<Record<string, VideoJob>>({});
  const sending = useSending();
  // One more once an upload has arrived.
  useEffect(() => setList(myVideos()), [sending]);
  const waiting = list.filter((v) => !v.ended).map((v) => v.id);
  const key = waiting.join();
  useEffect(() => {
    if (!key) return;
    const ask = async (id: string) => {
      try {
        const j = await videoJob(id);
        setJobs((all) => ({ ...all, [id]: j }));
        if (j.state === 'done' || j.state === 'failed') noteEnded(id, j.state);
        return `${j.state}${j.position}${j.progress}`;
      } catch (e) {
        // Taken off the server: off the list too.
        if ((e as { status?: number }).status === 404) forgetVideo(id);
        return 'error';
      }
    };
    return poll(async () => {
      const answers = await Promise.all(key.split(',').map(ask));
      setList((old) => {
        const now = myVideos();
        return JSON.stringify(now) === JSON.stringify(old) ? old : now;
      });
      return { answer: answers.join() };
    }, 4000);
  }, [key]);
  if (!list.length) return null;
  return (
    <section className="list vid-mine">
      <h2 className="label">yours</h2>
      {list.map((v) => (
        <div key={v.id} className="row">
          <a className="row-main" href={hrefFor.video(v.id)}>
            <span className="row-title">{plainName(v.name)}</span>
            <span className="row-sub">{clockWords(v.seconds)}</span>
          </a>
          <State v={v} job={jobs[v.id]} />
          <Remove v={v} onDone={() => setList(myVideos())} />
        </div>
      ))}
    </section>
  );
}

function State({ v, job }: { v: MyVideo; job?: VideoJob }) {
  if (v.ended === 'failed') return <span className="row-note">couldn’t be read</span>;
  if (v.ended || !job) return <span className="row-note" />;
  return (
    <span className={`row-note ${job.state === 'running' ? 'pulse-soft' : ''}`}>
      {jobWords(job)}
      {job.state === 'running' && job.progress > 0 && ` · ${Math.round(job.progress * 100)}%`}
    </span>
  );
}

/** "remove", asking once in place: the tab goes from the server, the video from this browser. */
function Remove({ v, onDone }: { v: MyVideo; onDone: () => void }) {
  const [asking, setAsking] = useState(false);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    if (!asking) return;
    const t = setTimeout(() => setAsking(false), 8000);
    return () => clearTimeout(t);
  }, [asking]);
  const go = () => {
    if (!asking) return setAsking(true);
    removeVideo(v.id).then(onDone, (e: Error) => (setError(e.message), setAsking(false)));
  };
  return (
    <button className={`text-btn vid-remove ${asking ? 'asking' : ''}`} onClick={go} onBlur={() => setAsking(false)} title={error ?? undefined} aria-label={asking ? `Sure: remove ${v.name}` : `Remove ${v.name}`}>
      {asking ? 'sure?' : error ? 'try again' : 'remove'}
    </button>
  );
}
