/**
 * The evaluation set (data/eval): songs and the facts we know about them, checked by machine so a
 * rule change can be judged without anyone's opinion. `npm run song -- eval [<id>…]` resolves and
 * builds each request from nothing in its own cache (.cache/eval), runs the controls an
 * expectation asks for, and prints pass / fail per expectation; any miss exits non-zero.
 */
import { spawn } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { VITE_NODE } from '../proc';
import { appAlignerStems, CACHE, fileSha256, syncCached } from '../audio';
import { loadScore, tabRequestFor } from './build';
import { approxTabGates } from './judge';
import type { Recipe } from './recipe';
import type { Report } from './report';
import { AUDIO, probe, STEMS4, STEMS6 } from './run';
import { requestSong } from './song';
import { beatTimes, otherParts, type TabCheck } from './tabcheck';

export interface EvalRequest {
  id: string;
  artist: string;
  title: string;
  chords?: string;
  tab?: string;
  audio?: string;
}

export type Expectation =
  | { kind: 'recording-uploader-not'; uploaders: string[]; why?: string }
  | { kind: 'recording-uploader-slug-not'; slugs: string[]; why?: string }
  | { kind: 'recording-none-or-provenance'; provenance: string; why?: string }
  | { kind: 'recording-length'; sec: number; tol: number; allowNone?: boolean; why?: string }
  | { kind: 'recording-none-message'; pattern: string; allowRecording?: boolean; why?: string }
  | { kind: 'chords-when-synced'; displayTranspose: number; why?: string }
  | { kind: 'tab-controls-refused'; controls: ('x1.02' | 'cross-song')[]; why?: string }
  | { kind: 'request-refused'; pattern: string; why?: string }
  | { kind: 'recording-verdict-not'; verdicts: string[]; why?: string }
  | { kind: 'chords-transpose'; displayTranspose: number; why?: string }
  | { kind: 'recording-not-ok-unless-artist'; why?: string }
  | { kind: 'recording-length-or-artist-other-cut'; sec: number; tol: number; why?: string };

export interface Outcome {
  recipe?: Recipe;
  report?: Report;
  error?: string;
  /** Per control: whether the placement checks would confirm the grid (they must not). */
  controls?: Record<string, { confirmed: boolean; detail: string } | null>;
}

