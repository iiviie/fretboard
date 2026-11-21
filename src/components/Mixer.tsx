/**
 * The stem mixer, as rows of the setup rail (both song pages share it): split the recording
 * once, then pick a mix. Each part's own row (switch, level, solo) folds away under the mix row,
 * so the rail stays short: levels and solo are there but out of the way, a slim slider shows
 * when you point at a part's row, and the part's name solos it.
 */
import { useEffect, useRef, useState, useSyncExternalStore } from 'react';
import { isPresetName, mixKey, nudgeLevel, selectName, type Stem } from '../lib/stems';
import { load, save } from '../lib/storage';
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

/* The parts list under the mix row: folded by default, open or shut for every song alike. */
let partsOpen = load<boolean>('mixParts', false);
const partsSubs = new Set<() => void>();
function setPartsOpen(open: boolean) {
  if (open === partsOpen) return;
  partsOpen = open;
  save('mixParts', open);
  partsSubs.forEach((f) => f());
}
function usePartsOpen() {
  return useSyncExternalStore(
    (f) => {
      partsSubs.add(f);
      return () => partsSubs.delete(f);
    },
    () => partsOpen,
  );
}

/** The select's last option: not a mix, it opens the parts list. */
const CHOOSE = 'choose parts…';

/**
 * The sound group's mixer rows: a split button until the stems exist, then the mix (with the
 * parts folded under it). `waiting`: the recording is still being lined up, the rows hold.
 */
export function Mixer({ stems, waiting = false }: { stems: Stems; waiting?: boolean }) {
  const open = usePartsOpen();
  if (!stems.known) return <MixPending />;
  if (stems.state !== 'ready') return <SplitRow stems={stems} />;
  if (stems.failed && !waiting) return <FailedRow />;
  const name = stems.mixName;
  const preset = (stems.presets as readonly string[]).includes(name);
  return (
    <>
      <Row
        label="mix"
        labelNode={<PartsToggle open={open} />}
        hint={
          <>
            Which parts of the recording play. Pick a ready-made mix, or choose the parts yourself.
            {!preset && name !== selectName(name) && <> Now: {name}.</>} Keys 1–5 switch a part, 0 plays them all.
          </>
        }
      >
        <select
          className="select"
          aria-label="Mix"
          value={preset ? name : ''}
          onChange={(e) => {
            const v = e.target.value;
            if (v === CHOOSE) setPartsOpen(true);
            // The placeholder ('') and anything else that isn't a mix change nothing.
            else if (isPresetName(v)) stems.preset(v);
          }}
        >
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
          <option value={CHOOSE}>{CHOOSE}</option>
        </select>
      </Row>
      {open && stems.stems.map((s, i) => <StemRow key={s} stems={stems} stem={s} n={i + 1} />)}
    </>
  );
}

/**
 * The mix row's place, held from the first paint while the recording (or whether it is split)
 * is still being looked up, so the rows and links under it never move when it arrives.
 */
export function MixPending() {
  // Wrapped like a real row (whose hint wraps it), so the group's divider adds the same 1px.
  return (
    <div aria-busy="true">
      <div className="srow pending">
        <span className="srow-label">mix</span>
        <div className="srow-control">
          <span className="ctl-pending" aria-hidden="true" />
        </div>
      </div>
    </div>
  );
}

/** "mix ›": shows the parts under the mix row, or folds them away. */
function PartsToggle({ open }: { open: boolean }) {
  return (
    <Hint text="Show each part: switch it off, turn it down, or hear it alone." side="right">
      <button className="srow-label parts-toggle" aria-expanded={open} aria-label={open ? 'Mix: hide the parts' : 'Mix: show the parts'} onClick={() => setPartsOpen(!open)}>
        mix
        <svg viewBox="0 0 10 10" width="9" height="9" aria-hidden="true">
          <path d="M3.5 2 6.5 5 3.5 8" fill="none" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" strokeLinejoin="round" />
        </svg>
      </button>
    </Hint>
  );
}

/** The parts exist but this browser can't play them: say so, quietly, instead of showing dead controls. */
function FailedRow() {
  return (
    <Row
      label="parts"
      hint={
        <>
          The recording is split into parts, but this browser couldn’t play the file that carries them, so the whole recording plays as it is. Switching parts
          needs a browser that plays Opus audio with many channels (a recent Chrome, Edge or Firefox).
        </>
      }
    >
      <span className="srow-note">can’t play here</span>
    </Row>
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
            Switch it off to play it yourself (key {n}). Click the name to hear only this; again for everything. Pointing at the row shows its level: drag it.
          </p>
        </>
      }
      block
    >
      <div className="srow stem-row">
        <button className="srow-label stem-name" data-act={solo ? 'all' : 'only'} onClick={() => stems.solo(stem)} aria-label={solo ? 'Play every part again' : `Play only the ${stem}`}>
          {stem}
        </button>
        <div className="srow-control">
          <Level
            label={`${stem} level`}
            value={stems.mix.levels[stem]}
            on={on}
            onPreview={(v) => stems.preview(stem, v)}
            onChange={(v) => stems.setLevel(stem, v)}
          />
          <Switch label={stem} on={on} onChange={() => stems.toggle(stem)} />
        </div>
      </div>
    </Hint>
  );
}

