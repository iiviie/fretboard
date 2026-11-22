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
import { getTab } from '../ug';
import { matchSong } from '../../src/lib/sheetMatch';
import { score as ugScore, viewLabel } from '../../src/lib/ugSearch';
import { buildSong } from './build';
import type { Recipe, RecipeChords } from './recipe';
import { round, type Gate, type Report, type StageName } from './report';
import { declaredShift, mod12 } from './sheetShift';
import { sha256 } from './run';
import { THRESHOLDS } from './thresholds';

type Log = (s: string) => void;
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

const measure = (recipe: Recipe, stages: StageName[], log: Log) => buildSong(recipe, () => {}, { only: stages }).then((r) => (log(`  measured: chords ${r.overall.chords}, tab ${r.overall.tab}`), r));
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
    const d = shiftDecision(sheet, scan);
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
export async function repairChords(recipe: Recipe, log: Log): Promise<Report | null> {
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

/** Every repair, in order, on a recipe (changed in place); then the caller builds as usual. */
export async function repairSong(recipe: Recipe, log: Log): Promise<Recipe> {
  await repairChords(recipe, log);
  return recipe;
}