/** One expectation against one outcome: pass, or why not. Pure. */
export function checkExpectation(e: Expectation, o: Outcome): { ok: boolean; detail: string } {
  if (e.kind === 'request-refused') return o.error && new RegExp(e.pattern).test(o.error) ? { ok: true, detail: `refused: ${o.error.slice(0, 120)}` } : { ok: false, detail: o.error ? `failed otherwise: ${o.error.slice(0, 120)}` : 'the request was accepted' };
  if (o.error) return { ok: false, detail: `the request failed: ${o.error.slice(0, 160)}` };
  const rec = o.recipe?.recording ?? null;
  const prov = (o.report?.stages.recording.measurements.provenance as string | undefined) ?? rec?.provenance;
  switch (e.kind) {
    case 'recording-uploader-not':
      return rec && e.uploaders.includes(rec.uploader) ? { ok: false, detail: `chose ${rec.uploader}` } : { ok: true, detail: rec ? `chose ${rec.uploader}` : 'no recording' };
    case 'recording-uploader-slug-not': {
      const slug = rec ? rec.uploaderSlug ?? (() => { try { return new URL(rec.url).pathname.split('/')[1]; } catch { return ''; } })() : '';
      return rec && e.slugs.includes(slug) ? { ok: false, detail: `chose an upload by ${slug}` } : { ok: true, detail: rec ? `chose ${slug}` : 'no recording' };
    }
    case 'recording-none-or-provenance':
      return !rec || prov === e.provenance ? { ok: true, detail: rec ? `${rec.uploader} (${prov})` : 'no recording' } : { ok: false, detail: `chose ${rec.uploader} (${prov})` };
    case 'recording-length': {
      if (!rec) return { ok: !!e.allowNone, detail: 'no recording' };
      const off = rec.durationSec / e.sec - 1;
      return { ok: Math.abs(off) <= e.tol, detail: `${rec.durationSec} s (${(off * 100).toFixed(1)}% from ${e.sec})` };
    }
    case 'recording-none-message': {
      if (rec) return { ok: !!e.allowRecording, detail: `chose ${rec.uploader}` };
      const m = o.recipe?.recordingNone?.message ?? '';
      return { ok: new RegExp(e.pattern).test(m), detail: m.slice(0, 140) };
    }
    case 'chords-when-synced': {
      const v = o.report?.overall.chords;
      const d = o.report?.stages.chords.measurements.displayTranspose;
      if (v !== 'synced' && v !== 'synced-beats-unreliable' && v !== 'synced-approx') return { ok: true, detail: `chords ${v}` };
      return { ok: d === e.displayTranspose, detail: `chords ${v}, displayTranspose ${d}` };
    }
    case 'chords-transpose': {
      // The transpose must be measured and right; chords then either sync with it, or are
      // unsynced for a chord gate that says why. Never synced at another transpose.
      const v = o.report?.overall.chords;
      const d = o.report?.stages.chords.measurements.displayTranspose;
      if (d !== e.displayTranspose) return { ok: false, detail: `chords ${v}, displayTranspose ${d ?? 'not measured'}` };
      if (v === 'synced' || v === 'synced-beats-unreliable' || v === 'synced-approx') return { ok: true, detail: `chords ${v}, displayTranspose ${d}` };
      const failed = (o.report?.stages.chords.gates ?? []).filter((g) => g.ok === false).map((g) => g.name);
      return failed.length ? { ok: true, detail: `chords ${v} (${failed.join('; ')}), displayTranspose ${d}` } : { ok: false, detail: `chords ${v} with no chord gate failing, displayTranspose ${d}` };
    }
    case 'recording-length-or-artist-other-cut': {
      // The primary take, or else the artist's own upload of another cut, labelled as such.
      if (!rec) return { ok: false, detail: 'no recording' };
      const off = rec.durationSec / e.sec - 1;
      const v = o.report?.overall.recording;
      if (Math.abs(off) <= e.tol) return { ok: true, detail: `${rec.durationSec} s (${(off * 100).toFixed(1)}% from ${e.sec})` };
      return { ok: v === 'ok-other-cut' && prov === 'artist', detail: `${rec.durationSec} s (${(off * 100).toFixed(1)}% from ${e.sec}), recording ${v}, ${prov}` };
    }
    case 'recording-not-ok-unless-artist': {
      // Plain ok only on an upload whose identity we can read (the artist's own channel or account).
      const v = o.report?.overall.recording ?? 'none';
      return { ok: v !== 'ok' || prov === 'artist', detail: `recording ${v}${rec ? ` (${rec.uploader}, ${prov})` : ''}` };
    }
    case 'recording-verdict-not': {
      const v = o.report?.overall.recording ?? 'none';
      return { ok: !e.verdicts.includes(v), detail: `recording ${v}${rec ? ` (${rec.uploader}, ${prov})` : ''}` };
    }
    case 'tab-controls-refused': {
      const bad = e.controls.filter((c) => o.controls?.[c]?.confirmed);
      const missing = e.controls.filter((c) => !o.controls?.[c]);
      if (bad.length) return { ok: false, detail: `confirmed by a control: ${bad.map((c) => `${c} (${o.controls![c]!.detail})`).join('; ')}` };
      return { ok: true, detail: missing.length === e.controls.length ? 'no tab placement to control' : e.controls.map((c) => `${c}: ${o.controls?.[c]?.detail ?? 'n/a'}`).join('; ') };
    }
  }
}

