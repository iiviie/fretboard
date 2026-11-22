/**
 * Repairs: fixed rules that change the recipe when a measured gate says the current choice is
 * wrong, and keep a change only when the gates say it helped. Each repair records what it tried
 * and why in the recipe; the build then runs again unchanged (it never repairs anything itself).
 *
 * Chords: the sounding shift (the scan's clear winner over a sheet's wrong capo / tuning note),
 * the beat grid (re-tracked near the reference tempo when it locked onto 2/3, 1/2…), and another
 * Ultimate Guitar version of the same song when the chosen sheet fails on a recording that passed.
 * Tab: see tab repairs below.
 */
import { getTab, songsterr } from './net';
import { songsterrTracks } from '../../src/lib/songsterr';
import { matchSong } from '../../src/lib/sheetMatch';
import { score as ugScore, viewLabel } from '../../src/lib/ugSearch';
import { buildSong, type BuildOptions } from './build';
import type { Recipe, RecipeChords } from './recipe';
import { round, type Gate, type Report, type StageName } from './report';
import { declaredShift, mod12 } from './sheetShift';
import { sha256 } from './run';
import { THRESHOLDS } from './thresholds';

/** Record what a repair did, once (running the repairs again adds nothing new). */
const note = (list: string[], s: string) => void (list.includes(s) || list.push(s));
const signed = (n: number) => (n > 0 ? `+${n}` : String(n));
const asSigned = (s: number) => (s > 6 ? s - 12 : s);

/* ---------------- pure rules ---------------- */

/**
 * The sounding shift to use: the sheet's (capo + tuning), unless the 12-shift scan's best fit is
 * another shift by a clear margin (≥ scanOverrideMargin), in which case the scan's.
 */
export function shiftDecision(declared: number, scan: { bestShift: number; margin: number }, minMargin = THRESHOLDS.chords.scanOverrideMargin): { shift: number; source: 'sheet' | 'scan'; why: string } {
  if (mod12(scan.bestShift) === mod12(declared)) return { shift: declared, source: 'sheet', why: 'the scan agrees with the sheet' };
  const best = asSigned(mod12(scan.bestShift));
  if (scan.margin >= minMargin)
    return { shift: best, source: 'scan', why: `the recording fits ${signed(best)} best by ${round(scan.margin)} (≥ ${minMargin}), not the sheet's ${signed(declared)}: the sheet's capo / tuning note disagrees with the recording` };
  return { shift: declared, source: 'sheet', why: `the scan prefers ${signed(best)} but only by ${round(scan.margin)} (< ${minMargin}): the sheet's ${signed(declared)} is kept` };
}

/** Gates whose verdict can only get better or stay: ok → not ok anywhere is "worse". */
export function noGateWorse(before: Gate[], after: Gate[], ignore: string[] = []): { ok: boolean; worse: string[] } {
  const rank = (g: Gate | undefined) => (!g ? 0 : g.ok === true ? 2 : g.ok === null || g.severity === 'soft' ? 1 : 0);
  const worse = before
    .filter((b) => !ignore.includes(b.name))
    .filter((b) => rank(after.find((a) => a.name === b.name)) < rank(b))
    .map((b) => `${b.name}: ${b.value} → ${after.find((a) => a.name === b.name)?.value ?? 'missing'}`);
  return { ok: worse.length === 0, worse };
}

/** The other chords versions worth trying, best by rating × votes first (the app's score). */
export function otherVersions(versions: { url: string; version: number; rating: number; votes: number; type: string }[], current: string, max = 2) {
  return versions
    .filter((v) => v.url !== current && viewLabel(v.type) === 'chords')
    .sort((a, b) => ugScore(b) - ugScore(a) || a.version - b.version)
    .slice(0, max);
}

/** A chords stage that can be shown as synced (with at most caveats). */
export const chordsUsable = (r: Report) => r.overall.chords === 'synced' || r.overall.chords === 'synced-beats-unreliable';

/* ---------------- measuring ---------------- */

/** A repair's log, and where its measuring builds report each stage's progress. */
type Log = ((s: string) => void) & { onStage?: BuildOptions['onStage'] };
const measure = (recipe: Recipe, stages: StageName[], log: Log) =>
  buildSong(recipe, (l) => log(`    ${l}`), { only: stages, onStage: log.onStage }).then((r) => (log(`  measured: chords ${r.overall.chords}, tab ${r.overall.tab}`), r));
