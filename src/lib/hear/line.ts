/**
 * The files a visitor gave, one after the other: each is put on the shelf, listened to (./hear.ts), and its words looked for (./words.ts). It goes on while they look at other
 * pages of the app; only closing the page ends it, and then what wasn't done is on the shelf still, to go on with. One song at a time, in all the browser's windows together: a song
 * takes up to a gigabyte and a half of memory while it is heard.
 */
import { earFrom, readEar, type Ear } from '../ear';
import type { Names } from '../guess';
import { setHearing } from '../heard';
import { isAudio } from '../pasted';
import { CantHear, hearSong, soundIn, type HeardSong, type How, type Sound } from './hear';
import { netsHere } from './models';
import { shelf, type HeardShelf, type Shelved } from './shelf';
import { HARDLY, howSure, SURELY } from './sure';
import { namesOf } from './tags';
import { packed, unpacked } from './voice';
import { askedAs, wordsFor, type Settled } from './words';

/** What is stored with the chords. The number goes up when its answers may change. */
export const LISTENER = 'local-ear 1 (ChordMini, Beat This!), in the browser, without separated parts';
const SR = 22050;
/** A song longer than this takes more memory than a page may have, s. A phone's page has less, and nobody has tried one: docs/song-pipeline.md, "In the browser". */
export const LONGEST = 15 * 60;
export const LONGEST_PHONE = 8 * 60;
/** …and a file bigger than this is no song, bytes; less, where nobody says how long it is before it is opened. */
const BIGGEST = 400 * 1024 * 1024;
const BIGGEST_UNKNOWN = 40 * 1024 * 1024;
const WORDS_PATIENCE = 15_000;

/** left: from an earlier visit, not done. */
export type Stage = 'ready' | 'left' | 'waiting' | 'fetching' | 'reading' | 'hearing' | 'words' | 'done' | 'failed';
export interface InLine extends Names {
  key: number;
  /** The file's name. */
  file: string;
  seconds: number | null;
  stage: Stage;
  /** How much of that stage is done, 0 to 1. */
  part: number;
  why?: string;
  /** On the shelf, by this name. */
  id?: string;
  /** The browser wouldn't keep it. */
  passing?: boolean;
  /** Another window of this browser is at it, or has the turn. */
  elsewhere?: boolean;
}
/** Never taken in: its like is told once, and has no song. */
export const refused = (x: InLine) => x.stage === 'failed' && !x.id;
export const atWork = (s: Stage) => ['waiting', 'fetching', 'reading', 'hearing', 'words'].includes(s);

/** What the line needs of the browser: other things in the tests. */
export interface Tools {
  shelf: HeardShelf;
  soundIn: (file: ArrayBuffer) => Promise<Sound>;
  hearSong: (sound: Sound, how: How) => Promise<HeardSong>;
  wordsFor: (song: Names & { seconds: number; middle: Float32Array }) => Promise<Settled>;
  /** How long it lasts, null where the browser doesn't say before it is opened; fails for one it can't play. */
  secondsOf: (file: Blob) => Promise<number | null>;
  longest: () => number;
  netsHere: (folder: string) => Promise<boolean>;
  /** Waits for its turn among all windows; `waits` is called where it has to. */
  turn: <T>(waits: () => void, f: () => Promise<T>) => Promise<T>;
  /** Keeps the screen on until it is called again. */
  awake: () => () => void;
  /** The songs another window is at. */
  held: () => Promise<Set<string>>;
  hold: (id: string) => () => void;
}

const clock = (s: number) => `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, '0')}`;
const hex = (b: ArrayBuffer) => [...new Uint8Array(b)].map((x) => x.toString(16).padStart(2, '0')).join('');
const idOf = async (b: ArrayBuffer) => `mine-${(globalThis.crypto?.subtle ? hex(await crypto.subtle.digest('SHA-256', b)) : hex(crypto.getRandomValues(new Uint8Array(8)).buffer)).slice(0, 16)}`;
const SAID: Record<CantHear['why'], string> = {
  short: 'that is too short for a song',
  networks: 'the program that listens couldn’t be fetched · look at the connection, and try again',
  memory: 'this device hasn’t enough memory for it · a computer may manage',
  unreadable: 'this browser can’t read that file',
  stopped: '',
  other: 'it couldn’t be listened to here',
};
const tooLong = (most: number) => `it is too long: at most ${most / 60} minutes can be heard here`;
export const LEFT = 'it was left before it was done: the page closed, or the browser ran out of memory';