/**
 * A slim level slider in the progress bar's style. Hidden until the row is pointed at (then a
 * small thumb shows where to drag) or focused, and left showing while the part is turned down,
 * so a quiet part is never a surprise.
 *
 * Dragging moves only this slider and the sound (`onPreview`); the mix is saved once, on
 * release (`onChange`). A pointer never leaves it focused, so ← → go back to moving through the
 * song; the arrows move the level only after it was reached with Tab.
 */
function Level({ label, value, on, onPreview, onChange }: { label: string; value: number; on: boolean; onPreview: (v: number) => void; onChange: (v: number) => void }) {
  const box = useRef<HTMLSpanElement>(null);
  const [drag, setDrag] = useState<number | null>(null);
  const at = (x: number) => {
    const r = box.current!.getBoundingClientRect();
    return Math.round(Math.min(1, Math.max(0, (x - r.left) / r.width)) * 100) / 100;
  };
  const shown = drag ?? value;
  const pct = Math.round(shown * 100);
  const end = (e: React.PointerEvent<HTMLSpanElement>) => {
    if (drag === null) return;
    if (e.currentTarget.hasPointerCapture(e.pointerId)) e.currentTarget.releasePointerCapture(e.pointerId);
    const v = e.type === 'pointercancel' ? drag : at(e.clientX);
    setDrag(null);
    onChange(v);
  };
  return (
    <span
      ref={box}
      className={`level ${on ? '' : 'off'} ${on && shown < 1 ? 'down' : ''} ${drag !== null ? 'dragging' : ''}`}
      role="slider"
      tabIndex={0}
      aria-label={label}
      aria-valuemin={0}
      aria-valuemax={100}
      aria-valuenow={pct}
      aria-valuetext={on || drag !== null ? `${pct}%` : 'off'}
      // No focus from a click: keyboard focus only (see above).
      onMouseDown={(e) => e.preventDefault()}
      onPointerDown={(e) => {
        if (e.button !== 0) return;
        if (document.activeElement === e.currentTarget) e.currentTarget.blur();
        e.currentTarget.setPointerCapture(e.pointerId);
        const v = at(e.clientX);
        setDrag(v);
        onPreview(v);
      }}
      onPointerMove={(e) => {
        if (drag === null || !e.currentTarget.hasPointerCapture(e.pointerId)) return;
        const v = at(e.clientX);
        if (v === drag) return;
        setDrag(v);
        onPreview(v);
      }}
      onPointerUp={end}
      onPointerCancel={end}
      onKeyDown={(e) => {
        if (!e.currentTarget.matches(':focus-visible')) return;
        const v = nudgeLevel(value, e.key);
        if (v === null) return;
        // Arrows here move the slider, not the song.
        e.preventDefault();
        e.stopPropagation();
        onChange(v);
      }}
    >
      <i className="track">
        <b style={{ transform: `scaleX(${shown})` }} />
        <i className="thumb" style={{ left: `${shown * 100}%` }} />
      </i>
    </span>
  );
}

/**
 * "save mix ↓": the mix as a file (m4a; shift- or alt-click for wav). It sits on the sound
 * group's title line: beside the setup's links it would wrap them onto a second line.
 * Not there for a silent mix (nothing to save) or when the parts can't play here.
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

/**
 * 1–5 switch a part, 0 plays them all, while the mixer is playing the parts. A part key also
 * opens the parts list, so the change can be seen.
 */
export function useMixerKeys(stems: Stems, on: boolean) {
  const ref = useRef(stems);
  ref.current = stems;
  const live = on && stems.active;
  useEffect(() => {
    if (!live) return;
    const key = (e: KeyboardEvent) => {
      if (e.repeat || e.metaKey || e.ctrlKey || e.altKey || typing(e.target)) return;
      const k = mixKey(e.key ?? '');
      if (!k) return;
      e.preventDefault();
      if (k === 'full') ref.current.preset('full');
      else {
        ref.current.toggle(k);
        setPartsOpen(true);
      }
    };
    addEventListener('keydown', key);
    return () => removeEventListener('keydown', key);
  }, [live]);
}
