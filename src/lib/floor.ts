/**
 * One thing sounds at a time. Whatever starts (the recording, the synth, a tab inside a sheet)
 * takes the floor and hands over the way to stop it; the one that had it is stopped. While somebody
 * has it, the phone's screen stays awake; it may sleep again as soon as nothing sounds.
 */
type Stop = () => void;

let holder: { stop: Stop; synth: boolean } | null = null;

/** `synth`: it sounds through Web Audio only (an interrupted context silences it, see lib/audio.ts). */
export function takeFloor(stop: Stop, synth = false) {
  const before = holder;
  holder = { stop, synth };
  playbackSession();
  if (before && before.stop !== stop) before.stop();
  void holdScreen();
}

/** It stopped. (Whoever has taken the floor since keeps it.) */
export function leaveFloor(stop: Stop) {
  if (holder?.stop !== stop) return;
  holder = null;
  void dropScreen();
}

/** Something else silenced the synth (a call, Siri): it says so, rather than running on in silence. */
export function synthSilenced() {
  if (holder?.synth) holder.stop();
}

export const floorTaken = () => holder !== null;

/* ---------- the iPhone's audio session ---------- */

interface AudioSession {
  type: string;
}
const session = () => (typeof navigator === 'undefined' ? undefined : (navigator as unknown as { audioSession?: AudioSession }).audioSession);

/** The microphone is open (Retune's take): asking for "playback" then would mute it. */
let mic = false;

/**
 * Sound made here is the point of the page, like a music app's: with the session left on "auto",
 * an iPhone mutes the synth when its ring switch is off. Recording (Retune) needs the microphone too.
 */
export function playbackSession() {
  const s = session();
  const type = mic ? 'play-and-record' : 'playback';
  try {
    if (s && s.type !== type) s.type = type;
  } catch {
    /* not settable here: as before */
  }
}

/** Say so before the microphone is asked for, and once it is let go. */
export function microphone(open: boolean) {
  mic = open;
  playbackSession();
}

/* ---------- the screen ---------- */

interface Lock {
  release: () => Promise<void>;
  addEventListener: (type: 'release', f: () => void) => void;
}
let lock: Lock | null = null;
let asking = false;

async function holdScreen() {
  const wl = typeof navigator === 'undefined' ? undefined : (navigator as unknown as { wakeLock?: { request: (k: 'screen') => Promise<Lock> } }).wakeLock;
  if (!wl || !holder || lock || asking || document.visibilityState !== 'visible') return;
  asking = true;
  try {
    const l = await wl.request('screen');
    l.addEventListener('release', () => {
      if (lock === l) lock = null;
    });
    // It may all have stopped while the browser was asked.
    if (holder) lock = l;
    else await l.release();
  } catch {
    /* refused (a low battery): the screen sleeps as it would have */
  } finally {
    asking = false;
  }
}

async function dropScreen() {
  const l = lock;
  lock = null;
  await l?.release().catch(() => {});
}

// The browser takes the lock back whenever the page is hidden: ask again when it shows, if something still plays.
if (typeof document !== 'undefined') document.addEventListener('visibilitychange', () => void holdScreen());
