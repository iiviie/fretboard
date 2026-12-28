/**
 * One video's tab (#/video/<id>): the video on top, its tab sliding under it in time. The video is
 * the visitor's own copy, kept in this browser; without it the tab plays with the app's synth and
 * the page offers to take the file again. While the tab is still being made, the page says how far
 * it is, and can be left and come back to.
 */
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { leaveFloor, takeFloor } from '../lib/floor';
import { saveFile } from '../lib/mixdown';
import { poll, QUEUED_WAIT } from '../lib/poll';
import { hrefFor } from '../lib/routes';
import { saveSongPrefs, songPrefs } from '../lib/storage';
import { setTitle } from '../lib/title';
import { FilmDeck, LoopTurn, SynthDeck, TabSynth, type Deck } from '../lib/videoDeck';
import { keepFile, keptFile } from '../lib/videoFiles';
import { notHeeded, strikeAt, strikes, tabJson, tabMidi, tabText, trustWords, tuningDoubt, tuningWords, type Strike, type VideoTab } from '../lib/videoTab';
import { chooseAgain, clockWords, forgetVideo, jobWords, lengthOf, noteEnded, noteSeen, plainName, useSending, videoJob, videoType, type VideoJob } from '../lib/videos';
import { Hint, Seg } from './Controls';
import { useFileDrop } from './fileDrop';
import { typing } from './layout';
import { clock, Player } from './Player';
import { useSwipe, useSwipeMode } from './swipe';
import { VideoTape, type Loop, type VideoTapeHandle } from './VideoTape';

/** 71.94 → "1:11.9": a loop is often shorter than a second or two. */
const tenths = (s: number) => `${clock(s)}.${Math.floor((s % 1) * 10)}`;

const RATES = [0.25, 0.5, 0.75, 1] as const;
const NOTHING: readonly Strike[] = [];

/** The job, asked about again and again until it has ended. */
function useVideoJob(id: string) {
  const [job, setJob] = useState<VideoJob | null>(null);
  const [error, setError] = useState<{ text: string; gone: boolean } | null>(null);
  useEffect(() => {
    let stop = false;
    const end = poll(
      () =>
        videoJob(id).then(
          (j) => {
            if (stop) return null;
            setJob(j);
            setError(null);
            if (j.state === 'done') return noteSeen(id), null;
            if (j.state === 'failed') return noteEnded(id, 'failed'), null;
            return { answer: JSON.stringify(j), atLeast: j.state === 'queued' && j.position > 0 ? QUEUED_WAIT : 0 };
          },
          (e: Error & { status?: number }) => {
            if (stop) return null;
            const gone = e.status === 404;
            if (gone) forgetVideo(id);
            setError({ text: e.message, gone });
            // A lost connection comes back; a tab that's gone doesn't.
            return gone ? null : { answer: 'error', atLeast: 6000 };
          },
        ),
      2500,
    );
    return () => {
      stop = true;
      end();
    };
  }, [id]);
  return { job, error };
}

/** The visitor's copy of the video, as an address a <video> can play. undefined: still looking. */
function useKeptVideo(id: string) {
  const [file, setFile] = useState<Blob | null | undefined>(undefined);
  useEffect(() => {
    let stop = false;
    void keptFile(id).then((f) => !stop && setFile(f));
    return () => void (stop = true);
  }, [id]);
  const [url, setUrl] = useState<string | null>(null);
  useEffect(() => {
    if (!file) return setUrl(null);
    const u = URL.createObjectURL(file);
    setUrl(u);
    return () => URL.revokeObjectURL(u);
  }, [file]);
  return { file, url, setFile };
}

interface Prefs {
  rate: number;
  loop: Loop | null;
  /** The picture's shape, so the page doesn't jump when it's opened again. */
  ratio: number;
}

