/**
 * What the page's own ear (src/lib/fits.ts notesAt) hears on every beat, for a baseline.
 *
 *   npx vite-node -c scripts/song.config.ts lab/ear-chords/heard.ts JOBS.json
 *
 * JOBS: [{ "audio": path, "times": [seconds, ...], "out": path }]. Writes twelve numbers a beat (null: nothing heard).
 */
import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { notesAt, RATE } from '../../src/lib/fits';

for (const job of JSON.parse(readFileSync(process.argv.find((a) => a.endsWith('.json'))!, 'utf8')) as { audio: string; times: number[]; out: string }[]) {
  if (existsSync(job.out)) continue;
  const raw = execFileSync('ffmpeg', ['-v', 'error', '-i', job.audio, '-ac', '1', '-ar', String(RATE), '-f', 'f32le', '-'], { maxBuffer: 1 << 30 });
  const x = new Float32Array(raw.buffer.slice(raw.byteOffset, raw.byteOffset + raw.byteLength - (raw.byteLength % 4)));
  const notes = await notesAt(x, job.times);
  writeFileSync(job.out, JSON.stringify(notes.map((n) => n && n.map((v) => Math.round(v * 1e5) / 1e5))));
}
