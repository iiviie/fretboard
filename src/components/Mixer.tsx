/**
 * The stem mixer, as rows of the setup rail (both song pages share it): split the recording
 * once, then switch its parts on and off. Levels and solo are there but stay out of the way:
 * a slim slider shows when you point at a row, and the part's name solos it.
 */
import { useEffect, useRef } from 'react';
import { mixKey, nudgeLevel, selectName, type PresetName, type Stem } from '../lib/stems';
import { Hint, Row, Switch } from './Controls';
import { typing } from './layout';
import type { Stems } from './recording';

const ABOUT: Record<Stem, string> = {
  vocals: 'The singing.',
  drums: 'The drum kit.',
  bass: 'The bass.',
  guitar: 'Every guitar, acoustic and electric.',
  other: 'Keys, strings and everything else: whatever isn’t voice, drums, bass or guitar.',
};

/** For the play button's hint, while the mixer is there. */
export const MIX_KEYS = ' 1–5 switch vocals, drums, bass, guitar, other; 0 plays them all.';

/** The sound group's mixer rows: a split button until the stems exist, then the mix and a row per part. */
export function Mixer({ stems }: { stems: Stems }) {
  if (stems.state !== 'ready') return <SplitRow stems={stems} />;
  const name = stems.mixName;
  const preset = (stems.presets as readonly string[]).includes(name);
  return (
    <>
      <Row
        label="mix"
        hint={
          <>
            Which parts of the recording play. Pick a ready-made mix, or switch parts below.
            {!preset && name !== selectName(name) && <> Now: {name}.</>} Keys 1–5 switch a part, 0 plays them all.
          </>
        }
      >
        <select className="select" aria-label="Mix" value={preset ? name : ''} onChange={(e) => stems.preset(e.target.value as PresetName)}>
          {!preset && (
            <option value="" hidden>
              {selectName(name)}
            </option>
          )}
          {stems.presets.map((p) => (
            <option key={p} value={p}>
              {p}
            </option>
          ))}
        </select>
      </Row>
      {stems.stems.map((s, i) => (
        <StemRow key={s} stems={stems} stem={s} n={i + 1} />
      ))}
    </>
  );
}

function SplitRow({ stems }: { stems: Stems }) {
  const running = stems.state === 'running';
  const pct = Math.round(stems.progress * 100);
  return (
    <Row
      label="parts"
      hint={
        stems.state === 'error' ? (
          <>
            Splitting didn’t work: {stems.error ?? 'unknown error'}. Retry starts it again.
          </>
        ) : (
          <>Splits the recording into vocals, drums, bass, guitar and the rest, so you can switch any of them off. About half a minute, once per song; it keeps playing meanwhile.</>
        )
      }
    >
      <div className="seg split">
        <button onClick={stems.split} disabled={running} aria-label={running ? `Splitting, ${pct}%` : undefined}>
          {running ? `splitting ${pct}%` : stems.state === 'error' ? 'retry' : 'split'}
        </button>
        {running && (
          <i className="track" aria-hidden="true">
            <b style={{ transform: `scaleX(${stems.progress})` }} />
          </i>
        )}
      </div>
    </Row>
  );
}

function StemRow({ stems, stem, n }: { stems: Stems; stem: Stem; n: number }) {
  const on = stems.mix.on[stem];
  const solo = stems.isSolo(stem);
  return (
    <Hint
      title={stem}
      text={
        <>
          <p>{ABOUT[stem]}</p>
          <p>
            Switch it off to play it yourself (key {n}). Click the name to hear only this; again for everything. Pointing at the row shows its level.
          </p>
        </>
      }
      block
    >
      <div className="srow">
        <button className="srow-label stem-name" data-act={solo ? 'all' : 'only'} onClick={() => stems.solo(stem)} aria-label={solo ? 'Play every part again' : `Play only the ${stem}`}>
          {stem}
        </button>
        <div className="srow-control">
          <Level label={`${stem} level`} value={stems.mix.levels[stem]} on={on} onChange={(v) => stems.setLevel(stem, v)} />
          <Switch label={stem} on={on} onChange={() => stems.toggle(stem)} />
        </div>
      </div>
    </Hint>
  );
}

