import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { floorTaken, leaveFloor, takeFloor } from './floor';
import { RecPlayer } from './recPlayer';
import type { Levels } from './stems';

/** An audio element as far as the player sees one: time runs while it plays and has something to play. */
class FakeAudio extends EventTarget {
  static all: FakeAudio[] = [];
  attrs = new Map<string, string>();
  preload = '';
  crossOrigin: string | null = null;
  preservesPitch = true;
  defaultPlaybackRate = 1;
  playbackRate = 1;
  volume = 1;
  duration = NaN;
  readyState = 0;
  paused = true;
  ended = false;
  seeking = false;
  error: { code: number } | null = null;
  /** How long a jump takes. */
  seekMs = 20;
  loads = 0;
  jumps: number[] = [];
  refuse = false;
  private at = 0;
  private since = 0;
  constructor() {
    super();
    FakeAudio.all.push(this);
  }
  get src() {
    return this.attrs.get('src') ?? '';
  }
  set src(v: string) {
    this.attrs.set('src', v);
  }
  getAttribute(k: string) {
    return this.attrs.get(k) ?? null;
  }
  removeAttribute(k: string) {
    this.attrs.delete(k);
  }
  get buffered() {
    return { length: this.readyState > 1 ? 1 : 0, start: () => 0, end: () => 100 };
  }
  private get runs() {
    return !this.paused && this.readyState >= 3 && !this.seeking;
  }
  private settle() {
    const now = performance.now();
    if (this.runs) this.at += ((now - this.since) / 1000) * this.playbackRate;
    this.since = now;
  }
  get currentTime() {
    this.settle();
    return this.at;
  }
  set currentTime(t: number) {
    this.settle();
    this.at = t;
    this.jumps.push(t);
    this.seeking = true;
    this.fire('seeking');
    setTimeout(() => {
      this.settle();
      this.seeking = false;
      this.since = performance.now();
      this.fire('seeked');
    }, this.seekMs);
  }
  load() {
    this.loads++;
    this.settle();
    this.at = 0;
    this.readyState = 0;
    this.paused = true;
    this.error = null;
  }
  /** The browser has read this much of it. */
  arrive(readyState: number, duration = 200) {
    this.settle();
    this.duration = duration;
    this.readyState = readyState;
    if (readyState >= 1) this.fire('loadedmetadata');
    if (readyState >= 2) this.fire('loadeddata');
    if (readyState >= 3) this.fire('canplay');
  }
  play() {
    if (this.refuse) return Promise.reject(Object.assign(new Error('no'), { name: 'NotAllowedError' }));
    this.settle();
    if (this.paused) {
      this.paused = false;
      setTimeout(() => this.fire('play'));
    }
    return Promise.resolve();
  }
  pause() {
    this.settle();
    if (this.paused) return;
    this.paused = true;
    setTimeout(() => this.fire('pause'));
  }
  stall() {
    this.settle();
    this.readyState = 2;
  }
  break() {
    this.settle();
    this.error = { code: 2 };
    this.fire('error');
  }
  fire(type: string) {
    this.dispatchEvent(new Event(type));
  }
}

