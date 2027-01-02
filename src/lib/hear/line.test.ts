/** Files given, one after the other: what is kept of them, and what is told when one comes to nothing. The hearing itself is hear.test.ts's. */
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { heardSongs, setHeard, setUndone, undoneSongs } from '../heard';
import { load, save } from '../storage';
import { CantHear, type HeardSong, type How } from './hear';
import { lineOf, settle, type Tools } from './line';
import { shelfOf, type Rack, type Shelved } from './shelf';
import { isTheSong, wordsFor, type Settled } from './words';

const SR = 22050;
/** What a listener tells of a made song of eight bars. */
const told = (sure = 0.9) => ({
  version: 1,
  seconds: 20,
  key: 'C',
  bpm: 120,
  bar: { beats: 4, sure: 1 },
  beats: Array.from({ length: 36 }, (_, i) => i * 0.5 + 0.5),
  bars: Array.from({ length: 9 }, (_, i) => ({ t: i * 2 + 0.5 })),
  chords: ['C', 'G', 'Am', 'F', 'C', 'G', 'Am', 'F'].map((chord, i) => ({ t: i * 2 + 0.5, end: i * 2 + 2.5, chord, sure })),
  sections: [{ kind: 'A', bar: 0, t: 0.5, end: 16.5, size: 4, times: 2 }],
});
const heard = (sure?: number) => ({ told: told(sure), tab: null, middle: new Float32Array(400).fill(-20), by: 'wasm', took: {}, notes: 0, grid: [] }) as unknown as HeardSong;

function rackOf(): Rack & { songs: Map<string, Shelved>; files: Map<string, Blob>; full: boolean } {
  const [songs, files] = [new Map<string, Shelved>(), new Map<string, Blob>()];
  return {
    songs,
    files,
    full: false,
    all: async () => [...songs.values()],
    get: async (id) => songs.get(id),
    file: async (id) => files.get(id),
    async put(s, f) {
      if (this.full) throw new Error('QuotaExceededError');
      songs.set(s.id, s);
      files.set(s.id, f);
    },
    async change(id, to) {
      if (this.full) throw new Error('QuotaExceededError');
      if (!songs.has(id)) return false;
      songs.set(id, { ...songs.get(id)!, ...to });
      return true;
    },
    async remove(id) {
      songs.delete(id);
      files.delete(id);
    },
  };
}
const NONE: Settled = { words: null, loose: null };
const sound = (what: string, name = `The Hollow Pines - ${what}.mp3`) => new File([what], name, { type: 'audio/mpeg' });
const until = (is: () => boolean) => vi.waitFor(() => expect(is()).toBe(true));

let rack: ReturnType<typeof rackOf>;
let tools: Tools;
let line: ReturnType<typeof lineOf>;
const made = (over: Partial<Tools> = {}) => {
  tools = {
    shelf: shelfOf(rack),
    soundIn: async () => ({ y: new Float32Array(20 * SR) }),
    hearSong: async () => heard(),
    wordsFor: async () => NONE,
    secondsOf: async () => 20,
    longest: () => 900,
    netsHere: async () => true,
    turn: (_, f) => f(),
    awake: () => () => {},
    held: async () => new Set(),
    hold: () => () => {},
    unheld: (_, f) => f().then(() => true),
    ...over,
  };
  return (line = lineOf(tools));
};
const stages = () => line.all().map((x) => x.stage);
beforeEach(() => {
  const kept = new Map<string, string>();
  vi.stubGlobal('localStorage', { getItem: (k: string) => kept.get(k) ?? null, setItem: (k: string, v: string) => void kept.set(k, v), removeItem: (k: string) => void kept.delete(k) });
  setHeard([]);
  setUndone([]);
  rack = rackOf();
  made();
});