export default function VideoTabPage({ id }: { id: string }) {
  const { job, error } = useVideoJob(id);
  const { file, url, setFile } = useKeptVideo(id);
  // A tab without a note is no tab: the page says so in its place.
  const tab = job?.tab?.notes.length ? job.tab : null;
  const title = plainName(job?.name ?? '');
  useEffect(() => setTitle(title, 'video'), [title]);
  const [prefs, setPrefs] = useState<Prefs>(() => songPrefs<Prefs>(`video-${id}`, { rate: 1, loop: null, ratio: 16 / 9 }));
  const prefer = (p: Partial<Prefs>) =>
    setPrefs((old) => {
      const next = { ...old, ...p };
      saveSongPrefs(`video-${id}`, next);
      return next;
    });
  const { rate, loop } = prefs;

  /* ---------- the video, or the synth in its place ---------- */
  const video = useRef<HTMLVideoElement>(null);
  const [unplayable, setUnplayable] = useState(false);
  const film = !!url && !unplayable;
  const [length, setLength] = useState(0);
  const seconds = (film && length) || tab?.seconds || job?.seconds || 0;
  const [guitar, setGuitar] = useState(0);
  const list = useMemo(() => (tab ? strikes(tab.notes.filter((n) => n.g === guitar)) : NOTHING), [tab, guitar]);
  const deck = useRef<Deck | null>(null);
  const synth = useRef<TabSynth | null>(null);
  const [playing, setPlaying] = useState(false);
  const [hear, setHear] = useState<'video' | 'synth'>('video');
  const synthOn = !!tab && (!film || hear === 'synth');
  const pos = useRef(0);

  // What the tape follows. The time carries over when one takes the other's place.
  useEffect(() => {
    const d: Deck | null = film && video.current ? new FilmDeck(video.current) : tab ? new SynthDeck(tab.seconds) : null;
    deck.current = d;
    d?.setRate(rate);
    if (pos.current) d?.seek(pos.current);
    return () => {
      d?.dispose();
      deck.current = null;
      setPlaying(false);
    };
  }, [film, url, film ? null : tab]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    if (!synthOn) return;
    const s = new TabSynth(tab!.notes.filter((n) => n.g === guitar));
    s.start(pos.current);
    synth.current = s;
    return () => {
      s.hush();
      synth.current = null;
    };
  }, [synthOn, tab, guitar]);

  /* ---------- every frame: the tape, the count, the loop ---------- */
  const tape = useRef<VideoTapeHandle>(null);
  const count = useRef<HTMLSpanElement>(null);
  const show = (t: number) => {
    pos.current = t;
    tape.current?.moveTo(t);
    const n = String(strikeAt(list, t) + 1);
    if (count.current && count.current.textContent !== n) count.current.textContent = n;
  };
  const turn = useRef(new LoopTurn());
  // Paused, nothing is drawn frame by frame: the clock and the timeline move with a render.
  const [, setStill] = useState(0);
  const go = (t: number) => {
    const to = Math.min(seconds, Math.max(0, t));
    deck.current?.seek(to);
    synth.current?.start(to);
    turn.current.jumped(to, loop?.to ?? Infinity);
    show(to);
    if (!deck.current?.playing) setStill(to);
  };
  const frame = useRef<(now: number) => void>(() => {});
  frame.current = (now) => {
    const d = deck.current;
    if (!d) return;
    const t = d.time(now);
    if (loop && loop.to !== null && d.playing && turn.current.over(t, loop.to)) return go(loop.from);
    if (!film && d.playing && t >= seconds - 0.01) return stop();
    if (d.playing) synth.current?.pump(t - d.lead * rate, rate);
    show(t);
  };
  useEffect(() => {
    if (!playing) return;
    let raf = requestAnimationFrame(function each(now) {
      frame.current(now);
      raf = requestAnimationFrame(each);
    });
    return () => cancelAnimationFrame(raf);
  }, [playing]);
  // Drawn again (another tab, another size): where it was.
  useEffect(() => show(pos.current), [list]); // eslint-disable-line react-hooks/exhaustive-deps

  const start = () => {
    const d = deck.current;
    if (!d) return;
    if (pos.current >= seconds - 0.05) go(loop && loop.to !== null ? loop.from : 0);
    synth.current?.start(pos.current);
    d.play();
    // The video says so itself (a phone may pause it, or refuse).
    if (!film) setPlaying(true);
  };
  const stop = () => {
    deck.current?.pause();
    synth.current?.hush();
    if (!film) setPlaying(false);
  };
  const toggle = () => (deck.current?.playing ? stop() : start());
  // One thing sounds at a time, and the phone's screen stays awake while it does (src/lib/floor.ts).
  const stopNow = useRef(stop);
  stopNow.current = stop;
  const [yields] = useState(() => () => stopNow.current());
  useEffect(() => {
    if (!playing) return;
    takeFloor(yields, synthOn);
    return () => leaveFloor(yields);
  }, [playing, synthOn, yields]);
  const paused = () => {
    setPlaying(false);
    synth.current?.hush();
    if (deck.current) show(deck.current.time(performance.now()));
  };
  const ended = () => {
    // A loop up to the very end goes round too.
    if (loop && loop.to !== null && turn.current.over(Infinity, loop.to)) {
      go(loop.from);
      deck.current?.play();
    } else paused();
  };
  // Notes are handed out frame by frame, and a hidden page has no frames.
  useEffect(() => {
    if (!synthOn) return;
    const on = () => document.hidden && deck.current?.playing && stop();
    document.addEventListener('visibilitychange', on);
    return () => document.removeEventListener('visibilitychange', on);
  }); // stop() is this render's

  /* ---------- moving about ---------- */
  const again = useRef(false);
  const grab = () => {
    again.current = !!deck.current?.playing;
    stop();
  };
  const drop = () => {
    if (again.current) start();
    again.current = false;
  };
  /** A note back or on; while it plays, two seconds (a note would be gone before you'd heard it). */
  const step = (n: number) => {
    const t = pos.current;
    if (playing || !list.length) return go(t + 2 * n);
    const i = strikeAt(list, t);
    // Between two notes, back is the one just played.
    const to = n < 0 && i >= 0 && t - list[i].t > 0.03 ? i : i + n;
    go(to < 0 ? 0 : list[Math.min(list.length - 1, to)].t);
  };
  const root = useRef<HTMLDivElement>(null);
  const [swipe] = useSwipeMode();
  useSwipe(root, tab ? swipe : 'off', '.vt-tape, .player', { step, seconds: (s) => go(pos.current + s) });

  const setRate = (r: number) => {
    prefer({ rate: r });
    deck.current?.setRate(r);
    synth.current?.start(pos.current);
  };
  const faster = (n: number) => setRate(RATES[Math.min(RATES.length - 1, Math.max(0, RATES.indexOf(rate as (typeof RATES)[number]) + n))]);

  /** The note nearest a moment, if one is near: a loop begins just before a note and ends just before one. */
  const nearNote = (t: number) => list.reduce((best, s) => (Math.abs(s.t - t) < Math.abs(best - t) && Math.abs(s.t - t) < 0.25 ? s.t : best), Infinity);
  const markLoop = () => {
    const t = pos.current;
    const note = nearNote(t);
    if (!loop) return prefer({ loop: { from: Math.max(0, (note === Infinity ? t : note) - 0.05), to: null } });
    if (loop.to !== null) return prefer({ loop: null });
    const end = note === Infinity ? t : note - 0.05;
    if (end - loop.from < 0.3) return prefer({ loop: null });
    prefer({ loop: { from: loop.from, to: end } });
    go(loop.from);
  };

  const keys = useRef<(e: KeyboardEvent) => void>(() => {});
  keys.current = (e) => {
    if (e.metaKey || e.ctrlKey || e.altKey || typing(e.target)) return;
    const does: Record<string, () => void> = {
      ' ': () => !e.repeat && toggle(),
      arrowleft: () => step(-1),
      arrowright: () => step(1),
      arrowup: () => faster(1),
      arrowdown: () => faster(-1),
      l: () => !e.repeat && markLoop(),
      escape: () => go(0),
    };
    const f = does[e.key?.toLowerCase()];
    if (!f || !deck.current) return;
    e.preventDefault();
    f();
  };
  useEffect(() => {
    const on = (e: KeyboardEvent) => keys.current(e);
    addEventListener('keydown', on);
    return () => removeEventListener('keydown', on);
  }, []);

  /* ---------- the file again ---------- */
  const [wrong, setWrong] = useState<string | null>(null);
  const takeFile = useCallback(
    async (f: File) => {
      setWrong(null);
      if (!videoType(f)) return setWrong('that isn’t a video');
      try {
        const s = await lengthOf(f);
        const want = tab?.seconds || job?.seconds;
        if (want && Math.abs(s - want) > 1) return setWrong(`that one is ${clockWords(s)} long, this tab’s video ${clockWords(want)}`);
        setUnplayable(false);
        setFile(f);
        void keepFile(id, f);
      } catch (e) {
        setWrong((e as Error).message);
      }
    },
    [id, tab, job?.seconds, setFile],
  );
  const needsFile = file === null || unplayable;
  const over = useFileDrop(needsFile && !!job && job.state !== 'failed', (f) => void takeFile(f));
  const input = useRef<HTMLInputElement>(null);

  if (error?.gone)
    return (
      <div className="page vid">
        <p className="note">{error.text}</p>
        <p>
          <a className="link" href={hrefFor.video()}>
            ← videos
          </a>
        </p>
      </div>
    );

  const doubted = tab && tuningDoubt(tab);
  const unheard = tab && notHeeded(job!, tab);
  const loopWords = loop && `${tenths(loop.from)}${loop.to === null ? ' – here' : `–${tenths(loop.to)}`}`;
  const look = [!tab && 'waiting', !film && 'no-film', film && prefs.ratio < 1.2 && 'tall', loop && 'looping'].filter(Boolean).join(' ');
  return (
    <div className={`page vid playing ${look}`} ref={root} style={{ '--ratio': prefs.ratio } as React.CSSProperties}>
      <div className="vt-top">
        <a className="link vt-back" href={hrefFor.video()} aria-label="Your videos">
          ←
        </a>
        <h1 className="vt-title">{title}</h1>
        {tab && <Save tab={tab} title={title} />}
      </div>

      {film ? (
        <div className="vt-film">
          <video
            ref={video}
            // The first picture shows before it's played (a phone's browser waits for the tap otherwise).
            src={`${url}#t=0.001`}
            playsInline
            preload="auto"
            disablePictureInPicture
            muted={hear === 'synth' && !!tab}
            onClick={toggle}
            onLoadedMetadata={(e) => {
              const v = e.currentTarget;
              if (Number.isFinite(v.duration)) setLength(v.duration);
              if (v.videoWidth && v.videoHeight) prefer({ ratio: v.videoWidth / v.videoHeight });
              deck.current?.setRate(rate);
            }}
            onDurationChange={(e) => Number.isFinite(e.currentTarget.duration) && setLength(e.currentTarget.duration)}
            onPlay={() => setPlaying(true)}
            onPause={(e) => !e.currentTarget.ended && paused()}
            onEnded={ended}
            onError={() => setUnplayable(true)}
          />
        </div>
      ) : (
        needsFile &&
        job &&
        (tab || (job.state !== 'failed' && job.state !== 'done')) && (
          <div className="vt-ask">
            <input
              ref={input}
              type="file"
              accept="video/*"
              hidden
              onChange={(e) => {
                const f = e.target.files?.[0];
                if (f) void takeFile(f);
                e.target.value = '';
              }}
            />
            <p>
              {over ? 'drop it here' : unplayable ? 'this browser can’t play the video' : 'the video isn’t on this device'}
              {tab && !over && ' · the tab plays with the synth'}
            </p>
            <button className="text-btn vt-choose" onClick={() => input.current?.click()}>
              choose the video
            </button>
            {wrong && (
              <p className="vt-wrong" role="alert">
                {wrong}
              </p>
            )}
          </div>
        )
      )}

      {tab ? (
        <>
          <div className={`vt-say ${doubted ? 'doubted' : ''}`}>
            <Trust tuning={tuningWords(tab)} capo={!!tab.capo} doubt={[unheard, doubted?.doubt].filter(Boolean).join('. ')} text={doubted?.trust ?? trustWords(tab)} />
            {doubted && !unheard && <ReadAgain job={job!} file={file} />}
            {tab.guitars.length > 1 && <Seg label="Guitar" options={tab.guitars.map((_, i) => i)} value={guitar} onChange={setGuitar} render={(i) => tab.guitars[i] || `guitar ${i + 1}`} />}
          </div>
          <VideoTape ref={tape} list={list} tuning={tab.tuning} beats={tab.beats} seconds={seconds} loop={loop} onLoop={(l) => prefer({ loop: l })} onSeek={(t) => go(t)} onGrab={grab} onDrop={drop} />
        </>
      ) : (
        <Progress job={job} error={error?.text ?? null} file={file ?? null} />
      )}

      {seconds > 0 && (film || tab) && (
        <Player
          playing={playing}
          onToggle={toggle}
          keys="Space plays and pauses · ← → a note back or on (2 seconds while it plays) · ↑ ↓ speed · L loops · Esc back to the start"
          timeline={{
            duration: seconds,
            at: () => pos.current / seconds,
            seek: (f, scrubbing) => {
              if (scrubbing && deck.current?.playing) grab();
              go(f * seconds);
            },
            settle: drop,
            describe: (f) => clock(f * seconds),
            marks: [],
            loop: loop && loop.to !== null ? { from: loop.from / seconds, to: loop.to / seconds } : null,
          }}
          right={
            <>
              {tab && film && (
                <span className="vt-pick">
                  <span className="vt-word">hear</span>
                  <Seg label="Hear" options={['video', 'synth'] as const} value={hear} onChange={setHear} />
                </span>
              )}
              <span className="vt-pick vt-speed">
                <span className="vt-word">speed</span>
                <Seg label="Speed" options={RATES} value={rate as (typeof RATES)[number]} onChange={setRate} />
              </span>
              <Hint
                title="loop"
                text={<>Press where the loop begins, and again where it ends (or L). Its two ends can be dragged on the tab. Once more takes it off.</>}
                side="top"
              >
                <button className={`text-btn vt-loop-btn ${loop ? 'on' : ''}`} onClick={markLoop} aria-pressed={!!loop} aria-label={loopWords ? `loop ${loopWords}` : 'loop'}>
                  <span className="vt-loop-word">loop</span>
                  {loopWords}
                </button>
              </Hint>
            </>
          }
        >
          {tab && (
            <span className="vt-count" style={{ '--digits': String(list.length).length } as React.CSSProperties}>
              note <span ref={count}>0</span>
              <span className="vt-of"> / {list.length}</span>
            </span>
          )}
        </Player>
      )}
    </div>
  );
}

