/**
 * verify: rebuild a song from its recipe into a fresh, temporary cache (the pinned recording
 * downloaded again, sheet and tab fetched again, stems split again, everything aligned again) and
 * compare with the committed report. Same verdicts, alignment times within 10 ms, every measured
 * number within a stated tolerance; an upstream source that changed is named as such.
 */
import { spawn } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { VITE_NODE } from '../proc';
import { STAGES, type Gate, type Report } from './report';

/** How far a fresh build's numbers may be from the committed report's and still count as the same. */
export const VERIFY_TOLERANCE = {
  /** Chord change times and tab bar times (s). */
  timeSec: 0.01,
  /** Gate values by name (absolute); anything not listed: `default`. */
  gates: {
    'residual of the sum (dB)': 0.3,
    'loudness (dBFS RMS)': 0.05,
    'tuning offset |semitones|': 0.005,
    'longest gap inside (s)': 0.05,
  } as Record<string, number>,
  default: 0.005,
};

export interface Difference {
  /** upstream: a source changed since the recipe (the build can't fetch the old one); else the build differs. */
  kind: 'upstream' | 'stems' | 'verdict' | 'status' | 'gate' | 'time' | 'tools';
  what: string;
}

/** Numbers inside a gate value like "112.4/112 ≈ 1" or "0.1–285.3 of 290.3 s", in order. */
const numbersIn = (v: Gate['value']) => (typeof v === 'number' ? [v] : typeof v === 'string' ? (v.match(/-?\d+(?:\.\d+)?/g) ?? []).map(Number) : []);

/**
 * Same number within tolerance: counts above 1000 (sample counts) exactly; 10–1000 (bpm, seconds,
 * dB) within 0.5%, or the gate's own tolerance if larger; small values (fractions, fits) within it.
 */
export function close(a: number, b: number, tol: number): boolean {
  const m = Math.max(Math.abs(a), Math.abs(b));
  if (m > 1000) return a === b;
  if (m > 10) return Math.abs(a - b) <= Math.max(tol, 0.005 * m);
  return Math.abs(a - b) <= tol + 1e-9;
}

/**
 * What a list of differences amounts to: 'same' (none of our own), 'same-stems' (only the stems'
 * bytes differ: every gate, verdict, chord time and bar time is within tolerance — expected when
 * something else used the Apple GPU during the split), or 'differs' (anything else).
 */
export function verifyResult(diffs: Difference[]): 'same' | 'same-stems' | 'differs' {
  const own = diffs.filter((d) => d.kind !== 'upstream' && d.kind !== 'tools');
  if (!own.length) return 'same';
  return own.every((d) => d.kind === 'stems') ? 'same-stems' : 'differs';
}

/** Two time lists (null = skipped) compared element by element. */
export function compareTimes(name: string, a: unknown, b: unknown, tol = VERIFY_TOLERANCE.timeSec): Difference[] {
  if (!Array.isArray(a) && !Array.isArray(b)) return [];
  if (!Array.isArray(a) || !Array.isArray(b)) return [{ kind: 'time', what: `${name}: only one build has them` }];
  if (a.length !== b.length) return [{ kind: 'time', what: `${name}: ${a.length} vs ${b.length}` }];
  let off = 0;
  let worst = 0;
  let nulls = 0;
  a.forEach((x, i) => {
    const y = b[i];
    if ((x === null) !== (y === null)) nulls++;
    else if (x !== null && Math.abs(x - y) > tol) {
      off++;
      worst = Math.max(worst, Math.abs(x - y));
    }
  });
  return off || nulls ? [{ kind: 'time', what: `${name}: ${off} of ${a.length} differ by more than ${tol * 1000} ms (worst ${Math.round(worst * 1000)} ms)${nulls ? `, ${nulls} skipped in one build only` : ''}` }] : [];
}