const CHORD_STAGES: StageName[] = ['reference', 'recording', 'stems', 'chords'];

const chordsGates = (r: Report) => r.stages.chords.gates;
const chordsM = (r: Report) => r.stages.chords.measurements as { scan?: { bestShift: number; margin: number }; tempo?: { aligner: number; reference: number | null; ratio: number | null; nearest: string | null } };

/**
 * Repair one chords choice in place on `recipe` (the shift, then the beat grid). Returns its
 * measured report.
 */
async function repairChordsChoice(recipe: Recipe, log: Log): Promise<Report> {
  const c = recipe.chords!;
  const notes = (c.repairs ??= []);
  // Pitch from the harmonic stems (milestone 2: better on every measured song, see the doc).
  if (!c.chroma) {
    c.chroma = 'harmonic';
    note(notes, 'pitch read from the harmonic stems (mix − drums − vocals)');
  }
  let r = await measure(recipe, CHORD_STAGES, log);
  if (r.stages.chords.status === 'skipped' || r.overall.recording === 'fail') return r;
  // 1. Sounding shift.
  const scan = chordsM(r).scan;
  if (scan && c.shiftSource !== 'requester') {
    const sheet = c.shiftSource === 'scan' ? c.capo + c.tuningOffsetSemitones : c.soundingShift;
    let d = shiftDecision(sheet, scan);
    // A recording in another key than the sheet declares is evidence against the recording first
    // (another performance): the scan may override the sheet only when something independent
    // vouches for the recording's key (the requester supplied it; a second upload; another sheet version).
    const vouch = recipe.recording?.origin === 'requester' ? 'the requester supplied the recording' : recipe.recording?.keyCheck?.vouchedBy;
    if (d.source === 'scan' && !vouch) {
      note(notes, `the scan prefers ${signed(asSigned(mod12(scan.bestShift)))} over the sheet's ${signed(sheet)} (margin ${round(scan.margin)}), but nothing independent vouches for this recording's key: the sheet's shift is kept`);
      d = { shift: sheet, source: 'sheet', why: 'no voucher for the recording\'s key' };
    }
    if (d.source === 'scan' && d.shift !== c.soundingShift) {
      log(`  shift: ${d.why}`);
      Object.assign(c, { soundingShift: d.shift, shiftSource: 'scan' });
      c.shiftEvidence = [...c.shiftEvidence.filter((e) => !e.startsWith('scan:')), `scan: ${d.why}`];
      note(notes, `shift ${signed(sheet)} → ${signed(d.shift)} (scan): ${d.why}`);
      r = await measure(recipe, CHORD_STAGES, log);
    } else if (d.source === 'sheet' && c.shiftSource === 'scan') {
      // A recipe that used the scan before, which no longer wins clearly: back to the sheet.
      Object.assign(c, { soundingShift: sheet, shiftSource: 'sheet' });
      c.shiftEvidence = c.shiftEvidence.filter((e) => !e.startsWith('scan:'));
      note(notes, `shift back to the sheet's ${signed(sheet)}: ${d.why}`);
      r = await measure(recipe, CHORD_STAGES, log);
    }
  }
  // 2. Beat grid at a simple ratio of the reference tempo: track again near the reference.
  const t = chordsM(r).tempo;
  if (t && t.reference && t.nearest && t.nearest !== '1' && !c.beatBpm) {
    const before = chordsGates(r);
    const trial: Recipe = { ...recipe, chords: { ...c, beatBpm: t.reference } };
    log(`  beat grid at ${t.nearest} of the reference tempo (${t.aligner} vs ${t.reference}): tracking again near ${t.reference}…`);
    const r2 = await measure(trial, CHORD_STAGES, log);
    const t2 = chordsM(r2).tempo;
    const keep = noGateWorse(before, chordsGates(r2), ['tempo vs reference']);
    const locked = t2?.nearest === '1';
    if (locked && keep.ok) {
      c.beatBpm = t.reference;
      note(notes, `beat grid re-tracked near ${t.reference} bpm: tempo ${t.aligner} → ${t2!.aligner} (≈ 1), no chord gate worse`);
      r = r2;
    } else {
      note(notes, `beat grid re-tracking near ${t.reference} bpm tried and dropped: tempo ${t.aligner} → ${t2?.aligner ?? '?'} (${t2?.nearest ?? 'no simple ratio'})${keep.ok ? '' : `; worse: ${keep.worse.join(', ')}`}`);
    }
  }
  return r;
}