/** What was heard, as the site keeps chords by ear. Throws in words where there is too little of it. */
export function earOf(id: string, heard: Pick<HeardSong, 'told' | 'tab'>): Ear {
  let ear: Ear;
  try {
    // (Which parts are alike is told well enough to break its lines, not to name them.)
    ear = earFrom({ ...heard.told, unnamed: true }, `audio/${id}.${id.slice(5)}.m4a`, LISTENER);
  } catch {
    throw new Error('no chords could be heard in it clearly enough to show');
  }
  const sure = howSure(ear);
  if (sure < HARDLY) throw new Error('its chords can’t be told surely enough, so there is no page of them');
  return readEar({ ...ear, ...(sure < SURELY ? { unsure: true } : {}), ...(heard.tab ? { tab: heard.tab } : {}) });
}

/** A song's words, looked for where nobody has yet, or under other names than it has now. Nothing changes when nobody answers. */
export async function settle(on: HeardShelf, id: string, look: Tools['wordsFor'] = wordsFor): Promise<void> {
  const s = await on.get(id);
  if (!s?.ear || !s.middle || s.words?.as === askedAs(s)) return;
  const found = await look({ artist: s.artist, title: s.title, seconds: s.ear.seconds, middle: unpacked(s.middle) });
  const now = await on.get(id);
  // (Renamed meanwhile: these are another song's.)
  if (!now?.ear || askedAs(now) !== askedAs(s)) return;
  await on.change(id, { ear: { ...now.ear, words: found.words }, words: { ...found, as: askedAs(s) } });
}

