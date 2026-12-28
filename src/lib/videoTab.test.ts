import { describe, expect, it } from 'vitest';
import { madeUpVideoTab } from './fixtures/madeUpVideoTab';
import { bendWord, links, notHeeded, paceOf, readTab, strikeAt, strikes, stringNames, tabJson, tabMidi, tabText, trustWords, tuningDoubt, tuningWords, type VideoNote, type VideoTab } from './videoTab';

const note = (t: number, string: number, fret: number, more: Partial<VideoNote> = {}): VideoNote => ({ t, off: t + 0.2, string, fret, midi: [40, 45, 50, 55, 59, 64][string] + fret, how: 'pick', g: 0, ...more });
const tabOf = (notes: VideoNote[], more: Partial<VideoTab> = {}): VideoTab => ({ ...madeUpVideoTab(4), notes, ...more });

describe('reading the result', () => {
  it('fills in what is missing and sorts the notes', () => {
    const tab = readTab({ notes: [{ t: 2, string: 1, fret: 3, midi: 48 }, { t: 1, off: 1.5, string: 0, fret: 0, midi: 40, how: 'wiggle' }] })!;
    expect(tab.notes.map((n) => n.t)).toEqual([1, 2]);
    expect(tab.notes[0]).toMatchObject({ how: 'pick', g: 0 });
    expect(tab.notes[1].off).toBeGreaterThan(2);
    expect(tab).toMatchObject({ tuning: [40, 45, 50, 55, 59, 64], tuningName: 'standard', frets: 'unsure', guitars: [''], beats: [], bpm: null, expect: null });
    expect(tab.seconds).toBeCloseTo(2.12);
  });
  it('takes vibrato only when it is said plainly', () => {
    const of = (vibrato?: unknown) => readTab({ notes: [{ t: 1, string: 0, fret: 3, midi: 43, vibrato }] })!.notes[0];
    expect(of(true)).toMatchObject({ how: 'pick', vibrato: true });
    for (const v of [false, 1, 'yes', null, undefined]) expect(of(v)).not.toHaveProperty('vibrato');
  });
  it('leaves out notes that can’t be drawn, and says no to something else', () => {
    expect(readTab({ notes: [{ t: 1, string: 6, fret: 1, midi: 50 }, { t: null, string: 1, fret: 1, midi: 50 }, null] })!.notes).toEqual([]);
    expect(readTab({ error: 'no' })).toBeNull();
    expect(readTab(null)).toBeNull();
  });
  it('takes the server’s own shape as it is', () => {
    const made = madeUpVideoTab();
    expect(readTab(JSON.parse(JSON.stringify(made)))).toEqual(made);
  });
});

describe('the quiet line', () => {
  it('calls it a draft, and says what to expect', () => {
    expect(trustWords({ expect: 0.86, fretsWords: 'the frets are a guess.', frets: 'sound' })).toBe('a draft · about 8 notes in 10 right · the frets are a guess');
    expect(trustWords({ expect: null, fretsWords: '', frets: 'unsure' })).toBe('a draft · the hand may be a few frets off');
    expect(trustWords({ expect: 0.99, fretsWords: 'x', frets: 'sure' })).toContain('9 notes in 10');
  });
  it('names a tuning that isn’t the usual one, by its notes when it has no name', () => {
    const standard = [40, 45, 50, 55, 59, 64];
    const dropD = [38, 45, 50, 55, 59, 64];
    expect(tuningWords({ tuning: standard, tuningName: 'standard' })).toBeNull();
    expect(tuningWords({ tuning: dropD, tuningName: 'drop D' })).toBe('tuning: drop D');
    expect(tuningWords({ tuning: dropD, tuningName: 'standard' })).toBe('tuning: D A D G B e');
    expect(tuningWords({ tuning: [36, 43, 50, 55, 57, 62], tuningName: 'otherwise' })).toBe('tuning: C G D G A d');
  });
  it('names a capo beside it, or alone', () => {
    const standard = [40, 45, 50, 55, 59, 64];
    expect(tuningWords({ tuning: [38, 45, 50, 55, 59, 64], tuningName: 'drop D', capo: 2 })).toBe('tuning: drop D, capo 2');
    expect(tuningWords({ tuning: standard, tuningName: 'standard', capo: 5 })).toBe('capo 5');
    const { capo, ...rest } = readTab({ ...madeUpVideoTab(4), capo: 2 })!;
    expect(capo).toBe(2);
    expect(rest).toEqual(madeUpVideoTab(4));
    expect(readTab({ ...madeUpVideoTab(4), capo: 0 })).not.toHaveProperty('capo');
  });
});

