/**
 * Reads a Guitar Pro 6, 7 or 8 file into the same timed tab as a MusicXML one (src/lib/musicxml.ts). All
 * three hold one XML file, score.gpif: a list of tracks, a list of bars for all of them, and under those
 * lists of bars, voices, beats, notes and rhythms that name each other by number.
 *
 * Repeats and their endings are played out, so the tab runs as long as the song does. Jumps (da capo, coda)
 * aren't. Left out, because a Score has no place for it: grace notes, hammer-ons and pull-offs, vibrato,
 * palm mutes, harmonics, slides into or out of nowhere, the whammy bar, strokes, dynamics, fingers, chord
 * names, a capo on some of the strings, and the words.
 */
import { prevailingSignature, type Score, type ScoreEvent, type ScoreMeasure, type ScoreNote } from './flat';
import { gpifFromGpx, isGpx } from './gpx';
import { NO_FRETS } from './musicxml';
import { kid, kidsOf, parseXml, textOf, type XmlNode } from './xml';
import { unzip, zipNames } from './zip';

const SCORE = 'Content/score.gpif';
export const MAX_GPIF = 30 * 1024 * 1024;
/** More than a long song with every instrument has. Each is a small object once read. */
const MAX_TAGS = 2_000_000;
/** As long as a bar may be (quarter notes), as many as a song may have once its repeats are played, and as many beats and notes as one part may. */
const MAX_BAR = 256;
const MAX_BARS = 4000;
const MAX_NOTES = 200_000;
const EPS = 1e-6;

const VALUE: Record<string, [beats: number, type: string]> = {
  Long: [16, 'long'],
  DoubleWhole: [8, 'breve'],
  Whole: [4, 'whole'],
  Half: [2, 'half'],
  Quarter: [1, 'quarter'],
  Eighth: [0.5, 'eighth'],
  '16th': [0.25, '16th'],
  '32nd': [0.125, '32nd'],
  '64th': [0.0625, '64th'],
  '128th': [0.03125, '128th'],
  '256th': [0.015625, '256th'],
};
/** What a tempo counts: an eighth, a quarter, a dotted quarter, a half, a dotted half. */
const TEMPO_UNIT = [1, 0.5, 1, 1.5, 2, 3];
/** General MIDI's guitars and basses, from number 24: Guitar Pro 6 names an instrument by it. */
const GM = [
  ['Acoustic Guitar (nylon)', 'Acoustic Guitar (steel)', 'Electric Guitar (jazz)', 'Electric Guitar (clean)', 'Electric Guitar (muted)', 'Overdriven Guitar', 'Distortion Guitar', 'Guitar Harmonics'],
  ['Acoustic Bass', 'Electric Bass (finger)', 'Electric Bass (pick)', 'Fretless Bass', 'Slap Bass 1', 'Slap Bass 2', 'Synth Bass 1', 'Synth Bass 2'],
].flat();

const damaged = (bar: number, what: string) => new Error(`That file is damaged: bar ${bar + 1} has ${what}.`);
const tooLong = () => new Error('That file has too many notes for one song.');
const words = (s: string) => s.split(/\s+/).filter(Boolean);
const whole = (s: string | undefined) => (s !== undefined && /^\d{1,6}$/.test(s.trim()) ? Number(s) : NaN);
const prop = (n: XmlNode | undefined, name: string) => kid(n, 'Properties')?.kids.find((p) => p.name === 'Property' && p.attrs.name === name);
const on = (n: XmlNode, name: string) => !!kid(prop(n, name), 'Enable');
const byId = (root: XmlNode, list: string, item: string) => new Map(kidsOf(kid(root, list), item).map((n) => [n.attrs.id, n]));

/** `find`, asked once for each name. */
function once<T>(find: (id: string) => T): (id: string) => T {
  const known = new Map<string, T>();
  return (id) => {
    if (!known.has(id)) known.set(id, find(id));
    return known.get(id)!;
  };
}

/** What a bar of the song says for every part. */
export interface RepeatBar {
  start?: boolean;
  /** How many times it is played in all, where a repeat ends here. */
  end?: number;
  /** The times round this bar is for (1, 2 …), where it is an ending. */
  endings?: number[];
}

/**
 * The bars in the order they are played, by index. `max`: how many that may be; undefined for more.
 * A song whose signs would leave a bar out altogether is played as it is written.
 */
