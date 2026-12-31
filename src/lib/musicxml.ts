/**
 * Reads a MusicXML tab (.musicxml, or unpacked from .mxl) into the same timed tab as a flat.io score,
 * by writing it as the JSON flat.io answers with (src/lib/flat.ts reads both): the part that has
 * strings and frets, one staff of it, every note at its place in its bar. Repeats aren't played out.
 */
import { scoreFromFlat, type Score } from './flat';
import { kid, kidsOf, parseXml, textOf, type XmlNode } from './xml';

/** As long as a bar may be (quarter notes) and as many as a score may have: more is a slip or a trick in the file, and would never be drawn. */
const MAX_BAR = 256;
const MAX_BARS = 4000;
const damaged = (m: XmlNode, what: string) => new Error(`That file is damaged: bar ${(m.attrs.number ?? '?').slice(0, 8)} has ${what}.`);

export const NO_FRETS = 'This file has notes but no strings and frets, so there is no tab in it.';
export const NO_NOTES = 'There are no notes in that file.';

const STANDARD: Record<'guitar' | 'bass' | 'ukulele', number[]> = { guitar: [40, 45, 50, 55, 59, 64], bass: [28, 33, 38, 43], ukulele: [67, 60, 64, 69] };
const BEAT: Record<string, number> = { whole: 4, half: 2, quarter: 1, eighth: 0.5, '16th': 0.25 };
const all = (n: XmlNode | undefined, ...path: string[]): XmlNode[] => path.reduce<XmlNode[]>((at, name) => at.flatMap((x) => kidsOf(x, name)), n ? [n] : []);
const num = (s: string) => (s === '' ? NaN : Number(s));

/** Where a note sits on the neck, if the file says. */
function fretOf(note: XmlNode): { string: number; fret: number } | null {
  const [string, fret] = ['string', 'fret'].map((x) => num(all(note, 'notations', 'technical', x)[0]?.text.trim() ?? ''));
  return Number.isInteger(string) && Number.isInteger(fret) && string >= 1 && string <= 12 && fret >= 0 && fret <= 36 ? { string, fret } : null;
}
/** A staff's open strings, where the file says them and they can be: a note's name and its octave, each. */
const saysTuning = (details: XmlNode) => {
  const strings = kidsOf(details, 'staff-tuning');
  return strings.length > 0 && strings.every((t) => /^[A-G]$/.test(textOf(t, 'tuning-step')) && /^\d$/.test(textOf(t, 'tuning-octave')) && Math.abs(Number(textOf(t, 'tuning-alter'))) <= 2);
};
const staffOf = (n: XmlNode) => textOf(n, 'staff') || '1';

/** The staff that is the tab: the one with a TAB clef, else the one with the most frets. A part written twice (notes above, tab below) is one tab. */
function tabStaff(measures: XmlNode[]): string {
  const count = new Map<string, number>();
  for (const m of measures) for (const n of kidsOf(m, 'note')) if (fretOf(n)) count.set(staffOf(n), (count.get(staffOf(n)) ?? 0) + 1);
  const clef = measures.flatMap((m) => all(m, 'attributes', 'clef')).find((c) => /^tab$/i.test(textOf(c, 'sign')) && count.has(c.attrs.number ?? '1'));
  return clef ? (clef.attrs.number ?? '1') : ([...count].sort((a, b) => b[1] - a[1])[0]?.[0] ?? '1');
}

const staffTuning = (midi: number[]) => midi.map((m, i) => ({ $line: String(i + 1), 'tuning-octave': String(Math.floor(m / 12) - 1), 'tuning-step': 'C', 'tuning-alter': String(m % 12) }));

/** A file that says no tuning: the instrument's own, with strings below it where a fret is on one. */
function standard(name: string, strings: number): number[] {
  const of = /\bbass\b/i.test(name) ? 'bass' : /\buku/i.test(name) ? 'ukulele' : 'guitar';
  const out = [...STANDARD[strings > 4 && of !== 'guitar' && of !== 'bass' ? 'guitar' : of]];
  while (out.length < strings) out.unshift(out[0] - 5);
  return out;
}

/** The value of a note that is only given a length. */
const typeFor = (beats: number) => (beats >= 4 ? 'whole' : beats >= 2 ? 'half' : beats >= 1 ? 'quarter' : beats >= 0.5 ? 'eighth' : '16th');

interface Bar {
  /** How far the notes and rests reach, in quarter notes. */
  reach: number;
  implicit: boolean;
  tempos: { at: number; bpm: number }[];
  label: string;
}