/** A RecipeChords for another version of the sheet (its own declared shift). */
async function chordsFor(url: string, because: string): Promise<RecipeChords> {
  const raw = await getTab(url);
  const shift = declaredShift({ capo: raw.capo, tuning: raw.tuning }, raw.content);
  return {
    url,
    version: raw.versions.find((v) => v.url === url)?.version ?? null,
    type: raw.type,
    rating: Math.round(raw.rating * 1000) / 1000,
    votes: raw.votes,
    contentSha256: sha256(raw.content),
    chosenBecause: because,
    capo: shift.capo,
    tuning: raw.tuning,
    tuningOffsetSemitones: shift.tuningOffset,
    soundingShift: shift.soundingShift,
    shiftSource: 'sheet',
    shiftEvidence: shift.evidence,
    chroma: 'harmonic',
  };
}

/**
 * Repair the chords: the chosen sheet's shift and beat grid; then, if it still fails on a
 * recording that passed, up to 2 more Ultimate Guitar versions of the same song (artist AND title
 * matched), the first that passes every gate. What was tried goes into recipe.chords.
 */
export async function repairChords(recipe: Recipe, log: Log, keepSheet = false): Promise<Report | null> {
  if (recipe.chords && !recipe.chords.chroma) {
    recipe.chords.chroma = 'harmonic';
    note((recipe.chords.repairs ??= []), 'pitch read from the harmonic stems (mix − drums − vocals)');
  }
  if (!recipe.chords || !recipe.recording) return null;
  log('repairing the chords…');
  let r = await repairChordsChoice(recipe, log);
  if (chordsUsable(r) || r.overall.recording === 'fail' || r.stages.chords.status === 'skipped') return r;
  if (recipe.requesterLinks.chords) {
    note(recipe.chords.repairs!, 'other versions not tried: the requester linked this sheet');
    return r;
  }
  if (keepSheet) {
    // A request that refreshes the recording only keeps the song's chord sheet: another version is
    // chosen only when the chords are chosen again (refresh chords), never as a side effect.
    note(recipe.chords.repairs!, 'other versions not tried: the song keeps its sheet (request with the chords refreshed to choose another)');
    return r;
  }
  const first = recipe.chords;
  const raw = await getTab(first.url);
  const tried: NonNullable<RecipeChords['versionsTried']> = [{ url: first.url, version: first.version, rating: first.rating, votes: first.votes, outcome: `chords ${r.overall.chords}` }];
  for (const v of otherVersions(raw.versions, first.url)) {
    const other = await getTab(v.url);
    if (!matchSong([{ artist: other.artist, song: other.song }], recipe.canonical.artist, recipe.canonical.title)) {
      tried.push({ url: v.url, version: v.version, rating: v.rating, votes: v.votes, outcome: `skipped: "${other.artist} – ${other.song}" is not this song` });
      continue;
    }
    log(`  another version: ${v.url}`);
    const trial: Recipe = { ...recipe, chords: { ...(await chordsFor(v.url, `${first.chosenBecause}; version ${first.version ?? '?'} failed its gates, this is the next best by rating × votes (score ${round(ugScore(v))})`)), repairs: [] } };
    const r2 = await repairChordsChoice(trial, log);
    tried.push({ url: v.url, version: v.version, rating: v.rating, votes: v.votes, outcome: `chords ${r2.overall.chords}` });
    if (chordsUsable(r2)) {
      recipe.chords = { ...trial.chords!, versionsTried: tried };
      return r2;
    }
  }
  recipe.chords = { ...first, versionsTried: tried };
  r = await measure(recipe, CHORD_STAGES, log);
  return r;
}

/* ---------------- tab ---------------- */

/** Tempo scales tried, in this order, only when the tab fails at its notated tempo. */
export const TEMPO_SCALES = [2 / 3, 3 / 2, 1 / 2, 2];
const scaleName = (x: number) => ({ [2 / 3]: '2/3', [3 / 2]: '3/2', [1 / 2]: '1/2', 2: '2', 1: '1' })[x] ?? String(round(x));