const FULL: Levels = { vocals: 1, drums: 1, bass: 1, guitar: 1, other: 1 };
const gains: { g: Levels; now?: boolean }[] = [];
const make = (places?: Map<string, number>) => {
  FakeAudio.all = [];
  gains.length = 0;
  return new RecPlayer({
    make: () => new FakeAudio() as unknown as HTMLAudioElement,
    graph: (_, g) => {
      gains.push({ g });
      return { set: (g, now) => void gains.push({ g, now }), resume: () => {} };
    },
    crossOrigin: () => false,
    now: () => performance.now(),
    places,
  });
};
const run = (ms: number) => vi.advanceTimersByTimeAsync(ms);

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'setInterval', 'clearInterval', 'performance', 'Date'] });
  vi.spyOn(console, 'error').mockImplementation(() => {});
});
afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe('where the song is', () => {
  it('a jump before there is any sound is remembered, shown, and made inside Play (an iPhone never finishes it otherwise)', async () => {
    const p = make();
    p.open('a', '/a.m4a');
    const el = FakeAudio.all[0];
    el.arrive(1);
    p.seek(80);
    expect(el.jumps).toEqual([]);
    expect(p.now()).toBe(80);
    p.play();
    expect(el.jumps).toEqual([80]);
    el.arrive(4);
    await run(1000);
    expect(el.jumps).toEqual([80]);
    expect(p.now()).toBeGreaterThan(80.5);
  });

  it('Play before anything has been read starts from the place asked for', async () => {
    const p = make();
    p.open('a', '/a.m4a');
    p.seek(40);
    p.play();
    FakeAudio.all[0].arrive(4);
    await run(500);
    expect(p.now()).toBeGreaterThan(40.2);
    expect(p.now()).toBeLessThan(41);
  });

  it('jumps while dragging reach the element now and then, the last one always', async () => {
    const p = make();
    p.open('a', '/a.m4a');
    const el = FakeAudio.all[0];
    el.arrive(4);
    for (let t = 1; t <= 10; t++) {
      p.seek(t, true);
      expect(p.now()).toBe(t);
      await run(10);
    }
    expect(el.jumps.length).toBeLessThan(5);
    await run(200);
    expect(el.jumps[el.jumps.length - 1]).toBe(10);
    expect(p.now()).toBe(10);
  });

  it('a finger holding the song silences it without stopping it; letting go plays on from there', async () => {
    const p = make();
    p.open('a', '/a.m4a');
    const el = FakeAudio.all[0];
    el.arrive(4);
    p.play();
    await run(300);
    p.grab();
    p.seek(50, true);
    await run(2000);
    expect(el.paused).toBe(true);
    expect(p.state.playing).toBe(true);
    expect(p.state.waiting).toBe(false);
    expect(p.now()).toBe(50);
    p.commitSeek();
    await run(500);
    expect(el.paused).toBe(false);
    expect(p.now()).toBeGreaterThan(50.3);
  });

  it('at the end, Play starts over', async () => {
    const p = make();
    p.open('a', '/a.m4a');
    const el = FakeAudio.all[0];
    el.arrive(4, 10);
    p.play();
    await run(500);
    el.paused = true;
    el.ended = true;
    el.fire('ended');
    expect(p.state.playing).toBe(false);
    expect(floorTaken()).toBe(false);
    p.play();
    expect(el.jumps).toEqual([0]);
  });
});

describe('what the button says', () => {
  it('a pause from outside the page (a call, the home screen) shows at once, and one press goes on', async () => {
    const p = make();
    p.open('a', '/a.m4a');
    const el = FakeAudio.all[0];
    el.arrive(4);
    p.play();
    await run(1000);
    el.pause();
    await run(1);
    expect(p.state.playing).toBe(false);
    const at = p.now();
    p.play();
    await run(1000);
    expect(p.state.playing).toBe(true);
    expect(p.now()).toBeGreaterThan(at + 0.8);
  });

  it('the news of our own pause arriving after the next Play stops nothing', async () => {
    const p = make();
    p.open('a', '/a.m4a');
    FakeAudio.all[0].arrive(4);
    p.play();
    await run(500);
    p.pause();
    p.play();
    await run(500);
    expect(p.state.playing).toBe(true);
    expect(FakeAudio.all[0].paused).toBe(false);
  });

  it('started from outside (a headset), the page plays', async () => {
    const p = make();
    p.open('a', '/a.m4a');
    FakeAudio.all[0].arrive(4);
    void FakeAudio.all[0].play();
    await run(1);
    expect(p.state.playing).toBe(true);
  });

  it('says it is waiting within a second, and stops saying it when the sound comes', async () => {
    const p = make();
    p.open('a', '/a.m4a');
    p.play();
    await run(1000);
    expect(p.state).toMatchObject({ playing: true, waiting: true });
    FakeAudio.all[0].arrive(4);
    await run(600);
    expect(p.state.waiting).toBe(false);
    FakeAudio.all[0].stall();
    await run(1000);
    expect(p.state.waiting).toBe(true);
  });

  it('asks for the file again when nothing has come for long, from the same moment', async () => {
    const p = make();
    p.open('a', '/a.m4a');
    const el = FakeAudio.all[0];
    el.arrive(4);
    p.seek(30);
    p.play();
    await run(1000);
    const at = p.now();
    el.stall();
    const loads = el.loads;
    await run(13_000);
    expect(el.loads).toBe(loads + 1);
    el.arrive(4);
    await run(300);
    expect(p.now()).toBeGreaterThan(at - 0.1);
    expect(p.now()).toBeLessThan(at + 1);
  });

  it('a file that cannot be loaded says so, and Play tries again', async () => {
    const p = make();
    p.open('a', '/a.m4a');
    const el = FakeAudio.all[0];
    p.play();
    el.break();
    expect(p.state).toMatchObject({ playing: false, failed: true });
    const loads = el.loads;
    p.play();
    expect(el.loads).toBe(loads + 1);
    expect(p.state).toMatchObject({ playing: true, failed: false });
    el.arrive(4);
    await run(300);
    expect(p.now()).toBeGreaterThan(0.1);
  });
});