/** One bar as flat.io writes it, and what flat.io's shape has no place for. */
function bar(m: XmlNode, staff: string, divisions: { now: number }, tuning: number[] | null): { json: object; more: Bar } {
  const attributes: object[] = [];
  const notes: object[] = [];
  const more: Bar = { reach: 0, implicit: m.attrs.implicit === 'yes', tempos: [], label: '' };
  let at = 0;
  let last = 0;
  if (tuning) attributes.push({ 'staff-details': { 'staff-tuning': staffTuning(tuning) } });
  const tempo = (bpm: number) => bpm >= 20 && bpm <= 400 && more.tempos.push({ at: at / divisions.now, bpm: Math.round(bpm * 100) / 100 });
  for (const e of m.kids) {
    const dur = Number(textOf(e, 'duration')) || 0;
    if (dur < 0 || dur / divisions.now > MAX_BAR) throw damaged(m, 'a note of no possible length');
    if (e.name === 'attributes') {
      const div = Number(textOf(e, 'divisions'));
      if (div > 0) divisions.now = div;
      if (!Number.isFinite(divisions.now)) throw damaged(m, 'no possible length');
      const time = kid(e, 'time');
      const beats = textOf(time, 'beats').split('+').reduce((a, b) => a + Number(b), 0);
      const type = Number(textOf(time, 'beat-type'));
      if (beats > 0 && type > 0 && (type > MAX_BAR || (beats * 4) / type > MAX_BAR)) throw damaged(m, 'a time signature that can’t be');
      const own = kidsOf(e, 'staff-details').find((s) => (s.attrs.number ?? '1') === staff && saysTuning(s));
      attributes.push({
        ...(div > 0 ? { divisions: div } : {}),
        ...(beats > 0 && type > 0 ? { time: { beats, 'beat-type': type } } : {}),
        ...(own ? { 'staff-details': { 'staff-tuning': kidsOf(own, 'staff-tuning').map((t) => ({ $line: t.attrs.line, 'tuning-octave': textOf(t, 'tuning-octave'), 'tuning-step': textOf(t, 'tuning-step'), 'tuning-alter': textOf(t, 'tuning-alter') })) } } : {}),
      });
    } else if (e.name === 'backup') at = Math.max(0, at - dur);
    else if (e.name === 'forward') at += dur;
    else if (e.name === 'sound') tempo(num(e.attrs.tempo ?? ''));
    else if (e.name === 'direction') {
      const said = num(kid(e, 'sound')?.attrs.tempo ?? '');
      const mark = all(e, 'direction-type', 'metronome')[0];
      const unit = (BEAT[textOf(mark, 'beat-unit')] ?? 1) * (kid(mark, 'beat-unit-dot') ? 1.5 : 1);
      if (said > 0) tempo(said);
      else if (mark) tempo(num(textOf(mark, 'per-minute')) * unit);
      more.label ||= all(e, 'direction-type', 'rehearsal')[0]?.text.trim().slice(0, 40) ?? '';
    } else if (e.name === 'note') {
      const chord = !!kid(e, 'chord');
      if (!chord) last = at;
      const grace = !!kid(e, 'grace');
      if (!chord && !grace) at += dur;
      more.reach = Math.max(more.reach, at / divisions.now);
      if (more.reach > MAX_BAR) throw damaged(m, 'no possible length');
      if (grace || staffOf(e) !== staff) continue;
      const f = fretOf(e);
      const beams = kidsOf(e, 'beam');
      const slides = [...all(e, 'notations', 'slide'), ...all(e, 'notations', 'glissando')];
      const bends = all(e, 'notations', 'technical', 'bend');
      notes.push({
        '$adagio-location': { timePos: last },
        ...(chord ? { chord: '' } : {}),
        ...(kid(e, 'rest') ? { rest: '' } : {}),
        ...(textOf(kid(e, 'notehead') ? e : undefined, 'notehead') === 'x' ? { $dead: 'yes' } : {}),
        duration: dur,
        type: textOf(e, 'type') || typeFor(dur / divisions.now),
        ...(kid(e, 'dot') ? { dot: kidsOf(e, 'dot').map(() => '') } : {}),
        ...(beams.length ? { beam: beams.map((b) => ({ content: b.text.trim() })) } : {}),
        ...(kid(e, 'tie') ? { tie: kidsOf(e, 'tie').map((t) => ({ $type: t.attrs.type })) } : {}),
        notations: {
          ...(f ? { technical: { string: f.string, fret: f.fret, ...(bends.length ? { bend: bends.map((b) => ({ 'bend-alter': String(Math.min(24, Number(textOf(b, 'bend-alter')) || 0)), ...(kid(b, 'release') ? { release: '' } : {}) })) } : {}) } } : {}),
          ...(slides.length ? { slide: slides.map((s) => ({ $type: s.attrs.type })) } : {}),
        },
      });
    }
  }
  return { json: { $number: m.attrs.number, attributes, note: notes }, more };
}

