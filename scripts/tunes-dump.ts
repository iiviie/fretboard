/**
 * The tabs of the old songs' tunes as the page has them (src/lib/tune.ts, tuneScore), one song a line, for scripts/check_tunes.py:
 *
 *   npx vite-node -c scripts/song.config.ts scripts/tunes-dump.ts > <a file>
 *
 * A note: [string, fret, when, how long, held on from the one before, its moment in seconds], in the song's beats; then the syllables' moments and the bars'.
 */
import { readdirSync, readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { hitEar, type OldHit } from '../src/lib/oldHits';
import { tuneScore, type Tune } from '../src/lib/tune';

const DIR = resolve(import.meta.dirname, '../public/old-hits');
for (const f of readdirSync(join(DIR, 'tune')).sort()) {
  const hit: OldHit = JSON.parse(readFileSync(join(DIR, f), 'utf8'));
  const tune: Tune = JSON.parse(readFileSync(join(DIR, 'tune', f), 'utf8'));
  const { score, sync } = tuneScore(tune, hitEar(hit), { id: f.slice(0, -5), title: hit.title, artist: hit.artist });
  let k = 0;
  const notes = score.measures.flatMap((m) => m.events).filter((e) => !e.rest).map((e) => [e.notes[0].string, e.notes[0].fret, e.t, e.dur, e.notes[0].tied, sync.times[k++]]);
  console.log(JSON.stringify({ id: f.slice(0, -5), title: hit.title, beat: tune.beat ?? 1, bpm: hit.bpm, tuning: score.tuning, left: tune.left ?? 0, bars: score.measures.map((m) => [m.start, m.beats]), barTimes: sync.bars, notes, sung: (hit.sung ?? []).flatMap((l) => l[3]), times: sync.times.length }));
}