describe('a file given', () => {
  it('is put away with its chords, and is in the lists from then on', async () => {
    await line.give([sound('Paper Lanterns')]);
    expect(line.all()).toMatchObject([{ title: 'Paper Lanterns', artist: 'The Hollow Pines', seconds: 20, stage: 'ready' }]);
    expect(rack.songs.size).toBe(0);
    await line.start('/nets/');
    const [it] = line.all();
    expect(it).toMatchObject({ stage: 'done', id: expect.stringMatching(/^mine-[0-9a-f]{16}$/) });
    expect(rack.songs.get(it.id!)).toMatchObject({ title: 'Paper Lanterns', ear: { audio: `audio/${it.id}.${it.id!.slice(5)}.m4a`, unnamed: true }, words: { as: 'The Hollow Pines|Paper Lanterns' } });
    expect(await rack.files.get(it.id!)!.text()).toBe('Paper Lanterns');
    expect(heardSongs()).toMatchObject([{ id: it.id, title: 'Paper Lanterns', tab: false }]);
    expect(load('heard', [])).toHaveLength(1);
  });
  it('can have its names put right, before and while it is heard', async () => {
    let go!: () => void;
    made({ hearSong: () => new Promise((ok) => (go = () => ok(heard()))) });
    await line.give([sound('x')]);
    line.name(line.all()[0].key, { title: 'Right' });
    const done = line.start('/nets/');
    await until(() => !!go);
    go();
    await done;
    expect(heardSongs()[0].title).toBe('Right');
  });
  it.each([
    ['no sound by its name', { file: new File(['x'], 'notes.pdf', { type: 'application/pdf' }) }, /isn’t a sound file/],
    ['nothing in it', { file: new File([], 'a.mp3', { type: 'audio/mpeg' }) }, /empty/],
    ['not one this browser plays', { secondsOf: () => Promise.reject(new Error('no')) }, /can’t play/],
    ['too long', { secondsOf: async () => 901 }, /at most 15 minutes/],
  ])('%s: told at once, and nothing kept', async (_, { file, ...over }: Partial<Tools> & { file?: File }, why) => {
    made(over);
    await line.give([file ?? sound('x')]);
    expect(line.all()).toMatchObject([{ stage: 'failed', why: expect.stringMatching(why) }]);
    await line.start('/nets/');
    expect(rack.songs.size).toBe(0);
    await line.give([file ?? sound('y')]);
    expect(line.all()).toHaveLength(1);
  });
  it('too long is found out when it is opened, where nobody said before', async () => {
    made({ secondsOf: async () => null, longest: () => 10 });
    await line.give([sound('x')]);
    await line.start('/nets/');
    expect(line.all()[0]).toMatchObject({ stage: 'failed', why: expect.stringMatching(/too long/) });
  });
  it.each([
    ['memory', /enough memory/],
    ['networks', /couldn’t be fetched/],
    ['other', /couldn’t be listened to/],
  ] as const)('fails for %s in words, stays to be tried again, and then is done', async (why, says) => {
    let fail = true;
    made({ hearSong: async () => (fail ? Promise.reject(new CantHear(why, 'x')) : heard()) });
    await line.give([sound('x')]);
    await line.start('/nets/');
    expect(line.all()[0]).toMatchObject({ stage: 'failed', why: expect.stringMatching(says) });
    expect(heardSongs()).toEqual([]);
    fail = false;
    await line.start('/nets/', line.all()[0].key);
    expect(stages()).toEqual(['done']);
    expect(rack.songs.get(line.all()[0].id!)!.why).toBeUndefined();
  });
  it.each([
    ['too short', { hearSong: async () => Promise.reject(new CantHear('short', 'x')) }, /too short/],
    ['no sound after all', { soundIn: async () => Promise.reject(new CantHear('unreadable', 'x')) }, /can’t read/],
    ['silence', { hearSong: async () => heard(0.1) }, /clearly enough/],
  ] as [string, Partial<Tools>, RegExp][])('%s: to try again is no use, so it is told, and not kept', async (_, over, says) => {
    made(over);
    await line.give([sound('x', 'x.mp3')]);
    await line.start('/nets/');
    expect(line.all()).toMatchObject([{ stage: 'failed', why: expect.stringMatching(says), file: 'x.mp3' }]);
    expect([line.all()[0].id, rack.songs.size, rack.files.size]).toEqual([undefined, 0, 0]);
    expect(undoneSongs()).toEqual([]);
  });
  it('whose chords are unsure says so, and of one that is hardly heard there is no page', async () => {
    made({ hearSong: async () => heard(0.7) });
    await line.give([sound('x')]);
    await line.start('/nets/');
    expect(rack.songs.get(line.all()[0].id!)!.ear!.unsure).toBe(true);
    made({ hearSong: async () => heard(0.5) });
    await line.give([sound('y')]);
    await line.start('/nets/');
    expect(line.all()[0]).toMatchObject({ stage: 'failed', why: expect.stringMatching(/surely enough/) });
  });
});

