/**
 * The visitor's own file of a song whose chords need no recording here (src/lib/oldHits.ts), to play along with. It is kept in this browser and sent
 * nowhere. Where the song starts in it is listened for (src/lib/findStart.ts): another release may start sooner or later. They can move that.
 */
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { Ear } from '../lib/ear';
import { findStart } from '../lib/findStart';
import { RATE } from '../lib/fits';
import { samplesOf } from '../lib/ownFit';
import { dropFile, fileHere, keepFile } from '../lib/ownSound';
import { isAudio } from '../lib/pasted';
import { forget, load, save } from '../lib/storage';
import { Row, Stepper } from './Controls';

/** What was heard of a file, or chosen: kept beside it. */
interface Start {
  of: string;
  by: number;
  seconds: number;
}
export interface PlayedFile {
  /** The file as it plays, and by how much the chords' times are moved for it. */
  now: (Start & { src: string }) | null;
  listening: boolean;
  /** Why the last one isn't played, and whether it may be all the same. */
  problem: { said: string; anyway: (() => void) | null } | null;
  give: (f: File) => void;
  move: (by: number) => void;
  takeOut: () => void;
}

const keyOf = (id: string) => `start:${id}`;
const tenth = (x: number) => Math.round(x * 10) / 10;

export function usePlayedFile(id: string, ear: Ear | null): PlayedFile {
  const [now, setNow] = useState<PlayedFile['now']>(null);
  const [listening, setListening] = useState(false);
  const [problem, setProblem] = useState<PlayedFile['problem']>(null);
  const live = useRef(0);
  const chords = useRef(ear);
  chords.current = ear;
  // The one given on an earlier visit.
  useEffect(() => {
    const was = load<Start | null>(keyOf(id), null);
    const turn = ++live.current;
    setNow(null);
    setProblem(null);
    setListening(false);
    if (was) void fileHere(id).then((f) => turn === live.current && f && f.of === was.of && setNow({ ...was, src: f.src }));
    return () => void live.current++;
  }, [id]);
  const keep = useCallback(
    async (file: File, by: number, seconds: number, turn: number) => {
      await dropFile(id);
      await keepFile(id, file);
      const f = await fileHere(id);
      if (turn !== live.current || !f) return;
      const start = { of: f.of, by, seconds };
      save(keyOf(id), start);
      setProblem(null);
      setNow({ ...start, src: f.src });
    },
    [id],
  );
  const give = useCallback(
    (file: File) => {
      const turn = ++live.current;
      setProblem(null);
      if (!isAudio(file)) return setProblem({ said: 'that isn’t an audio file', anyway: null });
      setListening(true);
      void (async () => {
        try {
          const x = await samplesOf(await file.arrayBuffer());
          const at = await findStart(x, chords.current?.chords ?? []);
          if (turn !== live.current) return;
          const seconds = x.length / RATE;
          if (at.goes) await keep(file, tenth(at.by), seconds, turn);
          else setProblem({ said: 'its chords aren’t the ones here', anyway: () => void keep(file, 0, seconds, turn) });
        } catch {
          if (turn === live.current) setProblem({ said: 'this browser can’t play that file', anyway: null });
        }
        if (turn === live.current) setListening(false);
      })();
    },
    [keep],
  );
  const move = useCallback(
    (by: number) =>
      setNow((was) => {
        if (!was) return was;
        const start = { of: was.of, by: tenth(by), seconds: was.seconds };
        save(keyOf(id), start);
        return { ...start, src: was.src };
      }),
    [id],
  );
  const takeOut = useCallback(() => {
    live.current++;
    setNow(null);
    forget(keyOf(id));
    void dropFile(id);
  }, [id]);
  return useMemo(() => ({ now, listening, problem, give, move, takeOut }), [now, listening, problem, give, move, takeOut]);
}

/** Its rows in the setup's sound group. */
export function FileRows({ file }: { file: PlayedFile }) {
  const input = useRef<HTMLInputElement>(null);
  const { now, listening, problem } = file;
  const by = now?.by ?? 0;
  return (
    <>
      <Row label="your file" hint="Play along with the record: choose the song as a sound file you have, or drop it on this page. It stays in this browser and is sent nowhere. The page listens for where the chords start in it.">
        {listening ? (
          <span className="srow-note pulse" role="status">
            listening…
          </span>
        ) : now ? (
          <button type="button" className="text-btn file-btn" onClick={file.takeOut}>
            take it out
          </button>
        ) : (
          <button type="button" className="text-btn file-btn" onClick={() => input.current?.click()}>
            choose
          </button>
        )}
        <input
          ref={input}
          type="file"
          accept="audio/*,.m4a,.mp3,.wav,.flac,.ogg,.aiff"
          hidden
          aria-label="Your sound file of this song"
          onChange={(e) => {
            const f = e.target.files?.[0];
            e.target.value = '';
            if (f) file.give(f);
          }}
        />
      </Row>
      {problem && !listening && (
        <p className="dim-note file-problem" role="alert">
          {problem.said}
          {problem.anyway && (
            <>
              {' · '}
              <button type="button" className="text-btn file-btn" onClick={problem.anyway}>
                play it anyway
              </button>
            </>
          )}
        </p>
      )}
      {now && (
        <Row label="starts" hint="By how much your file starts later (+) or sooner (−) than the record the chords were written down from. The page listened for it; if the chords come late, go down, if they come early, go up.">
          <Stepper label="starts" value={by === 0 ? 'the same' : `${by > 0 ? '+' : '−'}${Math.abs(by).toFixed(1)} s`} width={8} onDown={() => file.move(by - 0.1)} onUp={() => file.move(by + 0.1)} />
        </Row>
      )}
    </>
  );
}
