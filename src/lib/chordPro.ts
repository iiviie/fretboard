import { parseChord } from './music';

/** Turn ChordPro-style "[G]word" into UG's "[ch]G[/ch]word" (headers stay as they are). */
export function chordPro(text: string): string {
  return text.replace(/\[([^\]\n]+)\]/g, (all, inner: string) => (parseChord(inner) ? `[ch]${inner}[/ch]` : all));
}