describe('more than one', () => {
  it('are heard one at a time', async () => {
    let [now, most] = [0, 0];
    made({
      hearSong: async () => {
        most = Math.max(most, ++now);
        await new Promise((ok) => setTimeout(ok, 5));
        now--;
        return heard();
      },
    });
    await line.give([sound('One'), sound('Two')]);
    const a = line.start('/nets/');
    await until(() => most === 1);
    await line.give([sound('Three')]);
    await line.start('/nets/');
    await a;
    await until(() => stages().every((s) => s === 'done'));
    expect(most).toBe(1);
    expect(heardSongs()).toHaveLength(3);
  });
  it('the same file twice is one song, and one heard before is there at once', async () => {
    const hearSong = vi.fn(async () => heard());
    made({ hearSong });
    await line.give([sound('One'), sound('One')]);
    await line.start('/nets/');
    expect(line.all()).toHaveLength(1);
    line.clear();
    await line.give([sound('One', 'other name.mp3')]);
    line.name(line.all()[0].key, { title: 'Named anew', artist: 'B' });
    await line.start('/nets/');
    expect(hearSong).toHaveBeenCalledTimes(1);
    expect(heardSongs()).toMatchObject([{ title: 'Named anew' }]);
  });
  it('waits for another window’s', async () => {
    let go!: () => void;
    const turn: Tools['turn'] = async (waits, f) => {
      waits();
      await new Promise<void>((ok) => (go = ok));
      return f();
    };
    made({ turn });
    await line.give([sound('One')]);
    const done = line.start('/nets/');
    await until(() => !!go);
    expect(line.all()[0]).toMatchObject({ stage: 'waiting', elsewhere: true });
    go();
    await done;
    expect(stages()).toEqual(['done']);
  });
});

describe('left and stopped', () => {
  it('a page that closed midway leaves it to go on with', async () => {
    made({ hearSong: () => new Promise(() => {}) });
    await line.give([sound('One')]);
    void line.start('/nets/');
    await until(() => stages()[0] === 'reading');
    // The next visit.
    made();
    await line.look();
    await line.look();
    expect(line.all()).toMatchObject([{ stage: 'left', title: 'One', why: expect.stringMatching(/ran out of memory/) }]);
    await line.start('/nets/', line.all()[0].key);
    expect(stages()).toEqual(['done']);
  });
  it('one another window is at isn’t called left', async () => {
    made({ hearSong: () => new Promise(() => {}) });
    await line.give([sound('One')]);
    void line.start('/nets/');
    await until(() => rack.songs.size === 1);
    made({ held: async () => new Set(rack.songs.keys()) });
    await line.look();
    expect(line.all()).toEqual([]);
  });
  it('stopping it takes it off the shelf, and the next has its turn', async () => {
    let signal: How['signal'];
    made({
      hearSong: (_, how) => {
        if (signal) return Promise.resolve(heard());
        signal = how.signal;
        return new Promise((_, no) => signal!.addEventListener('abort', () => no(new CantHear('stopped', ''))));
      },
    });
    await line.give([sound('One'), sound('Two')]);
    const done = line.start('/nets/');
    await until(() => !!signal);
    await line.drop(line.all()[0].key);
    await done;
    expect(signal!.aborted).toBe(true);
    expect(heardSongs().map((h) => h.title)).toEqual(['Two']);
    expect(rack.songs.size).toBe(1);
  });
});

