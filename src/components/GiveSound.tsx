/**
 * On the page of a song no recording was found for, or that still waits its turn: the visitor gives it, in one step. They play
 * the song to this page's microphone, or choose a file they have; it is sent, and the song is made from it. The sound isn't
 * kept online (server/cloud/publish.ts soundOf): this browser has the visitor's copy to play along with (src/lib/ownSound.ts).
 */
import { useEffect, useRef, useState } from 'react';
import { audio } from '../lib/audio';
import { keepSound, soundGiven } from '../lib/ownSound';
import { micProblem, record, type Recording } from '../lib/retuneRecorder';
import { encodeWav } from '../lib/retuneWav';
import { judgeTake, MOST_SEC, plainRate } from '../lib/roomTake';
import { useMe } from '../lib/session';
import { rememberJob, requestSong, uploadAudio, type JobView } from '../lib/songs';

/** Under this at its loudest for a while, the song is hardly heard. */
const FAINT = 0.02;
const clock = (s: number) => `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, '0')}`;

type Doing = { what: 'nothing' } | { what: 'opening' } | { what: 'hearing'; secs: number; faint: boolean } | { what: 'sending'; part: number };

/** `able`: it can be given now; `busy` is told when they begin, and when there is nothing of theirs left here. */
export default function GiveSound({ job, able, busy, asked }: { job: JobView; able: boolean; busy: (is: boolean) => void; asked: (j: JobView) => void }) {
  const { uploads } = useMe();
  const [doing, setDoing] = useState<Doing>({ what: 'nothing' });
  const [error, setError] = useState<string | null>(null);
  const [last, setLast] = useState<{ file: File; take: boolean } | null>(null);
  const rec = useRef<Recording | null>(null);
  const live = useRef(true);
  const input = useRef<HTMLInputElement>(null);
  const failed = job.state === 'failed';

  useEffect(() => {
    live.current = true;
    return () => {
      live.current = false;
      rec.current?.cancel();
      rec.current = null;
    };
  }, []);
  // What was given and came to nothing can be sent again: nobody plays a song through twice for that.
  useEffect(() => {
    if (failed) void soundGiven(job.songId).then((s) => live.current && setLast(s));
  }, [failed, job.songId]);

  const send = async (file: File, take: boolean) => {
    setError(null);
    busy(true);
    setDoing({ what: 'sending', part: 0 });
    try {
      // Before it goes: a request that fails has it still.
      await keepSound(job.songId, file, file.name, take);
      const { upload } = await uploadAudio(file, (part) => live.current && setDoing({ what: 'sending', part }));
      const r = await requestSong({ artist: job.artist, title: job.title, audioUpload: upload, ...(take ? { take: true as const } : {}) });
      if (r.job) rememberJob(r.job);
      if (!live.current) return;
      busy(false);
      if (r.job) return asked(r.job);
      // (It was made meanwhile.)
      location.reload();
    } catch (e) {
      if (!live.current) return;
      const { status, message } = e as Error & { status?: number };
      setError(status === 409 ? 'the song is being looked for right now · yours is kept here, to send if nothing is found' : message);
      setLast({ file, take });
    }
    if (live.current) setDoing({ what: 'nothing' });
  };

  const stop = async () => {
    const r = rec.current;
    rec.current = null;
    if (!r) return;
    setDoing({ what: 'opening' });
    const all = await r.stop();
    if (!live.current) return;
    const { samples, rate } = plainRate(all, r.sampleRate);
    const t = judgeTake(samples, rate);
    if (!t.ok) return setError(t.why), setDoing({ what: 'nothing' });
    await send(new File([encodeWav(t.samples, rate, 's16')], 'played in a room.wav', { type: 'audio/wav' }), true);
  };
  const hear = async () => {
    setError(null);
    busy(true);
    setDoing({ what: 'opening' });
    try {
      const r = await record(audio());
      if (!live.current) return r.cancel();
      rec.current = r;
      setDoing({ what: 'hearing', secs: 0, faint: false });
    } catch (e) {
      if (live.current) setError(micProblem(e)), setDoing({ what: 'nothing' });
    }
  };
  const hearing = doing.what === 'hearing';
  useEffect(() => {
    if (!hearing) return;
    let quiet = 0;
    const t = setInterval(() => {
      const r = rec.current;
      if (!r) return;
      const secs = r.frames / r.sampleRate;
      if (secs >= MOST_SEC) return void stop();
      quiet = r.takePeak().peak < FAINT ? quiet + 1 : 0;
      setDoing({ what: 'hearing', secs, faint: quiet > 5 });
    }, 500);
    return () => clearInterval(t);
  }, [hearing]); // eslint-disable-line react-hooks/exhaustive-deps

  // (A server that takes no files can't be given any.)
  if (!uploads) return null;
  const free = doing.what === 'nothing';
  return (
    <section className="give-sound" aria-label="Give the song yourself">
      <p className="req-note">{failed ? 'Have the song yourself? Its chords can be heard in that.' : 'Have the song yourself? Then it needn’t be looked for.'}</p>
      <p className="give-ways">
        {doing.what === 'sending' ? (
          <span className="dim-note" role="status">
            sending it · {Math.round(doing.part * 100)}% · stay here until it is sent
          </span>
        ) : (
          <>
            {/* (One button in one place: it keeps the focus while what it does changes.) */}
            <button type="button" className="text-btn link accent" onClick={hearing ? stop : hear} disabled={doing.what === 'opening' || (!able && !hearing)}>
              {hearing ? 'the song is over' : 'play it to the microphone'}
            </button>
            {hearing && (
              <>
                <span className="dim-note give-clock">{clock(doing.secs)}</span>
                <button type="button" className="text-btn" onClick={() => (rec.current?.cancel(), (rec.current = null), setDoing({ what: 'nothing' }), busy(false))}>
                  cancel
                </button>
              </>
            )}
            {free && able && (
              <button type="button" className="text-btn link" onClick={() => input.current?.click()}>
                choose a file
              </button>
            )}
            {free && able && last && (
              <button type="button" className="text-btn link" onClick={() => void send(last.file, last.take)}>
                send the last one again
              </button>
            )}
          </>
        )}
      </p>
      {/* (Not read out while it listens: that would be heard too.) */}
      <p className="req-note dim-note" aria-live={hearing ? 'off' : 'polite'}>
        {error ? (
          <span className="req-bad">{error}</span>
        ) : hearing ? (
          doing.faint ? 'hardly anything is heard · put this closer to the speaker' : 'listening · let it play to its end'
        ) : (
          'Play it on something else close by, from start to end, in a quiet room: noise makes wrong chords. Use a recording you have the right to use. The sound is deleted once its chords are made; this browser keeps your copy, to play along.'
        )}
      </p>
      <input
        ref={input}
        type="file"
        accept="audio/*,video/mp4,.m4a,.mp3,.wav,.flac,.ogg,.aiff"
        hidden
        onChange={(e) => {
          const f = e.target.files?.[0];
          e.target.value = '';
          // (What it is called here is nobody's business: only what sort of file it is goes along.)
          if (f) void send(new File([f], `song${/\.[a-z0-9]{2,5}$/i.exec(f.name)?.[0] ?? ''}`, { type: f.type }), false);
        }}
      />
    </section>
  );
}