/**
 * A slim level slider in the progress bar's style. Hidden until the row is pointed at or
 * focused, and left showing while the part is turned down, so a quiet part is never a surprise.
 */
function Level({ label, value, on, onChange }: { label: string; value: number; on: boolean; onChange: (v: number) => void }) {
  const box = useRef<HTMLSpanElement>(null);
  const at = (x: number) => {
    const r = box.current!.getBoundingClientRect();
    return Math.round(Math.min(1, Math.max(0, (x - r.left) / r.width)) * 100) / 100;
  };
  const pct = Math.round(value * 100);
  return (
    <span
      ref={box}
      className={`level ${on ? '' : 'off'} ${on && value < 1 ? 'down' : ''}`}
      role="slider"
      tabIndex={0}
      aria-label={label}
      aria-valuemin={0}
      aria-valuemax={100}
      aria-valuenow={pct}
      aria-valuetext={on ? `${pct}%` : 'off'}
      onPointerDown={(e) => {
        e.currentTarget.setPointerCapture(e.pointerId);
        onChange(at(e.clientX));
      }}
      onPointerMove={(e) => e.currentTarget.hasPointerCapture(e.pointerId) && onChange(at(e.clientX))}
      onKeyDown={(e) => {
        const v = nudgeLevel(value, e.key);
        if (v === null) return;
        // Arrows here move the slider, not the song.
        e.preventDefault();
        e.stopPropagation();
        onChange(v);
      }}
    >
      <i className="track">
        <b style={{ transform: `scaleX(${value})` }} />
      </i>
    </span>
  );
}

/**
 * "save mix ↓": the mix as a file (m4a; shift- or alt-click for wav). It sits on the sound
 * group's title line: beside the setup's links it would wrap them onto a second line.
 */
export function MixLink({ stems }: { stems: Stems }) {
  const m4a = stems.downloadUrl('m4a');
  if (!m4a || !stems.active) return null;
  return (
    <Hint text={<>The mix you hear now, as a file — a backing track to record over. m4a; shift-click for wav.</>} side="right">
      <a
        className="link"
        href={m4a}
        download
        onClick={(e) => {
          if (!e.shiftKey && !e.altKey) return;
          e.preventDefault();
          const a = document.createElement('a');
          a.href = stems.downloadUrl('wav')!;
          a.download = '';
          a.click();
        }}
      >
        save mix ↓
      </a>
    </Hint>
  );
}

/** In the player, beside the speed: what's missing from the recording, so nobody wonders. Click for the full mix. */
export function MixTag({ stems }: { stems: Stems }) {
  if (!stems.active || stems.mixName === 'full') return null;
  return (
    <Hint title="mix" text={<>Not the whole recording: the mixer (setup, under sound) has parts off or down. Click to hear everything again. Key: 0.</>} side="top">
      <button className="ghost mix-tag" onClick={() => stems.preset('full')} aria-label={`Mix: ${stems.mixName}. Click for the full recording`}>
        {stems.mixName}
      </button>
    </Hint>
  );
}

/** 1–5 switch a part, 0 plays them all, while the mixer is showing. */
export function useMixerKeys(stems: Stems, on: boolean) {
  const ref = useRef(stems);
  ref.current = stems;
  useEffect(() => {
    if (!on) return;
    const key = (e: KeyboardEvent) => {
      if (e.repeat || e.metaKey || e.ctrlKey || e.altKey || typing(e.target)) return;
      const k = mixKey(e.key ?? '');
      if (!k) return;
      e.preventDefault();
      if (k === 'full') ref.current.preset('full');
      else ref.current.toggle(k);
    };
    addEventListener('keydown', key);
    return () => removeEventListener('keydown', key);
  }, [on]);
}