/** The sentences of the reader (video2tab's join.py, engine.py, screentab.py and strung.py), word for word. */
const OTHER = 'The neck was read, but the notes would lie better under the hand if all strings were tuned half a step down. Check the tuning first: if it is another one, every fret here is wrong.';
const FOUND = 'Nobody said how the guitar is tuned. The notes fit the hand in the picture only if it is tuned drop D: check that first, and say it if it is another one.';
const UNPLAYABLE = '12 of the notes heard cannot be played with this tuning and capo and are left out: check both.';
const NO_DOUBT = [
  'The neck was read, its numbering is as good as certain, and the hand was seen well for nearly all notes.',
  'The numbering of the frets is as good as certain, but for about 2 in 10 notes the hand was out of sight or hard to make out: those frets are a guess.',
  'The neck was read, but the hand may be written too low or too high on it.',
  'No neck could be read: strings and frets are the ones the sound suggests.',
  'The numbering of the frets is as good as certain, but two guitars sound and one neck was looked at: for the other guitar the frets are a guess.',
  'Something else than one guitar seems to sound too, and there is no splitter to take it out: some notes may be its.',
  'Only the first 0:12 of 0:40 could be read: the file is damaged, or it was not copied whole.',
  'A tab is printed in the picture. Where it fits what is heard, strings and frets are taken from it.',
  'It is written for a capo at fret 2; here the frets are counted from the nut.',
  'A tab that is printed in the picture says the same, or named the string where the hand left a choice.',
  'The hand seems to be elsewhere on the neck, but it is not certain which fret is which.',
  'A tab that is printed in the picture puts many of these notes elsewhere on the neck; here they are where the hand was seen.',
];

describe('a doubt about the tuning', () => {
  const said = (fretsWords: string) => tuningDoubt({ expect: 0.55, fretsWords });
  it('is found in the reader’s words, whole, and nowhere else', () => {
    for (const s of [OTHER, FOUND, UNPLAYABLE]) expect(said(s)).toEqual({ doubt: s.slice(0, -1), trust: 'a draft · about 5 notes in 10 right' });
    for (const s of [...NO_DOUBT, '']) expect(said(s), s).toBeNull();
  });
  it('is said apart from what else there is to say', () => {
    expect(said([NO_DOUBT[1], UNPLAYABLE, NO_DOUBT[6]].join(' '))).toEqual({
      doubt: UNPLAYABLE.slice(0, -1),
      trust: `a draft · about 5 notes in 10 right · ${NO_DOUBT[1]} ${NO_DOUBT[6].slice(0, -1)}`,
    });
  });
});

describe('what was said, and what the tab goes by', () => {
  const standard = { tuning: [40, 45, 50, 55, 59, 64] };
  const dropD = { tuning: [38, 45, 50, 55, 59, 64] };
  it('agree: nothing to say', () => {
    expect(notHeeded({}, dropD)).toBeNull();
    expect(notHeeded({ tuning: 'drop D', capo: 2 }, { ...dropD, capo: 2 })).toBeNull();
    expect(notHeeded({ tuning: 'standard', capo: 0 }, standard)).toBeNull();
    expect(notHeeded({ tuning: 'E A D G B E' }, standard)).toBeNull();
  });
  it('don’t, with a reader from before it could be told: that is said', () => {
    expect(notHeeded({ tuning: 'drop D', capo: 2 }, standard)).toBe('you said drop D, capo 2, but it was read without knowing that');
    expect(notHeeded({ capo: 3 }, standard)).toBe('you said capo 3, but it was read without knowing that');
  });
});

describe('strikes', () => {
  it('gathers a strum, never two notes of one string', () => {
    const s = strikes([note(1, 0, 3), note(1.02, 1, 2), note(1.04, 1, 3), note(1.3, 0, 3)]);
    expect(s.map((x) => x.notes.length)).toEqual([2, 1, 1]);
  });
  it('finds the one sounding', () => {
    const s = [{ t: 1 }, { t: 2 }, { t: 3 }];
    expect([0, 1, 1.9, 1.997, 3, 9].map((t) => strikeAt(s, t))).toEqual([-1, 0, 0, 1, 2, 2]);
    expect(strikeAt([], 1)).toBe(-1);
  });
  it('says a bend’s size', () => {
    expect([1, 2, 3, 4, 5].map((d) => bendWord({ midi: 60, peak: 60 + d }))).toEqual(['½', 'full', '1½', '2', '2½']);
    expect(bendWord({ midi: 60 })).toBe('');
  });
});

