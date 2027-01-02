/**
 * The tune of a lead sheet of the Public Domain Song Anthology, note by note as it is written (the chords and words of it are read in ./anthology.ts), with a place on the neck for
 * each note (./fingers.ts), as its file has it (src/lib/tune.ts).
 */
import { lengthOf, type Tune } from '../../src/lib/tune';
import { all, elements, one, said, SEMI, type El, type Sheet } from './anthology';
import { fingers, octaveFor, type Tone } from './fingers';

/** Thirds and eighths of a quarter note both fall on these. The files round a third to a 128th. */
const GRID = 48;
const TYPES: Record<string, string> = { whole: 'w', half: 'h', quarter: 'q', eighth: 'e', '16th': 's', '32nd': 't' };

interface Written {
  /** Quarter notes into its bar, and how long. */
  at: number;
  long: number;
  /** As a file has its length. */
  value: string;
  midi: number | null;
  tied: boolean;
}

const pitch = (n: El) => 12 * (Number(said(n, 'pitch', 'octave')) + 1) + SEMI[said(n, 'pitch', 'step')] + Number(said(n, 'pitch', 'alter') || 0);

/** A note's length in letters: its own, where that is how long it lasts; else the one that is. */
function valueOf(n: El, long: number): string {
  const dots = '.'.repeat(all(n, 'dot').length);
  const own = TYPES[said(n, 'type')];
  const three = said(n, 'time-modification', 'actual-notes') === '3' ? '3' : '';
  const names = [...(own ? [own + dots + three] : []), ...['', '.', '3', '..', '...'].flatMap((x) => Object.values(TYPES).map((v) => v + x))];
  const fits = names.find((v) => Math.abs(lengthOf(v) - long) < 1e-6);
  if (!fits) throw new Error(`no note lasts ${long} quarters`);
  return fits;
}

/** Each written bar's notes and rests. */
function notesOf(part: El): { bars: Written[][]; left: number } {
  let divisions = 1;
  let left = 0;
  /** The note before, and whether a tie goes on from it. */
  let before: { midi: number; goes: boolean } | null = null;
  const bars = all(part, 'measure').map((m) => {
    const out: Written[] = [];
    let at = 0;
    let end = 0;
    const round = (x: number) => Math.round((x / divisions) * GRID) / GRID;
    for (const e of m.in) {
      if (e.name === 'attributes') divisions = Number(said(e, 'divisions')) || divisions;
      else if (e.name === 'backup') at -= Number(said(e, 'duration'));
      else if (e.name === 'forward') at += Number(said(e, 'duration'));
      else if (e.name === 'note') {
        if (one(e, 'grace')) {
          left++;
          continue;
        }
        // (The collection's tunes have one voice. Another one would need another reader.)
        if (one(e, 'chord') || round(at) < round(end)) throw new Error('two notes at once');
        if (round(at) > round(end)) throw new Error('a hole in a bar');
        const from = round(at);
        at += Number(said(e, 'duration'));
        end = at;
        const long = round(at) - from;
        // (A slash is a stroke of the rhythm, of no pitch.)
        const midi = one(e, 'pitch') && said(e, 'notehead') !== 'slash' ? pitch(e) : null;
        const ties = all(e, 'tie').map((t) => t.is.type);
        const tied = midi !== null && ties.includes('stop') && !!before?.goes && before.midi === midi;
        if (midi === null) {
          const r = out[out.length - 1];
          if (r && r.midi === null) r.long += long;
          else out.push({ at: from, long, value: '', midi, tied });
        } else out.push({ at: from, long, value: valueOf(e, long), midi, tied });
        before = midi === null ? null : { midi, goes: ties.includes('start') };
      }
    }
    return out;
  });
  return { bars, left };
}

/** `order`: its written bars as they are played, `unit`: quarter notes in one of its beats (./anthology.ts). Null where there is no tune in it. */
export function readTune(xml: string, { order, unit }: Pick<Sheet, 'order' | 'unit'>): Tune | null {
  const part = one(one(elements(xml), 'score-partwise'), 'part')!;
  const { bars, left } = notesOf(part);
  const tones: Tone[] = [];
  let start = 0;
  for (const b of bars) {
    for (const n of b) if (n.midi !== null) tones.push({ midi: n.midi, t: start + n.at, tied: n.tied });
    start += b.length ? b[b.length - 1].at + b[b.length - 1].long : 0;
  }
  if (!tones.length) return null;
  const by = octaveFor(tones.map((n) => n.midi));
  const places = fingers(tones.map((n) => ({ ...n, midi: n.midi + by })));
  let k = 0;
  const said = bars.map((b) =>
    b
      .map((n) => {
        if (n.midi === null) return `r${Math.round(n.long * GRID)}`;
        const { string, fret } = places[k++];
        return `${n.tied ? '~' : ''}${n.value}${'EADGBe'[string]}${fret}`;
      })
      .join(' '),
  );
  return { v: 1, by, bars: said, order, ...(unit === 1 ? {} : { beat: unit }), ...(left ? { left } : {}) };
}