export function lineOf(t: Tools) {
  let all: InLine[] = [];
  let keys = 0;
  let models = '';
  let running = false;
  const files = new Map<number, Blob>();
  const stops = new Map<number, AbortController>();
  /** Told to the other windows as long as one waits or is heard: it isn't left behind. */
  const holds = new Map<number, () => void>();
  const letGo = (key: number) => (holds.get(key)?.(), holds.delete(key));
  const subs = new Set<() => void>();
  const tell = () => {
    const on = all.find((x) => atWork(x.stage) && x.stage !== 'waiting') ?? all.find((x) => x.stage === 'waiting');
    setHearing(on ? `hearing ${on.title || 'your file'}${on.stage === 'hearing' && on.part ? ` · ${Math.round(on.part * 100)}%` : ''}` : null);
    subs.forEach((f) => f());
  };
  const of = (key: number) => all.find((x) => x.key === key);
  const put = (key: number, to: Partial<InLine>) => {
    if (!of(key)) return;
    all = all.map((x) => (x.key === key ? { ...x, ...to } : x));
    tell();
  };

  async function one(it: InLine): Promise<void> {
    const { key } = it;
    const ctl = new AbortController();
    stops.set(key, ctl);
    const stopped = () => ctl.signal.aborted || !of(key);
    const file = files.get(key) ?? (it.id ? await t.shelf.file(it.id) : null);
    if (!file) return letGo(key), put(key, { stage: 'failed', why: 'its file isn’t in this browser any more' });
    const id = it.id!;
    try {
      const heard = await t.turn(
        () => put(key, { elsewhere: true }),
        async () => {
          if (stopped()) return null;
          put(key, { stage: 'reading', part: 0, elsewhere: false });
          const sound = await t.soundIn(await file.arrayBuffer());
          const seconds = sound.y.length / SR;
          if (seconds > t.longest()) throw new Error(tooLong(t.longest()));
          put(key, { seconds });
          const here = await t.netsHere(models);
          return t.hearSong(sound, {
            models,
            signal: ctl.signal,
            step: ({ at, done }) => (at === 'networks' ? !here && put(key, { stage: 'fetching', part: done }) : at === 'sound' ? put(key, { stage: 'hearing', part: 0 }) : put(key, { stage: 'hearing', part: done })),
          });
        },
      );
      if (!heard || stopped()) return;
      const ear = earOf(id, heard);
      // (The names as they are now: they may have been put right meanwhile.)
      const { title, artist } = of(key)!;
      await t.shelf.change(id, { title, artist, seconds: ear.seconds, ear, middle: packed(heard.middle), words: undefined, why: undefined });
      put(key, { stage: 'words', part: 0 });
      await Promise.race([settle(t.shelf, id, t.wordsFor).catch(() => {}), new Promise((ok) => setTimeout(ok, WORDS_PATIENCE))]);
      put(key, { stage: 'done', part: 1 });
    } catch (e) {
      if (stopped() || (e instanceof CantHear && e.why === 'stopped')) return;
      const why = e instanceof CantHear ? SAID[e.why] : (e as Error).name === 'NotReadableError' ? 'the file couldn’t be read: it was moved, or changed' : e instanceof RangeError ? SAID.memory : (e as Error).message;
      await t.shelf.change(id, { why }).catch(() => {});
      put(key, { stage: 'failed', why });
    } finally {
      letGo(key);
      stops.delete(key);
    }
  }
  async function run(): Promise<void> {
    if (running) return;
    running = true;
    const sleep = t.awake();
    try {
      for (let next; (next = all.find((x) => x.stage === 'waiting')); ) await one(next);
    } finally {
      running = false;
      sleep();
    }
  }

  return {
    all: () => all,
    subscribe(f: () => void) {
      subs.add(f);
      return () => void subs.delete(f);
    },
    /** Takes files in hand, with the names they say they have. Nothing is heard yet. */
    async give(given: File[], typed: Partial<Names> = {}): Promise<void> {
      // (What was refused before has been read.)
      all = all.filter((x) => !refused(x));
      tell();
      for (const f of given) {
        const key = ++keys;
        const it: InLine = { key, file: f.name, title: '', artist: '', seconds: null, stage: 'ready', part: 0 };
        const no = (why: string) => void ((all = [...all, { ...it, title: f.name, stage: 'failed', why }]), tell());
        if (!isAudio(f)) no('that isn’t a sound file');
        else if (!f.size) no('that file is empty');
        else if (f.size > BIGGEST) no('that file is too big for a song');
        else {
          const seconds = await t.secondsOf(f).catch(() => NaN);
          if (Number.isNaN(seconds)) no('this browser can’t play that file');
          else if (seconds !== null ? seconds > t.longest() : f.size > BIGGEST_UNKNOWN) no(tooLong(t.longest()));
          else {
            const names = await namesOf(f, given.length === 1 ? typed : {});
            files.set(key, f);
            all = [...all, { ...it, ...names, seconds }];
            tell();
          }
        }
      }
    },
    name: (key: number, to: Partial<Names>) => put(key, to),
    /** Those in hand, or this one again: on the shelf first, then heard in turn. `folder`: where the networks are. */
    async start(folder: string, key?: number): Promise<void> {
      models = folder;
      for (const it of all.filter((x) => (key === undefined ? x.stage === 'ready' : x.key === key && !atWork(x.stage)))) {
        put(it.key, { stage: 'waiting', why: undefined, part: 0 });
        if (it.id) {
          holds.set(it.key, t.hold(it.id));
          await t.shelf.change(it.id, { title: it.title, artist: it.artist, why: undefined }).catch(() => {});
          continue;
        }
        const file = files.get(it.key)!;
        try {
          const id = await idOf(await file.arrayBuffer());
          // (Given twice: it is one song, and the first one goes on.)
          if (all.some((x) => x.id === id && x.key !== it.key && atWork(x.stage))) {
            all = all.filter((x) => x.key !== it.key);
            tell();
            continue;
          }
          all = all.filter((x) => x.id !== id);
          const now = of(it.key);
          if (!now) continue;
          // (Heard before: it has its page already.)
          if ((await t.shelf.get(id))?.ear) {
            await t.shelf.rename(id, now.title.trim() || it.file, now.artist);
            put(it.key, { id, stage: 'done', part: 1 });
            continue;
          }
          holds.set(it.key, t.hold(id));
          const song: Shelved = { id, title: now.title.trim() || it.file, artist: now.artist.trim(), seconds: it.seconds, bytes: file.size, at: Date.now() };
          const kept = await t.shelf.put(song, file);
          put(it.key, { id, title: song.title, artist: song.artist, passing: !kept });
        } catch (e) {
          put(it.key, { stage: 'failed', why: (e as Error).name === 'NotReadableError' ? 'the file couldn’t be read: it was moved, or changed' : SAID.memory });
        }
      }
      await run();
    },
    /** Out of the line, and off the shelf where it isn't done. */
    async drop(key: number): Promise<void> {
      const it = of(key);
      all = all.filter((x) => x.key !== key);
      stops.get(key)?.abort();
      letGo(key);
      files.delete(key);
      tell();
      if (it?.id && it.stage !== 'done') await t.shelf.remove(it.id).catch(() => {});
    },
    /** What an earlier visit left undone comes into the line, to go on with or to drop. */
    async look(): Promise<void> {
      const held = await t.held();
      for (const s of await t.shelf.all()) {
        if (s.ear || held.has(s.id) || all.some((x) => x.id === s.id)) continue;
        all = [...all, { key: ++keys, id: s.id, file: '', title: s.title, artist: s.artist, seconds: s.seconds, stage: 'left', part: 0, why: s.why ?? LEFT }];
      }
      tell();
    },
    /** Those that are done have their page: they needn't stand here. */
    clear() {
      all = all.filter((x) => x.stage !== 'done');
      tell();
    },
    clock,
  };
}