describe('the tape', () => {
  it('runs faster for quick notes, within reason', () => {
    const slow = strikes([0, 1, 2, 3].map((t) => note(t, 2, 5)));
    const quick = strikes(Array.from({ length: 20 }, (_, i) => note(i / 8, 2, 12)));
    expect(paceOf(slow, 200)).toBe(90);
    expect(paceOf(quick, 400)).toBeGreaterThan(8 * 16);
    expect(paceOf(quick, 150)).toBe(150);
    expect(paceOf([], 200)).toBe(90);
  });
  it('links a hammer-on, a pull-off and a slide to the note before on their string', () => {
    const l = links(strikes([note(0, 2, 5), note(0.2, 2, 7, { how: 'hammer' }), note(0.4, 2, 5, { how: 'pull' }), note(0.5, 3, 5), note(0.6, 2, 3, { how: 'slide' }), note(9, 2, 7, { how: 'hammer' })]));
    expect(l.map((x) => [x.how, x.from, x.to, x.up])).toEqual([
      ['hammer', 0, 0.2, true],
      ['pull', 0.2, 0.4, false],
      ['slide', 0.4, 0.6, false],
      ['hammer', null, 9, true],
    ]);
  });
});

describe('as text', () => {
  it('writes six lines a system, the low string last, a chord in one column', () => {
    const t = tabText(tabOf([note(1, 0, 3), note(1.01, 5, 3), note(1.5, 5, 5, { how: 'hammer' })]), 'riff', 30);
    const rows = t.split('\n').filter((l) => /^[eBGDAE]\|/.test(l));
    expect(rows.map((r) => r[0]).join('')).toBe('eBGDAE');
    expect(rows.every((r) => r.length === 32)).toBe(true);
    expect(rows[0].startsWith('e|3------h5')).toBe(true);
    expect(rows[5].startsWith('E|3---')).toBe(true);
    expect(t).toContain('0:01.0\n');
    expect(t.startsWith('riff\ntuning: standard (E A D G B e)')).toBe(true);
    expect(t).toContain('a draft');
  });
  it('marks slides both ways, bends by the fret they reach, and taps', () => {
    const t = tabText(tabOf([note(0, 3, 5), note(0.5, 3, 7, { how: 'slide' }), note(1, 3, 5, { how: 'slide' }), note(1.5, 3, 7, { how: 'bend', peak: 64 }), note(2, 3, 12, { how: 'tap' })]), 'x');
    const g = t.split('\n').find((l) => l.startsWith('G|'))!;
    expect(g.replace(/-+/g, ' ')).toBe('G|5 /7 \\5 7b9 t12 ');
  });
  it('writes vibrato after the note, whatever else it has, and never over the next one', () => {
    const t = tabText(tabOf([note(0, 3, 7, { vibrato: true }), note(0.05, 3, 12), note(1, 3, 7, { how: 'bend', peak: 64, vibrato: true }), note(2, 3, 9, { how: 'hammer', vibrato: true })]), 'x');
    const g = t.split('\n').find((l) => l.startsWith('G|'))!;
    expect(g.replace(/-+/g, ' ')).toBe('G|7~ 12 7b9~ h9~ ');
    expect(t).toContain('~ vibrato');
  });
  it('starts a new system with its time, and loses no note', () => {
    const tab = madeUpVideoTab();
    const t = tabText(tab, 'x');
    const systems = t.split('\n\n').filter((b) => /^\d+:\d\d\.\d\n/.test(b));
    expect(systems.length).toBeGreaterThan(3);
    const digits = systems.join('\n').split('\n').filter((l) => /^[eBGDAE]\|/.test(l)).join('').match(/(b?)\d+/g)!.filter((d) => !d.startsWith('b'));
    expect(digits.length).toBe(tab.notes.length);
  });
  it('gives each guitar its own part, and strings their own names', () => {
    const t = tabText(tabOf([note(0, 0, 3), note(0, 1, 5, { g: 1 })], { guitars: ['left', 'right'], tuning: [38, 45, 50, 55, 59, 64], tuningName: 'drop D' }), 'x');
    expect(t).toMatch(/\n\nleft\n\n0:00\.0\n[\s\S]*\n\nright\n\n0:00\.0\n/);
    expect(t).toMatch(/\nD\|3/);
    expect(stringNames([39, 44, 49, 54, 58, 63]).join(' ')).toBe('Eb Ab Db Gb Bb eb');
  });
  it('says where the capo sits and how the frets are counted; a tuning without a name by its strings', () => {
    const t = tabText(tabOf([note(1, 0, 3)], { tuning: [36, 43, 50, 55, 57, 62], tuningName: 'otherwise', capo: 2 }), 'x');
    expect(t).toContain('\ntuning: C G D G A d · capo 2, frets counted from the nut · 0:04.0\n');
  });
  it('says so when nothing was heard', () => expect(tabText(tabOf([]), 'x')).toContain('(no notes)'));
});

it('as JSON: the same data, with a name', () => {
  const tab = madeUpVideoTab(8);
  const { name, ...rest } = JSON.parse(tabJson(tab, 'riff'));
  expect(name).toBe('riff');
  expect(rest).toEqual(tab);
});

