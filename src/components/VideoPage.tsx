/**
 * A tab from a video (#/video): choose a video of someone playing guitar, answer one question, send
 * it. Its page opens once it's there, and says how far the tab is. Under it, the videos this
 * browser has sent before.
 */
import { forwardRef, useCallback, useEffect, useRef, useState } from 'react';
import { hrefFor } from '../lib/routes';
import { useMe } from '../lib/session';
import { CAPO_MAX, TUNING_NAMES, tuningProblem, tuningSaid } from '../lib/strung';
import { choose, clockWords, jobWords, lengthOf, plainName, problemWith, removeVideo, say, send, setAlone, sizeWords, unchoose, useJobs, useMyVideos, useSending, videoType, type MyVideo, type Sending, type VideoJob } from '../lib/videos';
import { Hint, Seg } from './Controls';
import { useFileDrop } from './fileDrop';

export default function VideoPage() {
  const { videos } = useMe();
  const sending = useSending();
  const [reading, setReading] = useState<string | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const none = videos.left === 0;
  const full = none ? videos.why || 'that’s all for today · more tomorrow' : null;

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
        <Chosen it={sending} full={full} onSend={go} />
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
            {full ?? `up to ${clockWords(videos.maxSec)} long and ${videos.maxMb} MB${videos.left !== null ? ` · ${videos.left} left today` : ''}`}
          </p>
          <p className="vid-line">you get its tab, moving along under it · our copy of the video is deleted once it’s read</p>
          <p className="vid-line">the tab stays at its link for six months, for anyone who has it, or till you remove it</p>
        </section>
      )}
      <Mine />
    </div>
  );
}

/** The video chosen: a look at it, the one question, how the guitar is tuned if you know, and off it goes. `full`: why none can be sent now. */
function Chosen({ it, full, onSend }: { it: Sending; full: string | null; onSend: () => void }) {
  const going = it.progress !== null;
  const [url, setUrl] = useState<string | null>(null);
  useEffect(() => {
    const u = URL.createObjectURL(it.file);
    setUrl(u);
    return () => URL.revokeObjectURL(u);
  }, [it.file]);
  const pct = Math.round((it.progress ?? 0) * 100);
  // A tuning that can't be read is said before the file goes up, not after it.
  const field = useRef<HTMLInputElement>(null);
  const go = () => (tuningProblem(it.tuning ?? '') ? field.current?.focus() : onSend());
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
          <Strung it={it} field={field} />
          {it.error && (
            <p className="vid-problem" role="alert">
              {it.error}
            </p>
          )}
          <p className="vid-do">
            <button className="text-btn vid-go" onClick={go} disabled={!!full}>
              {it.error ? 'try again' : 'get the tab'}
            </button>
            <button className="text-btn" onClick={unchoose}>
              another video
            </button>
          </p>
          {full && <p className="vid-line">{full}</p>}
        </>
      )}
    </section>
  );
}

/** Chosen in the list to type a tuning it doesn't have. */
const OTHER = 'other';

/**
 * "standard tuning, no capo": what the reader is told of the strings. Both words can be changed; left
 * alone, nothing is said, and it looks for itself. What was said is lit.
 */
function Strung({ it, field }: { it: Sending; field: React.RefObject<HTMLInputElement> }) {
  const { tuning, capo } = it;
  // Its field is there once "another…" was chosen. (Another file dropped here has nothing said yet: no field either.)
  const [other, setOther] = useState(false);
  const typed = tuning !== undefined && (other || !TUNING_NAMES.includes(tuning));
  // What's wrong with it is said once you're done typing, not at the first letter.
  const [done, setDone] = useState(false);
  const wrong = tuningProblem(tuning ?? '');
  const first = useRef<HTMLSelectElement>(null);
  useEffect(() => {
    if (it.ask) first.current?.focus();
  }, []); // eslint-disable-line react-hooks/exhaustive-deps
  const pick = (v: string) => {
    setOther(v === OTHER);
    setDone(false);
    say({ tuning: v === '' ? undefined : v === OTHER ? '' : v });
  };
  const called = tuning === undefined ? 'standard' : wrong || !tuning.trim() ? 'another tuning' : tuningSaid(tuning);
  return (
    <div className="vid-strung">
      <Hint text="Say it if you know: far more frets come out right. Left as it is, another tuning is looked for in the video, and often not found.">
        <Word ref={first} label="Tuning" shown={called === 'standard' ? 'standard tuning' : called} said={!!tuning?.trim() && !wrong} value={typed ? OTHER : (tuning ?? '')} onChange={pick}>
          <option value="">standard, probably</option>
          {TUNING_NAMES.map((n) => (
            <option key={n} value={n}>
              {n === 'standard' ? 'standard, for certain' : n}
            </option>
          ))}
          <option value={OTHER}>another…</option>
        </Word>
        {', '}
        <Word label="Capo" shown={capo ? `capo ${capo}` : 'no capo'} said={capo !== undefined} value={capo === undefined ? '' : String(capo)} onChange={(v) => say({ capo: v === '' ? undefined : Number(v) })}>
          <option value="">no capo, probably</option>
          <option value="0">no capo, for certain</option>
          {Array.from({ length: CAPO_MAX }, (_, i) => (
            <option key={i} value={i + 1}>
              capo {i + 1}
            </option>
          ))}
        </Word>
      </Hint>
      {typed && (
        <label className="vid-strings">
          its six strings, the lowest first
          <input
            ref={field}
            value={tuning ?? ''}
            maxLength={60}
            placeholder="D A D G B E"
            autoComplete="off"
            autoCorrect="off"
            autoCapitalize="characters"
            spellCheck={false}
            enterKeyHint="done"
            aria-invalid={done && !!wrong}
            aria-describedby={done && wrong ? 'vid-strings-wrong' : undefined}
            onChange={(e) => say({ tuning: e.target.value })}
            onBlur={() => setDone(true)}
            onKeyDown={(e) => e.key === 'Enter' && setDone(true)}
          />
        </label>
      )}
      {typed && done && wrong && (
        <p className="vid-problem" id="vid-strings-wrong" role="alert">
          {wrong}
        </p>
      )}
    </div>
  );
}

