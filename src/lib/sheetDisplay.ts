/**
 * What of a sheet is shown, as opposed to what is played: the header prose some sheets open with
 * ("Artist - "Song" chords", "Album: …"), chord-definition or "play this instead" lines before the
 * song starts, and starred notes ("** … **") are left off the page. Display only: the chord
 * sequence (chordSequence on the unfiltered sections) is what the aligner and the gates saw, and
 * stays exactly as it was.
 */
import type { Line, Section } from './sheet';

const starred = (t: string) => /^\s*\*+[^*].*\*+\s*$/.test(t) || /^\s*\*{2,}/.test(t);
/** A line of stars only: it opens or closes a starred block (a legend, a note). */
const stars = (t: string) => /^\s*\*{3,}\s*$/.test(t);
/** "C#  x4666x", "F(b5) = 1x1211": how to finger a chord, not words to sing. */
const chordDefinition = (t: string) => /^\s*[A-G][#b]?[^\s]*\s*[:=]?\s+[x0-9]{6}\s*$/i.test(t) || /^\s*[A-G][#b]?\S*\s*[:=]\s*[x0-9]{6}/i.test(t);
/** "N.C." (no chord) alone on a line: an instruction to the player. */
const noChord = (t: string) => /^\s*\(?N\.?\s?C\.?\)?\s*$/i.test(t);
/** Not the song's words: a starred note, a chord definition, a lone "N.C.". */
/** A line carrying a chord's frets ("= x02210 ------> = x35543"): a fingering note. */
const frets = (t: string) => /(^|[\s=])[x0-9]{6}(\s|$)/i.test(t) && !/[a-z]{3,}/i.test(t.replace(/[x0-9]{6}/gi, ''));
export const notWords = (t: string) => starred(t) || chordDefinition(t) || noChord(t) || frets(t);

/** The sections to show, and for each one shown, the section of the song it stands for. */
export function displaySections(sections: Section[], played: Set<number>): { shown: Section[]; original: Map<Section, Section> } {
  const firstLabel = sections.findIndex((s) => !!s.label);
  const original = new Map<Section, Section>();
  const shown: Section[] = [];
  sections.forEach((s, i) => {
    const preamble = firstLabel > 0 && i < firstLabel && !s.label;
    let inStars = false;
    const lines = s.lines.map((l): Line => (l.kind === 'pair' && notWords(l.lyric) ? { kind: 'chords', chords: l.chords, repeat: 1, note: '' } : l)).filter((l) => {
      // A block between two lines of stars (a legend: "| h Hammer on") is a note, all of it.
      if (l.kind === 'lyric' && stars(l.text)) return (inStars = !inStars), false;
      if (inStars && l.kind !== 'pair' && l.kind !== 'chords') return false;
      if (l.kind === 'lyric' && notWords(l.text)) return false;
      if (!preamble) return true;
      if (l.kind === 'lyric') return false;
      if (l.kind === 'chords') return l.chords.some((c) => played.has(c.id));
      return true;
    });
    // Trim blank lines left at the ends.
    while (preamble && lines[0]?.kind === 'blank') lines.shift();
    while (preamble && lines[lines.length - 1]?.kind === 'blank') lines.pop();
    if (preamble && !lines.length) return;
    const out = lines.length === s.lines.length && lines.every((l, k) => l === s.lines[k]) ? s : { ...s, lines };
    original.set(out, s);
    shown.push(out);
  });
  return { shown, original };
}