describe('two windows of one browser', () => {
  /** Each with a line and a shelf of its own, on one database and with one set of locks. */
  const two = () => {
    const held = new Map<string, number>();
    let busy = Promise.resolve();
    const goes: (() => void)[] = [];
    const window = (hearSong: Tools['hearSong'] = () => new Promise((ok) => goes.push(() => ok(heard())))) =>
      made({
        hearSong,
        held: async () => new Set([...held].flatMap(([id, n]) => (n ? [id] : []))),
        hold: (id) => (held.set(id, (held.get(id) ?? 0) + 1), async () => void held.set(id, held.get(id)! - 1)),
        unheld: async (id, f) => !held.get(id) && (await f(), true),
        turn: (_, f) => {
          const mine = busy.then(f);
          busy = mine.then(() => {}, () => {});
          return mine;
        },
      });
    return { a: window(), b: window(), window, goes, held };
  };
  it('the same file in both: stopped in one, it is heard in the other and kept', async () => {
    const { a, b, goes } = two();
    await a.give([sound('One')]);
    await b.give([sound('One')]);
    void a.start('/nets/');
    await until(() => goes.length === 1);
    const done = b.start('/nets/');
    await until(() => b.all()[0].stage === 'waiting' && !!b.all()[0].id);
    await a.drop(a.all()[0].key);
    expect(rack.songs.size).toBe(1);
    goes[0](); // (the worker is stopped; the turn goes on)
    await until(() => goes.length === 2);
    goes[1]();
    await done;
    expect(b.all()[0].stage).toBe('done');
    expect([...rack.songs.values()].map((s) => !!s.ear)).toEqual([true]);
    expect(rack.files.size).toBe(1);
  });
  it('…and heard once where nobody stops it', async () => {
    const { a, b, goes } = two();
    await a.give([sound('One')]);
    await b.give([sound('One')]);
    void a.start('/nets/');
    await until(() => goes.length === 1);
    const done = b.start('/nets/');
    await until(() => !!b.all()[0].id);
    goes[0]();
    await done;
    expect([goes.length, b.all()[0].stage]).toEqual([1, 'done']);
  });
  it('one that stands as left where another has heard it since isn’t removed, but there to open', async () => {
    made({ hearSong: () => new Promise(() => {}) });
    await line.give([sound('One')]);
    void line.start('/nets/');
    await until(() => stages()[0] === 'reading');
    const { a, b, goes } = two();
    await a.look();
    await b.look();
    const done = a.start('/nets/', a.all()[0].key);
    await until(() => goes.length === 1);
    expect(await b.look()).toBe(true);
    expect(b.all()).toEqual([]);
    const c = two().window();
    await c.look();
    expect(c.all()[0].stage).toBe('left');
    goes[0]();
    await done;
    await c.drop(c.all()[0].key);
    expect(c.all()).toMatchObject([{ stage: 'done' }]);
    expect(rack.songs.size).toBe(1);
  });
  it('one whose page is only just closing comes as soon as that has let go of it', async () => {
    const { b, held } = two();
    await tools.shelf.put({ id: 'mine-0000000000000001', title: 'One', artist: '', seconds: 20, bytes: 1, at: 1 }, new Blob(['x']));
    expect(undoneSongs()).toEqual(['mine-0000000000000001']);
    held.set('mine-0000000000000001', 1);
    expect([await b.look(), b.all().length]).toEqual([true, 0]);
    held.clear();
    expect([await b.look(), b.all().length]).toEqual([false, 1]);
  });
  it('taken off the shelf while it was heard, it is put there again', async () => {
    const { a, goes } = two();
    await a.give([sound('One')]);
    const done = a.start('/nets/');
    await until(() => goes.length === 1);
    rack.songs.clear();
    rack.files.clear();
    goes[0]();
    await done;
    expect([a.all()[0].stage, rack.songs.size, rack.files.size]).toEqual(['done', 1, 1]);
  });
});