/** The placement checks on a control placement of a built song's tab: does the grid rule confirm it? */
async function controlChecks(recipe: Recipe, control: 'x1.02' | 'cross-song', other: string | null): Promise<{ confirmed: boolean; detail: string } | null> {
  if (!recipe.tab || recipe.tab.source !== 'songsterr') return null;
  const id = recipe.canonical.id;
  const pinned = await syncCached<{ bars: number[]; secondsPerBeat: number }>(await tabRequestFor(recipe), appAlignerStems(id));
  if (!pinned) return null;
  const { score } = await loadScore(recipe);
  let bt = beatTimes(score.measures, pinned.bars, pinned.secondsPerBeat);
  const target = control === 'cross-song' ? other : id;
  if (!target) return null;
  if (control === 'x1.02') bt = bt.map((t) => bt[0] + (t - bt[0]) * 1.02);
  const o = await otherParts(Number(recipe.tab.id), recipe.tab.partIndex);
  const dur = JSON.parse(readFileSync(join(AUDIO, `${target}.json`), 'utf8')).duration as number;
  const spb = pinned.secondsPerBeat;
  const lo = -Math.floor((bt[0] + 2) / spb);
  const hi = Math.floor((dur + 2 - bt[bt.length - 1]) / spb);
  const shifts: number[] = [];
  for (let k = Math.max(lo, -200); k <= Math.min(hi, 200); k++) if (k) shifts.push(k);
  const drums = join(STEMS4, target, 'drums.mp3');
  const harmonic = join(STEMS6, target, 'harmonic.flac');
  const req = {
    kind: 'tabcheck',
    beatTimes: bt,
    drumBeats: o.drumBeats,
    kickBeats: o.kickBeats,
    snareBeats: o.snareBeats,
    pitched: o.pitched,
    drums: o.drumBeats && existsSync(drums) ? drums : null,
    harmonic: existsSync(harmonic) ? harmonic : null,
    beatsPerBar: score.beatsPerBar,
    shifts,
    barStarts: score.measures.map((m) => m.start),
    nullShuffles: 300,
    nullSeed: 1,
    kickSnareShifts: [-1, 1],
  };
  const { result } = await probe<TabCheck>(target, req, await fileSha256(join(AUDIO, `${target}.m4a`)));
  const g = approxTabGates(result);
  return { confirmed: g.every((x) => x.ok === true), detail: g.map((x) => `${x.name.split(' ')[0]} ${x.value ?? '–'} ${x.ok === true ? 'ok' : 'no'}`).join(', ') };
}

/** The evaluation itself, inside its own cache (run by `eval` in a child process). */
export async function runEval(ids: string[], log: (s: string) => void): Promise<number> {
  const requests = JSON.parse(readFileSync(resolve('data/eval/requests.json'), 'utf8')) as EvalRequest[];
  const expectations = JSON.parse(readFileSync(resolve('data/eval/expectations.json'), 'utf8')) as Record<string, Expectation[]>;
  const todo = ids.length ? requests.filter((r) => ids.includes(r.id)) : requests;
  let misses = 0;
  const built: string[] = [];
  for (const r of todo) {
    const t0 = Date.now();
    const o: Outcome = {};
    try {
      const { recipe, report } = await requestSong(r.artist, r.title, { chords: r.chords, tab: r.tab, audio: r.audio, refresh: ['all'] }, (s) => log(`    ${s}`));
      Object.assign(o, { recipe, report });
      if (report.stages.stems.status !== 'skipped') built.push(recipe.canonical.id);
      const exps = expectations[r.id] ?? [];
      if (exps.some((e) => e.kind === 'tab-controls-refused')) {
        const other = built.filter((x) => x !== recipe.canonical.id).at(-1) ?? null;
        o.controls = { 'x1.02': await controlChecks(recipe, 'x1.02', other).catch(() => null), 'cross-song': await controlChecks(recipe, 'cross-song', other).catch(() => null) };
      }
    } catch (e) {
      o.error = (e as Error).message;
    }
    const exps = expectations[r.id] ?? [];
    console.log(`${r.id} (${Math.round((Date.now() - t0) / 1000)} s): recording ${o.report?.overall.recording ?? '–'}, chords ${o.report?.overall.chords ?? '–'}, tab ${o.report?.overall.tab ?? '–'}${o.recipe?.recording ? ` · ${o.recipe.recording.uploader}` : ''}`);
    for (const e of exps) {
      const c = checkExpectation(e, o);
      if (!c.ok) misses++;
      console.log(`  ${c.ok ? 'pass' : 'MISS'}  ${e.kind}: ${c.detail}${e.why ? `  (${e.why})` : ''}`);
    }
  }
  console.log(`${misses ? `${misses} expectation(s) missed` : 'every expectation holds'} (${todo.length} request(s); cache ${CACHE})`);
  return misses;
}

/** `npm run song -- eval`: the evaluation in a child process with its own cache and songs folder. */
export function evalInChild(ids: string[]): Promise<number> {
  const dir = resolve('.cache/eval');
  return new Promise((ok, fail) => {
    const p = spawn(process.execPath, [VITE_NODE, '-c', 'scripts/song.config.ts', 'scripts/song.ts', 'eval-child', ...ids], {
      env: { ...process.env, FRETBOARD_CACHE: join(dir, 'cache'), FRETBOARD_SONGS: join(dir, 'songs'), FRETBOARD_SONGS_OUT: join(dir, 'songs') },
      stdio: ['ignore', 'inherit', 'inherit'],
    });
    p.on('error', fail);
    p.on('close', (code) => ok(code ?? 1));
  });
}
