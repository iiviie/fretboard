/**
 * The stem mixer, as rows of the setup rail (both song pages share it): split the recording
 * once, then a mix to step through (full, no guitar…) and the five parts, each with the same
 * switch as every other on/off row. A part's level shows as a slim slider when you point at its
 * row, and the part's name solos it.
 */
import { useEffect, useRef, useState } from 'react';
import { dragLevel, isPresetName, levelDrag, mixKey, nudgeLevel, shortMixName, type PresetName, type Stem } from '../lib/stems';
import { forget } from '../lib/storage';
import { Hint, Row, Stepper, Switch } from './Controls';
import { typing } from './layout';
import type { Stems } from './recording';

// The parts used to fold away under the mix row; they are always shown now.
forget('mixParts');

const ABOUT: Record<Stem, string> = {
  vocals: 'The singing.',
  drums: 'The drum kit.',
  bass: 'The bass.',
  guitar: 'Every guitar, acoustic and electric.',
  other: 'Keys, strings and everything else: whatever isn’t voice, drums, bass or guitar.',
};

/** For the play button's hint, while the mixer is there. */
export const MIX_KEYS = ' 1–5 switch vocals, drums, bass, guitar, other; 0 plays them all.';

/**
 * The sound group's mixer rows: a split button until the stems exist, then the mix and the five
 * parts. `waiting`: the recording is still being lined up, the rows hold.
 */
export function Mixer({ stems, waiting = false }: { stems: Stems; waiting?: boolean }) {
  if (!stems.known) return <MixPending />;
  // A recording that isn't kept online can't be split there.
  if (stems.never) return null;
  if (stems.state !== 'ready') return <SplitRow stems={stems} />;
  if (stems.failed && !waiting) return <FailedRow stems={stems} />;
  const name = stems.mixName;
  const presets = stems.presets;
  const at = isPresetName(name) ? presets.indexOf(name) : -1;
  const step = (d: 1 | -1) => {
    // From a mix of your own, › starts at the first preset and ‹ at the last.
    const i = at < 0 ? (d > 0 ? 0 : presets.length - 1) : (at + d + presets.length) % presets.length;
    stems.preset(presets[i] as PresetName);
  };
  return (
    <>
      <Row
        label="mix"
        hint={
          <>
            Which parts of the recording play. ‹ › step through ready-made mixes (full, no guitar, no vocals, drums only, backing); click the name for the full
            recording again. Or switch the parts below yourself: keys 1–5, 0 for all.
            {at < 0 && <> Now: {name}{shortMixName(stems.mix) !== name && <> (“{shortMixName(stems.mix)}” here and beside the speed)</>}.</>}
          </>
        }
      >
        <Stepper
          label="mix"
          value={shortMixName(stems.mix)}
          width={10}
          onDown={() => step(-1)}
          onUp={() => step(1)}
          onValue={() => stems.preset('full')}
          valueLabel={`Mix: ${name}. Click for the full recording`}
        />
      </Row>
      {stems.stems.map((s, i) => (
        <StemRow key={s} stems={stems} stem={s} n={i + 1} />
      ))}
    </>
  );
}

/**
 * The mix row's place, held from the first paint while the recording (or whether it is split)
 * is still being looked up, so the rows above never move when it arrives (the setup's links sit
 * at the rail's foot, so rows arriving under it move nothing either).
 */
export function MixPending() {
  return (
    <div aria-busy="true">
      <div className="srow pending">
        <span className="srow-label">mix</span>
        <div className="srow-control">
          <span className="srow-note" aria-hidden="true">
            …
          </span>
        </div>
      </div>
    </div>
  );
}

/** The parts exist but can't be changed here: say so, quietly, instead of showing dead controls. */
function FailedRow({ stems }: { stems: Stems }) {
  if (stems.failed === 'file')
    return (
      <Row label="parts" hint="The file with the separate parts couldn’t be loaded, so the whole recording plays. Try again asks for it once more.">
        <button className="text-btn" onClick={stems.retry} aria-label="Parts couldn’t be loaded: try again">
          try again
        </button>
      </Row>
    );
  return (
    <Row
      label="parts"
      hint={
        <>
          The recording is split into parts, but this browser can’t play the file that carries them (Safari, and every browser on an iPhone or iPad), so the
          whole recording plays. Chrome, Edge and Firefox on a computer or an Android phone can switch the parts off.
        </>
      }
    >
      <span className="srow-note">not on this browser</span>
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
      <span className="split">
        <button className="text-btn" onClick={stems.split} disabled={running} aria-label={running ? `Splitting, ${pct}%` : undefined}>
          {running ? `splitting ${pct}%` : stems.state === 'error' ? 'retry' : 'split'}
        </button>
        {running && (
          <i className="track" aria-hidden="true">
            <b style={{ transform: `scaleX(${stems.progress})` }} />
          </i>
        )}
      </span>
    </Row>
  );
}