/**
 * Of the tempo scales tried, the one to keep: those whose tab passes every gate (synced), the best
 * match (onsetWithin60ms for an instrument, sungPitchMatch for a voice) first, then the scale
 * closest to 1. Null when none passes.
 */
export function chooseTempoScale(trials: { scale: number; usable: boolean; match: number | null }[]): number | null {
  const ok = trials.filter((t) => t.usable).sort((a, b) => (b.match ?? 0) - (a.match ?? 0) || Math.abs(Math.log(a.scale)) - Math.abs(Math.log(b.scale)));
  return ok[0]?.scale ?? null;
}

const TAB_STAGES: StageName[] = ['reference', 'recording', 'stems', 'tab'];
const tabUsable = (r: Report) => r.overall.tab === 'synced' || r.overall.tab === 'synced-beats-unreliable';
const tabMatch = (r: Report) => {
  const q = (r.stages.tab.measurements.quality ?? {}) as Record<string, number>;
  return r.stages.tab.measurements.melody === 'voice' ? q.sungPitchMatch ?? null : q.onsetWithin60ms ?? null;
};

/**
 * Repair the tab: the aligner reads the 4-stem split; every part of the transcription is listed;
 * and, only when the part fails at its notated tempo, the tempo scales 2/3, 3/2, 1/2, 2 are tried
 * and the best that passes every gate is kept.
 */
export async function repairTab(recipe: Recipe, log: Log): Promise<Report | null> {
  const t = recipe.tab;
  if (!t || !recipe.recording) return null;
  log('repairing the tab…');
  const notes = (t.repairs ??= []);
  if (t.alignerStems !== 'htdemucs') {
    t.alignerStems = 'htdemucs';
    note(notes, 'aligned on the 4-stem split (htdemucs), which the build now makes');
  }
  if (t.source === 'songsterr' && !t.parts) {
    const { meta } = (await songsterr(Number(t.id), t.partIndex)) as { meta: any };
    t.parts = songsterrTracks(meta).map((p) => ({ index: p.index, name: p.name, instrument: p.instrument, vocal: p.vocal }));
  }
  const r = await measure(recipe, TAB_STAGES, log);
  if (tabUsable(r) || r.overall.recording === 'fail' || r.stages.tab.status === 'skipped' || !(t.source === 'songsterr')) return r;
  if (t.tempoScale !== 1) return r; // a scale chosen before: changed only by a fresh resolve
  const trials: { scale: number; usable: boolean; match: number | null; report: Report }[] = [];
  for (const scale of TEMPO_SCALES) {
    log(`  tab at ${scaleName(scale)} of its notated tempo…`);
    const rr = await measure({ ...recipe, tab: { ...t, tempoScale: scale } }, TAB_STAGES, log);
    trials.push({ scale, usable: tabUsable(rr), match: tabMatch(rr), report: rr });
  }
  const pick = chooseTempoScale(trials);
  // One note per repair kind: a new run's numbers replace the last run's.
  t.repairs = notes.filter((n) => !/^tempo scales? /.test(n));
  const summary = trials.map((x) => `${scaleName(x.scale)}: ${x.report.overall.tab}${x.match === null ? '' : ` (${round(x.match)})`}`).join(', ');
  if (pick === null) {
    note(t.repairs, `tempo scales tried, none passes every gate: ${summary}; the notated tempo is kept`);
    return r;
  }
  t.tempoScale = pick;
  note(t.repairs, `tempo scale ${scaleName(pick)} chosen (at 1 the tab is ${r.overall.tab}): ${summary}`);
  return trials.find((x) => x.scale === pick)!.report;
}

/**
 * Every repair, in order, on a recipe (changed in place); then the caller builds as usual.
 * `progress`: called with each measuring build's stage and lines.
 */
export async function repairSong(recipe: Recipe, log: (s: string) => void, progress?: BuildOptions['onStage'], opts: { keepSheet?: boolean } = {}): Promise<Recipe> {
  const l: Log = Object.assign((s: string) => log(s), { onStage: progress });
  await repairChords(recipe, l, opts.keepSheet);
  await repairTab(recipe, l);
  return recipe;
}
