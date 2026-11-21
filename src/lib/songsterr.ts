/**
 * Reads a Songsterr part (one instrument of a full-song transcription) into the
 * same timed tab as flat.io scores, so it gets the same views and syncing.
 */
import type { Score, ScoreEvent, ScoreMeasure } from './flat';

const TYPE: Record<number, string> = { 1: 'whole', 2: 'half', 4: 'quarter', 8: 'eighth', 16: '16th', 32: '32nd' };

export interface SongsterrTrack {
  index: number;
  name: string;
  instrument: string;
  vocal: boolean;
}

export function songsterrTracks(meta: any): SongsterrTrack[] {
  return (meta?.tracks ?? []).map((t: any, index: number) => ({
    index,
    name: String(t.name ?? t.instrument ?? `Track ${index + 1}`),
    instrument: String(t.instrument ?? ''),
    vocal: !!t.isVocalTrack || String(t.hash ?? '').startsWith('vocals'),
  }));
}

/** "Chris Isaak | Sanken CU-41 | Lead Vocals" → "lead vocals". */
export function partName(name: string) {
  const bits = name.split('|').map((s) => s.trim()).filter(Boolean);
  return (bits.length > 1 ? bits[bits.length - 1] : bits[0] ?? name).toLowerCase();
}

/** Every part's short name, never two alike: a repeated name gets its number ("drums", "drums 2"). */
export function partNames(names: string[]): string[] {
  const short = names.map(partName);
  const seen = new Map<string, number>();
  return short.map((s) => {
    const n = (seen.get(s) ?? 0) + 1;
    seen.set(s, n);
    return n === 1 ? s : `${s} ${n}`;
  });
}

/**
 * Shortens a name to `max` characters by cutting its middle, where names that differ usually
 * agree ("acoustic guitar (left)" → "acoustic…(left)"), so two parts never read the same.
 */
export function middleEllipsis(s: string, max: number): string {
  if (s.length <= max) return s;
  if (max < 3) return s.slice(0, Math.max(0, max));
  const head = Math.ceil((max - 1) / 2);
  const tail = max - 1 - head;
  return `${s.slice(0, head).trimEnd()}…${s.slice(s.length - tail).trimStart()}`;
}

/**
 * Names fitted to `max` characters, still all different: where cutting the middle makes two
 * alike, those keep their ends instead, and if that fails too, their full names.
 */
export function fitNames(names: string[], max: number): string[] {
  const clash = (out: string[], i: number) => out.some((o, j) => j !== i && o === out[i] && names[j] !== names[i]);
  let out = names.map((n) => middleEllipsis(n, max));
  out = out.map((o, i) => (clash(out, i) && names[i].length > max ? '…' + names[i].slice(names[i].length - max + 1).trimStart() : o));
  return out.map((o, i) => (clash(out, i) ? names[i] : o));
}

export function scoreFromSongsterr(meta: any, part: any, partIndex: number): Score {
  const measuresIn: any[] = part?.measures ?? [];
  if (!measuresIn.length) throw new Error('This Songsterr part is empty');
  // Songsterr lists strings high to low, numbered from 0.
  const high: number[] = part.tuning ?? [64, 59, 55, 50, 45, 40];
  const tuning = [...high].reverse();
  const strings = tuning.length;
  const bpm = Number(part.automations?.tempo?.[0]?.bpm) || 100;

  let sig: [number, number] = [4, 4];
  let start = 0;
  const measures: ScoreMeasure[] = [];
  const sections: { measure: number; label: string }[] = [];
  measuresIn.forEach((m, index) => {
    if (Array.isArray(m.signature)) sig = [m.signature[0], m.signature[1]];
    if (m.marker?.text) sections.push({ measure: index, label: String(m.marker.text) });
    const beats = (m.voices?.[0]?.beats ?? []) as any[];
    const events: ScoreEvent[] = [];
    let at = 0;
    for (const b of beats) {
      if (b.graceNote) continue;
      const [n, d] = b.duration ?? [1, 4];
      const dur = (4 * n) / d;
      const notes = (b.notes ?? [])
        .filter((x: any) => !x.rest && typeof x.fret === 'number' && typeof x.string === 'number')
        .map((x: any) => ({ string: strings - 1 - x.string, fret: x.fret, tied: !!x.tie, slide: !!x.slide, dead: !!x.dead }));
      events.push({ t: start + at, dur, notes, rest: !notes.length, type: TYPE[b.type] ?? 'quarter', dots: b.dots ?? 0, beam: b.beamStart ? 'begin' : b.beamStop ? 'end' : undefined });
      at += dur;
    }
    // The pickup (and an incomplete last bar) are as long as what's in them.
    const full = (4 * sig[0]) / sig[1];
    const length = index === 0 && part.anacrusis ? at || full : Math.max(at, index === measuresIn.length - 1 ? at : full) || full;
    // Beams in between a begin and an end continue.
    let open = false;
    for (const e of events) {
      if (e.beam === 'begin') open = true;
      else if (e.beam === 'end') open = false;
      else if (open) e.beam = 'continue';
    }
    measures.push({ index, number: String(index + (part.anacrusis ? 0 : 1)), start, beats: length, events });
    start += length;
  });

  return {
    id: `songsterr-${meta?.songId}-${partIndex}`,
    title: String(meta?.title ?? ''),
    artist: String(meta?.artist ?? ''),
    subtitle: '',
    arranger: String(meta?.author?.name ?? ''),
    bpm,
    beatsPerBar: sig[0],
    beatType: sig[1],
    tuning,
    measures,
    totalBeats: start,
    sections,
    source: { name: 'Songsterr', url: `https://www.songsterr.com/a/wsa/song-tab-s${meta?.songId}t${partIndex}` },
    tracks: songsterrTracks(meta).map(({ index, name, vocal }) => ({ index, name, vocal })),
    part: partIndex,
    melody: songsterrTracks(meta)[partIndex]?.vocal ? 'voice' : 'instrument',
    tempoIsReal: true,
  };
}