export function playedBars(bars: RepeatBar[], max: number): number[] | undefined {
  const marks = bars.map((b) => (b.endings?.length ? b.endings : null));
  // An ending of several bars may be marked on its first only: it runs to the repeat sign when the next ending starts right after that.
  for (let i = 0; i < bars.length; i++) {
    if (!marks[i] || bars[i].end) continue;
    let e = i + 1;
    while (e < bars.length && !marks[e] && !bars[e].start && !bars[e].end) e++;
    if (e < bars.length && !marks[e] && !bars[e].start && marks[e + 1]) marks.fill(marks[i], i + 1, e + 1);
    i = e - 1;
  }
  const last = marks.map((m) => Math.max(0, ...(m ?? [])));
  const out: number[] = [];
  let [from, time, closed] = [0, 1, 0];
  const again = (i: number) => ([from, time] = [i, 1]);
  for (let i = 0; i < bars.length; i++) {
    const mark = marks[i];
    if (mark && !mark.includes(time)) continue;
    // A new repeat starts: at its sign, or after the last ending of the one before.
    if ((bars[i].start && i !== from) || (time > 1 && i > closed && !mark && marks[i - 1])) again(i);
    out.push(i);
    if (out.length > max) return undefined;
    const end = bars[i].end;
    if (!end) continue;
    let times = end;
    for (let j = from; j < bars.length && !(j > from && bars[j].start) && (j <= i || marks[j]); j++) times = Math.max(times, last[j]);
    if (time < times) {
      time++;
      closed = i;
      i = from - 1;
    } else again(i + 1);
  }
  return new Set(out).size === bars.length ? out : bars.map((_, i) => i);
}

interface Note extends ScoreNote {
  /** Where it ends, in quarter notes from the top of its bar. */
  end: number;
}
interface Event extends Omit<ScoreEvent, 'notes'> {
  notes: Note[];
}
interface Bar {
  events: Event[];
  /** How far its notes and rests reach. */
  reach: number;
}

/** A bend's height in whole steps, and whether it comes down again. The file has hundredths of one. */
function bendOf(note: XmlNode): Pick<ScoreNote, 'bend' | 'bendBack'> {
  if (!on(note, 'Bended')) return {};
  const [first, middle, last] = ['Origin', 'Middle', 'Destination'].map((x) => Number(textOf(prop(note, `Bend${x}Value`), 'Float')) || 0);
  const up = Math.min(1200, Math.max(first, middle, last));
  return up > 0 ? { bend: up / 100, ...(last < up - 1 ? { bendBack: true } : {}) } : {};
}

/** A note on the neck, or null for one that isn't (a drum, a piano). String 0 is the lowest here as in the file. */
function noteOf(note: XmlNode): Omit<Note, 'end'> | null {
  const [string, fret] = [whole(textOf(prop(note, 'String'), 'String')), whole(textOf(prop(note, 'Fret'), 'Fret'))];
  if (!(string < 12 && fret <= 36)) return null;
  return {
    string,
    fret,
    tied: kid(note, 'Tie')?.attrs.destination === 'true',
    // 1 and 2 go to the next note; the rest come from, or go to, no note at all.
    slide: ((whole(textOf(prop(note, 'Slide'), 'Flags')) || 0) & 3) > 0,
    ...(on(note, 'Muted') ? { dead: true } : {}),
    ...bendOf(note),
  };
}

/** A rhythm's length in quarter notes, its name and its dots; null for one that can't be. */
function rhythmOf(r: XmlNode | undefined): { dur: number; type: string; dots: number } | null {
  const value = r && VALUE[textOf(r, 'NoteValue')];
  if (!value) return null;
  const dots = kid(r, 'AugmentationDot') ? whole(kid(r, 'AugmentationDot')?.attrs.count ?? '1') : 0;
  if (!(dots <= 4)) return null;
  let dur = value[0] * (2 - 0.5 ** dots);
  for (const t of ['PrimaryTuplet', 'SecondaryTuplet'].flatMap((x) => kidsOf(r, x))) {
    const [num, den] = [whole(t.attrs.num), whole(t.attrs.den)];
    if (!(num > 0 && den > 0 && num <= 64 && den <= 64)) return null;
    dur *= den / num;
  }
  return { dur, type: value[1], dots };
}

