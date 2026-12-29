/**
 * A kept chord sheet as the ruler needs it: its chords in playing order, read with the app's own parser.
 * For scoring only. Prints JSON (never into the repo): { NAME: { key, chords: [{ name, root, intervals, bass }] } },
 * the key as the app guesses it from the chords (src/lib/music.ts detectKey), as they are written.
 *
 *   npx vite-node -c scripts/song.config.ts lab/ear-chords/sheets.ts NAME=/path/sheet.json ... > order.json
 */
import { readFileSync } from 'node:fs';
import { detectKey, parseChord } from '../../src/lib/music';
import { chordSequence, parseSheet } from '../../src/lib/sheet';

const out: Record<string, unknown> = {};
for (const arg of process.argv.slice(2).filter((a) => a.includes('='))) {
  const [name, path] = [arg.slice(0, arg.indexOf('=')), arg.slice(arg.indexOf('=') + 1)];
  const order = chordSequence(parseSheet(JSON.parse(readFileSync(path, 'utf8')).content));
  const chords = order.map(({ chord }) => {
    const p = parseChord(chord);
    return p ? { name: chord, root: p.root, intervals: p.intervals, bass: p.bass ?? p.root } : { name: chord, root: null, intervals: [], bass: null };
  });
  out[name] = { key: detectKey(order.map((c) => c.chord)), chords };
}
console.log(JSON.stringify(out));