/* ---------- a small MIDI reader, to check the writer against ---------- */

interface Read {
  tracks: { tick: number; status: number; data: number[] }[][];
  division: number;
}
function readMidi(b: Uint8Array): Read {
  const v = new DataView(b.buffer, b.byteOffset);
  const tag = (at: number) => String.fromCharCode(...b.slice(at, at + 4));
  expect(tag(0)).toBe('MThd');
  const count = v.getUint16(10);
  const tracks: Read['tracks'] = [];
  let at = 14;
  for (let k = 0; k < count; k++) {
    expect(tag(at)).toBe('MTrk');
    const end = at + 8 + v.getUint32(at + 4);
    at += 8;
    const len = () => {
      let n = 0;
      for (;;) {
        const x = b[at++];
        n = (n << 7) | (x & 127);
        if (!(x & 128)) return n;
      }
    };
    const out: Read['tracks'][number] = [];
    let tick = 0;
    while (at < end) {
      tick += len();
      const status = b[at++];
      if (status === 255) {
        const kind = b[at++];
        const n = len();
        out.push({ tick, status, data: [kind, ...b.slice(at, at + n)] });
        at += n;
      } else {
        const n = status >> 4 === 12 ? 1 : 2;
        out.push({ tick, status, data: [...b.slice(at, at + n)] });
        at += n;
      }
    }
    expect(at).toBe(end);
    expect(out[out.length - 1].data[0]).toBe(47);
    tracks.push(out);
  }
  expect(at).toBe(b.length);
  return { tracks, division: v.getUint16(12) };
}

describe('as MIDI', () => {
  it('has every note at its time, and ends each one', () => {
    for (const bpm of [null, 97]) {
      const tab = { ...madeUpVideoTab(), bpm };
      const { tracks, division } = readMidi(tabMidi(tab, 'riff'));
      expect(tracks.length).toBe(2);
      const secs = (tick: number) => (tick / division) * (60 / (bpm ?? 120));
      const ons = tracks[1].filter((e) => e.status >> 4 === 9);
      expect(ons.length).toBe(tab.notes.length);
      const want = tab.notes.map((n) => `${n.midi}@${n.t.toFixed(2)}`).sort();
      expect(ons.map((e) => `${e.data[0]}@${secs(e.tick).toFixed(2)}`).sort()).toEqual(want);
      const sounding = new Map<string, number>();
      for (const e of tracks[1]) {
        const k = `${e.status & 15}`;
        if (e.status >> 4 === 9) {
          expect(sounding.get(k) ?? 0).toBe(0);
          sounding.set(k, 1);
        } else if (e.status >> 4 === 8) sounding.set(k, 0);
      }
      expect([...sounding.values()].every((n) => n === 0)).toBe(true);
    }
  });
  it('bends its own string only, up to the pitch, and lets go after', () => {
    const { tracks } = readMidi(tabMidi(tabOf([note(0, 3, 7, { how: 'bend', peak: 64, off: 1 }), note(1, 3, 5)]), 'x'));
    const wheel = tracks[1].filter((e) => e.status >> 4 === 14);
    expect(new Set(wheel.map((e) => e.status & 15))).toEqual(new Set([3]));
    const value = (e: { data: number[] }) => (((e.data[1] << 7) | e.data[0]) - 8192) / 8192;
    expect(Math.max(...wheel.map(value)) * 12).toBeCloseTo(2, 1);
    expect(value(wheel[wheel.length - 1])).toBe(0);
  });
  it('says vibrato with the modulation wheel, on its own string and only while the note sounds', () => {
    const { tracks } = readMidi(tabMidi(tabOf([note(0, 3, 7, { off: 1, vibrato: true }), note(1, 3, 5, { off: 2 }), note(1, 2, 5, { off: 2 })]), 'x'));
    const wheel = tracks[1].filter((e) => e.status >> 4 === 11 && e.data[0] === 1);
    expect(wheel.map((e) => [e.status & 15, e.data[1]])).toEqual([[3, 64], [3, 0]]);
    const next = tracks[1].findIndex((e) => e.status === 0x93 && e.data[0] === 60);
    expect(tracks[1].indexOf(wheel[1])).toBeLessThan(next);
  });
  it('gives two guitars a track each, and never the drums’ channel', () => {
    const { tracks } = readMidi(tabMidi(tabOf([note(0, 0, 3), note(0, 5, 5, { g: 1 })], { guitars: ['left', 'right'] }), 'x'));
    expect(tracks.length).toBe(3);
    const used = tracks.flat().filter((e) => e.status < 240).map((e) => e.status & 15);
    expect(used).not.toContain(9);
    expect(tracks[2].some((e) => e.status >> 4 === 9 && e.data[0] === 69)).toBe(true);
  });
});