describe('the shelf', () => {
  it('where the browser keeps nothing: here until the page closes, and not in the next visit’s list', async () => {
    rack.full = true;
    await line.give([sound('One')]);
    await line.start('/nets/');
    expect(line.all()[0]).toMatchObject({ stage: 'done', passing: true });
    expect(heardSongs()).toMatchObject([{ title: 'One', passing: true }]);
    expect(load('heard', null)).toEqual([]);
    expect(await (await tools.shelf.file(line.all()[0].id!))!.text()).toBe('One');
  });
  it('removes the song, its file, and what was remembered of it', async () => {
    await line.give([sound('One')]);
    await line.start('/nets/');
    const id = line.all()[0].id!;
    save('recent', [{ href: `#/chords/${id}`, title: 'One', artist: 'The Hollow Pines', type: 'chords' }, { href: '#/chords/another', title: 'Another', artist: 'A', type: 'chords' }]);
    await tools.shelf.rename(id, ' New ', 'N');
    expect(load<{ title: string }[]>('recent', []).map((r) => r.title)).toEqual(['New', 'Another']);
    await tools.shelf.remove(id);
    expect([rack.songs.size, rack.files.size, heardSongs().length]).toEqual([0, 0, 0]);
    expect(load<{ title: string }[]>('recent', []).map((r) => r.title)).toEqual(['Another']);
  });
  it('the lists go by what is there: one cleared away by the browser isn’t listed', async () => {
    setHeard([{ id: 'mine-0000000000000000', title: 'Gone', artist: '', at: 1, tab: true }]);
    await tools.shelf.all();
    expect(heardSongs()).toEqual([]);
  });
});

describe('the words', () => {
  const song = { artist: 'The Hollow Pines', title: 'Paper Lanterns', seconds: 150, middle: new Float32Array(3000).fill(-20) };
  const lines = Array.from({ length: 20 }, (_, i) => ({ start: 5 + i * 6, end: 9 + i * 6, text: `line ${i}`, words: [] }));
  const ask = (matched: string, plain = 'a\nb\n\nc') => ({ lyrics: vi.fn(async () => ({ source: 'lrclib', id: 7, matched, lines })), plain: vi.fn(async () => ({ plain })) }) as unknown as NonNullable<Parameters<typeof wordsFor>[2]>;
  it('only this song’s are taken', () => {
    expect(isTheSong('The Hollow Pines – Paper Lanterns', song)).toBe(true);
    expect(isTheSong('The Hollow Pines – Lanterns', song)).toBe(false);
    expect(isTheSong('Somebody – Paper Lanterns', song)).toBe(false);
  });
  it('not borne out by the recording: after the chords, without times', async () => {
    expect(await wordsFor(song, undefined, ask('The Hollow Pines – Paper Lanterns'))).toEqual({ words: null, loose: { id: 7, lines: 3 } });
  });
  it('borne out: with the shift that was found', async () => {
    const middle = song.middle.map((_, i) => (lines.some((l, n) => i / 20 >= l.start + (n % 3) * 0.7 + 1 && i / 20 < l.start + (n % 3) * 0.7 + 3) ? -5 : -30));
    const at = ask('The Hollow Pines – Paper Lanterns');
    (at.lyrics as ReturnType<typeof vi.fn>).mockResolvedValue({ source: 'lrclib', id: 7, matched: 'The Hollow Pines – Paper Lanterns', lines: lines.map((l, n) => ({ ...l, start: l.start + (n % 3) * 0.7 })) });
    const { words, loose } = await wordsFor({ ...song, middle }, undefined, at);
    expect(words).toMatchObject({ lines: 20, first: 5, id: 7 });
    expect(Math.abs(words!.shift - 1)).toBeLessThan(0.3);
    expect(loose).toBeNull();
  });
  it('nobody is asked without an artist, and another song’s aren’t taken', async () => {
    const at = ask('Somebody – Paper Lanterns');
    expect(await wordsFor({ ...song, artist: '' }, undefined, at)).toEqual(NONE);
    expect(at.lyrics).not.toHaveBeenCalled();
    expect(await wordsFor(song, undefined, at)).toEqual(NONE);
  });
  it('are looked for again under another name, and while nobody answered', async () => {
    const wordsFor = vi.fn<Tools['wordsFor']>().mockRejectedValueOnce(new Error('no connection')).mockResolvedValue(NONE);
    made({ wordsFor });
    await line.give([sound('One')]);
    await line.start('/nets/');
    const id = line.all()[0].id!;
    expect(stages()).toEqual(['done']);
    expect(rack.songs.get(id)!.words).toBeUndefined();
    await settle(tools.shelf, id, wordsFor);
    await settle(tools.shelf, id, wordsFor);
    expect(wordsFor).toHaveBeenCalledTimes(2);
    await tools.shelf.rename(id, 'Other', 'B');
    await settle(tools.shelf, id, wordsFor);
    expect(wordsFor).toHaveBeenCalledTimes(3);
  });
});
