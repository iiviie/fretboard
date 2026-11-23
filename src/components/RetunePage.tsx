/**
 * Retune (#/retune): play in a tuning your strings can't reach. Record a take (or drop a file),
 * say the tuning you're in and the one you want, and hear it back shifted, flipping between the
 * original and the retuned copy at the same playhead (A). The recording itself is shifted, never
 * transcribed: timing, dynamics, pick attack and room stay as played. See docs/retune.md.
 */
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { saveFile } from '../lib/mixdown';
import { ABPlayer, type Side } from '../lib/retunePlayer';
import { CLIP, micProblem, microphones, record, type Recording } from '../lib/retuneRecorder';
import {
  envelope,
  fileLabel,
  forgetTake,
  KEEP_TAKES,
  loadMethods,
  MAX_SECONDS,
  mmss,
  retune,
  retunedFileName,
  storedTakes,
  storeTake,
  takeSeconds,
  type MethodList,
  type Retuned,
  type Take,
} from '../lib/retuneTakes';
import { parseWav, readWavMono } from '../lib/retuneWav';
import { load, save } from '../lib/storage';
import { DEFAULT_FROM, DEFAULT_TO, noteName, shiftBetween, shiftWords, signed, TUNINGS, tuningById, type Tuning } from '../lib/tunings';
import { Hint, Stepper } from './Controls';
import { typing } from './layout';

type Result = { state: 'working' } | { state: 'done'; r: Retuned; buffer?: AudioBuffer } | { state: 'error'; error: string };

const rkey = (take: string, semitones: number, method: string) => `${take}|${semitones}|${method}`;
const newId = () => Math.random().toString(36).slice(2, 10) + Date.now().toString(36);

/** A tuning chooser: ‹ drop B › and its six strings, low to high. */
function TuningRow({ label, hint, tuning, onChange, lit }: { label: string; hint: React.ReactNode; tuning: Tuning; onChange: (t: Tuning) => void; lit?: boolean }) {
  const i = TUNINGS.indexOf(tuning);
  const step = (d: number) => onChange(TUNINGS[(i + d + TUNINGS.length) % TUNINGS.length]);
  return (
    // A click on ‹ › doesn't leave it focused: the arrow keys and Space go on working the page.
    <div className="rt-row" onMouseDown={(e) => (e.target as Element).closest('button') && e.preventDefault()}>
      <Hint title={label} text={hint} side="bottom">
        <span className="rt-label">{label}</span>
      </Hint>
      <Stepper label={`${label} tuning`} value={tuning.name} width={12} onDown={() => step(-1)} onUp={() => step(1)} />
      <span className={`rt-strings ${lit ? 'lit' : ''}`} aria-label={`strings, low to high: ${tuning.strings.map(noteName).join(' ')}`}>
        {tuning.strings.map((s, k) => (
          <span key={k}>{noteName(s)}</span>
        ))}
      </span>
    </div>
  );
}

