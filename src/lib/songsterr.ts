/**
 * Reads a Songsterr part (one instrument of a full-song transcription) into the
 * same timed tab as flat.io scores, so it gets the same views and syncing.
 */
import { prevailingSignature, type Score, type ScoreEvent, type ScoreMeasure } from './flat';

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
    name: String((typeof t.name === 'string' && t.name.trim()) || (typeof t.instrument === 'string' && t.instrument.trim()) || `Track ${index + 1}`),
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

/** What a closed select shows of `s` in `fit` characters: its start, then "…", cut between words when that keeps at least half of the room. */
export function endCut(s: string, fit: number): string {
  if (s.length <= fit) return s;
  const head = s.slice(0, Math.max(0, fit - 1));
  const sp = head.lastIndexOf(' ');
  return `${sp >= fit / 2 ? head.slice(0, sp) : head}…`;
}

/** Short forms of the words part names share ("acoustic guitar" → "ac. gtr"). */
const SHORT: Record<string, string> = {
  acoustic: 'ac.',
  electric: 'el.',
  guitar: 'gtr',
  guitars: 'gtrs',
  vocals: 'vox',
  vocal: 'vox',
  backing: 'bkg',
  rhythm: 'rhy.',
  keyboard: 'keys',
  keyboards: 'keys',
  percussion: 'perc.',
  distortion: 'dist.',
};
const shorten = (w: string) => SHORT[w] ?? (w.length > 4 && /^[a-z]+$/.test(w) ? `${w.slice(0, 3)}.` : w);

/**
 * What the closed part picker shows for each part, given room for `fit` characters: the name
 * itself (cut at its end when too long), unless that cut makes two parts read the same. Then the
 * words those names start with in common are shortened ("acoustic guitar (left)" → "ac. gtr
 * (left)"), and if even that isn't enough, left out ("…(left)"). The open list always shows the
 * full names.
 */
export function closedNames(names: string[], fit: number): string[] {
  const shown = (out: string[]) => out.map((o) => endCut(o, fit));
  const clashing = (out: string[]) => {
    const s = shown(out);
    return names.map((n, i) => s.some((x, j) => j !== i && names[j] !== n && x === s[i]));
  };
  // How many words name i starts with in common with the names it is mistaken for.
  const shared = (i: number, others: number[]) => {
    const w = names[i].split(' ');
    let k = 0;
    for (const j of others) {
      const v = names[j].split(' ');
      let n = 0;
      while (n < w.length - 1 && n < v.length && w[n] === v[n]) n++;
      k = Math.max(k, n);
    }
    return k;
  };
  const step = (out: string[], fix: (i: number, k: number) => string) => {
    const c = clashing(out);
    const s = shown(out);
    return out.map((o, i) => (c[i] ? fix(i, shared(i, names.map((_, j) => j).filter((j) => j !== i && s[j] === s[i]))) : o));
  };
  let out = [...names];
  out = step(out, (i, k) => {
    const w = names[i].split(' ');
    return [...w.slice(0, k).map(shorten), ...w.slice(k)].join(' ');
  });
  out = step(out, (i, k) => (k ? `…${names[i].split(' ').slice(k).join(' ')}` : out[i]));
  // Very little room: the end of the name, which is where parts of one instrument differ.
  out = step(out, (i) => `…${names[i].slice(-Math.max(1, fit - 1)).trimStart()}`);
  // Nothing tells them apart in the room there is: their full names (the hint and the open list say which).
  const c = clashing(out);
  return out.map((o, i) => (c[i] ? names[i] : o));
}

/** Words that say what a part is to a player (kept when a part's name must be short). */
const ROLE_WORDS = /^(lead|rhythm|acoustic|electric|bass|vocals?|drums|percussion|keys|keyboards?|piano|organ|synth|strings|harmony|solo|clean|distortion|overdriven|nylon|slide)$/;

/**
 * What the closed part picker shows for each part, never cut (no "…"): its name if it fits in
 * `fit` characters, else the same without "guitar" ("12-string acoustic rhythm"), then only the
 * words that say its role ("acoustic rhythm", "bass"), then with long words shortened ("ac. rhy."). Each keeps its number or note in brackets ("(left)"); parts
 * that would still read alike are numbered. The open list keeps the full names.
 */
export function faceNames(names: string[], fit: number): string[] {
  const forms = (name: string): string[] => {
    const m = /^(.*?)((?:\s+\d+)?(?:\s*\([^)]*\))?)$/.exec(name)!;
    const words = m[1].split(' ').filter(Boolean);
    const tail = m[2];
    const noGuitar = words.length > 1 ? words.filter((w) => !/^guitars?$/.test(w)) : words;
    const role = noGuitar.filter((w) => ROLE_WORDS.test(w));
    const roleWords = role.length ? role : noGuitar.slice(0, 1);
    const join = (ws: string[]) => `${ws.join(' ')}${tail}`.trim();
    return [join(words), join(noGuitar), join(roleWords), join(noGuitar.map(shorten)), join(roleWords.map(shorten))];
  };
  const all = names.map(forms);
  const out = all.map((f) => f.find((x) => x.length <= fit) ?? f[f.length - 1]);
  // Still alike (two names that differ only in words left out): number them.
  const seen = new Map<string, number>();
  return out.map((o) => {
    const n = (seen.get(o) ?? 0) + 1;
    seen.set(o, n);
    return n === 1 ? o : `${o} ${n}`;
  });
}

