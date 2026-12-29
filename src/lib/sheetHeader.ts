/**
 * What a chord sheet says of itself before its music: the capo, the tuning, and in a sheet somebody kept
 * their names, key and tempo too. Read from its first lines, never guessed from audio.
 */
import { parseChord, parseTuning } from './music';
import { textTempo } from './related';
import { isTabLine } from './sheet';

const STANDARD = [40, 45, 50, 55, 59, 64];

/**
 * Semitones a tuning sits from standard, as far as chord names go: every string moved the same
 * way ("Eb Ab Db Gb Bb Eb" → −1, "D G C F A D" → −2); a drop tuning moves one string only and
 * keeps the chord names (0). null when it can't be read as a 6-string guitar tuning.
 */
export function tuningOffset(value: string | null | undefined): number | null {
  const names = (value ?? '').trim().split(/\s+/).filter(Boolean);
  if (names.length !== 6) return null;
  const midi = parseTuning(value!);
  // parseTuning falls back to standard for anything it can't read.
  if (midi.every((m, i) => m === STANDARD[i]) && !/^e\s+a\s+d\s+g\s+b\s+e$/i.test(value!.trim())) return null;
  const d = midi.map((m, i) => m - STANDARD[i]);
  const counts = new Map<number, number>();
  for (const x of d) counts.set(x, (counts.get(x) ?? 0) + 1);
  // The offset most strings share; ties go to the higher strings' value (a drop tuning moves the lowest).
  let best = d[5];
  for (const [x, n] of counts) if (n > (counts.get(best) ?? 0)) best = x;
  return best;
}

export interface HeaderHints {
  capo: number | null;
  tuningOffset: number | null;
  /** The short phrases that were read (never more than the matched words). */
  phrases: string[];
}

/** Lines before the music starts: before the first chord marker or section heading, at most 15. */
function headerLines(content: string): string[] {
  const out: string[] = [];
  for (const raw of content.replace(/\r\n?/g, '\n').split('\n')) {
    const line = raw.replace(/\[\/?tab\]/g, '').trim();
    const heading = /^\[[^\]/]{1,40}\]$/.test(line);
    if (out.length >= 15 || raw.includes('[ch]') || heading) break;
    out.push(raw);
  }
  return out;
}