/** A word of a line that can be changed: the browser's own list lies over it, unseen, so it opens as lists do on this device. */
const Word = forwardRef<HTMLSelectElement, { label: string; shown: string; said: boolean; value: string; onChange: (v: string) => void; children: React.ReactNode }>(function Word({ label, shown, said, value, onChange, children }, ref) {
  return (
    <span className={`vid-word ${said ? 'said' : ''}`}>
      <span aria-hidden="true">{shown}</span>
      <select ref={ref} aria-label={label} value={value} onChange={(e) => onChange(e.target.value)}>
        {children}
      </select>
    </span>
  );
});

/** The videos this browser has sent. (The app bar asks about the ones still being read: VideoNav.) */
function Mine() {
  const jobs = useJobs();
  const sending = useSending();
  // The one on its way up is above the list, not yet in it.
  const going = sending?.progress != null ? sending.key : undefined;
  const list = useMyVideos().filter((v) => !going || v.key !== going);
  if (!list.length) return null;
  return (
    <section className="list vid-mine">
      <h2 className="label">yours</h2>
      {list.map((v) => (
        <Row key={v.id} v={v} job={jobs[v.id]} />
      ))}
    </section>
  );
}

function Row({ v, job }: { v: MyVideo; job?: VideoJob }) {
  const [error, setError] = useState<string | null>(null);
  return (
    <div className="row">
      <a className="row-main" href={hrefFor.video(v.id)}>
        <span className="row-title">{plainName(v.name)}</span>
        <span className="row-sub">{clockWords(v.seconds)}</span>
      </a>
      {error ? (
        <span className="row-note stay" role="alert">
          {error}
        </span>
      ) : (
        <State v={v} job={job} />
      )}
      <Remove v={v} onError={setError} />
    </div>
  );
}

/** Where it is; "ready" lit until its tab has been opened. */
function State({ v, job }: { v: MyVideo; job?: VideoJob }) {
  if (v.ended === 'done') return <span className={`row-note ${v.seen ? '' : 'new'}`}>ready</span>;
  if (v.ended) return <span className="row-note">couldn’t be read</span>;
  if (!job) return <span className="row-note" />;
  return (
    <span className={`row-note ${job.state === 'running' ? 'pulse-soft' : ''}`}>
      {jobWords(job)}
      {job.state === 'running' && job.progress > 0 && ` · ${Math.round(job.progress * 100)}%`}
    </span>
  );
}

/** "remove", asking once in place: the tab goes from the server, the video from this browser. */
function Remove({ v, onError }: { v: MyVideo; onError: (words: string | null) => void }) {
  const [asking, setAsking] = useState(false);
  useEffect(() => {
    if (!asking) return;
    const t = setTimeout(() => setAsking(false), 8000);
    return () => clearTimeout(t);
  }, [asking]);
  const go = () => {
    onError(null);
    if (!asking) return setAsking(true);
    setAsking(false);
    removeVideo(v.id).catch((e: Error) => onError(e.message));
  };
  return (
    <button className={`text-btn vid-remove ${asking ? 'asking' : ''}`} onClick={go} onBlur={() => setAsking(false)} aria-label={asking ? `Sure: remove ${v.name}` : `Remove ${v.name}`}>
      {asking ? 'sure?' : 'remove'}
    </button>
  );
}