/** Joins the short notes of each beat (of three eighths in 6/8 and its like) under a beam: the file leaves that to its reader. */
function beam(events: Event[], [beats, type]: [number, number]) {
  const group = type >= 8 && beats % 3 === 0 ? 12 / type : 1;
  const joins = (a: Event | undefined, b: Event | undefined) =>
    !!a && !!b && [a, b].every((e) => !e.rest && e.dur < 1 && VALUE.Quarter[1] !== e.type) && Math.floor(a.t / group + EPS) === Math.floor(b.t / group + EPS) && b.t - a.t - a.dur < EPS;
  events.forEach((e, i) => {
    const [before, after] = [joins(events[i - 1], e), joins(e, events[i + 1])];
    if (before || after) e.beam = before && after ? 'continue' : before ? 'end' : 'begin';
  });
}

interface Part {
  /** Which of a bar's staves it is. */
  at: number;
  name: string;
  instrument: string;
  tuning: number[];
  capo: number;
}

/** Every staff of the file in the order its bars list them; `tuning` is empty where it isn't a tab. */
function partsOf(root: XmlNode, staves: number): Part[] {
  const tracks = byId(root, 'Tracks', 'Track');
  const order = words(textOf(root, 'MasterTrack', 'Tracks'));
  const listed = order.length === tracks.size && new Set(order).size === order.length && order.every((id) => tracks.has(id)) ? order.map((id) => tracks.get(id)!) : [...tracks.values()];
  // Guitar Pro 6 keeps a staff's tuning on its track, and says a piano's two staves in the instrument's name.
  const of = (t: XmlNode) => {
    const own = kidsOf(kid(t, 'Staves'), 'Staff');
    return own.length ? own : /-gs$|grandstaff$/i.test(kid(t, 'Instrument')?.attrs.ref ?? '') ? [t, t] : [t];
  };
  const parts: Part[] = [];
  let all = listed.map((t) => ({ t, staves: of(t) }));
  if (all.reduce((n, x) => n + x.staves.length, 0) !== staves && listed.length === staves) all = all.map((x) => ({ ...x, staves: x.staves.slice(0, 1) }));
  if (all.reduce((n, x) => n + x.staves.length, 0) !== staves) throw new Error('That file is damaged: its bars don’t match its parts.');
  all.forEach(({ t, staves: own }, i) => {
    const midi = kid(t, 'GeneralMidi');
    const instrument = textOf(t, 'InstrumentSet', 'Name') || GM[whole(textOf(midi, 'Program')) - 24] || '';
    const drums = /drum|percussion/i.test(`${textOf(t, 'InstrumentSet', 'Type')} ${midi?.attrs.table ?? ''}`);
    const name = (textOf(t, 'Name') || textOf(t, 'ShortName') || instrument || `Part ${i + 1}`).replace(/\s+/g, ' ').slice(0, 120);
    own.forEach((s, k) => {
      const pitches = words(textOf(prop(s, 'Tuning'), 'Pitches')).map(whole);
      parts.push({
        at: parts.length,
        name: k ? `${name}, staff ${k + 1}` : name,
        instrument,
        tuning: !drums && pitches.length <= 12 && pitches.every((p) => p > 0 && p < 128) ? pitches : [],
        capo: Math.min(12, whole(textOf(prop(s, 'CapoFret'), 'Fret')) || 0),
      });
    });
  });
  return parts;
}

