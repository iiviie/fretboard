/**
 * A chord sheet's declared sounding shift: what to add to the written chords to get what sounds.
 * capo n → +n; a tuning a half step down ("Eb", "Eb Ab Db Gb Bb Eb", "half step down") → −1.
 * Read from UG's own fields first, then from the sheet's first lines. Never guessed from audio.
 */
import { headerHints, tuningOffset } from '../../src/lib/sheetHeader';

export { headerHints, tuningOffset };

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