/** With another tuning every fret may change: the same video goes back to the page that sends, to have its tuning said. Without the file, it has to be put in once more. */
function ReadAgain({ job, file }: { job: VideoJob; file: Blob | null | undefined }) {
  const busy = useSending()?.progress != null;
  if (file === undefined) return null;
  if (!file)
    return (
      <a className="text-btn vt-choose" href={hrefFor.video()}>
        put the video in once more to say its tuning
      </a>
    );
  const again = () => {
    chooseAgain(file, job, true);
    location.hash = hrefFor.video();
  };
  return (
    <button className="text-btn vt-choose" onClick={again} disabled={busy}>
      {busy ? 'to read it again, wait for the video going up' : 'say the tuning and read it again'}
    </button>
  );
}

/** "tuning: drop D · a draft · …": two or three lines, and all of it over the tab once it’s pressed. A doubt about the tuning comes first. */
function Trust({ tuning, capo, doubt, text }: { tuning: string | null; capo: boolean; doubt: string; text: string }) {
  const [open, setOpen] = useState(false);
  const words = (
    <>
      {tuning && <b>{tuning}</b>}
      {tuning && ' · '}
      {doubt && <span className="vt-doubt">{doubt}</span>}
      {doubt && ' · '}
      {capo && 'frets counted from the nut · '}
      {text}
    </>
  );
  return (
    <p className="vt-trust" onClick={() => setOpen(!open)}>
      <span className="vt-trust-lines" aria-hidden={open || undefined}>
        {words}
      </span>
      {open && <span className="vt-trust-all">{words}</span>}
    </p>
  );
}