/** The tab in a MusicXML file. `part`: which of its parts with frets; the first by default. */
export function scoreFromMusicXml(id: string, src: string, part = 0): Score {
  let root: XmlNode;
  try {
    root = parseXml(src);
  } catch {
    throw new Error('That file is damaged, or isn’t MusicXML.');
  }
  if (root.name === 'score-timewise') throw new Error('That file is MusicXML by time, not by part. Save it as “partwise” MusicXML.');
  if (root.name !== 'score-partwise') throw new Error('That file isn’t MusicXML.');

  const listed = kidsOf(kid(root, 'part-list'), 'score-part');
  const parts = kidsOf(root, 'part')
    .map((p, i) => {
      const about = listed.find((l) => l.attrs.id === p.attrs.id);
      return { measures: kidsOf(p, 'measure'), name: textOf(about, 'part-name') || `Part ${i + 1}`, instrument: textOf(about, 'score-instrument', 'instrument-name') };
    })
    .filter((p) => p.measures.some((m) => kidsOf(m, 'note').some(fretOf)));
  if (!parts.length) throw new Error(NO_FRETS);
  const index = parts[part] ? part : 0;
  const { measures, name, instrument } = parts[index];

  if (measures.length > MAX_BARS) throw new Error(`That file has over ${MAX_BARS.toLocaleString('en')} bars, too many for one song.`);
  const staff = tabStaff(measures);
  let strings = 0;
  for (const m of measures) for (const n of kidsOf(m, 'note')) if (staffOf(n) === staff) strings = Math.max(strings, fretOf(n)?.string ?? 0);
  const details = measures.flatMap((m) => all(m, 'attributes', 'staff-details')).filter((s) => (s.attrs.number ?? '1') === staff);
  const own = details.find(saysTuning);
  // A tuning with fewer strings than the notes use can't be read by it.
  const tuning = own && kidsOf(own, 'staff-tuning').length >= strings ? null : standard(`${name} ${instrument}`, strings);
  if (tuning) for (const m of measures) for (const a of kidsOf(m, 'attributes')) a.kids = a.kids.filter((k) => k.name !== 'staff-details');
  const divisions = { now: 1 };
  const bars = measures.map((m, i) => bar(m, staff, divisions, i === 0 ? tuning : null));

  const creator = all(root, 'identification', 'creator').find((c) => (c.attrs.type ?? 'composer') === 'composer');
  const first = bars.flatMap((b) => b.more.tempos)[0]?.bpm;
  const flat = scoreFromFlat(
    id,
    { title: textOf(root, 'work', 'work-title') || textOf(root, 'movement-title') || 'Untitled', composer: creator?.text.trim() ?? '', subtitle: '', mainTempoQpm: first },
    { 'score-partwise': { part: { measure: bars.map((b) => b.json) } } },
  );

  // A pickup is as long as its notes, not as its time signature; a bar with more in it is as long as that.
  let start = 0;
  const fitted = flat.measures.map((m, i) => {
    const { reach, implicit } = bars[i].more;
    const beats = reach > m.beats + 1e-6 || ((implicit || i === 0) && reach > 0 && reach < m.beats - 1e-6) ? reach : m.beats;
    const out = { ...m, start, beats, events: m.events.map((e) => ({ ...e, t: e.t - m.start + start })) };
    start += beats;
    return out;
  });
  const tempoMap = bars.flatMap((b, i) => b.more.tempos.map((t) => ({ beat: fitted[i].start + t.at, bpm: t.bpm }))).filter((t, i, a) => i === 0 || t.bpm !== a[i - 1].bpm);
  const sections = bars.flatMap((b, i) => (b.more.label ? [{ measure: i, label: b.more.label }] : []));
  const capo = Math.min(12, Math.max(0, ...details.map((d) => Number(textOf(d, 'capo')) || 0)));
  const { source: _flat, ...rest } = flat;
  return {
    ...rest,
    measures: fitted,
    totalBeats: start,
    melody: 'instrument',
    instrument: instrument || name,
    ...(capo ? { capo } : {}),
    ...(tempoMap.length > 1 ? { tempoMap } : {}),
    ...(sections.length ? { sections } : {}),
    tracks: parts.map((p, i) => ({ index: i, name: p.name, vocal: false })),
    part: index,
  };
}