describe('from one page to the next', () => {
  it('another view of the song goes on from the same moment, still playing', async () => {
    const p = make();
    p.open('a', '/a.m4a');
    const el = FakeAudio.all[0];
    el.arrive(4);
    p.setRate(0.5);
    p.seek(97);
    p.play();
    await run(500);
    p.release(true);
    await run(2000);
    p.open('a', '/a.m4a');
    await run(500);
    expect(p.state).toMatchObject({ playing: true, rate: 0.5 });
    expect(el.jumps).toEqual([97]);
    expect(el.paused).toBe(false);
    expect(p.visited).toBe(true);
  });

  it('anywhere else it stops at once and downloads nothing; back again, it is where it was left', async () => {
    const p = make();
    p.open('a', '/a.m4a');
    const el = FakeAudio.all[0];
    el.arrive(4);
    p.seek(97);
    p.play();
    await run(500);
    p.release(false);
    expect(p.state).toMatchObject({ playing: false, track: null });
    expect(el.src).toBe('');
    p.open('b', '/b.m4a');
    expect(p.now()).toBe(0);
    expect(p.visited).toBe(false);
    p.open('a', '/a.m4a');
    expect(p.state.playing).toBe(false);
    expect(p.visited).toBe(true);
    expect(p.now()).toBeCloseTo(97.48, 1);
    // One element for the whole visit: the one an iPhone has let play.
    expect(FakeAudio.all.length).toBe(1);
  });

  it('stops if the other view never comes', async () => {
    const p = make();
    p.open('a', '/a.m4a');
    FakeAudio.all[0].arrive(4);
    p.play();
    p.release(true);
    await run(11_000);
    expect(p.state.playing).toBe(true);
    await run(2000);
    expect(p.state.playing).toBe(false);
    expect(FakeAudio.all[0].paused).toBe(true);
  });

  it('a place only the page chose is not taken along to the next view: its clock says where Play starts', async () => {
    const p = make();
    p.open('a', '/a.m4a');
    FakeAudio.all[0].arrive(4);
    p.seek(49, false, true);
    await run(100);
    p.release(true);
    p.open('a', '/a.m4a');
    expect(p.visited).toBe(false);
    expect(p.now()).toBe(0);
    p.play();
    await run(1000);
    expect(p.now()).toBeLessThan(1.1);
  });

  it('but played there, it is somewhere somebody was', async () => {
    const p = make();
    p.open('a', '/a.m4a');
    FakeAudio.all[0].arrive(4);
    p.seek(49, false, true);
    await run(100);
    p.play();
    await run(2000);
    p.pause();
    p.release(true);
    p.open('a', '/a.m4a');
    expect(p.visited).toBe(true);
    expect(p.now()).toBeGreaterThan(50.5);
  });

  it('a song that has run out starts over on the next view, and the next time', async () => {
    const p = make();
    p.open('a', '/a.m4a');
    const el = FakeAudio.all[0];
    el.arrive(4, 200);
    p.seek(199.95);
    await run(100);
    p.release(true);
    p.open('a', '/a.m4a');
    expect(p.now()).toBe(0);
    p.seek(199.95);
    p.release(false);
    p.open('a', '/a.m4a');
    expect(p.now()).toBe(0);
  });

  it('the page dropped and loaded again (another player): paused where the song was, wherever it was heard or moved', async () => {
    const places = new Map<string, number>();
    const p = make(places);
    p.open('a', '/a.m4a');
    FakeAudio.all[0].arrive(4);
    p.play();
    await run(20_000);
    // No word that the page goes: what it wrote as it played is all there is.
    const q = make(places);
    q.open('a', '/a.m4a');
    expect(q.state.playing).toBe(false);
    expect(q.visited).toBe(true);
    expect(q.now()).toBeGreaterThan(19.5);
    q.seek(97);
    const r = make(places);
    r.open('a', '/a.m4a');
    expect(r.now()).toBe(97);
  });

  it('a place only the page chose is not a place somebody was', () => {
    const p = make();
    p.open('a', '/a.m4a');
    FakeAudio.all[0].arrive(4);
    p.seek(49, false, true);
    expect(p.visited).toBe(false);
    p.release(false);
    p.open('a', '/a.m4a');
    expect(p.now()).toBe(0);
  });
});

