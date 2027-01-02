import { chordPro } from './chordPro';
import { detectKey, instrumentOf, parseTuning, sheetKey, type Instrument, type Key } from './music';
import { parseSheet, uniqueChords, type Section } from './sheet';
import { blockLabels, stringNames } from './tabs';
import { sheetFacts } from './sheetHeader';
import { shapeFromUG, type Shape } from './voicings';

/** One strum slot: Down, Up, muted down/up ("chuck"), or a rest. */
export type Stroke = 'D' | 'U' | 'd' | 'u' | '-';

export interface StrumPattern {
  name: string;
  /** 8 = eighth-note slots, 16 = sixteenth-note slots. */
  division: number;
  strokes: Stroke[];
  bpm?: number;
  triplet?: boolean;
}

export interface Song {
  id: string;
  title: string;
  artist: string;
  type: string;
  key: Key | null;
  keyFromSource: boolean;
  capo: number;
  /** What the sheet is for: chord shapes, tuning and the synth follow it. */
  instrument: Instrument;
  tuningName: string;
  tuning: number[];
  bpm: number;
  /** Nothing on the page said a tempo: `bpm` is a guess (the page asks /api/related for the song's own). */
  bpmGuess?: boolean;
  beatsPerBar: number;
  /** As it is written, where that isn't so many quarter notes: "12/8". */
  metre?: string;
  difficulty: string;
  rating: number;
  votes: number;
  sections: Section[];
  shapes: Record<string, Shape>;
  strumming: StrumPattern[];
  source: { kind: 'demo' } | { kind: 'own'; id: string } | { kind: 'ear'; /** The page of the sheet whose place it takes. */ sheet: string | null } | { kind: 'ug'; url: string; versions: { url: string; version: number; rating: number; votes: number; type: string; part?: string; live?: boolean }[] };
  /** For demo songs we can't play a recording of; true for public-domain tunes. */
  demo?: boolean;
}

/** UG encodes strum slots as numbers: 1 down, 101 up, 2/102 muted, 202 (and others) rest. */
export function strokeFromUG(n: number): Stroke {
  if (n === 1) return 'D';
  if (n === 101) return 'U';
  if (n === 2) return 'd';
  if (n === 102) return 'u';
  return '-';
}

export function patternFromString(name: string, pattern: string, division = 8, bpm?: number): StrumPattern {
  return { name, division, bpm, strokes: pattern.replace(/\s/g, '').split('') as Stroke[] };
}

export const COMMON_PATTERNS: StrumPattern[] = [
  patternFromString('Folk / pop (D DU UDU)', 'D-DU-UDU'),
  patternFromString('All downs (beginner)', 'D-D-D-D-'),
  patternFromString('Eighths', 'DUDUDUDU'),
  patternFromString('Rock (D D DU D DU)', 'D-D-DUDU'),
  patternFromString('Reggae chop', '-d-d-d-d'),
  patternFromString('Waltz 3/4 (D DU DU)', 'D-DUDU'),
];

/** One strum a beat: for the metres no common pattern is of, two beats of three eighths or a bar of five. */
const eachBeat = (beats: number): StrumPattern => ({ name: 'Each beat', division: 4, strokes: Array.from({ length: beats }, () => 'D' as const) });
/** The patterns a song may be strummed in: its own first, then the common ones that fill its bar, in its feel. */
export function patternsFor(song: Pick<Song, 'strumming' | 'beatsPerBar' | 'metre'>): StrumPattern[] {
  // (Only where the metre is written down is it known that the beats are of three, or that the bar isn't of four.)
  if (song.metre && !/^[34]\/4$/.test(song.metre)) return [...song.strumming, eachBeat(song.beatsPerBar)];
  return [...song.strumming, ...COMMON_PATTERNS.filter((p) => (song.beatsPerBar === 3 ? p.strokes.length === 6 : p.strokes.length % 4 === 0))];
}

export interface RawTab {
  url: string;
  song: string;
  artist: string;
  type: string;
  rating: number;
  votes: number;
  key: string;
  capo: number;
  tuning: string;
  difficulty: string;
  content: string;
  applicature: Record<string, any[]>;
  strummings: any[];
  versions: { url: string; version: number; rating: number; votes: number; type: string; part?: string; live?: boolean }[];
}

const STANDARD_NAME: Record<Instrument, string> = { guitar: 'E A D G B E', ukulele: 'G C E A', bass: 'E A D G' };

export function songFromUG(raw: RawTab): Song {
  const sections = parseSheet(raw.content);
  const instrument = instrumentOf(raw.type);
  const tuning = parseTuning(raw.tuning, instrument);
  // UG's tuning field falls back to the guitar's; a ukulele or bass page then has its own standard.
  const tuningName = instrument !== 'guitar' && raw.tuning?.trim().split(/\s+/).length === 6 ? STANDARD_NAME[instrument] : raw.tuning || STANDARD_NAME[instrument];
  const shapes: Record<string, Shape> = {};
  for (const [name, list] of Object.entries(raw.applicature ?? {})) {
    const s = Array.isArray(list) ? shapeFromUG(list[0], tuning.length) : null;
    if (s) shapes[name] = s;
  }
  const strumming: StrumPattern[] = (raw.strummings ?? [])
    .filter((s: any) => Array.isArray(s.measures) && s.measures.length)
    .map((s: any) => ({
      name: s.part || 'Pattern',
      division: Number(s.denuminator) || 8,
      bpm: Number(s.bpm) || undefined,
      triplet: !!s.is_triplet,
      strokes: s.measures.map((m: any) => strokeFromUG(Number(m.measure))),
    }));
  // Song.key is in the shapes' terms; UG's tonality is usually the sounding key (see sheetKey).
  const { key, fromSource } = sheetKey(raw.key, raw.capo || 0, detectKey(uniqueChordsInOrder(sections)));
  const strumBpm = strumming.find((s) => s.bpm)?.bpm;
  const bpm = strumBpm ?? 90;
  const triple = strumming[0] && strumming[0].strokes.length % 3 === 0 && strumming[0].strokes.length % 4 !== 0;
  return {
    id: raw.url,
    title: raw.song,
    artist: raw.artist,
    type: raw.type || 'Chords',
    key,
    keyFromSource: fromSource,
    capo: raw.capo || 0,
    instrument,
    tuningName,
    tuning,
    bpm,
    bpmGuess: !strumBpm,
    beatsPerBar: triple ? 3 : 4,
    difficulty: raw.difficulty,
    rating: raw.rating,
    votes: raw.votes,
    sections,
    shapes,
    strumming,
    source: { kind: 'ug', url: raw.url, versions: raw.versions ?? [] },
  };
}