export default function RetunePage() {
  /* ---------- tunings ---------- */
  const [from, setFrom] = useState<Tuning>(() => tuningById(load('retuneFrom', DEFAULT_FROM)) ?? tuningById(DEFAULT_FROM)!);
  const [to, setTo] = useState<Tuning>(() => tuningById(load('retuneTo', DEFAULT_TO)) ?? tuningById(DEFAULT_TO)!);
  useEffect(() => save('retuneFrom', from.id), [from]);
  useEffect(() => save('retuneTo', to.id), [to]);
  const shift = useMemo(() => shiftBetween(from, to), [from, to]);
  const semitones = shift.uniform ? shift.semitones : null;

  /* ---------- methods and microphones (behind ⋯) ---------- */
  const [more, setMore] = useState(false);
  const [methods, setMethods] = useState<MethodList | null>(null);
  const [methodsError, setMethodsError] = useState<string | null>(null);
  const [savedMethod, setSavedMethod] = useState<string>(() => load('retuneMethod', ''));
  useEffect(() => {
    loadMethods().then(setMethods, (e: Error) => {
      // The page still works: the server's own default is used.
      setMethodsError(e.message);
      setMethods({ methods: [{ name: 'ffmpeg', label: 'ffmpeg' }], default: 'ffmpeg', lab: false });
    });
  }, []);
  const method = methods ? (methods.methods.some((m) => m.name === savedMethod) ? savedMethod : methods.default) : null;
  const chooseMethod = (m: string) => {
    setSavedMethod(m);
    save('retuneMethod', m);
  };
  const [micId, setMicId] = useState<string>(() => load('retuneMic', ''));
  const [mics, setMics] = useState<{ id: string; label: string }[]>([]);
  const refreshMics = useCallback(() => void microphones().then(setMics, () => setMics([])), []);
  useEffect(() => {
    refreshMics();
    navigator.mediaDevices?.addEventListener?.('devicechange', refreshMics);
    return () => navigator.mediaDevices?.removeEventListener?.('devicechange', refreshMics);
  }, [refreshMics]);
  const chooseMic = (id: string) => {
    setMicId(id);
    save('retuneMic', id);
  };

  /* ---------- audio ---------- */
  const ctxRef = useRef<AudioContext | null>(null);
  const playerRef = useRef<ABPlayer | null>(null);
  const getCtx = () => {
    if (!ctxRef.current || ctxRef.current.state === 'closed') ctxRef.current = new AudioContext({ latencyHint: 'interactive' });
    return ctxRef.current;
  };
  // Leaving the page lets the microphone and the audio go. (Refs outlive a dev remount: emptied, so a
  // remount opens fresh ones rather than reaching for a closed context.)
  useEffect(
    () => () => {
      recRef.current?.cancel();
      recRef.current = null;
      playerRef.current?.dispose();
      playerRef.current = null;
      loadedTake.current = null;
      void ctxRef.current?.close();
      ctxRef.current = null;
    },
    [],
  );

  /* ---------- takes ---------- */
  const [takes, setTakes] = useState<Take[]>([]);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const take = takes.find((t) => t.id === selectedId) ?? null;
  const takesRef = useRef(takes);
  takesRef.current = takes;
  useEffect(() => {
    void storedTakes().then((stored) => {
      if (!stored.length) return;
      setTakes((now) => [...now, ...stored.filter((s) => !now.some((n) => n.id === s.id))].sort((a, b) => b.n - a.n).slice(0, KEEP_TAKES));
      setSelectedId((id) => id ?? stored[0].id);
    });
  }, []);
  const addTake = (t: Omit<Take, 'id' | 'n' | 'createdAt'>) => {
    const n = Math.max(0, ...takesRef.current.map((x) => x.n)) + 1;
    const full: Take = { ...t, id: newId(), n, createdAt: Date.now(), label: t.label || `take ${n}` };
    const next = [full, ...takesRef.current].slice(0, KEEP_TAKES);
    setTakes(next);
    setSelectedId(full.id);
    setSide('retuned');
    void storeTake(full, next);
  };
  const removeTake = (id: string) => {
    const next = takesRef.current.filter((t) => t.id !== id);
    setTakes(next);
    if (selectedId === id) {
      playerRef.current?.stop();
      setPlaying(false);
      setSelectedId(next[0]?.id ?? null);
    }
    void forgetTake(id);
  };

  /* ---------- one quiet line for what went wrong ---------- */
  const [problem, setProblem] = useState<string | null>(null);

  /* ---------- recording ---------- */
  const [recState, setRecState] = useState<'idle' | 'starting' | 'recording' | 'stopping'>('idle');
  const recRef = useRef<Recording | null>(null);
  const [elapsed, setElapsed] = useState(0);
  const [clipping, setClipping] = useState(false);
  const meterRef = useRef<HTMLElement>(null);
  useEffect(() => {
    if (recState !== 'recording') return;
    let raf = 0;
    let level = 0;
    let clipAt = -1e9;
    let shownSec = -1;
    const tick = () => {
      const r = recRef.current;
      if (!r) return;
      const { peak, clipped } = r.takePeak();
      const now = performance.now();
      if (clipped) clipAt = now;
      // −60 dB … 0 dB across the meter; falls back slowly, rises at once.
      const db = peak > 0 ? 20 * Math.log10(peak) : -60;
      const target = Math.max(0, Math.min(1, (db + 60) / 60));
      level = target > level ? target : Math.max(target, level - 0.012);
      if (meterRef.current) meterRef.current.style.transform = `scaleX(${level})`;
      setClipping(now - clipAt < 1500);
      const sec = Math.floor(r.frames / r.sampleRate);
      if (sec !== shownSec) {
        shownSec = sec;
        setElapsed(r.frames / r.sampleRate);
        if (sec >= MAX_SECONDS) void stopRecording();
      }
      raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [recState]); // eslint-disable-line react-hooks/exhaustive-deps

  const startRecording = async () => {
    if (recState !== 'idle') return;
    setProblem(null);
    playerRef.current?.pause();
    setPlaying(false);
    setRecState('starting');
    const ctx = getCtx();
    try {
      let r: Recording;
      try {
        r = await record(ctx, micId || undefined);
      } catch (e) {
        // The microphone chosen before isn't there any more: the system's default instead.
        if (!micId || !['OverconstrainedError', 'NotFoundError'].includes((e as Error).name)) throw e;
        chooseMic('');
        r = await record(ctx);
      }
      recRef.current = r;
      setElapsed(0);
      setRecState('recording');
      refreshMics();
    } catch (e) {
      setProblem(micProblem(e));
      setRecState('idle');
    }
  };
  const stopRecording = async () => {
    const r = recRef.current;
    if (!r) return;
    recRef.current = null;
    setRecState('stopping');
    const samples = await r.stop();
    setRecState('idle');
    setClipping(false);
    if (samples.length < r.sampleRate * 0.5) return setProblem('that take was under half a second · not kept');
    addTake({ label: '', sampleRate: r.sampleRate, samples, source: 'mic' });
  };
  const toggleRecording = () => (recState === 'recording' ? void stopRecording() : recState === 'idle' ? void startRecording() : undefined);

  /* ---------- a file instead (dropped anywhere, or chosen) ---------- */
  const fileInput = useRef<HTMLInputElement>(null);
  const [dragging, setDragging] = useState(false);
  const [reading, setReading] = useState<string | null>(null);
  const takeFile = useCallback(async (file: File) => {
    setProblem(null);
    setReading(file.name);
    try {
      const bytes = new Uint8Array(await file.arrayBuffer());
      let samples: Float32Array;
      let sampleRate: number;
      let wav = false;
      try {
        parseWav(bytes);
        wav = true;
      } catch {
        /* not a WAV: the browser decodes it */
      }
      if (wav) ({ samples, sampleRate } = readWavMono(bytes));
      else {
        const buf = await getCtx().decodeAudioData(bytes.buffer.slice(0));
        sampleRate = buf.sampleRate;
        samples = new Float32Array(buf.length);
        for (let c = 0; c < buf.numberOfChannels; c++) {
          const ch = buf.getChannelData(c);
          for (let i = 0; i < ch.length; i++) samples[i] += ch[i] / buf.numberOfChannels;
        }
      }
      if (samples.length < sampleRate * 0.5) throw new Error('it’s under half a second');
      if (samples.length / sampleRate > MAX_SECONDS) throw new Error(`it’s over ${MAX_SECONDS / 60} minutes`);
      addTake({ label: fileLabel(file.name), sampleRate, samples, source: 'file' });
    } catch (e) {
      setProblem(`couldn’t use ${fileLabel(file.name)} · ${(e as Error).message || 'not audio this browser can read'}`);
    } finally {
      setReading(null);
    }
  }, []); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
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
      if (f) void takeFile(f);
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
  }, [takeFile]);

  /* ---------- retuning the chosen take (again for each tuning or method; kept per take) ---------- */
  const results = useRef(new Map<string, Result>());
  const [, setVersion] = useState(0);
  const [retry, setRetry] = useState(0);
  const setResult = (k: string, r: Result | null) => {
    if (r) results.current.set(k, r);
    else results.current.delete(k);
    setVersion((v) => v + 1);
  };
  const key = take && semitones !== null && semitones !== 0 && method ? rkey(take.id, semitones, method) : null;
  const result = key ? results.current.get(key) ?? null : null;
  useEffect(() => {
    if (!key || !take || semitones === null || !method) return;
    if (results.current.has(key)) return;
    const stop = new AbortController();
    // Stepping through tunings: only the one it rests on is sent.
    const t = setTimeout(() => {
      setResult(key, { state: 'working' });
      retune(take, semitones, method, stop.signal).then(
        (r) => setResult(key, { state: 'done', r }),
        (e: Error) => setResult(key, stop.signal.aborted ? null : { state: 'error', error: e.message }),
      );
    }, 300);
    return () => {
      clearTimeout(t);
      stop.abort();
      if (results.current.get(key)?.state === 'working') setResult(key, null);
    };
  }, [key, retry]); // eslint-disable-line react-hooks/exhaustive-deps

  /* ---------- playing: both copies together, A flips between them ---------- */
  const [side, setSideState] = useState<Side>('retuned');
  const [playing, setPlaying] = useState(false);
  const [pos, setPos] = useState(0);
  const originals = useRef(new Map<string, AudioBuffer>());
  const bufferOf = (t: Take) => {
    let b = originals.current.get(t.id);
    if (!b) {
      b = getCtx().createBuffer(1, t.samples.length, t.sampleRate);
      b.copyToChannel(t.samples, 0);
      originals.current.set(t.id, b);
    }
    return b;
  };
  const retunedBuffer = (): AudioBuffer | null => {
    if (result?.state !== 'done') return null;
    if (!result.buffer) {
      const b = getCtx().createBuffer(1, result.r.samples.length, result.r.sampleRate);
      b.copyToChannel(result.r.samples, 0);
      result.buffer = b;
    }
    return result.buffer;
  };
  const loadedTake = useRef<string | null>(null);
  /** The player, made on first use (a page that only looks never opens audio). */
  const player = (): ABPlayer | null => {
    if (!take) return null;
    if (!playerRef.current) {
      playerRef.current = new ABPlayer(getCtx());
      playerRef.current.onEnded = () => setPlaying(false);
      playerRef.current.listen(side);
    }
    const p = playerRef.current;
    if (loadedTake.current !== take.id) {
      p.load(bufferOf(take), retunedBuffer());
      loadedTake.current = take.id;
    }
    return p;
  };
  // Another take: from its start. The retuned copy arriving or changing: on from where it is.
  useEffect(() => {
    const p = playerRef.current;
    if (!p) return;
    if (!take) {
      p.stop();
      loadedTake.current = null;
      setPlaying(false);
      return;
    }
    if (loadedTake.current !== take.id) {
      p.load(bufferOf(take), retunedBuffer());
      loadedTake.current = take.id;
      setPlaying(false);
      setPos(0);
    } else p.setRetuned(retunedBuffer());
  }); // every render: cheap, and only acts on a change
  useEffect(() => {
    if (!playing) return;
    let raf = 0;
    const tick = () => {
      setPos(playerRef.current?.position() ?? 0);
      raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [playing]);
  const togglePlay = () => {
    const p = player();
    if (!p) return;
    if (p.playing) p.pause();
    else p.play();
    setPlaying(p.playing);
    setPos(p.position());
  };
  const seek = (t: number) => {
    const p = player();
    if (!p) return;
    p.seek(t);
    setPos(p.position());
  };
  const setSide = (s: Side) => {
    setSideState(s);
    playerRef.current?.listen(s);
  };
  const canHearRetuned = result?.state === 'done';
  const hearing: Side = side === 'retuned' && canHearRetuned ? 'retuned' : 'original';

  /* ---------- keys: space / R record, A flips, P plays, ← → move, ↑ ↓ the tuning you want ---------- */
  const keys = useRef<(e: KeyboardEvent) => void>(() => {});
  keys.current = (e: KeyboardEvent) => {
    if (e.metaKey || e.ctrlKey || e.altKey || typing(e.target)) return;
    const k = e.key.toLowerCase();
    if (k === ' ' || k === 'r') {
      e.preventDefault();
      if (!e.repeat) toggleRecording();
    } else if (e.repeat) return;
    else if (k === 'a' && take) {
      e.preventDefault();
      setSide(side === 'retuned' ? 'original' : 'retuned');
    } else if (k === 'p' && take && recState === 'idle') {
      e.preventDefault();
      togglePlay();
    } else if ((k === 'arrowleft' || k === 'arrowright') && take && recState === 'idle') {
      e.preventDefault();
      seek((playerRef.current?.position() ?? pos) + (k === 'arrowleft' ? -5 : 5));
    } else if (k === 'arrowup' || k === 'arrowdown') {
      e.preventDefault();
      const i = TUNINGS.indexOf(to);
      setTo(TUNINGS[(i + (k === 'arrowdown' ? 1 : -1) + TUNINGS.length) % TUNINGS.length]);
    }
  };
  useEffect(() => {
    const on = (e: KeyboardEvent) => keys.current(e);
    addEventListener('keydown', on);
    return () => removeEventListener('keydown', on);
  }, []);

  /* ---------- the page ---------- */
  const recording = recState === 'recording' || recState === 'stopping';
  const duration = take ? takeSeconds(take) : 0;
  const methodName = method ?? '…';
  const isDefaultMethod = !methods || method === methods.default;
  const micIndex = Math.max(0, mics.findIndex((m) => m.id === micId) + 1);
  const micOptions = [{ id: '', label: 'system default' }, ...mics];
  const noFocus = (e: React.MouseEvent) => e.preventDefault();

  const status = (() => {
    if (!take) return null;
    if (semitones === null) return <span className="rt-dim">original only · this pair isn’t one shift</span>;
    if (semitones === 0) return <span className="rt-dim">same tuning · nothing to shift</span>;
    if (!result || result.state === 'working')
      return <span className="rt-dim pulse-soft">retuning{method && !isDefaultMethod ? ` · ${method}` : ''}…</span>;
    if (result.state === 'error')
      return (
        <Hint title="couldn’t retune" text={<>{result.error}. Click to try again.</>} side="top">
          <button className="text-btn rt-err" onMouseDown={noFocus} onClick={() => (results.current.delete(key!), setRetry((n) => n + 1))}>
            couldn’t retune · try again
          </button>
        </Hint>
      );
    const name = retunedFileName(take, to.id, isDefaultMethod ? undefined : method ?? undefined);
    return (
      <Hint text={<>Saves the retuned take as {name} (32-bit float WAV). Shifted with {methodName} in {(result.r.ms / 1000).toFixed(1)} s.</>} side="top">
        <button className="link" onMouseDown={noFocus} onClick={() => saveFile(result.r.blob, name)}>
          save ↓
        </button>
      </Hint>
    );
  })();

  return (
    <div className="page retune">
      <div className="rt-head">
        <h1 className="label">retune</h1>
        <Hint title={more ? 'fewer options' : 'more'} text={<>The microphone to record with, and which shift method to use (to compare them by ear).</>} side="left">
          <button className={`text-btn rt-more-btn ${more ? 'on' : ''}`} onMouseDown={noFocus} onClick={() => setMore(!more)} aria-expanded={more} aria-label="More options: microphone and method">
            ⋯
          </button>
        </Hint>
      </div>

      <section className="rt-tunings" aria-label="Tunings">
        <TuningRow
          label="from"
          tuning={from}
          onChange={setFrom}
          hint={<>The tuning your guitar is in for the take. ‹ › step through the presets; its strings are listed low to high.</>}
        />
        <TuningRow
          label="to"
          tuning={to}
          onChange={setTo}
          lit
          hint={<>The tuning you want to hear it in. ‹ › or the ↑ ↓ keys step through the presets.</>}
        />
        <div className="rt-row">
          <span className="rt-label">shift</span>
          <span />
          {shift.uniform ? (
            <span className="rt-shift">{shiftWords(shift.semitones)}</span>
          ) : (
            <span className="rt-strings rt-uneven">
              {shift.perString.map((d, k) => (
                <span key={k}>{signed(d)}</span>
              ))}
              <Hint
                title="not one shift"
                text={
                  <>
                    <p>
                      From {from.name} to {to.name} the strings move by different amounts ({shift.perString.map(signed).join(' ')}, low to high), so moving the whole
                      recording by one amount can’t do it.
                    </p>
                    <p>It needs each string’s notes handled on their own: a later experiment, not available yet.</p>
                  </>
                }
                side="bottom"
              >
                <span className="rt-dim rt-uneven-note">per string · not yet</span>
              </Hint>
            </span>
          )}
        </div>
      </section>

      {more && (
        <section className="rt-tunings rt-more" aria-label="More options" onMouseDown={(e) => (e.target as Element).closest('button') && e.preventDefault()}>
          <div className="rt-row">
            <Hint
              title="input"
              text={
                <>
                  <p>The microphone to record with. Names show once the page has been allowed to use one.</p>
                  <p>On a Mac, pick “Standard” under Mic Mode in Control Center while recording: Voice Isolation would treat the guitar as noise.</p>
                </>
              }
              side="bottom"
            >
              <span className="rt-label">input</span>
            </Hint>
            <span className="rt-wide">
              <Stepper
                label="input"
                value={micOptions[micIndex].label}
                width={Math.min(28, Math.max(14, ...micOptions.map((m) => m.label.length)))}
                onDown={() => chooseMic(micOptions[(micIndex - 1 + micOptions.length) % micOptions.length].id)}
                onUp={() => chooseMic(micOptions[(micIndex + 1) % micOptions.length].id)}
                canDown={micOptions.length > 1}
                canUp={micOptions.length > 1}
              />
            </span>
          </div>
          <div className="rt-row">
            <Hint
              title="method"
              text={
                <>
                  <p>How the recording is shifted. Each is kept per take, so switching back is instant: compare them with A.</p>
                  {methods?.methods.map((m) => (
                    <p key={m.name}>
                      <b>{m.name}</b> · {m.label}
                    </p>
                  ))}
                  {methods?.labError && <p>The lab’s methods couldn’t be listed: {methods.labError}</p>}
                  {methodsError && <p>The server couldn’t be asked: {methodsError}</p>}
                </>
              }
              side="bottom"
            >
              <span className="rt-label">method</span>
            </Hint>
            <span className="rt-wide">
              <span className="opts rt-opts" role="radiogroup" aria-label="method">
                {(methods?.methods ?? []).map((m) => (
                  <button key={m.name} role="radio" aria-checked={m.name === method} className={m.name === method ? 'on' : ''} title={m.label} onMouseDown={noFocus} onClick={() => chooseMethod(m.name)}>
                    {m.name}
                  </button>
                ))}
                {!methods && <span className="rt-dim">…</span>}
              </span>
            </span>
          </div>
        </section>
      )}

      <section className="rt-rec" aria-label="Record">
        <input
          ref={fileInput}
          type="file"
          accept="audio/*,.wav,.mp3,.m4a,.flac,.ogg,.aiff"
          hidden
          onChange={(e) => {
            const f = e.target.files?.[0];
            if (f) void takeFile(f);
            e.target.value = '';
          }}
        />
        <Hint
          title={recording ? 'stop' : 'record'}
          text={
            <>
              <p>Space or R starts and stops. The microphone is taken as it is: no echo cancelling, noise suppression or automatic level, so the guitar stays as played.</p>
              <p>On a Mac, set Mic Mode to “Standard” in Control Center (Voice Isolation would thin the guitar out). Keep the meter out of the red: “clipping” means too loud.</p>
            </>
          }
          side="bottom"
        >
          <button className={`text-btn rt-rec-btn ${recording ? 'on' : ''}`} onMouseDown={noFocus} onClick={toggleRecording} disabled={recState === 'starting' || recState === 'stopping'} aria-pressed={recording}>
            <i aria-hidden="true" />
            {recording ? 'stop' : recState === 'starting' ? 'opening mic…' : 'record'}
          </button>
        </Hint>
        {recording ? (
          <>
            <span className="rt-time">{mmss(elapsed)}</span>
            <span className={`rt-meter ${clipping ? 'hot' : ''}`} aria-hidden="true">
              <i className="track">
                <b ref={meterRef} style={{ transform: 'scaleX(0)' }} />
              </i>
            </span>
            <span className={`rt-clip ${clipping ? 'on' : ''}`} role={clipping ? 'alert' : undefined}>
              {clipping ? 'clipping · play softer or move back' : ''}
            </span>
          </>
        ) : (
          <>
            <span className="rt-dim">or</span>
            <Hint text={<>A recording you already have: choose one, or drop it anywhere on the page. WAV, MP3, M4A, FLAC…, up to 10 minutes.</>} side="bottom">
              <button className="text-btn rt-file" onMouseDown={noFocus} onClick={() => fileInput.current?.click()}>
                use a file
              </button>
            </Hint>
            <span className="rt-problem" role={problem ? 'alert' : undefined}>
              {reading ? <span className="pulse-soft">reading {fileLabel(reading)}…</span> : problem}
            </span>
          </>
        )}
      </section>

      <Wave
        take={take}
        retuned={hearing === 'retuned' && result?.state === 'done' ? result.r.samples : null}
        live={recording ? recRef.current : null}
        pos={pos}
        duration={duration}
        onSeek={seek}
        dragging={dragging}
      />

      <section className="rt-play" aria-label="Listen">
        <button className="text-btn rt-play-btn" onMouseDown={noFocus} onClick={togglePlay} disabled={!take || recording}>
          {playing ? 'pause' : 'play'}
        </button>
        <Hint
          title="A / B"
          text={<>Both play together from the same moment; A flips between them at once, so you hear only the tuning change. Before the retuned copy is ready, the original plays.</>}
          side="top"
        >
          <span className="opts rt-ab" role="radiogroup" aria-label="Listen to">
            <button role="radio" aria-checked={hearing === 'original'} className={take && hearing === 'original' ? 'on' : ''} onMouseDown={noFocus} onClick={() => setSide('original')} disabled={!take}>
              original
            </button>
            <button
              role="radio"
              aria-checked={hearing === 'retuned'}
              className={hearing === 'retuned' ? 'on' : side === 'retuned' && take ? 'want' : ''}
              onMouseDown={noFocus}
              onClick={() => setSide('retuned')}
              disabled={!take || !canHearRetuned}
            >
              {to.name}
            </button>
          </span>
        </Hint>
        <span className="rt-key" aria-hidden="true">
          A
        </span>
        <span className="rt-time rt-dim">{take ? `${mmss(Math.min(pos, duration))} / ${mmss(duration)}` : ''}</span>
        <span className="rt-status">{status}</span>
      </section>

      <section className="rt-takes" aria-label="Takes">
        <span className="label">takes</span>
        <div className="rt-take-rows">
          {!takes.length && <p className="rt-dim rt-empty">none yet · this session’s takes stay here</p>}
          {takes.map((t) => (
            <div key={t.id} className={`rt-take ${t.id === selectedId ? 'on' : ''}`}>
              <button className="rt-take-main" onMouseDown={noFocus} onClick={() => setSelectedId(t.id)} aria-current={t.id === selectedId}>
                <span className="rt-take-name">{t.label}</span>
                <span className="rt-dim">{mmss(takeSeconds(t))}</span>
                {t.source === 'file' && <span className="rt-dim">file</span>}
              </button>
              <button className="text-btn rt-forget" onMouseDown={noFocus} onClick={() => removeTake(t.id)} aria-label={`Forget ${t.label}`}>
                forget
              </button>
            </div>
          ))}
        </div>
      </section>
    </div>
  );
}

/**
 * The take's waveform (the copy you hear), with the playhead; click to move it. While recording,
 * the take so far, growing from the left. Dropping a file over it says so.
 */
function Wave({
  take,
  retuned,
  live,
  pos,
  duration,
  onSeek,
  dragging,
}: {
  take: Take | null;
  retuned: Float32Array | null;
  live: Recording | null;
  pos: number;
  duration: number;
  onSeek: (t: number) => void;
  dragging: boolean;
}) {
  const box = useRef<HTMLDivElement>(null);
  const canvas = useRef<HTMLCanvasElement>(null);
  const [size, setSize] = useState({ w: 0, h: 0 });
  const [theme, setTheme] = useState(document.documentElement.dataset.theme);
  useLayoutEffect(() => {
    const el = box.current!;
    const ro = new ResizeObserver(() => setSize({ w: el.clientWidth, h: el.clientHeight }));
    ro.observe(el);
    const mo = new MutationObserver(() => setTheme(document.documentElement.dataset.theme));
    mo.observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme'] });
    return () => (ro.disconnect(), mo.disconnect());
  }, []);
  const BAR = 3;
  const columns = Math.floor(size.w / BAR);
  const samples = retuned ?? take?.samples ?? null;
  const env = useMemo(() => (samples && columns > 0 ? envelope(samples, columns) : null), [samples, columns]);

  const draw = useCallback(
    (bars: ArrayLike<number> | null, progress: number, liveMode: boolean) => {
      const c = canvas.current;
      if (!c || !size.w || !size.h) return;
      const dpr = devicePixelRatio || 1;
      if (c.width !== Math.round(size.w * dpr) || c.height !== Math.round(size.h * dpr)) {
        c.width = Math.round(size.w * dpr);
        c.height = Math.round(size.h * dpr);
      }
      const g = c.getContext('2d')!;
      g.setTransform(dpr, 0, 0, dpr, 0, 0);
      g.clearRect(0, 0, size.w, size.h);
      const css = getComputedStyle(document.documentElement);
      const dim = css.getPropertyValue('--sub-mark').trim();
      const lit = css.getPropertyValue('--text').trim();
      const accent = css.getPropertyValue('--accent').trim();
      const mid = size.h / 2;
      g.fillStyle = css.getPropertyValue('--line').trim();
      g.fillRect(0, mid - 0.5, size.w, 1);
      if (!bars) return;
      // A take's loudest moments reach the edges: the outline is scaled to the take, not to full scale.
      let max = 0.05;
      for (let i = 0; i < bars.length; i++) if (bars[i] > max) max = bars[i];
      const head = progress * size.w;
      for (let i = 0; i < bars.length; i++) {
        const x = i * BAR;
        const h = Math.max(1, (Math.sqrt(bars[i] / max) * (size.h - 8)) / 2);
        g.fillStyle = liveMode ? (bars[i] >= CLIP ? accent : lit) : x < head ? lit : dim;
        g.fillRect(x, mid - h, BAR - 1, h * 2);
      }
      if (!liveMode && progress > 0) {
        g.fillStyle = accent;
        g.fillRect(Math.min(size.w - 1.5, head), 0, 1.5, size.h);
      }
    },
    [size],
  );

  // A finished take: drawn when anything about it changes.
  useEffect(() => {
    if (live) return;
    draw(env, duration ? pos / duration : 0, false);
  }, [env, pos, duration, live, draw, theme]);

  // Recording: the take so far, the window 20 s wide until it's longer than that.
  useEffect(() => {
    if (!live) return;
    let raf = 0;
    const peaks: number[] = [];
    let seen = 0;
    const tick = () => {
      for (; seen < live.blocks.length; seen++) {
        const b = live.blocks[seen];
        let m = 0;
        for (let i = 0; i < b.length; i++) m = Math.max(m, Math.abs(b[i]));
        peaks.push(m);
      }
      const block = live.blocks[0]?.length || 2048;
      const span = Math.max(peaks.length, Math.ceil((20 * live.sampleRate) / block));
      const bars = new Float32Array(Math.min(columns, Math.ceil((peaks.length / span) * columns)));
      for (let col = 0; col < bars.length; col++) {
        const a = Math.floor((col / columns) * span);
        const b = Math.max(a + 1, Math.floor(((col + 1) / columns) * span));
        let m = 0;
        for (let i = a; i < b && i < peaks.length; i++) m = Math.max(m, peaks[i]);
        bars[col] = m;
      }
      draw(bars, 0, true);
      raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [live, columns, draw]);

  const empty = !take && !live;
  return (
    <div
      ref={box}
      className={`rt-wave ${dragging ? 'drop' : ''} ${take && !live ? 'seekable' : ''}`}
      onPointerDown={(e) => {
        if (!take || live || !duration) return;
        const r = e.currentTarget.getBoundingClientRect();
        onSeek(((e.clientX - r.left) / r.width) * duration);
      }}
    >
      <canvas ref={canvas} aria-hidden="true" />
      {(dragging || empty) && <span className="rt-wave-note">{dragging ? 'drop to use this recording' : 'record a take, or drop an audio file anywhere here'}</span>}
    </div>
  );
}