/** Capo and tuning stated in the sheet's own header ("Capo 3", "Tuning: Eb", "half step down"). */
export function headerHints(content: string): HeaderHints {
  const text = headerLines(content).join('\n');
  const phrases: string[] = [];
  let capo: number | null = null;
  let tuning: number | null = null;
  const take = (m: RegExpExecArray | null) => (m ? (phrases.push(m[0].trim().slice(0, 40)), m) : null);

  const noCapo = take(/\bno[ \t]+capo\b|\bcapo[ \t]*[:\-]?[ \t]*(?:none|no|0)\b/i.exec(text));
  const c = noCapo ? null : take(/\bcapo\b[^\n\d]{0,12}(\d{1,2})(?:st|nd|rd|th)?\b/i.exec(text)) ?? take(/\b(\d{1,2})(?:st|nd|rd|th)[ \t]+fret\b[^\n]{0,10}\bcapo\b/i.exec(text));
  if (noCapo) capo = 0;
  else if (c) capo = Number(c[1]);

  const full = /\b([A-G][b#]?)[ \t]+([A-G][b#]?)[ \t]+([A-G][b#]?)[ \t]+([A-G][b#]?)[ \t]+([A-G][b#]?)[ \t]+([A-G][b#]?)\b/.exec(text);
  const off = full ? tuningOffset(full[0]) : null;
  if (full && off !== null) {
    phrases.push(full[0]);
    tuning = off;
  } else if (take(/\bdrop[ \t]*d\b/i.exec(text))) tuning = 0;
  else if (take(/\b(?:half|1\/2|½)[ \t-]*step[ \t]+down\b|\bdown[ \t]+(?:a[ \t]+)?(?:half|1\/2|½)[ \t-]*step\b|\btuned?[ \t]+down[ \t]+(?:a[ \t]+)?(?:half|1\/2|½)\b|\bE[b♭][ \t]+(?:standard|tuning)\b|\btuning[ \t]*[:\-]?[ \t]*E[b♭]\b/i.exec(text)))
    tuning = -1;
  else if (take(/\b(?:whole|full|1)[ \t-]*step[ \t]+down\b|\bdown[ \t]+(?:a[ \t]+)?(?:whole|full)[ \t-]*step\b|\bD[ \t]+standard\b|\btuning[ \t]*[:\-]?[ \t]*D\b(?![ \t]*drop)/i.exec(text))) tuning = -2;
  else if (take(/\bstandard[ \t]+tuning\b|\btuning[ \t]*[:\-]?[ \t]*(?:E[ \t]+)?standard\b/i.exec(text))) tuning = 0;
  return { capo, tuningOffset: tuning, phrases };
}

/* ---------------- a sheet somebody kept ---------------- */

export interface SheetFacts {
  title: string;
  artist: string;
  capo: number;
  /** The open strings' names, low string first; '' for standard. */
  tuning: string;
  key: string;
  tempo: number | null;
  /** The text without the lines that said these. */
  body: string;
}

const LABELLED = /^\s*(title|song|artist|band|by|album|tuning|key|capo|tempo|bpm|difficulty|level|author|year|time(?: signature)?|(?:tabbed|transcribed|written|submitted) by|composer|words and music|music|lyrics)\s*[:=]\s*(.*?)\s*$/i;
/** "Capo 3rd fret", "Standard tuning", "Drop D", "half step down", "92 bpm": said without a label, and nothing else on the line. */
const BARE = /^\s*(?:no capo|capo\b[^\n]{0,24}|(?:standard|drop\s*[a-d]|open\s*[a-g]m?|e[b♭]|d)\s+tuning|standard|drop\s*d|(?:tuned?\s+)?(?:down\s+)?(?:a\s+)?(?:half|whole|1\/2|½|full)[ -]*step\s*(?:down)?|(?:♩|♪|q)?\s*=?\s*\d{2,3}\s*bpm)\s*$/i;
const NAMES = /^[A-G][b#♭♯]?(?:[ \t]*[-,]?[ \t]*[A-G][b#♭♯]?){3,7}$/i;
const OFFSET_NAMES: Record<number, string> = { [-1]: 'Eb Ab Db Gb Bb Eb', [-2]: 'D G C F A D' };

/** ChordPro's own lines ("{title: …}", "{start_of_chorus}") as the lines other sheets write. */
function directives(text: string): string {
  if (!/^\s*\{[a-z_]+\s*(?::[^}\n]*)?\}\s*$/im.test(text)) return text;
  const said: Record<string, string> = { t: 'title', title: 'title', st: 'artist', subtitle: 'artist', artist: 'artist', composer: 'composer', capo: 'capo', key: 'key', tempo: 'tempo', tuning: 'tuning', album: 'album', year: 'year' };
  const starts: Record<string, string> = { soc: 'Chorus', start_of_chorus: 'Chorus', sov: 'Verse', start_of_verse: 'Verse', sob: 'Bridge', start_of_bridge: 'Bridge', chorus: 'Chorus' };
  return text
    .split('\n')
    .flatMap((line) => {
      if (/^\s*#/.test(line)) return [];
      const m = /^\s*\{([a-z_]+)\s*(?::\s*([^}]*?))?\s*\}\s*$/i.exec(line);
      if (!m) return [line];
      const [name, value = ''] = [m[1].toLowerCase(), m[2]];
      if (said[name]) return value ? [`${said[name]}: ${value}`] : [];
      if (starts[name]) return ['', `[${value || starts[name]}]`];
      if (/^(c|ci|cb|comment\w*)$/.test(name) && value) return ['', `[${value.slice(0, 40)}]`];
      return /^(eo|end_of)/.test(name) ? [''] : [];
    })
    .join('\n');
}

/** A sheet's own header, read and taken out of its words. */
export function sheetFacts(input: string): SheetFacts {
  const text = directives(input.replace(/\r\n?/g, '\n'));
  const lines = text.split('\n');
  const said: Record<string, string> = {};
  const header: string[] = [];
  const body: string[] = [];
  // Up to the music: its first heading, chord line or tab.
  let i = 0;
  for (; i < Math.min(lines.length, 40); i++) {
    const line = lines[i];
    const t = line.replace(/\[\/?(?:tab|ch)\]/g, '').trim();
    const m = LABELLED.exec(t);
    if (m) {
      const what = m[1].toLowerCase();
      // "Verse: G D" is music; a label with nothing after it is a line of its own.
      if (m[2]) said[what] ??= m[2];
      header.push(t);
      continue;
    }
    if (BARE.test(t)) {
      header.push(t);
      continue;
    }
    if (/^\[[^\]]{1,40}\]/.test(t) || line.includes('[ch]') || isTabLine(line) || (t && t.split(/\s+/).every((w) => parseChord(w)))) break;
    body.push(line);
  }
  const top = header.join('\n');
  const hints = headerHints(top);
  const names = (said.tuning ?? '').replace(/[-,]/g, ' ').replace(/♭/g, 'b').replace(/♯/g, '#').trim();
  const tuning = NAMES.test(names) ? names.split(/\s+/).join(' ') : /\bdrop\s*d\b/i.test(top) ? 'D A D G B E' : (OFFSET_NAMES[hints.tuningOffset ?? 0] ?? '');
  return {
    title: said.title ?? said.song ?? '',
    artist: said.artist ?? said.band ?? said.by ?? said.composer ?? '',
    capo: Math.min(12, hints.capo ?? 0),
    tuning,
    key: said.key ?? '',
    tempo: textTempo(top),
    body: [...body, ...lines.slice(i)].join('\n'),
  };
}