describe('the parts', () => {
  const plainAndParts = () => FakeAudio.all as [FakeAudio, FakeAudio];

  it('are fetched only when asked for, and take over at the same moment while it plays', async () => {
    const p = make();
    p.open('a', '/a.m4a');
    FakeAudio.all[0].arrive(4);
    p.setGains(FULL);
    p.useParts(null);
    p.play();
    await run(3000);
    expect(FakeAudio.all.length).toBe(1);
    const noGuitar = { ...FULL, guitar: 0 };
    p.setGains(noGuitar);
    p.useParts('/multi');
    expect(p.state.parts).toBe('loading');
    const [plain, parts] = plainAndParts();
    await run(1000);
    // Still on its way: the plain recording plays on.
    expect(p.state).toMatchObject({ playing: true, parts: 'loading' });
    expect(plain.paused).toBe(false);
    parts.arrive(4);
    const t0 = performance.now();
    const at = p.now();
    await run(4000);
    expect(p.state).toMatchObject({ playing: true, parts: 'on' });
    expect(plain.paused).toBe(true);
    expect(parts.paused).toBe(false);
    expect(parts.playbackRate).toBe(1);
    // Nothing was skipped or heard twice.
    expect(Math.abs(p.now() - (at + (performance.now() - t0) / 1000))).toBeLessThan(0.05);
    // Silent until it took over, then the mix.
    expect(gains[0].g.vocals).toBe(0);
    expect(gains[gains.length - 1].g).toEqual(noGuitar);
  });

  it('stay when the mix is whole again (to compare at once), and play at the new gains', async () => {
    const p = make();
    p.open('a', '/a.m4a');
    FakeAudio.all[0].arrive(4);
    p.useParts('/multi');
    plainAndParts()[1].arrive(4);
    await run(500);
    expect(p.state.parts).toBe('on');
    p.play();
    p.setGains(FULL);
    p.useParts(null);
    expect(p.state.parts).toBe('on');
    expect(plainAndParts()[1].paused).toBe(false);
    expect(plainAndParts()[0].paused).toBe(true);
  });

  it('paused, they take the place the song is at, and Play uses them', async () => {
    const p = make();
    p.open('a', '/a.m4a');
    FakeAudio.all[0].arrive(4);
    p.seek(60);
    await run(100);
    p.useParts('/multi');
    const [plain, parts] = plainAndParts();
    parts.arrive(4);
    await run(500);
    expect(p.state.parts).toBe('on');
    expect(p.now()).toBeCloseTo(60, 1);
    p.play();
    await run(500);
    expect(plain.paused).toBe(true);
    expect(parts.paused).toBe(false);
    expect(p.now()).toBeGreaterThan(60.3);
  });

  it('a file that breaks while it plays hands back to the plain recording where the song is', async () => {
    const p = make();
    p.open('a', '/a.m4a');
    FakeAudio.all[0].arrive(4);
    p.useParts('/multi');
    const [plain, parts] = plainAndParts();
    parts.arrive(4);
    await run(500);
    p.seek(70);
    p.play();
    await run(1000);
    parts.break();
    await run(500);
    expect(p.state).toMatchObject({ playing: true, parts: 'off', partsFailed: '/multi' });
    expect(plain.paused).toBe(false);
    expect(p.now()).toBeGreaterThan(71);
    expect(p.now()).toBeLessThan(72);
  });

  it('a file that never gives a sign of life is given up; the song plays on', async () => {
    const p = make();
    p.open('a', '/a.m4a');
    FakeAudio.all[0].arrive(4);
    p.play();
    p.useParts('/multi');
    plainAndParts()[1].arrive(1, 0);
    await run(32_000);
    expect(p.state).toMatchObject({ playing: true, parts: 'off', partsFailed: '/multi' });
  });
});

describe('one thing sounds at a time', () => {
  it('the synth stops the recording, and the recording the synth', async () => {
    const p = make();
    p.open('a', '/a.m4a');
    FakeAudio.all[0].arrive(4);
    p.play();
    const synth = vi.fn(() => leaveFloor(synth));
    takeFloor(synth, true);
    expect(p.state.playing).toBe(false);
    expect(FakeAudio.all[0].paused).toBe(true);
    p.play();
    expect(synth).toHaveBeenCalledTimes(1);
    expect(floorTaken()).toBe(true);
    p.pause();
    expect(floorTaken()).toBe(false);
  });
});
