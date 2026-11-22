/**
 * A chord sheet's declared sounding shift: what to add to the written chords to get what sounds.
 * capo n → +n; a tuning a half step down ("Eb", "Eb Ab Db Gb Bb Eb", "half step down") → −1.
 * Read from UG's own fields first, then from the sheet's first lines. Never guessed from audio.
 */
import { parseTuning } from '../../src/lib/music';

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

export interface DeclaredShift {
  capo: number;
  tuningOffset: number;
  soundingShift: number;
  evidence: string[];
}

/**
 * UG's capo / tuning fields win when they say something (non-zero capo, non-standard tuning);
 * otherwise the sheet's header. A disagreement between them is recorded in the evidence.
 */
export function declaredShift(meta: { capo?: number | null; tuning?: string | null }, content: string): DeclaredShift {
  const evidence: string[] = [];
  const h = headerHints(content);
  const metaCapo = Number(meta.capo) || 0;
  const metaTuning = tuningOffset(meta.tuning);
  let capo = metaCapo;
  if (metaCapo) evidence.push(`UG capo field: ${metaCapo}`);
  if (h.capo !== null) {
    evidence.push(`sheet header capo: ${h.capo}`);
    if (!metaCapo) capo = h.capo;
    else if (h.capo !== metaCapo) evidence.push(`disagreement: UG capo ${metaCapo} vs header ${h.capo} (UG field used)`);
  }
  let tuning = 0;
  if (metaTuning !== null && metaTuning !== 0) {
    tuning = metaTuning;
    evidence.push(`UG tuning field "${meta.tuning}": ${metaTuning > 0 ? '+' : ''}${metaTuning}`);
  }
  if (h.tuningOffset !== null) {
    evidence.push(`sheet header tuning (${h.phrases.filter((p) => !/capo/i.test(p)).join(', ')}): ${h.tuningOffset}`);
    if (metaTuning === null || metaTuning === 0) tuning = h.tuningOffset;
    else if (h.tuningOffset !== metaTuning) evidence.push(`disagreement: UG tuning ${metaTuning} vs header ${h.tuningOffset} (UG field used)`);
  }
  if (!evidence.length) evidence.push('no capo, standard tuning');
  return { capo, tuningOffset: tuning, soundingShift: capo + tuning, evidence };
}

export const mod12 = (n: number) => ((n % 12) + 12) % 12;