/** Everything that differs between the committed report and a fresh build of the same recipe. */
export function compareReports(committed: Report, fresh: Report, tol = VERIFY_TOLERANCE): Difference[] {
  const out: Difference[] = [];
  let stemsSame = false;
  // Upstream changes first: the fresh build's own drift gates say what moved.
  for (const s of STAGES)
    for (const g of fresh.stages[s].gates)
      if (g.caveat === 'drift' && g.ok === false)
        out.push({
          kind: 'upstream',
          what:
            g.name === 'same file as recipe'
              ? `the recording downloaded again is another file (sha256 ${g.value}…, recipe ${g.threshold.replace(/^sha256 /, '')}): SoundCloud re-encoded or replaced it`
              : g.name === 'sheet unchanged'
                ? `the Ultimate Guitar sheet was edited since the recipe (content ${g.value}…, recipe ${g.threshold.replace(/^sha256 /, '')})`
                : g.name === 'same revision as recipe'
                  ? `the transcription moved to revision ${g.value} (recipe ${g.threshold})`
                  : `${g.name}: ${g.value} (recipe ${g.threshold})`,
        });
  // A stage that couldn't run at all: the recording can't be downloaded any more is upstream;
  // everything after it is a consequence, not a difference of its own.
  const crash = (s: (typeof STAGES)[number]) => fresh.stages[s].gates.find((g) => g.name === 'ran' && g.ok === false);
  const recCrash = crash('recording');
  if (recCrash) {
    out.push({ kind: 'upstream', what: `the recording could not be fetched again: ${recCrash.value}` });
    out.push({ kind: 'verdict', what: `nothing after the recording could be measured (overall: chords ${fresh.overall.chords}, tab ${fresh.overall.tab}, recording ${fresh.overall.recording})` });
    return out;
  }
  for (const s of STAGES) {
    const c = crash(s);
    // The same failure as the committed report's is the same result, not a difference.
    const before = committed.stages[s].gates.find((g) => g.name === 'ran' && g.ok === false);
    if (c && before?.value !== c.value) out.push({ kind: 'status', what: `${s} failed to run in the fresh build: ${c.value}` });
  }
  // The stems first: a difference after different stems is the stems', not the aligner's.
  const sa = committed.stages.stems.measurements.stemSha256 as Record<string, string> | undefined;
  const sb = fresh.stages.stems.measurements.stemSha256 as Record<string, string> | undefined;
  // Demucs' own output only: harmonic.flac is made from the stems and the recording later (by the
  // chords stage), so a build from an empty cache measures the stems before it exists, while a
  // rebuild on a warm cache finds it. It follows from the stems; it is never a difference itself.
  const demucs = (k: string) => !k.endsWith('/harmonic.flac');
  const stemsDiffer = sa && sb ? Object.keys({ ...sa, ...sb }).filter((k) => demucs(k) && sa[k] !== sb[k]) : [];
  if (stemsDiffer.length) out.push({ kind: 'stems', what: `the stems differ (${stemsDiffer.join(', ')}): any difference below follows from that, not from the aligner` });
  else if (sa && sb) stemsSame = true;
  if (committed.recipeHash !== fresh.recipeHash) out.push({ kind: 'verdict', what: `recipe hash ${fresh.recipeHash} vs the report's ${committed.recipeHash}: the report is from another recipe` });
  for (const f of ['chords', 'tab', 'recording', 'stems'] as const)
    if (committed.overall[f] !== fresh.overall[f]) out.push({ kind: 'verdict', what: `${f}: ${committed.overall[f]} → ${fresh.overall[f]}` });
  for (const s of STAGES) {
    const a = committed.stages[s];
    const b = fresh.stages[s];
    if (a.status !== b.status) out.push({ kind: 'status', what: `${s}: ${a.status} → ${b.status}` });
    for (const ga of a.gates) {
      const gb = b.gates.find((g) => g.name === ga.name);
      if (!gb) {
        out.push({ kind: 'gate', what: `${s}.${ga.name}: missing in the fresh build` });
        continue;
      }
      if (ga.caveat === 'drift') continue; // reported above, from the fresh build
      if (ga.ok !== gb.ok) out.push({ kind: 'gate', what: `${s}.${ga.name}: ${ga.ok} → ${gb.ok} (${ga.value} → ${gb.value})` });
      const t = tol.gates[ga.name] ?? tol.default;
      const na = numbersIn(ga.value);
      const nb = numbersIn(gb.value);
      if (na.length !== nb.length) {
        if (String(ga.value) !== String(gb.value)) out.push({ kind: 'gate', what: `${s}.${ga.name}: ${ga.value} → ${gb.value}` });
      } else if (na.some((x, i) => !close(x, nb[i], t)))
        out.push({ kind: 'gate', what: `${s}.${ga.name}: ${ga.value} → ${gb.value} (tolerance ${t})` });
    }
  }
  const times = [
    ...compareTimes('chord change times', committed.stages.chords.measurements.changeTimes, fresh.stages.chords.measurements.changeTimes, tol.timeSec),
    ...compareTimes('tab bar times', committed.stages.tab.measurements.barTimes, fresh.stages.tab.measurements.barTimes, tol.timeSec),
  ];
  out.push(...(stemsSame ? times.map((d) => ({ ...d, what: `${d.what}, on identical stems: the aligner itself differs` })) : times));
  for (const m of fresh.tools.mismatches) out.push({ kind: 'tools', what: m });
  return out;
}

/** Build the song in a child process with its own empty cache; the fresh report. */
export async function freshBuild(id: string, log: (s: string) => void, keep = false): Promise<{ report: Report; seconds: number; dir: string }> {
  const dir = mkdtempSync(join(tmpdir(), `fretboard-verify-${id}-`));
  const out = join(dir, 'report.json');
  const t0 = Date.now();
  log(`building ${id} from its recipe into a fresh cache (${dir})…`);
  await new Promise<void>((ok, fail) => {
    const p = spawn(process.execPath, [VITE_NODE, '-c', 'scripts/song.config.ts', 'scripts/song.ts', 'build', id, '--out', out], {
      env: { ...process.env, FRETBOARD_CACHE: join(dir, 'cache') },
      stdio: ['ignore', 'ignore', 'pipe'],
    });
    let err = '';
    p.stderr.on('data', (d) => {
      err += d;
      for (const l of String(d).split('\n')) if (l.trim()) log(`  ${l.trim()}`);
    });
    p.on('error', fail);
    p.on('close', (code) => (code === 0 ? ok() : fail(new Error(`fresh build failed (${code}): ${err.trim().split('\n').slice(-1)[0] ?? ''}`))));
  });
  const report = JSON.parse(readFileSync(out, 'utf8')) as Report;
  const seconds = Math.round((Date.now() - t0) / 1000);
  if (!keep) rmSync(dir, { recursive: true, force: true });
  return { report, seconds, dir };
}