/** save: text midi json. */
function Save({ tab, title }: { tab: VideoTab; title: string }) {
  const name = title.replace(/[\\/:*?"<>|]+/g, ' ').trim() || 'tab';
  const write = {
    text: () => saveFile(new Blob([tabText(tab, title)], { type: 'text/plain;charset=utf-8' }), `${name}.txt`),
    midi: () => saveFile(new Blob([tabMidi(tab, title)], { type: 'audio/midi' }), `${name}.mid`),
    json: () => saveFile(new Blob([tabJson(tab, title)], { type: 'application/json' }), `${name}.json`),
  };
  return (
    <span className="vt-save">
      <span className="vt-word">save</span>
      {(Object.keys(write) as (keyof typeof write)[]).map((k) => (
        <button key={k} className="text-btn" onClick={write[k]} aria-label={`Save as ${k}`}>
          {k}
        </button>
      ))}
    </span>
  );
}

/** Before there's a tab: where it is, or why there won't be one. */
function Progress({ job, error, file }: { job: VideoJob | null; error: string | null; file: Blob | null }) {
  const sendAgain = () => {
    chooseAgain(file!, job!);
    location.hash = hrefFor.video();
  };
  if (!job) return <div className="vt-wait">{error && <p className="note">{error}</p>}</div>;
  if (job.state === 'failed')
    return (
      <div className="vt-wait">
        <p className="vt-now">it couldn’t be read</p>
        <p className="note">{jobWords(job)}</p>
        <p>
          {file ? (
            <button className="text-btn vt-choose" onClick={sendAgain}>
              send it again
            </button>
          ) : (
            <a className="text-btn vt-choose" href={hrefFor.video()}>
              send another
            </a>
          )}
        </p>
      </div>
    );
  if (job.state === 'done')
    return (
      <div className="vt-wait">
        <p className="vt-now">{job.tab ? 'no notes were found in it' : 'it was read, but its tab couldn’t be opened'}</p>
        {job.tab && <p className="note">it works best when one guitar can be heard clearly and the neck is in the picture</p>}
        <p>
          <a className="text-btn vt-choose" href={hrefFor.video()}>
            send another
          </a>
        </p>
      </div>
    );
  return (
    <div className="vt-wait" aria-live="polite">
      <p className="vt-now">
        <span className={job.state === 'running' ? 'pulse-soft' : ''}>{jobWords(job)}</span>
        {job.state === 'running' && job.progress > 0 && <span className="vt-pct"> · {Math.round(job.progress * 100)}%</span>}
      </p>
      <i className="vt-bar" aria-hidden="true">
        <b style={{ transform: `scaleX(${job.state === 'running' ? job.progress : 0})` }} />
      </i>
      <p className="note">{error ? 'can’t reach the server · trying again' : 'you can leave this page and come back'}</p>
    </div>
  );
}

