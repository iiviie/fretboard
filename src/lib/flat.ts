/**
 * Reads a flat.io score (their JSON flavour of MusicXML) into a timed guitar tab:
 * every note has a string, a fret, a start time and a length in beats.
 */

/**
 * A score's time signature as a musician would name it: the one most of its bars are in (each
 * bar in the signature carried forward from the last one written), not the last one written (a
 * short final bar, "1/4") or a pickup's. A tie goes to the one heard first.
 */
export function prevailingSignature(perBar: [number, number][]): [number, number] {
  const count = new Map<string, { sig: [number, number]; n: number; first: number }>();
  perBar.forEach((sig, i) => {
    const k = sig.join('/');
    const c = count.get(k) ?? { sig, n: 0, first: i };
    c.n++;
    count.set(k, c);
  });
  return [...count.values()].sort((a, b) => b.n - a.n || a.first - b.first)[0]?.sig ?? [4, 4];
}

export interface ScoreNote {
  /** 0 = low E string. */
  string: number;
  fret: number;
  /** Continuation of a tied note: shown muted, not re-plucked. */
  tied: boolean;
  /** A slide starts here and ends on the next note on this string. */
  slide: boolean;
  /** Muted ("x") note: struck with no pitch. */
  dead?: boolean;
  /** Bent up by this many whole steps at most (1 = a full bend). */
  bend?: number;
  /** The bend is let down again before the note ends. */
  bendBack?: boolean;
}

export interface ScoreEvent {
  /** Start, in quarter-note beats from the top of the score. */
  t: number;
  /** Length in quarter-note beats. */
  dur: number;
  notes: ScoreNote[];
  rest: boolean;
  /** Note value: whole, half, quarter, eighth, 16th … */
  type: string;
  dots: number;
  beam?: 'begin' | 'continue' | 'end';
  /** One of three in the time of two. */
  three?: true;
  /** Drawn fainter: made up to go with the song, where the bars beside it were heard (./earScore.ts). */
  faint?: true;
}

export interface ScoreMeasure {
  index: number;
  number: string;
  start: number;
  beats: number;
  events: ScoreEvent[];
}

export interface Score {
  id: string;
  title: string;
  artist: string;
  subtitle: string;
  /** Who wrote this tab on flat.io. */
  arranger: string;
  bpm: number;
  beatsPerBar: number;
  beatType: number;
  /** As it is written, where its beats aren't those: "12/8", counted in four. */
  metre?: string;
  /** MIDI numbers, low string first. */
  tuning: number[];
  /** Frets are counted from this one (a capo): everything sounds this many semitones higher. */
  capo?: number;
  measures: ScoreMeasure[];
  totalBeats: number;
  /** Section names by measure index (Intro, Verse 1…), when the source has them. */
  sections?: { measure: number; label: string }[];
  /** Where it came from, for the credit line. */
  source?: { name: string; url: string };
  /** Other parts of the same transcription (Songsterr). */
  tracks?: { index: number; name: string; vocal: boolean }[];
  part?: number;
  /** Whether this part is a sung melody (align to the voice) or an instrument. */
  melody?: 'voice' | 'instrument';
  /** The notated tempo is the record's real tempo (a full transcription). */
  tempoIsReal?: boolean;
  /** Every tempo change (score beat where it starts, quarter-note bpm), when the source has them. */
  tempoMap?: { beat: number; bpm: number }[];
  /** It has a D.C., D.S. or coda that `measures` don't follow: heard, the song goes on longer than this. */
  jumps?: boolean;
  /** The part's instrument as the source names it ("Distortion Guitar", "Electric Bass (finger)"). */
  instrument?: string;
}

/** The pitch a note sounds at (MIDI): its string, the capo, its fret. */
export const soundingMidi = (score: Pick<Score, 'tuning' | 'capo'>, n: Pick<ScoreNote, 'string' | 'fret'>) => (score.tuning[n.string] ?? 40) + (score.capo ?? 0) + n.fret;

const STEP: Record<string, number> = { C: 0, D: 2, E: 4, F: 5, G: 7, A: 9, B: 11 };
const arr = <T>(x: T | T[] | undefined): T[] => (x === undefined ? [] : Array.isArray(x) ? x : [x]);

function tuningOf(details: any): number[] | null {
  const t = arr<any>(details?.['staff-tuning']);
  if (!t.length) return null;
  return [...t]
    .sort((a, b) => Number(a.$line) - Number(b.$line))
    .map((s) => 12 * (Number(s['tuning-octave']) + 1) + STEP[s['tuning-step']] + (Number(s['tuning-alter']) || 0));
}

/** MusicXML's bend: semitones, with a `release` where it's let down again. */
function flatBend(b: any): { bend?: number; bendBack?: boolean } {
  const all = arr<any>(b);
  const up = Math.max(0, ...all.map((x) => Number(x['bend-alter']) || 0)) / 2;
  return up ? { bend: up, ...(all.some((x) => x.release !== undefined) ? { bendBack: true } : {}) } : {};
}