function StemRow({ stems, stem, n }: { stems: Stems; stem: Stem; n: number }) {
  const on = stems.mix.on[stem];
  const solo = stems.isSolo(stem);
  // The synth guitar plays this part: the recording's is silent, and its switch would change nothing.
  if (stems.standIn === stem)
    return (
      <Row label={stem} hint={<>The synth plays this part, so the recording’s own is silent. Switch “synth guitar” off to hear it again.</>}>
        <span className="srow-note">synth</span>
      </Row>
    );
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
 *
 * A finger on it may only be scrolling the setup: the level moves once the finger has clearly gone
 * sideways, and from where it was (it never jumps to the finger). Up and down is the panel's.
 */
function Level({ label, value, on, onPreview, onChange }: { label: string; value: number; on: boolean; onPreview: (v: number) => void; onChange: (v: number) => void }) {
  const box = useRef<HTMLSpanElement>(null);
  const [drag, setDrag] = useState<number | null>(null);
  /** A finger is down but hasn't gone sideways (yet): where it landed. Then where the drag began. */
  const finger = useRef<{ x: number; y: number; from: number; live: boolean } | null>(null);
  const at = (x: number) => {
    const r = box.current!.getBoundingClientRect();
    return Math.round(Math.min(1, Math.max(0, (x - r.left) / r.width)) * 100) / 100;
  };
  const shown = drag ?? value;
  const pct = Math.round(shown * 100);
  const end = (e: React.PointerEvent<HTMLSpanElement>) => {
    const touched = finger.current;
    finger.current = null;
    if (drag === null) return;
    if (e.currentTarget.hasPointerCapture(e.pointerId)) e.currentTarget.releasePointerCapture(e.pointerId);
    const v = e.type === 'pointercancel' || touched ? drag : at(e.clientX);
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
        if (e.pointerType === 'touch') {
          finger.current = { x: e.clientX, y: e.clientY, from: value, live: false };
          return;
        }
        e.currentTarget.setPointerCapture(e.pointerId);
        const v = at(e.clientX);
        setDrag(v);
        onPreview(v);
      }}
      onPointerMove={(e) => {
        const f = finger.current;
        if (f) {
          if (!f.live) {
            const does = levelDrag(e.clientX - f.x, e.clientY - f.y);
            if (does === 'scroll') finger.current = null;
            if (does !== 'level') return;
            Object.assign(f, { live: true, x: e.clientX });
            e.currentTarget.setPointerCapture(e.pointerId);
          }
          const v = dragLevel(f.from, e.clientX - f.x, box.current!.getBoundingClientRect().width);
          setDrag(v);
          return onPreview(v);
        }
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
 * "save mix ↓": the mix as a WAV file, put together here in the browser from the parts. It sits
 * on the sound group's title line: beside the setup's links it would wrap them onto a second
 * line. Not there for a silent mix (nothing to save) or when the parts can't play here.
 */
export function MixLink({ stems }: { stems: Stems }) {
  const [busy, setBusy] = useState<'saving' | { error: string } | null>(null);
  // A failure is said a while, then the link comes back.
  useEffect(() => {
    if (!busy || busy === 'saving') return;
    const t = setTimeout(() => setBusy(null), 8000);
    return () => clearTimeout(t);
  }, [busy]);
  const save = stems.saveMix;
  if (!save || !stems.active) return null;
  const saving = busy === 'saving';
  const error = busy && busy !== 'saving' ? busy.error : null;
  const go = () => {
    if (saving) return;
    setBusy('saving');
    save().then(
      () => setBusy(null),
      (e: Error) => {
        console.error('Could not save the mix', e);
        setBusy({ error: e.message || 'it couldn’t be put together' });
      },
    );
  };
  return (
    <Hint
      text={error ? <>Couldn’t save the mix: {error}. Click to try again.</> : <>The mix you hear now, as a WAV file — a backing track to record over. Put together here, in a few seconds.</>}
      side="right"
    >
      <button className={`link ${saving ? 'pulse-soft' : ''}`} onClick={go} aria-busy={saving}>
        {saving ? 'saving mix…' : error ? 'couldn’t save' : 'save mix ↓'}
      </button>
    </Hint>
  );
}

/**
 * In the player, beside the speed: what's missing from the recording, so nobody wonders. Click for the full mix.
 * With the whole mix on, that the synth plays one of its parts; click (`onReal`) for the real one.
 */
export function MixTag({ stems, onReal }: { stems: Stems; onReal: () => void }) {
  if (stems.active && stems.standIn && stems.mixName === 'full')
    return (
      <Hint title="synth guitar" text={<>The synth plays what’s written in place of the recording’s {stems.standIn}. Click to hear the real one again.</>} side="top">
        <button className={`text-btn mix-tag stand-in ${stems.loading ? 'pulse-soft' : ''}`} onClick={onReal} aria-label={`Synth guitar in place of the recording’s ${stems.standIn}. Click for the real one`}>
          synth<span className="phone-hide"> guitar</span>
        </button>
      </Hint>
    );
  if (!stems.active || stems.mixName === 'full') return null;
  return (
    <Hint title={`mix: ${stems.mixName}`} text={stems.loading ? <>The parts are on their way: the whole recording plays until they’re here.</> : <>Not the whole recording: the mixer (setup, under sound) has parts off or down. Click to hear everything again. Key: 0.</>} side="top">
      <button className={`text-btn mix-tag ${stems.loading ? 'pulse-soft' : ''}`} aria-busy={stems.loading} onClick={() => stems.preset('full')} aria-label={`Mix: ${stems.mixName}. Click for the full recording`}>
        {shortMixName(stems.mix)}
      </button>
    </Hint>
  );
}

/**
 * 1–5 switch a part, 0 plays them all, while the mixer is playing the parts.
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
      else ref.current.toggle(k);
    };
    addEventListener('keydown', key);
    return () => removeEventListener('keydown', key);
  }, [live]);
}