/**
 * A tie holds the note before it on the same string. One with nothing to hold (after a rest, or
 * a different fret: a transcription's leftover) would show as an empty held note: it's played.
 */
export function untieOrphans(measures: ScoreMeasure[]) {
  const held = new Map<number, number>();
  for (const m of measures)
    for (const e of m.events) {
      if (e.rest) {
        held.clear();
        continue;
      }
      for (const n of e.notes) {
        if (n.tied && held.get(n.string) !== n.fret) n.tied = false;
        held.set(n.string, n.fret);
      }
    }
}

/** Songsterr's bend: `tone` in hundredths of a whole step, its shape in `points`. */
function bendOf(b: any): { bend?: number; bendBack?: boolean } {
  if (!b) return {};
  const tones: number[] = (Array.isArray(b.points) ? b.points : []).map((p: any) => Number(p.tone) || 0);
  const up = Math.max(Number(b.tone) || 0, ...tones);
  if (up <= 0) return {};
  return { bend: up / 100, ...(tones.length > 1 && tones[tones.length - 1] < up - 1 ? { bendBack: true } : {}) };
}

export function scoreFromSongsterr(meta: any, part: any, partIndex: number): Score {
  const measuresIn: any[] = part?.measures ?? [];
  if (!measuresIn.length) throw new Error('This Songsterr part is empty');
  // Songsterr numbers strings from 0 in its tuning's order: usually high to low, but some parts
  // list it low to high (Hotel California's 'Rhythm Guitar Overdub'). Our strings run low to high.
  const listed: number[] = part.tuning ?? [64, 59, 55, 50, 45, 40];
  const highFirst = listed[0] >= listed[listed.length - 1];
  const tuning = highFirst ? [...listed].reverse() : [...listed];
  const strings = tuning.length;
  const lowIndex = (s: number) => (highFirst ? strings - 1 - s : s);
  const bpm = Number(part.automations?.tempo?.[0]?.bpm) || 100;

  let sig: [number, number] = [4, 4];
  let start = 0;
  const measures: ScoreMeasure[] = [];
  const sections: { measure: number; label: string }[] = [];
  const sigs: [number, number][] = [];
  measuresIn.forEach((m, index) => {
    if (Array.isArray(m.signature)) sig = [m.signature[0], m.signature[1]];
    sigs.push(sig);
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
        .map((x: any) => ({ string: lowIndex(x.string), fret: x.fret, tied: !!x.tie, slide: !!x.slide, dead: !!x.dead, ...bendOf(x.bend) }));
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
  untieOrphans(measures);
  // Tempo changes at the start of the measure they name (quarter-note bpm: an eighth-note marker
  // of 120 is 60 quarters a minute).
  const tempoMap = ((part?.automations?.tempo ?? []) as any[])
    .map((m) => ({ measure: Number(m.measure), bpm: (Number(m.bpm) * 4) / (Number(m.type) || 4) }))
    .filter((m) => m.bpm > 0 && measures[m.measure])
    .sort((a, b) => a.measure - b.measure)
    .map((m) => ({ beat: measures[m.measure].start, bpm: m.bpm }))
    .filter((m, i, a) => i === 0 || m.bpm !== a[i - 1].bpm);

  // Hotel California's last bar is 1/4: the song is in 4/4.
  const [beatsPerBar, beatType] = prevailingSignature(sigs);
  return {
    id: `songsterr-${meta?.songId}-${partIndex}`,
    title: String(meta?.title ?? ''),
    artist: String(meta?.artist ?? ''),
    subtitle: '',
    arranger: String(meta?.author?.name ?? ''),
    bpm,
    beatsPerBar,
    beatType,
    tuning,
    // Songsterr counts frets (and names chords) from the capo; its tuning leaves the capo out.
    ...(Number(part.capo) > 0 ? { capo: Number(part.capo) } : {}),
    measures,
    totalBeats: start,
    sections,
    source: { name: 'Songsterr', url: `https://www.songsterr.com/a/wsa/song-tab-s${meta?.songId}t${partIndex}` },
    tracks: songsterrTracks(meta).map(({ index, name, vocal }) => ({ index, name, vocal })),
    part: partIndex,
    melody: songsterrTracks(meta)[partIndex]?.vocal ? 'voice' : 'instrument',
    tempoIsReal: true,
    ...(tempoMap.length ? { tempoMap } : {}),
    instrument: songsterrTracks(meta)[partIndex]?.instrument ?? '',
  };
}
