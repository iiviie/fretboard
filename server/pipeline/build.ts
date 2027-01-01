/**
 * Phase 2: build. A pure function of the recipe (and the pinned tools): it never searches, ranks
 * or reads the clock to decide anything. It measures what the recipe's choices produce and judges
 * each stage with the gates in thresholds.ts. Milestone 1 repairs nothing.
 */
import { existsSync, mkdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { scoreFromFlat, type Score } from '../../src/lib/flat';
import { songFromUG } from '../../src/lib/song';
import { scoreFromSongsterr } from '../../src/lib/songsterr';
import { chordSyncRequest, notesSyncRequest, type ChordSync, type NoteSync } from '../../src/lib/track';
import { appAlignerStems, ensureHarmonic, ensurePinnedTrack, ensureStems, OWN_GUITAR, SEPARATOR, SIX_NAME, startStems, STEM4_EXT, stem4File, stem6File, stemStatus } from '../audio';
import { flatScore } from '../ug';
import { Refused, songsterrVideoPoints } from '../sources';
import { measureLyricSync, type LyricSync } from './lyricsAlign';
import { getTab, songsterr } from './net';
import { PIPELINE, recipeHash, tabKey, type Recipe } from './recipe';
import { banded, check, crashed, gate, overallOf, round, skipped, stageStatus, type Gate, type Report, type StageName, type StageReport } from './report';
import { knownVersions, matchVersion, primaryVersions, referenceOf, tempoMapLength, type KnownVersion, type TempoMarker } from './reference';
import { AUDIO, probe, PROBES, run, runSync, sha256, sha256File, since, STEMS4, STEMS6 } from './run';

const readJson = (f: string): unknown => {
  try {
    return JSON.parse(readFileSync(f, 'utf8'));
  } catch {
    return null;
  }
};
import { approxTabGates, drumRatio, finalizeRecording, isOtherCut, tabGates } from './judge';
import { provenanceOf } from '../sourcePick';

/** The uploader's page for a recording page URL (soundcloud.com/<account>/<track>). */
const accountUrl = (u: string) => {
  try {
    const x = new URL(u);
    return `${x.origin}/${x.pathname.split('/').filter(Boolean)[0] ?? ''}`;
  } catch {
    return '';
  }
};
import { beatTimes, otherParts, type TabCheck } from './tabcheck';
import { placeOnGrid } from './gridPlace';
import type { RecProbe } from './recording';
import { mod12 } from './sheetShift';
import { tempoGate } from './tempo';
import { THRESHOLDS as T } from './thresholds';
import { NONDETERMINISM, toolMismatches, toolVersions } from './tools';

type Log = (s: string) => void;
/** A gate that only says a source changed since the recipe: the build judged what is there now. */
const drift = (g: Gate): Gate => ({ ...g, caveat: 'drift' });
/** A warning stage's sentence: what still holds, and what doesn't. */
function doubts(head: string, gates: Gate[]) {
  const bad = gates.filter((g) => g.ok !== true);
  const parts = bad.map((g) =>
    g.caveat === 'beats'
      ? g.ok === null
        ? 'the beat grid could not be checked against a reference tempo'
        : 'the beat grid is at the wrong metrical level, so the beat and strum display is unreliable'
      : g.caveat === 'drift'
        ? `${g.name.replace(/^same |unchanged$/g, '').trim()} changed since the recipe`
        : `${g.name} is unverified`,
  );
  return `${head}, but ${parts.join('; ')}.`;
}
const signed = (n: number) => (n > 0 ? `+${n}` : String(n));
/** The used sounding shift against the sheet's own (capo + tuning), as a signed semitone move −5…+6. */
export const displayTranspose = (used: number, sheet: number) => {
  const d = (((used - sheet) % 12) + 12) % 12;
  return d > 6 ? d - 12 : d;
};

interface Ctx {
  recipe: Recipe;
  id: string;
  audio: string;
  audioSha: string | null;
  durationSec: number | null;
  versions: KnownVersion[];
  /** The known version the recording matched (the tab stage needs to know if it is another cut). */
  matched: { version: KnownVersion; off: number } | null;
  refBpm: number | null;
  log: Log;
  opts: BuildOptions;
}

export interface BuildOptions {
  /**
   * Measure this file instead of the track's own (resolve checking a candidate recording as an
   * unlisted cut). The track's cache is left alone, and no stems are read or split.
   */
  audio?: string;
  /** Only these stages (the others are skipped). */
  only?: StageName[];
  /** Called as each stage starts, and with every progress line inside it (for a job's progress). */
  onStage?: (stage: StageName | 'words', line: string) => void;
}

/* ---------------- reference ---------------- */

function referenceStage(ctx: Ctx): StageReport {
  const t0 = Date.now();
  const { duration, bpm } = referenceOf(ctx.recipe.reference.sources);
  ctx.versions = knownVersions(ctx.recipe.reference.sources);
  ctx.refBpm = bpm.value;
  const sources = new Set(ctx.versions.map((v) => v.source));
  const gates: Gate[] = [
    check(
      'independent sources',
      `${sources.size} (${[...sources].join(', ') || 'none'})`,
      sources.size >= 2 ? true : null,
      '≥ 2 sources with a known version',
      'One source alone can be wrong, and with none a wrong recording (sped up, a remix) cannot be told from the right one.',
      'soft',
    ),
  ];
  const list = ctx.versions.map((v) => `${Math.round(v.durationSec)} s (${v.source} ${v.kind})`);
  return {
    status: stageStatus(gates),
    measurements: {
      knownVersions: ctx.versions,
      summaryDurationSec: duration.value,
      summaryAgreement: duration.agreement,
      bpm: bpm.value,
      sources: ctx.recipe.reference.sources.map((s) => ({ source: s.source, durationSec: s.durationSec, bpm: s.bpm ?? null })),
    },
    gates,
    message: ctx.versions.length
      ? `Known versions of the song: ${list.join(', ')}.`
      : "No independent length was found for this song, so the recording can't be checked against one.",
    seconds: since(t0),
  };
}

/* ---------------- recording ---------------- */

async function recordingStage(ctx: Ctx): Promise<StageReport> {
  const t0 = Date.now();
  const rec = ctx.recipe.recording!;
  if (!ctx.opts.audio) {
    // Not a search: the recipe's own link, downloaded (as the app does) when the cache holds
    // nothing or another recording.
    if (!existsSync(ctx.audio)) ctx.log(`downloading the pinned recording ${rec.url}`);
    await ensurePinnedTrack(ctx.id, rec, { artist: ctx.recipe.requested.artist, title: ctx.recipe.requested.title });
  }
  ctx.audioSha = await sha256File(ctx.audio);
  const { result: p, cached } = await probe<RecProbe>(ctx.id, { kind: 'recording', audio: ctx.audio }, ctx.audioSha);
  ctx.durationSec = p.durationSec;
  // The primary version first (the one most sources agree on); a secondary one (a radio edit, a
  // compilation cut) only when the recording matches no primary length.
  const primary = primaryVersions(ctx.versions);
  const mp = matchVersion(p.durationSec, primary);
  const m = mp ?? matchVersion(p.durationSec, ctx.versions);
  const secondary = !!m && !mp;
  ctx.matched = m;
  const nSources = new Set(ctx.versions.map((v) => v.source)).size;
  const nearest = [...ctx.versions].sort((a, b) => Math.abs(p.durationSec - a.durationSec) - Math.abs(p.durationSec - b.durationSec))[0];
  const describe = (v: KnownVersion, off: number) => `${round(p.durationSec, 1)} s ≈ ${v.durationSec} s ${v.source} ${v.kind} (${off >= 0 ? '+' : ''}${round(off * 100, 1)}%)`;
  // No version: unverified. One source: matching it is only a warning's worth of evidence, but a
  // recording far from the only version known is still judged wrong (with the tuning gate beside it).
  const lengthGate = !ctx.versions.length
    ? check('matches a known version', null, null, `within ${T.recording.versionTolerance * 100}% of one`, 'Unverified: no independent length is known for this song.', 'soft')
    : m && secondary
      ? {
          ...check(
            'matches a known version',
            `${describe(m.version, m.off)}: a secondary version (a shorter or other edit), not the ${Math.round(primary[0]?.durationSec ?? 0)} s the sources agree on`,
            false,
            `within ${T.recording.versionTolerance * 100}% of the primary version`,
            'A recording that only matches a secondary length (one of many MusicBrainz lengths: a radio edit, a compilation cut) is weaker evidence than one matching the version the sources agree on.',
            'soft',
          ),
          caveat: 'edit' as const,
        }
      : m
      ? check('matches a known version', describe(m.version, m.off), nSources >= 2 ? true : null, `within ${T.recording.versionTolerance * 100}% of one`, nSources >= 2 ? 'A sped-up copy, a remix or an edit matches no known cut of the song.' : 'Single reference: only one source knows this song\'s length.', 'soft')
      : check(
          'matches a known version',
          `${round(p.durationSec, 1)} s; nearest ${nearest.durationSec} s ${nearest.source} ${nearest.kind} (${round(((p.durationSec - nearest.durationSec) / nearest.durationSec) * 100, 1)}%)`,
          false,
          `within ${T.recording.versionTolerance * 100}% of one`,
          'A sped-up copy, a remix or an edit matches no known cut of the song.',
        );
  const gates: Gate[] = [
    drift(check('same file as recipe', ctx.audioSha.slice(0, 12), ctx.audioSha === rec.sha256, `sha256 ${rec.sha256.slice(0, 12)}…`, 'Every measurement and sync time refers to one exact file.', 'soft')),
    lengthGate,
    // Matched to a known version, a tuning offset is the recording's own pitch (a soft warning);
    // with no length match it still marks a sped-up or pitch-shifted copy.
    m
      ? (() => {
          const g = gate('tuning offset |semitones|', Math.abs(p.tuningOffsetSemitones), '<', T.recording.tuningMaxAbs, 'The length matches a known version, so an offset is the recording\'s own pitch (it sits off concert pitch), not a doctored copy; the chroma is computed at the measured tuning.', 'soft');
          return g.ok === false ? { ...g, caveat: 'pitch' as const } : g;
        })()
      : gate('tuning offset |semitones|', Math.abs(p.tuningOffsetSemitones), '<', T.recording.tuningMaxAbs, 'With no length match, a recording between semitones is a sped-up or pitch-shifted copy.'),
    gate('loudness (dBFS RMS)', p.rmsDb, '>=', T.recording.minRmsDb, 'Silence or a broken download.'),
    gate('clipped samples', p.clipFraction, '<=', T.recording.maxClipFraction, 'A broken or badly made file.', 'soft'),
    gate('longest gap inside (s)', p.longestInnerSilenceSec, '<=', T.recording.maxSilentRunSec, 'A download with a hole in it.'),
  ];
  const status = stageStatus(gates);
  const bad = gates.filter((g) => g.ok === false && g.severity === 'hard');
  return {
    status,
    measurements: {
      ...p,
      // Who uploaded it (the page says "uploaded by …" for a third party: its identity is not proven).
      provenance: rec.origin === 'requester' ? 'requester' : rec.provenance ?? provenanceOf({ uploader: rec.uploader, uploader_url: accountUrl(rec.url) }, ctx.recipe.canonical.artist).provenance,
      uploader: rec.uploader,
      uploaderSlug: rec.uploaderSlug ?? (rec.youtube ? rec.youtube.channelId : provenanceOf({ uploader_url: accountUrl(rec.url) }, '').uploaderSlug),
      // A YouTube recording: whose channel it is (for a requester's link too: provenance stays 'requester').
      ...(rec.youtube ? { youtube: { videoId: rec.youtube.videoId, channel: rec.youtube.channel, channelProvenance: rec.youtube.channelProvenance, channelKind: rec.youtube.channelKind, format: rec.youtube.format.id } } : {}),
      matchedVersion: m ? { ...m.version, off: m.off, primary: !secondary } : null,
      primaryVersions: primary.map((v) => ({ source: v.source, durationSec: v.durationSec })),
      nearestVersion: nearest ? { ...nearest, off: round((p.durationSec - nearest.durationSec) / nearest.durationSec) } : null,
      sha256: ctx.audioSha, fileBytes: statSync(ctx.audio).size, cached },
    gates,
    message:
      status === 'fail'
        ? `This recording looks wrong for the song: ${bad.map((g) => g.name).join(', ')}${m ? '' : ` (${Math.round(p.durationSec)} s; known versions ${ctx.versions.map((v) => `${Math.round(v.durationSec)} s`).join(', ') || 'none'})`}.`
        : !ctx.versions.length
          ? 'The recording sounds sane, but no known length of the song was found to check it against.'
          : m
            ? `The recording is the ${m.version.kind} cut (${Math.round(p.durationSec)} s${nSources < 2 ? ', only one source to check against' : ''}) and sits in tune.`
            : 'The recording sounds sane.',
    seconds: since(t0),
  };
}

/* ---------------- chords ---------------- */

interface Scan {
  tempo: number;
  fitByShift: { shift: number; fit: number; evenlySpread: number; bestPossible: number; skipped: number }[];
  bestShift: number;
  secondShift: number;
  margin: number;
  spots: Record<string, { summary: { rank1: number; bassMatch: number; visibleChange: number; n: number } }>;
}

/** The chords' aligner requests for a fetched sheet: at the sounding shift (`body`), and unshifted. */
function chordsBodies(recipe: Recipe, raw: Awaited<ReturnType<typeof getTab>>, harmonicPath: string | null) {
  const c = recipe.chords!;
  const plain = chordSyncRequest(songFromUG(raw));
  const shift = c.soundingShift;
  const extra = { ...(harmonicPath ? { chroma: harmonicPath } : {}), ...(c.beatBpm ? { beatBpm: c.beatBpm } : {}) };
  const shifted = { ...plain, chords: plain.chords.map((x) => ({ pcs: x.pcs.map((p) => mod12(p + shift)), bass: x.bass === null ? null : mod12(x.bass + shift) })) };
  return { body: { track: recipe.canonical.id, ...shifted, ...extra }, plain, extra };
}

/**
 * The exact request the chords stage sends to the aligner (server/audio.ts syncWithStems, no
 * stems) for a recipe: its sheet at the sounding shift, its beat-grid repair, and the harmonic
 * stems file when given (`ensureHarmonic(id)`; the recipe's `chroma: 'harmonic'` asks for it).
 * A page that plays the song's chords sends this, so it shows exactly what the gates judged.
 */
export async function chordsRequestFor(recipe: Recipe, harmonicPath: string | null): Promise<Record<string, unknown>> {
  if (!recipe.chords) throw new Error(`${recipe.canonical.id} has no chord sheet`);
  return chordsBodies(recipe, await getTab(recipe.chords.url), recipe.chords.chroma === 'harmonic' ? harmonicPath : null).body;
}

async function chordsStage(ctx: Ctx): Promise<StageReport> {
  const t0 = Date.now();
  const c = ctx.recipe.chords!;
  const raw = await getTab(c.url);
  const contentSha = sha256(raw.content);
  // Cached locally (never committed) so the sheet-cleaning tests can check the parsed chords.
  mkdirSync(join(PROBES, ctx.id), { recursive: true });
  writeFileSync(join(PROBES, ctx.id, 'sheet.json'), JSON.stringify({ url: c.url, contentSha256: contentSha, content: raw.content }));
  const shift = c.soundingShift;
  // Pitch content from the harmonic stems (mix − drums − vocals) when the recipe says so and the
  // split exists; beats and loudness always from the mix. A repaired beat grid starts near beatBpm.
  const harmonic = c.chroma === 'harmonic' && !ctx.opts.audio && stemStatus(ctx.id).state === 'ready' ? await ensureHarmonic(ctx.id) : null;
  const { body, plain, extra } = chordsBodies(ctx.recipe, raw, harmonic);
  const req = plain;
  const unparsed = req.chords.filter((x) => !x.pcs.length).length;

  // The app's aligner at the sounding shift (exactly what a page sends: chordsRequestFor), and at 0.
  const atShift = await runSync<ChordSync>(ctx.id, body, 'none', ctx.opts.audio);
  const atZero = mod12(shift) === 0 ? atShift : await runSync<ChordSync>(ctx.id, { track: ctx.id, ...req, ...extra }, 'none', ctx.opts.audio);
  const { result: scan, cached } = await probe<Scan>(ctx.id, { kind: 'chordscan', audio: ctx.audio, beatsPerBar: req.beatsPerBar, chords: req.chords, spotShifts: [mod12(shift), 0], spotCount: T.chords.spotCount, ...extra }, ctx.audioSha!);

  const q = atShift.result.quality;
  const spots = scan.spots[String(mod12(shift))]?.summary;
  const tempo = atShift.result.tempo;
  const { ratio, nearest, ...tempoG } = tempoGate(tempo, ctx.refBpm);
  const fits = scan.fitByShift.map((f) => f.fit);
  const scanAtShift = scan.fitByShift[mod12(shift)];

  const gates: Gate[] = [
    drift(check('sheet unchanged', contentSha.slice(0, 12), contentSha === c.contentSha256, `sha256 ${c.contentSha256.slice(0, 12)}…`, 'The sheet on UG was edited since the recipe was made.', 'soft')),
    check(
      'scan best = declared shift',
      `${signed(scan.bestShift > 6 ? scan.bestShift - 12 : scan.bestShift)} vs ${signed(shift)}`,
      scan.bestShift === mod12(shift),
      '== (mod 12)',
      'Of the 12 transpositions, the recording must fit the one the sheet declares (capo + tuning) best; otherwise the key, the capo or the recording is wrong.',
    ),
    banded('scan margin', scan.margin, true, T.chords.scanMargin, T.chords.scanMarginFail, 'A clear winner: when two transpositions fit about as well, neither is trustworthy.'),
    gate('fit − evenlySpread', q.fit - q.evenlySpread, '>=', T.chords.fitOverEven, 'The alignment must explain the audio much better than chords spread evenly over the song.'),
    gate('spot checks: chord ranked first (share)', spots?.n ? spots.rank1 / spots.n : null, '>=', T.chords.spotRankMin, `Right after each change (${spots?.n ?? 0} checked), the sheet's chord should be the best match among the song's chords.`),
    gate('spot checks: bass right (share)', spots?.n ? spots.bassMatch / spots.n : null, '>=', T.chords.spotBassMin, `Right after each change (${spots?.n ?? 0} checked), the loudest low note should be the chord's bass.`),
    tempoG,
  ];
  if (c.chroma === 'harmonic')
    gates.push(check('pitch read from the harmonic stems', harmonic ? 'yes' : 'no (stems missing): read from the mix', harmonic ? true : null, 'harmonic stems', 'The gates were calibrated on the harmonic stems (mix − drums − vocals); on the full mix the same chords score lower.', 'soft'));
  if (c.shiftSource === 'scan')
    gates.push({ ...check("sheet's capo / tuning agrees", `sheet ${signed(c.capo + c.tuningOffsetSemitones)}, used ${signed(shift)}`, false, 'sheet = used shift', "The sheet's capo or tuning note disagrees with the recording; the chords are shifted to where the recording fits them clearly best.", 'soft'), caveat: 'sheet' });
  const status = stageStatus(gates);
  const failed = gates.filter((g) => g.ok === false && g.severity === 'hard').map((g) => g.name);
  return {
    status,
    measurements: {
      declaredShift: shift,
      /**
       * Semitones the sheet's written chords must move so their names match the recording, played
       * with the sheet's own capo / tuning: 0 when they explain the key; otherwise the page shows the
       * chords transposed and says so ("transposed to match the recording").
       */
      displayTranspose: displayTranspose(shift, c.capo + c.tuningOffsetSemitones),
      chordCount: req.chords.length,
      uniqueChords: new Set(req.chords.map((x) => JSON.stringify(x))).size,
      unparsedChords: unparsed,
      atDeclaredShift: { ...q, fitOverEven: round(q.fit - q.evenlySpread), tempo, cached: atShift.cached },
      atShiftZero: { ...atZero.result.quality, fitOverEven: round(atZero.result.quality.fit - atZero.result.quality.evenlySpread), cached: atZero.cached },
      scan: { fits, bestShift: scan.bestShift, secondShift: scan.secondShift, margin: scan.margin, cached },
      // The scan runs the same aligner with features computed once; it must agree with the real run.
      scanVsAlignerAtDeclared: round(Math.abs(scanAtShift.fit - q.fit)),
      spots: Object.fromEntries(Object.entries(scan.spots).map(([k, v]) => [k, v.summary])),
      tempo: { aligner: tempo, reference: ctx.refBpm, ratio, nearest, beatBpm: c.beatBpm ?? null },
      chroma: harmonic ? 'harmonic' : 'mix',
      // Every chord's start (s) at the sounding shift, for verify to compare (null: skipped).
      changeTimes: atShift.result.changes,
      beatCount: atShift.result.beats.length,
    },
    gates,
    message:
      status === 'pass'
        ? `The chords line up with the recording at ${shift ? `${signed(shift)} semitones (capo / tuning)` : 'the written pitch'}.`
        : status === 'warn'
          ? doubts('The chords line up', gates)
          : scan.bestShift !== mod12(shift)
            ? `The chords don't line up: the recording fits the sheet best ${signed(scan.bestShift > 6 ? scan.bestShift - 12 : scan.bestShift)} semitones from what it declares (${signed(shift)}).`
            : `The chords don't line up with this recording (${failed.join(', ')}).`,
    seconds: since(t0),
  };
}

/* ---------------- tab ---------------- */

/** A part of the recipe's tab as the app's Score (the pinned part unless `partIndex` says another). */
export async function loadScore(recipe: Recipe, partIndex = recipe.tab!.partIndex): Promise<{ score: Score; revision: string; part: any }> {
  const t = recipe.tab!;
  if (t.source === 'songsterr') {
    const { meta, part, partIndex: i } = (await songsterr(Number(t.id), partIndex)) as { meta: any; part: any; partIndex: number };
    return { score: scoreFromSongsterr(meta, part, i), revision: String(meta.revisionId), part };
  }
  const { meta, score } = (await flatScore(t.id)) as { meta: any; score: any };
  return { score: scoreFromFlat(t.id, meta, score), revision: String(meta.modificationDate ?? ''), part: null };
}

/** The note request exactly as the tab page builds it (src/lib/track.ts), with the recipe's tempo scale. */
export const notesRequest = notesSyncRequest;

/**
 * The exact request the tab stage sends to the aligner for a recipe's pinned part: the tab page
 * sends this, with the 4-stem split as its stems (server/audio.ts `appAlignerStems`), so it shows
 * exactly what the gates judged. Only the pinned part is ever aligned: every other part is placed
 * on its grid (`placePartOnGrid`, server/pipeline/grid.ts), never given its own offset search
 * (aligned on their own, Wicked Game's acoustic parts land 16 bars off).
 */
export async function tabRequestFor(recipe: Recipe, partIndex?: number): Promise<Record<string, unknown>> {
  if (!recipe.tab) throw new Error(`${recipe.canonical.id} has no tab`);
  if (partIndex !== undefined && partIndex !== recipe.tab.partIndex)
    throw new Error(`Part ${partIndex} isn't aligned on its own: place it on the pinned part's grid with placePartOnGrid(recipe, ${partIndex}).`);
  const { score } = await loadScore(recipe, partIndex);
  return { track: recipe.canonical.id, ...notesSyncRequest(score, recipe.tab.tempoScale) };
}

/**
 * Convert Songsterr's human-verified per-bar `video-points` (`points[i]` = start of bar i in
 * seconds) into a `NoteSync` matching `score`. Returns null when the bar count doesn't cover the
 * score (e.g. unrolled repeats) or points are degenerate.
 */
export function videoPointsToNoteSync(points: number[], score: Score): NoteSync | null {
  const nBars = score.measures.length;
  if (nBars < 2 || points.length < nBars) return null;
  const barStarts = points.slice(0, nBars);
  const durs: number[] = [];
  for (let i = 0; i < nBars - 1; i++) {
    const dt = barStarts[i + 1] - barStarts[i];
    if (dt > 0.05) durs.push(dt / Math.max(1, score.measures[i].beats));
  }
  if (!durs.length) return null;
  durs.sort((a, b) => a - b);
  const medianSpb = durs[Math.floor(durs.length / 2)];
  const lastBarEnd = points.length > nBars && points[nBars] > barStarts[nBars - 1]
    ? points[nBars]
    : barStarts[nBars - 1] + medianSpb * score.measures[nBars - 1].beats;

  const sounding = score.measures.flatMap((m) => m.events).filter((e) => !e.rest);
  const times = sounding.map((e) => {
    let lo = 0;
    let hi = nBars - 1;
    while (lo < hi) {
      const mid = (lo + hi + 1) >> 1;
      if (score.measures[mid].start <= e.t + 1e-6) lo = mid;
      else hi = mid - 1;
    }
    const m = score.measures[lo];
    const b0 = barStarts[lo];
    const b1 = lo + 1 < nBars ? barStarts[lo + 1] : lastBarEnd;
    const frac = Math.max(0, Math.min(1, (e.t - m.start) / Math.max(0.25, m.beats)));
    return Math.round((b0 + frac * Math.max(0.05, b1 - b0)) * 1000) / 1000;
  });

  return {
    bars: barStarts.map((x) => Math.round(x * 1000) / 1000),
    times,
    contour: { dt: 0.05, midi: [] },
    secondsPerBeat: Math.round(medianSpb * 10000) / 10000,
    quality: { videoPoints: 1, barsMatched: nBars },
  };
}

/** FRETBOARD_TAB_MAX_SEC: the longest recording a tab is lined up with (none unless set; container/songs/Dockerfile). */
const TAB_MAX_SEC = Number(process.env.FRETBOARD_TAB_MAX_SEC) || Infinity;

async function tabStage(ctx: Ctx): Promise<StageReport> {
  const t0 = Date.now();
  const t = ctx.recipe.tab!;
  const { score, revision, part } = await loadScore(ctx.recipe);
  const req = notesRequest(score, t.tempoScale);
  const body = { track: ctx.id, ...req }; // = tabRequestFor(recipe)
  const own =
    t.source === 'songsterr'
      ? tempoMapLength(
          score.measures.map((m) => m.beats),
          ((part?.automations?.tempo ?? []) as any[]).map((m) => ({ measure: Number(m.measure), bpm: Number(m.bpm), type: Number(m.type) || 4 }) as TempoMarker),
        )
      : null;
  // At a tempo scale other than 1 the tab is claimed to run that much faster: its own length too.
  const ownSec = own && Number.isFinite(own.seconds) ? own.seconds / t.tempoScale : null;
  // The recording is another cut than the transcription's own when it matched a different known
  // version (or none): an extra intro or a missing chorus moves the tab, and its span may differ.
  const otherCut = t.source === 'songsterr' && isOtherCut(ctx.durationSec, ownSec);
  const base = {
    notes: req.notes.length,
    bars: score.measures.length,
    notatedBpm: score.bpm,
    alignerBpm: req.bpm ?? null,
    tempoMap: (req as { tempoMap?: unknown[] }).tempoMap?.length ?? 0,
    tempoScale: t.tempoScale,
    tempoIsReal: !!score.tempoIsReal,
    melody: score.melody,
    instrument: score.instrument ?? null,
    revision,
    ownLengthSec: ownSec ? round(ownSec, 1) : null,
    otherCut,
  };
  // The aligner's tables grow with the square of the recording's length: where memory is counted (a
  // container), a long one keeps its tab unsynced rather than losing the chords with it.
  if (ctx.durationSec && ctx.durationSec > TAB_MAX_SEC)
    return { ...skipped(`This recording is ${Math.round(ctx.durationSec / 60)} minutes long; a tab is lined up with one of up to ${Math.floor(TAB_MAX_SEC / 60)}.`, true), measurements: { ...base, available: true } };
  let s: Awaited<ReturnType<typeof runSync<NoteSync>>>;
  try {
    s = await runSync<NoteSync>(ctx.id, body, t.alignerStems, ctx.opts.audio);
  } catch (e) {
    // An aligner crash is this stage's failure, with the real message, not the build's.
    const r = crashed(e, since(t0), base);
    r.gates.unshift(drift(check('same revision as recipe', revision, revision === (t.revision ?? ''), String(t.revision ?? '–'), 'The transcription was edited since the recipe was made.', 'soft')));
    r.message = `The tab couldn't be lined up: the aligner failed (${String((e as Error).message).replace(/^.*failed: /, '')}).`;
    return r;
  }
  const q = s.result.quality as Record<string, any>;
  const bars = s.result.bars;
  const instrument = t.melody === 'instrument';
  const placed = tabGates({
    melody: instrument ? 'instrument' : 'voice',
    quality: q,
    bars,
    lastBarBeats: score.measures[score.measures.length - 1]?.beats ?? score.beatsPerBar,
    secondsPerBeat: s.result.secondsPerBeat,
    durationSec: ctx.durationSec,
    ownLengthSec: ownSec,
    otherCut,
  });
  const { end, span } = placed;
  const gates: Gate[] = [drift(check('same revision as recipe', revision, revision === (t.revision ?? ''), String(t.revision ?? '–'), 'The transcription was edited since the recipe was made.', 'soft')), ...placed.gates];
  // Placement evidence (milestone 2c): a part's own gate (note attacks, or the sung pitch) says
  // little about where its bars are (Wicked Game's acoustic parts aligned on their own land 16
  // bars off and still score 0.72 on onsetWithin60ms). A Songsterr tab is synced only when the
  // independent placement checks pass too: with a drum part, the drum tempo, the pitch offset and
  // kick/snare; without one, the pitch offset. All of them passing with only the attacks gate
  // failing is 'synced-approx' (drum part required).
  let checks: TabCheck | null = null;
  let checksNote: string | null = null;
  let usedVideoPoints = false;
  let vpInfo: { videoId: string; bars: number; matchesRecording: boolean } | null = null;
  const vp = t.source === 'songsterr' && !ctx.opts.audio ? await songsterrVideoPoints(Number(t.id), revision).catch(() => null) : null;
  if (vp) {
    const recVid = ctx.recipe.recording?.youtube?.videoId ?? null;
    vpInfo = { videoId: vp.videoId, bars: vp.points.length, matchesRecording: !!recVid && recVid === vp.videoId };
  }
  let finalBars = bars;
  let finalSpb = s.result.secondsPerBeat;
  let finalFirstBar = placed.firstBar;
  let finalEnd = end;
  let finalSpan = span;

  const inside = gates.find((g) => g.name === 'tab inside the recording');
  if (t.source === 'songsterr' && !ctx.opts.audio && ctx.durationSec && inside?.ok !== true)
    checksNote = "the tab doesn't fit inside the recording: there is no placement to check";
  else if (t.source === 'songsterr' && !ctx.opts.audio && ctx.durationSec) {
    try {
      checks = await placementChecks(ctx, score, bars, s.result.secondsPerBeat, placed.firstBar, end);
    } catch (e) {
      checksNote = `couldn't run: ${(e as Error).message.slice(0, 200)}`;
    }
    const hasDrums = !!checks?.drums;
    const evidence: Gate[] = !checks
      ? [check('placement evidence', checksNote ?? 'not run', null, 'pitch offset (+ drum part)', "The bar grid can't be confirmed independently of the part's own notes.")]
      : hasDrums
        ? approxTabGates(checks)
        : approxTabGates(checks).filter((g) => g.name.startsWith('pitch'));
    const own = gates.find((g) => g.name === 'onsetWithin60ms' || g.name === 'sungPitchMatch');
    const restOk = gates.filter((g) => g.ok !== true && g !== own).every((g) => g.caveat);
    const evidenceOk = evidence.every((g) => g.ok === true);
    if (own && own.name === 'onsetWithin60ms' && own.ok === false && restOk && evidenceOk && hasDrums) {
      Object.assign(own, { severity: 'soft', caveat: 'approx', why: `${own.why} Blind here (few attacks in the stem); the placement is confirmed independently below, so the timing is approximate.` });
    }
    // Every evidence gate is hard: a missing or failing one leaves the tab unsynced, by name.
    gates.push(...evidence);
    if (!hasDrums && checks) checksNote = 'no drum part in the transcription: pitch offset only, no approximate tier';
  }

  // Fallback rescue via Songsterr's human-verified video-points when the automatic aligner failed
  // hard gates on the official recording: still verified by the exact same independent placementChecks!
  if (stageStatus(gates) === 'fail' && vp && ctx.durationSec && !ctx.opts.audio) {
    const vpSync = videoPointsToNoteSync(vp.points, score);
    if (vpSync && vpSync.bars.length === score.measures.length) {
      const vpEnd = vpSync.bars[vpSync.bars.length - 1] + vpSync.secondsPerBeat * (score.measures[score.measures.length - 1]?.beats ?? score.beatsPerBar);
      if (vpSync.bars[0] >= -T.tab.endSlackSec && vpEnd <= ctx.durationSec + T.tab.endSlackSec) {
        try {
          const vpChecks = await placementChecks(ctx, score, vpSync.bars, vpSync.secondsPerBeat, vpSync.bars[0], vpEnd);
          const vpEv = vpChecks.drums ? approxTabGates(vpChecks) : approxTabGates(vpChecks).filter((g) => g.name.startsWith('pitch'));
          if (vpEv.length > 0 && vpEv.every((g) => g.ok === true)) {
            checks = vpChecks;
            finalBars = vpSync.bars;
            finalSpb = vpSync.secondsPerBeat;
            finalFirstBar = vpSync.bars[0];
            finalEnd = vpEnd;
            finalSpan = vpEnd - vpSync.bars[0];
            usedVideoPoints = true;
            // Replace failed aligner gates with the verified video-points gates
            gates.length = 0;
            gates.push(
              drift(check('same revision as recipe', revision, revision === (t.revision ?? ''), String(t.revision ?? '–'), 'The transcription was edited since the recipe was made.', 'soft')),
              check('songsterr video-points', `youtu.be/${vp.videoId} (${vp.points.length} bars)`, true, 'human bar grid verified by placement checks', 'Official Songsterr per-bar timestamps confirmed independently against the recording stems.'),
              ...vpEv,
            );
          }
        } catch {
          // Keep original aligner failure if placementChecks fails on video-points.
        }
      }
    }
  }

  const status = stageStatus(gates);
  return {
    status,
    measurements: {
      ...base,
      quality: q,
      secondsPerBeat: round(finalSpb, 4),
      firstBarSec: round(finalFirstBar, 2),
      endSec: round(finalEnd, 2),
      spanSec: round(finalSpan, 1),
      stemsUsed: s.stemsUsed,
      cached: s.cached,
      barTimes: finalBars,
      ...(vpInfo ? { videoPoints: { ...vpInfo, used: usedVideoPoints } } : {}),
      placementChecks: checks ? { ...summarizeChecks(checks), ...(checksNote ? { note: checksNote } : {}) } : checksNote,
      noteAttacks: await noteAttacks(ctx, finalBars, finalSpb, score.measures).catch((e) => `couldn't measure: ${(e as Error).message.slice(0, 160)}`),
    },
    gates,
    message: usedVideoPoints
      ? `The tab (${t.partName}) lines up with the recording via Songsterr's official bar timestamps, confirmed independently against the stems.`
      : gates.some((g) => g.caveat === 'approx')
        ? `The tab (${t.partName}) lines up with the recording, timing approximate: its own attacks can't be heard in the mix, but the drum part, the notes' pitch and the kick/snare pattern all confirm where it is.`
        : status === 'pass'
        ? `The tab (${t.partName}) lines up with the recording.`
        : status === 'warn'
          ? doubts('The tab lines up', gates)
          : `The tab doesn't line up with this recording (${gates.filter((g) => g.ok === false && g.severity === 'hard').map((g) => g.name).join(', ')}).`,
    seconds: since(t0),
  };
}

/** Run the independent placement checks (scripts/probe.py "tabcheck"); the drum checks only with a drum part. */
async function placementChecks(ctx: Ctx, score: Score, bars: number[], spb: number, firstBar: number, end: number): Promise<TabCheck> {
  const t = ctx.recipe.tab!;
  const o = await otherParts(Number(t.id), t.partIndex);
  const drums = o.drumBeats?.length ? stem4File(ctx.id, 'drums') : null;
  const harmonic = stemStatus(ctx.id).state === 'ready' ? await ensureHarmonic(ctx.id) : null;
  // Every whole-beat shift that keeps the tab inside the recording (the "tab inside" gate's slack).
  const slack = T.tab.endSlackSec;
  const lo = -Math.floor((firstBar + slack) / spb);
  const hi = Math.floor((ctx.durationSec! + slack - end) / spb);
  const shifts: number[] = [];
  for (let k = lo; k <= hi; k++) if (k) shifts.push(k);
  const req = {
    kind: 'tabcheck',
    beatTimes: beatTimes(score.measures, bars, spb),
    drumBeats: o.drumBeats,
    kickBeats: o.kickBeats,
    snareBeats: o.snareBeats,
    pitched: o.pitched,
    drums: drums && existsSync(drums) ? drums : null,
    harmonic,
    beatsPerBar: score.beatsPerBar,
    shifts,
    barStarts: score.measures.map((m) => m.start),
    nullShuffles: T.tab.approx.pitchNullShuffles,
    nullSeed: 1,
    kickSnareShifts: [-3, -2, -1, 1, 2, 3],
  };
  return (await probe<TabCheck>(ctx.id, req, ctx.audioSha!)).result;
}

/**
 * Every part of the tab on the shared bar grid (the pinned part's alignment; nothing else is
 * aligned): the share of its notes within 60 ms of an onset of its own stem (bass on the bass
 * stem, a voice on the vocals, drums on the drums, anything else on "other"). Note attacks of
 * each part, for a page's part picker; not a placement test.
 */
async function noteAttacks(ctx: Ctx, bars: number[], spb: number, grid: { beats: number }[]) {
  const t = ctx.recipe.tab!;
  if (ctx.opts.audio) return null;
  const parts = t.parts ?? [{ index: t.partIndex, name: t.partName, instrument: '', vocal: t.melody === 'voice' }];
  const stem = (p: { instrument: string; name: string; vocal: boolean }) =>
    p.vocal
      ? stem4File(ctx.id, 'vocals')
      : /drum|percussion/i.test(`${p.instrument} ${p.name}`)
        ? stem4File(ctx.id, 'drums')
        : /bass/i.test(p.instrument)
          ? stem4File(ctx.id, 'bass')
          : OWN_GUITAR && /guitar/i.test(`${p.instrument} ${p.name}`)
            ? stem6File(ctx.id, 'guitar')
            : stem4File(ctx.id, 'other');
  const req: { index: number; stem: string; times: number[] }[] = [];
  for (const p of parts) {
    let sc: Score;
    try {
      sc = (await loadScore(ctx.recipe, p.index)).score;
    } catch {
      continue;
    }
    if (!existsSync(stem(p))) continue;
    let times: number[];
    try {
      times = placeOnGrid(sc, bars, spb, grid).times;
    } catch {
      continue; // not on this grid (another bar count or bar lengths)
    }
    req.push({ index: p.index, stem: stem(p), times });
  }
  if (!req.length) return null;
  const { result } = await probe<{ parts: { index: number; notes: number; stemOnsets: number; within60ms: number | null }[] }>(ctx.id, { kind: 'attacks', parts: req }, ctx.audioSha!);
  return result.parts.map((r) => ({ ...r, stem: req.find((x) => x.index === r.index)!.stem.replace(/^.*\//, '').replace(/\.(mp3|flac)$/, ''), pinned: r.index === t.partIndex, placement: 'grid' }));
}

/** The checks' numbers worth keeping in a report (not the null's 300 margins). */
function summarizeChecks(c: TabCheck) {
  const g = approxTabGates(c);
  return {
    kickTempo: g[0].value,
    drumTempoRatio: drumRatio(c),
    pitch: g[1].value,
    kickSnareZ: g[2].value,
    passes: g.map((x) => ({ name: x.name, ok: x.ok })),
    drums: c.drums ? { notes: c.drums.notes, onsets: c.drums.onsets, within60ms: c.drums.within60ms } : null,
    kickSnare: c.kickSnare ?? null,
    pitchTranspositions: c.pitch?.transpositions ?? null,
  };
}

/* ---------------- stems ---------------- */

interface StemProbe {
  present: string[];
  origSamples: number;
  stemSamples?: Record<string, number>;
  residualDb?: number;
  lagSamples?: number;
  rmsShare?: Record<string, number>;
}

/**
 * Says how far a split is, every 5%. It takes a minute on a GPU and an hour on two slow cores, and a job
 * that says nothing for half an hour is taken for stuck (server/songs/jobs.ts, STALL_MS).
 */
export function splitLines(log: Log): (p: number) => void {
  let said = 0;
  return (p) => {
    const now = Math.floor(p * 20) * 5;
    if (now > said && now < 100) log(`splitting stems · ${(said = now)}%`);
  };
}

async function stemsStage(ctx: Ctx): Promise<StageReport> {
  const t0 = Date.now();
  const dir = join(STEMS6, ctx.id);
  let ran = false;
  // The tab aligner's 4-stem split (htdemucs), made here so no song depends on one made by hand.
  let aligner: string[] = [];
  let alignerError: string | null = null;
  if (ctx.recipe.tab) {
    try {
      if (appAlignerStems(ctx.id).vocals === undefined) ctx.log(`splitting stems (${SEPARATOR})…`);
      aligner = await ensureStems(ctx.id, splitLines(ctx.log));
    } catch (e) {
      alignerError = (e as Error).message.slice(0, 200);
    }
  }
  if (stemStatus(ctx.id).state !== 'ready') {
    // The existing 6-stem job (server/audio.ts), one at a time, as the mixer's split button runs it.
    ctx.log(`splitting stems (${SEPARATOR})…`);
    ran = true;
    startStems(ctx.id);
    const far = splitLines(ctx.log);
    for (;;) {
      await new Promise((r) => setTimeout(r, 2000));
      const st = stemStatus(ctx.id);
      if (st.state === 'ready') break;
      if (st.state !== 'running') throw new Error(st.error ?? `stems ${st.state}`);
      far(st.progress);
    }
  }
  const { result: p, cached } = await probe<StemProbe>(ctx.id, { kind: 'stems', audio: ctx.audio, dir }, ctx.audioSha!);
  let channels: number | null = null;
  const multi = join(dir, 'multi.v2.webm');
  if (existsSync(multi)) {
    try {
      channels = JSON.parse(await run('ffprobe', ['-v', 'error', '-show_entries', 'stream=channels', '-of', 'json', multi])).streams?.[0]?.channels ?? null;
    } catch {
      channels = null;
    }
  }
  let separated: unknown = null;
  try {
    separated = JSON.parse(readFileSync(join(dir, 'separated.json'), 'utf8'));
  } catch {
    /* none */
  }
  const lens = Object.values(p.stemSamples ?? {});
  const same = lens.length === 6 && lens.every((n) => n === p.origSamples);
  const gates: Gate[] = [
    check('stems present', `${p.present.length}/6 flac, multi ${channels ?? 'missing'}ch`, p.present.length === 6 && channels === 10, '6 Demucs stems + 10-channel mixer file', 'The mixer plays five parts (vocals, drums, bass, guitar, other = original − those four) from one file.'),
    check('same length as original', same ? p.origSamples : `${lens.join('/')} vs ${p.origSamples}`, lens.length ? same : null, '== original sample count', 'Stems must line up with the recording sample for sample.'),
    gate('lag (samples)', p.lagSamples ?? null, '==', T.stems.maxLagSamples, 'An offset would put every synced time off by it.'),
    banded('residual of the sum (dB)', p.residualDb ?? null, false, T.stems.residualWarnDb, T.stems.residualFailDb, "Six stems should add back up to the original (the mixer's full mix is exact either way)."),
  ];
  if (ctx.recipe.tab)
    gates.push(check("aligner's 4-stem split", alignerError ?? `${aligner.length}/4 (${aligner.join(', ')})`, aligner.length === 4, 'vocals, drums, bass, other', 'The tab aligner reads the 4-stem split (htdemucs): vocals for sung parts, "other" for instruments.', 'soft'));
  const status = stageStatus(gates);
  return {
    status,
    measurements: { ...p, multiChannels: channels, separated, splitThisBuild: ran, cached, aligner4: aligner, aligner4Separated: readJson(join(STEMS4, ctx.id, 'separated.json')), stemSha256: await stemShas(ctx.id) },
    gates,
    message:
      status === 'pass'
        ? 'The stems are split and add back up to the recording.'
        : status === 'warn'
          ? `The stems are split and usable, but Demucs left more of the song out of its six parts than usual (${p.residualDb} dB); the mixer's full mix is still exact, since "other" takes up whatever the four named parts miss.`
          : `The stems aren't usable: ${gates.filter((g) => g.ok !== true).map((g) => g.name).join(', ')}.`,
    seconds: since(t0),
  };
}

/**
 * sha256 of every stem file the build used (both splits, and the harmonic file made from them),
 * so verify can tell "the stems differ" from "the aligner differs on identical stems".
 */
async function stemShas(id: string): Promise<Record<string, string>> {
  const out: Record<string, string> = {};
  for (const [dir, label, names] of [
    [join(STEMS6, id), SIX_NAME, ['vocals.flac', 'drums.flac', 'bass.flac', 'guitar.flac', 'piano.flac', 'other.flac', 'harmonic.flac']],
    ...(STEMS4 === STEMS6 ? [] : [[join(STEMS4, id), 'htdemucs', ['vocals', 'drums', 'bass', 'other'].map((s) => `${s}.${STEM4_EXT}`)] as const]),
  ] as const)
    for (const n of names) {
      const f = join(dir, n);
      if (existsSync(f)) out[`${label}/${n}`] = await sha256File(f);
    }
  return out;
}

/* ---------------- the build ---------------- */

/** The song's voice part, from either split; null when it isn't here. */
export const voiceFile = (id: string) => [stem6File(id, 'vocals'), stem4File(id, 'vocals')].find((f) => existsSync(f)) ?? null;

/** What was measured of a song's words, in its recording's report (in place of what was there). */
export function keepLyricSync(recording: StageReport, l: LyricSync): void {
  recording.measurements = { ...recording.measurements, lyricSync: l };
  const name = 'vocals match lyrics';
  recording.gates = [
    ...recording.gates.filter((g) => g.name !== name),
    check(
      name,
      `${l.status} (${Math.round(l.overlap * 100)}% vocal overlap${l.scale !== 1 ? `, ${(1 / l.scale).toFixed(2)}× tempo` : ''}${l.offsetSec ? `, ${l.offsetSec >= 0 ? '+' : ''}${l.offsetSec} s` : ''})`,
      l.status === 'matched' || l.status === 'cover-aligned',
      'vocals align with LRCLIB',
      l.note,
      'soft',
    ),
  ];
}

/**
 * A sheet or tab whose site won't be read ends the build (`Refused`): it says nothing about the song, and a
 * result without it would take the place of one that was measured.
 */
export async function buildSong(recipe: Recipe, log: Log = () => {}, opts: BuildOptions = {}): Promise<Report> {
  const id = recipe.canonical.id;
  let current: StageName = 'reference';
  const outer = log;
  // Every line goes to the log and, with the stage it belongs to, to onStage.
  log = (line: string) => {
    outer(line);
    opts.onStage?.(current, line);
  };
  const ctx: Ctx = { recipe, id, audio: opts.audio ?? join(AUDIO, `${id}.m4a`), audioSha: null, durationSec: null, versions: [], matched: null, refBpm: null, log, opts };
  const stages = {} as Record<StageName, StageReport>;
  const step = async (name: StageName, applies: boolean, why: string, fn: () => Promise<StageReport> | StageReport, available = false) => {
    const t0 = Date.now();
    if (opts.only && !opts.only.includes(name)) return (stages[name] = skipped('Not measured in this run.'));
    current = name;
    log(`${name}…`);
    if (!applies) return (stages[name] = skipped(why, available));
    try {
      stages[name] = await fn();
    } catch (e) {
      if (e instanceof Refused) throw e;
      stages[name] = crashed(e, since(t0));
    }
  };
  await step('reference', true, '', () => referenceStage(ctx));
  await step('recording', !!recipe.recording, recipe.recordingNone?.message ?? 'No recording was found for this song.', () => recordingStage(ctx));
  // How each search went (YouTube refusing this network is said once, here).
  const sources = recipe.recording?.sources ?? recipe.recordingNone?.sources;
  if (sources && stages.recording) stages.recording.measurements = { ...stages.recording.measurements, sources };
  const haveAudio = stages.recording.status !== 'skipped' && !!ctx.audioSha;
  // Without a recording the chords and tab are still there to play with the synth: unsynced, not none.
  const noRec = 'There is no recording to line them up with, so they play with the synth only.';
  // Stems before chords: the chords read their pitch from the harmonic stems.
  await step('stems', haveAudio && !opts.audio, 'No recording to split.', () => stemsStage(ctx));
  // Reconcile LRCLIB vocal timing against the isolated vocals stem (detects intro offsets, covers,
  // or mismatched/instrumental cuts without storing any lyric text in the report).
  // (What is made by ear alone has its words placed after this: ./ear.ts.)
  if (haveAudio && (recipe.chords || recipe.tab) && !opts.audio && stages.stems.status !== 'skipped' && stages.stems.status !== 'fail') {
    const lyricSync = await measureLyricSync(voiceFile(id), recipe.canonical.artist, recipe.canonical.title, ctx.durationSec).catch(() => null);
    if (lyricSync) keepLyricSync(stages.recording, lyricSync);
  }
  await step('chords', !!recipe.chords && haveAudio, recipe.chords ? `The chords are here, but not lined up: ${noRec}` : 'No chord sheet for this song.', () => chordsStage(ctx), !!recipe.chords);
  await step('tab', !!recipe.tab && haveAudio, recipe.tab ? `The tab is here, but not lined up: ${noRec}` : 'No tab for this song.', () => tabStage(ctx), !!recipe.tab);
  // The recording's final verdict may rest on the content: an unlisted cut whose chords or tab pass.
  finalizeRecording(stages.recording, stages.chords, stages.tab, undefined, recipe.recording?.origin === 'requester');
  const actual = await toolVersions(id);
  const overall = overallOf(stages);
  for (const b of overall.blocked) stages[b].blockedBy = 'recording';
  // Every other transcription the song keeps: the same tab stage, with it as the tab (its own alignment and gates).
  const alsoTabs: NonNullable<Report['alsoTabs']> = [];
  for (const alt of recipe.alsoTabs ?? []) {
    if (opts.only && !opts.only.includes('tab')) break;
    current = 'tab';
    log(`tab (also ${alt.source} ${alt.id})…`);
    const t0 = Date.now();
    let stage: StageReport;
    if (!haveAudio) stage = skipped(`The tab is here, but not lined up: ${noRec}`, true);
    else
      try {
        stage = await tabStage({ ...ctx, recipe: { ...recipe, tab: alt } });
      } catch (e) {
        if (e instanceof Refused) throw e;
        stage = crashed(e, since(t0));
      }
    alsoTabs.push({ key: tabKey(alt), stage, verdict: overallOf({ ...stages, tab: stage }).tab });
  }
  return {
    pipeline: PIPELINE,
    id,
    artist: recipe.canonical.artist,
    title: recipe.canonical.title,
    builtAt: new Date().toISOString(),
    recipeHash: recipeHash(recipe),
    stages,
    overall,
    ...(alsoTabs.length ? { alsoTabs } : {}),
    tools: { recipe: { ...recipe.tools }, actual: { ...actual }, mismatches: toolMismatches(recipe.tools, actual), nondeterminism: NONDETERMINISM },
  };
}