/** The tab in a score.gpif. `part`: which of its parts with frets; the first by default. */
export function scoreFromGpif(id: string, src: Uint8Array, part = 0): Score {
  let tags = 0;
  for (let i = 0; i < src.length; i++) if (src[i] === 60) tags++;
  if (src.length > MAX_GPIF || tags > MAX_TAGS) throw tooLong();
  let root: XmlNode;
  try {
    root = parseXml(new TextDecoder().decode(src));
  } catch {
    throw new Error('That file is damaged or locked.');
  }
  if (root.name !== 'GPIF') throw new Error('That file isn’t a Guitar Pro tab.');

  const masters = kidsOf(kid(root, 'MasterBars'), 'MasterBar');
  if (!masters.length) throw new Error('That file is damaged: there is no score in it.');
  const tooMany = () => new Error(`That file has over ${MAX_BARS.toLocaleString('en')} bars, too many for one song.`);
  if (masters.length > MAX_BARS) throw tooMany();
  const [bars, voices, beats, notes, rhythms] = [byId(root, 'Bars', 'Bar'), byId(root, 'Voices', 'Voice'), byId(root, 'Beats', 'Beat'), byId(root, 'Notes', 'Note'), byId(root, 'Rhythms', 'Rhythm')];
  const refs = masters.map((m) => words(textOf(m, 'Bars')));

  const staves = partsOf(root, refs[0].length);
  // A voice, a beat or a note can be named many times over: each is read once, whatever its size.
  const voicesIn = once((b) => words(textOf(bars.get(b), 'Voices')).filter((v) => v !== '-1').slice(0, 8));
  const beatsIn = once((v) => (voices.has(v) ? words(textOf(voices.get(v), 'Beats')) : null));
  const beatOf = once((b) => {
    const beat = beats.get(b);
    const rhythm = rhythmOf(rhythms.get(kid(beat, 'Rhythm')?.attrs.ref ?? ''));
    return beat && rhythm ? { rhythm, grace: !!kid(beat, 'GraceNotes'), notes: words(textOf(beat, 'Notes')) } : null;
  });
  const onNeck = once((n) => (notes.has(n) ? noteOf(notes.get(n)!) : undefined));
  const beatHas = once((b) => !!beatOf(b)?.notes.some(onNeck));
  const voiceHas = once((v) => !!beatsIn(v)?.some(beatHas));
  const barHas = once((b) => voicesIn(b).some(voiceHas));
  const tabbed = new Set<number>();
  for (const r of refs) r.forEach((b, at) => barHas(b) && tabbed.add(at));
  const parts = staves.filter((s) => s.tuning.length && tabbed.has(s.at));
  if (!parts.length) throw new Error(notes.size ? NO_FRETS : 'There are no notes in that file.');
  const index = parts[part] ? part : 0;
  const { at: staff, name, instrument, tuning, capo } = parts[index];

  let read = 0;
  const count = (n = 1) => {
    if ((read += n) > MAX_NOTES) throw tooLong();
  };
  /** One bar of the part. Voices are laid over each other: a note wins over another voice's rest. */
  const barOf = (id: string, i: number): Bar => {
    const at = new Map<number, Event>();
    let reach = 0;
    for (const v of voicesIn(id)) {
      const listed = beatsIn(v);
      if (!listed) throw damaged(i, 'a voice that isn’t there');
      let t = 0;
      for (const b of listed) {
        count();
        const beat = beatOf(b);
        if (!beat) throw damaged(i, 'a note of no possible length');
        if (beat.grace) continue;
        const { rhythm } = beat;
        const end = t + rhythm.dur;
        if (end > MAX_BAR) throw damaged(i, 'no possible length');
        count(beat.notes.length);
        const key = Math.round(t * 1e5);
        let e = at.get(key);
        if (!e) at.set(key, (e = { t, ...rhythm, notes: [], rest: true }));
        if (beat.notes.length && e.rest) Object.assign(e, rhythm, { rest: false });
        for (const n of beat.notes) {
          const on = onNeck(n);
          if (on === undefined) throw damaged(i, 'a note that isn’t there');
          if (on && on.string < tuning.length && !e.notes.some((x) => x.string === on.string)) e.notes.push({ ...on, end });
        }
        t = end;
      }
      reach = Math.max(reach, t);
    }
    return { events: [...at.values()].sort((a, b) => a.t - b.t), reach };
  };

  let sig: [number, number] = [4, 4];
  const pickup = !!kid(root, 'MasterTrack', 'Anacrusis');
  const written: (Bar & { beats: number; sig: [number, number]; label: string })[] = [];
  masters.forEach((m, i) => {
    const time = textOf(m, 'Time');
    if (time) {
      const [n, of] = time.split('/').map(whole);
      if (!(n > 0 && of > 0 && of <= 64 && (n * 4) / of <= MAX_BAR)) throw damaged(i, 'a time signature that can’t be');
      sig = [n, of];
    }
    const id = refs[i][staff] ?? '';
    let bar: Bar = { events: [], reach: 0 };
    if (voicesIn(id).length) {
      bar = barOf(id, i);
      beam(bar.events, sig);
    } else {
      // "The same again" (%), or the last two bars again: nothing is written in it.
      const sign = textOf(bars.get(id), 'SimileMark');
      const again = written[i - (sign === 'Simple' ? 1 : /OfDouble$/.test(sign) ? 2 : NaN)];
      if (again) bar = again;
    }
    const full = (sig[0] * 4) / sig[1];
    // A pickup is as long as its notes; a bar with more in it than its time signature is as long as that.
    const beats = bar.reach > full + EPS || (i === 0 && pickup && bar.reach > 0) ? bar.reach : full;
    written.push({ events: bar.events, reach: bar.reach, beats, sig, label: (textOf(m, 'Section', 'Text') || textOf(m, 'Section', 'Letter')).slice(0, 40) });
  });

  const order = playedBars(
    masters.map((m) => {
      const r = kid(m, 'Repeat')?.attrs;
      return { start: r?.start === 'true', end: r?.end === 'true' ? whole(r.count) || 2 : 0, endings: [...new Set(words(textOf(m, 'AlternateEndings')).map(whole))].filter((n) => n > 0 && n <= 64) };
    }),
    MAX_BARS,
  );
  if (!order) throw tooMany();

  const tempos = kidsOf(kid(root, 'MasterTrack', 'Automations'), 'Automation')
    .filter((a) => textOf(a, 'Type') === 'Tempo')
    .map((a) => {
      const [bpm, unit] = textOf(a, 'Value').split(/\s+/).map(Number);
      return { bar: whole(textOf(a, 'Bar')), at: Math.min(1, Math.max(0, Number(textOf(a, 'Position')) || 0)), bpm: Math.round(bpm * (TEMPO_UNIT[unit] ?? 1) * 100) / 100 };
    })
    .filter((t) => t.bar < masters.length && t.bpm >= 20 && t.bpm <= 400)
    .sort((a, b) => a.bar - b.bar || a.at - b.at)
    .slice(0, 10_000);
  const changes = written.map(() => [] as typeof tempos);
  for (const t of tempos) changes[t.bar].push(t);
  let now = tempos[0]?.bpm ?? 120;
  // Going back in a repeat goes back to the tempo there.
  const tempoAt = changes.map((c) => {
    const was = c[0]?.at === 0 ? c[0].bpm : now;
    now = c[c.length - 1]?.bpm ?? now;
    return was;
  });

  const measures: ScoreMeasure[] = [];
  const sections: { measure: number; label: string }[] = [];
  const tempoMap: { beat: number; bpm: number }[] = [];
  /** What each string last played, and until when: a tie to nothing (a grace note, another ending) is played. */
  const held = new Map<number, { fret: number; end: number }>();
  let start = 0;
  read = 0;
  order.forEach((i, k) => {
    const w = written[i];
    count(w.events.reduce((n, e) => n + 1 + e.notes.length, 0));
    for (const t of [{ at: 0, bpm: tempoAt[i] }, ...changes[i]]) if (tempoMap[tempoMap.length - 1]?.bpm !== t.bpm) tempoMap.push({ beat: start + t.at * w.beats, bpm: t.bpm });
    if (w.label) sections.push({ measure: k, label: w.label });
    const events = w.events.map((e) => ({
      ...e,
      t: start + e.t,
      notes: e.notes.map(({ end, ...n }) => {
        const last = held.get(n.string);
        held.set(n.string, { fret: n.fret, end: start + end });
        return { ...n, tied: n.tied && last?.fret === n.fret && Math.abs(last.end - start - e.t) < 1e-3 };
      }),
    }));
    measures.push({ index: k, number: String(k + (pickup ? 0 : 1)), start, beats: w.beats, events });
    start += w.beats;
  });

  const about = kid(root, 'Score');
  const [beatsPerBar, beatType] = prevailingSignature(order.map((i) => written[i].sig));
  return {
    id,
    title: textOf(about, 'Title') || 'Untitled',
    artist: textOf(about, 'Artist') || textOf(about, 'WordsAndMusic') || textOf(about, 'Music'),
    subtitle: '',
    arranger: '',
    bpm: tempoMap[0].bpm,
    beatsPerBar,
    beatType,
    tuning,
    ...(capo ? { capo } : {}),
    measures,
    totalBeats: start,
    melody: 'instrument',
    instrument: instrument || name,
    ...(tempoMap.length > 1 ? { tempoMap } : {}),
    ...(sections.length ? { sections } : {}),
    tracks: parts.map((p, i) => ({ index: i, name: p.name, vocal: false })),
    part: index,
  };
}

/** The tab in a Guitar Pro 6, 7 or 8 file (.gpx, .gp). */
export async function scoreFromGp(id: string, file: Uint8Array, part = 0): Promise<Score> {
  if (isGpx(file)) return scoreFromGpif(id, gpifFromGpx(file, MAX_GPIF), part);
  if (!zipNames(file).includes(SCORE)) throw new Error('That file is damaged: there is no score in it.');
  return scoreFromGpif(id, await unzip(file, SCORE, MAX_GPIF), part);
}
