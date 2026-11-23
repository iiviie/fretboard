/**
 * Two builds of the same songs side by side (e.g. Python Demucs vs htdemucs-rs splits):
 *   vite-node -c scripts/song.config.ts scripts/compare_reports.ts <dirA> <dirB> <id>…
 * Each dir holds <id>.report.json. Prints every gate of both, verify's differences (B against A
 * as the committed one), the tab's bar-time shift and both splits' times.
 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { comparisonTable, type Report } from '../server/pipeline/report';
import { compareReports, verifyResult } from '../server/pipeline/verify';

const [a, b, ...ids] = process.argv.slice(2);
const load = (d: string, id: string) => JSON.parse(readFileSync(join(d, `${id}.report.json`), 'utf8')) as Report;
for (const id of ids) {
  const A = load(a, id);
  const B = load(b, id);
  console.log(`\n### ${id}`);
  console.log(comparisonTable([A, B], (r) => (r === A ? 'A' : 'B')));
  const diffs = compareReports(A, B);
  console.log(`verify (B vs A): ${verifyResult(diffs)}`);
  for (const d of diffs) console.log(`  ${d.kind.padEnd(8)} ${d.what}`);
  const ta = (A.stages.tab?.measurements as any)?.barTimes as number[] | undefined;
  const tb = (B.stages.tab?.measurements as any)?.barTimes as number[] | undefined;
  if (ta?.length && tb?.length === ta.length) {
    const d = ta.map((t, i) => tb[i] - t);
    const mean = d.reduce((x, y) => x + y, 0) / d.length;
    console.log(`tab bar times B − A: mean ${(mean * 1000).toFixed(1)} ms, min ${(Math.min(...d) * 1000).toFixed(1)}, max ${(Math.max(...d) * 1000).toFixed(1)} (${d.length} bars); first bar ${ta[0]} → ${tb[0]} s`);
  }
  const ca = (A.stages.chords?.measurements as any)?.changeTimes as number[] | undefined;
  const cb = (B.stages.chords?.measurements as any)?.changeTimes as number[] | undefined;
  if (ca?.length && cb?.length === ca.length) {
    const d = ca.map((t, i) => Math.abs(cb[i] - t));
    console.log(`chord change times |B − A|: max ${(Math.max(...d) * 1000).toFixed(0)} ms, ${d.filter((x) => x > 0.01).length} of ${d.length} over 10 ms`);
  }
  const sep = (r: Report) => {
    const m = r.stages.stems?.measurements as any;
    return `6-stem ${m?.separated?.seconds ?? '?'} s (${m?.separated?.separator ?? 'demucs'} ${m?.separated?.device ?? '?'}), 4-stem ${m?.aligner4Separated?.seconds ?? '?'} s (${m?.aligner4Separated?.separator ?? 'demucs'} ${m?.aligner4Separated?.device ?? '?'})`;
  };
  console.log(`split time A: ${sep(A)}\nsplit time B: ${sep(B)}`);
}