function uniqueChordsInOrder(sections: Section[]): string[] {
  // Use the whole sequence (not just unique) so frequent chords weigh more.
  const out: string[] = [];
  for (const s of sections)
    for (const l of s.lines) if (l.kind === 'pair' || l.kind === 'chords') l.chords.forEach((c) => out.push(c.chord));
  return out.length ? out : uniqueChords(sections);
}

/** Chords written inside the words ("[G]Hello [C]world"), not "[A]" alone as a section's name. */
const inlineChords = (text: string) =>
  text.split('\n').some((l) => {
    const marked = chordPro(l);
    return marked !== l && (marked.match(/\[ch\]/g)!.length > 1 || marked.replace(/\[ch\].*?\[\/ch\]/g, '').trim() !== '');
  });

/** What a sheet is, as a page's address and the catalog name it. */
export const sheetView = (sections: Section[]): 'chords' | 'tab' | null => {
  if (sections.some((s) => s.lines.some((l) => l.kind === 'pair' || l.kind === 'chords'))) return 'chords';
  return sections.some((s) => s.lines.some((l) => l.kind === 'tab')) ? 'tab' : null;
};

/** The strings a text tab's own lines name, low string first: a bass's, a ukulele's, a guitar's with one tuned down. '' where they name none, or not the same ones all through. */
function namedStrings(sections: Section[]): string {
  const said = new Set(sections.flatMap((s) => s.lines.flatMap((l) => (l.kind === 'tab' ? [stringNames(blockLabels(l.lines))?.join(' ') ?? ''] : []))));
  return said.size === 1 ? [...said][0] : '';
}
/** What these strings are on: chord shapes follow it. */
const strungAs = (tuning: number[]): Instrument => (tuning.join() === '67,60,64,69' ? 'ukulele' : tuning.length < 6 && tuning[0] < 40 ? 'bass' : 'guitar');

/**
 * A chord sheet or text tab somebody pasted or dropped (src/lib/ownTabs.ts): chords over the words,
 * "[G]" inside them, or ASCII tab. What its first lines say (capo, tuning, key, tempo) is taken from
 * them, and they are left out of the words.
 */
export function songFromText(o: { id: string; title: string; artist: string; text: string }): Song {
  const { title, artist, capo, tuning: tuningSaid, key: said, tempo, body } = sheetFacts(o.text);
  const sections = parseSheet(inlineChords(body) ? chordPro(body) : body);
  // (In a chord sheet, a riff's lines say how the riff is strung, not what the chords are played on: TabView.)
  const tuningName = tuningSaid || (sheetView(sections) === 'tab' && namedStrings(sections)) || STANDARD_NAME.guitar;
  const tuning = parseTuning(tuningName);
  const { key, fromSource } = sheetKey(said, capo, detectKey(uniqueChordsInOrder(sections)));
  return {
    id: `own-${o.id}`,
    title: o.title || title || 'Untitled',
    artist: o.artist || artist,
    type: sheetView(sections) === 'tab' ? 'Tab' : 'Chords',
    key,
    keyFromSource: fromSource,
    capo,
    instrument: strungAs(tuning),
    tuningName,
    tuning,
    bpm: tempo ?? 90,
    bpmGuess: tempo === null,
    beatsPerBar: 4,
    difficulty: '',
    rating: 0,
    votes: 0,
    sections,
    shapes: {},
    strumming: [],
    source: { kind: 'own', id: o.id },
  };
}

export interface DemoInput {
  id: string;
  title: string;
  artist: string;
  type: 'Chords' | 'Tab';
  key?: string;
  capo?: number;
  bpm: number;
  beatsPerBar?: number;
  difficulty: string;
  text: string;
  strumming?: StrumPattern[];
}

export function songFromDemo(d: DemoInput): Song {
  const sections = parseSheet(d.text);
  const { key, fromSource } = sheetKey(d.key, d.capo ?? 0, detectKey(uniqueChordsInOrder(sections)));
  return {
    id: d.id,
    title: d.title,
    artist: d.artist,
    type: d.type,
    key,
    keyFromSource: fromSource,
    capo: d.capo ?? 0,
    instrument: 'guitar',
    tuningName: 'E A D G B E',
    tuning: parseTuning(undefined),
    bpm: d.bpm,
    beatsPerBar: d.beatsPerBar ?? 4,
    difficulty: d.difficulty,
    rating: 0,
    votes: 0,
    sections,
    shapes: {},
    strumming: d.strumming ?? [],
    source: { kind: 'demo' },
    demo: true,
  };
}