export function scoreFromFlat(id: string, meta: any, json: any): Score {
  const sp = json?.['score-partwise'];
  if (!sp?.part) throw new Error('Not a flat.io score');
  // The tab part is the one whose notes carry string/fret.
  const parts: any[] = arr(sp.part);
  const part =
    parts.find((p) => arr<any>(p.measure).some((m) => arr<any>(m.note).some((n) => n.notations?.technical?.fret !== undefined))) ?? parts[0];

  let divisions = 1;
  let beats = 4;
  let beatType = 4;
  let tuning = [40, 45, 50, 55, 59, 64];
  let bpm = Number(meta?.mainTempoQpm) || 0;
  let start = 0;
  const measures: ScoreMeasure[] = [];
  const sigs: [number, number][] = [];

  arr<any>(part.measure).forEach((m, index) => {
    for (const a of arr<any>(m.attributes)) {
      if (a.divisions) divisions = Number(a.divisions) || divisions;
      if (a.time) {
        beats = Number(a.time.beats) || beats;
        beatType = Number(a.time['beat-type']) || beatType;
      }
      const t = tuningOf(a['staff-details']);
      if (t) tuning = t;
    }
    sigs.push([beats, beatType]);
    for (const s of arr<any>(m.sound)) if (!bpm && s.$tempo) bpm = Number(s.$tempo) || 0;
    for (const d of arr<any>(m.direction)) {
      const pm = d['direction-type']?.metronome?.['per-minute'];
      if (!bpm && pm) bpm = Number(pm) || 0;
    }

    const length = (beats * 4) / beatType;
    const byTime = new Map<number, ScoreEvent>();
    let cursor = 0;
    let lastStart = 0;
    for (const n of arr<any>(m.note)) {
      if (n.grace) continue;
      const dur = (Number(n.duration) || 0) / divisions;
      const loc = n['$adagio-location']?.timePos;
      const at = n.chord !== undefined ? lastStart : loc !== undefined ? Number(loc) / divisions : cursor;
      lastStart = at;
      if (n.chord === undefined) cursor = at + dur;

      let ev = byTime.get(at);
      if (!ev) {
        ev = { t: start + at, dur, notes: [], rest: true, type: n.type ?? 'quarter', dots: arr(n.dot).length };
        byTime.set(at, ev);
      }
      const beam = arr<any>(n.beam)[0];
      if (beam?.content && !ev.beam) ev.beam = beam.content;
      if (n.rest !== undefined) continue;
      if (ev.rest) {
        // A sounding note wins over a rest in another voice at the same time.
        ev.rest = false;
        ev.dur = dur;
        ev.type = n.type ?? ev.type;
        ev.dots = arr(n.dot).length;
      }
      const tech = n.notations?.technical;
      if (tech?.fret === undefined || tech?.string === undefined) continue;
      const stringNo = Number(tech.string);
      const slides = arr<any>(n.notations?.slide).concat(arr<any>(n.notations?.glissando));
      ev.notes.push({
        string: tuning.length - stringNo,
        fret: Number(tech.fret),
        tied: arr<any>(n.tie).some((x) => x.$type === 'stop'),
        slide: slides.some((x) => x.$type === 'start'),
        // Said by src/lib/musicxml.ts only: flat.io has no such field.
        ...(n.$dead ? { dead: true } : {}),
        ...flatBend(tech.bend),
      });
    }
    const events = [...byTime.entries()].sort((a, b) => a[0] - b[0]).map(([, e]) => e);
    measures.push({ index, number: String(m.$number ?? index + 1), start, beats: length, events });
    start += length;
  });

  const prevailing = prevailingSignature(sigs);
  const credit = (type: string) => arr<any>(sp.credit).find((c) => c['credit-type'] === type)?.['credit-words'];
  return {
    id,
    title: String(meta?.title ?? credit('title') ?? sp.work?.['work-title'] ?? 'Untitled').trim(),
    artist: String(meta?.composer ?? credit('composer') ?? '').trim(),
    subtitle: String(meta?.subtitle ?? credit('subtitle') ?? '').trim(),
    arranger: String(meta?.user?.printableName ?? meta?.user?.username ?? '').trim(),
    bpm: bpm || 90,
    beatsPerBar: prevailing[0],
    beatType: prevailing[1],
    tuning,
    measures,
    totalBeats: start,
    source: { name: 'flat.io', url: `https://flat.io/score/${id}` },
    melody: 'voice',
  };
}

/** flat.io/score/<24-hex id>-slug?sharingKey=… */
export function parseFlatUrl(s: string): { id: string; key?: string } | null {
  try {
    const u = new URL(s.trim());
    if (!/(^|\.)flat\.io$/.test(u.hostname)) return null;
    const m = u.pathname.match(/\/score\/([0-9a-f]{24})/);
    if (!m) return null;
    return { id: m[1], key: u.searchParams.get('sharingKey') ?? undefined };
  } catch {
    return null;
  }
}