/* ---------------- this browser's ---------------- */

const phone = () => matchMedia('(pointer: coarse)').matches && Math.min(screen.width, screen.height) < 600;
const LOCK = 'fretboard-hear';

const browser: Tools = {
  shelf,
  soundIn,
  hearSong,
  wordsFor,
  secondsOf: (file) =>
    new Promise((ok, fail) => {
      const a = document.createElement('audio');
      const src = URL.createObjectURL(file);
      const end = (f: () => void) => {
        clearTimeout(late);
        a.onloadedmetadata = a.onerror = null;
        a.removeAttribute('src');
        URL.revokeObjectURL(src);
        f();
      };
      // (An iPhone may not look into it before it is played.)
      const late = setTimeout(() => end(() => ok(null)), 5000);
      a.preload = 'metadata';
      a.onloadedmetadata = () => end(() => ok(Number.isFinite(a.duration) && a.duration > 0 ? a.duration : null));
      a.onerror = () => end(() => fail(new Error('can’t be played')));
      a.src = src;
    }),
  longest: () => (phone() ? LONGEST_PHONE : LONGEST),
  netsHere: (folder) => netsHere(folder),
  turn: async (waits, f) => {
    if (!navigator.locks) return f();
    const got = await navigator.locks.request(LOCK, { ifAvailable: true }, async (l) => (l ? { is: await f() } : null));
    if (got) return got.is;
    waits();
    return navigator.locks.request(LOCK, f) as Promise<Awaited<ReturnType<typeof f>>>;
  },
  awake: () => {
    let lock: WakeLockSentinel | null = null;
    let over = false;
    // (The browser lets go of it whenever the page is put away, and may refuse: then the page's words say to keep the screen on.)
    const ask = () => {
      if (!document.hidden && !over) navigator.wakeLock?.request('screen').then((l) => (over ? void l.release() : (lock = l)), () => {});
    };
    ask();
    document.addEventListener('visibilitychange', ask);
    return () => {
      over = true;
      document.removeEventListener('visibilitychange', ask);
      lock?.release().catch(() => {});
    };
  },
  held: async () => new Set(((await navigator.locks?.query().catch(() => null))?.held ?? []).flatMap((l) => (l.name?.startsWith(`${LOCK}:`) ? [l.name.slice(LOCK.length + 1)] : []))),
  hold: (id) => {
    let [over, leave] = [false, () => {}];
    void navigator.locks?.request(`${LOCK}:${id}`, { ifAvailable: true }, () => (over ? undefined : new Promise<void>((ok) => (leave = ok)))).catch(() => {});
    return () => ((over = true), leave());
  },
};
export const line = lineOf(browser);
