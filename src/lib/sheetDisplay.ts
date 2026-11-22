/**
 * What of a sheet is shown, as opposed to what is played: the header prose some sheets open with
 * ("Artist - "Song" chords", "Album: …"), chord-definition or "play this instead" lines before the
 * song starts, and starred notes ("** … **") are left off the page. Display only: the chord
 * sequence (chordSequence on the unfiltered sections) is what the aligner and the gates saw, and
 * stays exactly as it was.
 */
import type { Section } from './sheet';

const starred = (t: string) => /^\s*\*+[^*].*\*+\s*$/.test(t) || /^\s*\*{2,}/.test(t);

/** The sections to show, and for each one shown, the section of the song it stands for. */
export function displaySections(sections: Section[], played: Set<number>): { shown: Section[]; original: Map<Section, Section> } {
  const firstLabel = sections.findIndex((s) => !!s.label);
  const original = new Map<Section, Section>();
  const shown: Section[] = [];
  sections.forEach((s, i) => {
    const preamble = firstLabel > 0 && i < firstLabel && !s.label;
    const lines = s.lines.filter((l) => {
      if (l.kind === 'lyric' && starred(l.text)) return false;
      if (!preamble) return true;
      if (l.kind === 'lyric') return false;
      if (l.kind === 'chords') return l.chords.some((c) => played.has(c.id));
      return true;
    });
    // Trim blank lines left at the ends.
    while (preamble && lines[0]?.kind === 'blank') lines.shift();
    while (preamble && lines[lines.length - 1]?.kind === 'blank') lines.pop();
    if (preamble && !lines.length) return;
    const out = lines.length === s.lines.length ? s : { ...s, lines };
    original.set(out, s);
    shown.push(out);
  });
  return { shown, original };
}
