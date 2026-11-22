/**
 * Phase 2: build. A pure function of the recipe (and the pinned tools): it never searches, ranks
 * or reads the clock to decide anything. It measures what the recipe's choices produce and judges
 * each stage with the gates in thresholds.ts. Milestone 1 repairs nothing.
 */
import { existsSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { scoreFromFlat, type Score } from '../../src/lib/flat';
import { songFromUG } from '../../src/lib/song';
import { scoreFromSongsterr } from '../../src/lib/songsterr';
import { chordSyncRequest, type ChordSync, type NoteSync } from '../../src/lib/track';
import { startStems, stemStatus } from '../audio';
import { flatScore, getTab, songsterr } from '../ug';
import { PIPELINE, recipeHash, type Recipe } from './recipe';
import { check, crashed, gate, overallOf, round, skipped, stageStatus, type Gate, type Report, type StageName, type StageReport } from './report';
import { knownVersions, matchVersion, referenceOf, tempoMapLength, type KnownVersion, type TempoMarker } from './reference';
import { AUDIO, probe, run, runSync, sha256, sha256File, since, STEMS6 } from './run';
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

interface RecProbe {
  durationSec: number;
  tuningOffsetSemitones: number;
  rmsDb: number;
  peak: number;
  clipFraction: number;
  silentFraction: number;
  longestInnerSilenceSec: number;
}

async function recordingStage(ctx: Ctx): Promise<StageReport> {
  const t0 = Date.now();
  const rec = ctx.recipe.recording!;
  if (!existsSync(ctx.audio)) {
    // Not a search: the recipe's own link, downloaded as server/audio.ts does.
    ctx.log(`downloading the pinned recording ${rec.url}`);
    const tmp = join(AUDIO, `${ctx.id}.part`);
    await run('yt-dlp', ['--no-update', '-q', '-x', '--audio-format', 'm4a', '-o', `${tmp}.%(ext)s`, rec.url], undefined, 300_000);
    const { renameSync, writeFileSync } = await import('node:fs');
    renameSync(`${tmp}.m4a`, ctx.audio);
    writeFileSync(join(AUDIO, `${ctx.id}.json`), JSON.stringify({ duration: rec.durationSec, artist: ctx.recipe.requested.artist, title: ctx.recipe.requested.title, source: { title: rec.title, uploader: rec.uploader, url: rec.url } }));
  }
  ctx.audioSha = await sha256File(ctx.audio);
  const { result: p, cached } = await probe<RecProbe>(ctx.id, { kind: 'recording', audio: ctx.audio }, ctx.audioSha);
  ctx.durationSec = p.durationSec;
  const m = matchVersion(p.durationSec, ctx.versions);
  ctx.matched = m;
  const nSources = new Set(ctx.versions.map((v) => v.source)).size;
  const nearest = [...ctx.versions].sort((a, b) => Math.abs(p.durationSec - a.durationSec) - Math.abs(p.durationSec - b.durationSec))[0];
  const describe = (v: KnownVersion, off: number) => `${round(p.durationSec, 1)} s ≈ ${v.durationSec} s ${v.source} ${v.kind} (${off >= 0 ? '+' : ''}${round(off * 100, 1)}%)`;
  // No version: unverified. One source: matching it is only a warning's worth of evidence, but a
  // recording far from the only version known is still judged wrong (with the tuning gate beside it).
  const lengthGate = !ctx.versions.length
    ? check('matches a known version', null, null, `within ${T.recording.versionTolerance * 100}% of one`, 'Unverified: no independent length is known for this song.', 'soft')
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
    gate('tuning offset |semitones|', Math.abs(p.tuningOffsetSemitones), '<', T.recording.tuningMaxAbs, 'A sped-up or pitch-shifted copy sits between semitones.'),
    gate('loudness (dBFS RMS)', p.rmsDb, '>=', T.recording.minRmsDb, 'Silence or a broken download.'),
    gate('clipped samples', p.clipFraction, '<=', T.recording.maxClipFraction, 'A broken or badly made file.', 'soft'),
    gate('longest gap inside (s)', p.longestInnerSilenceSec, '<=', T.recording.maxSilentRunSec, 'A download with a hole in it.'),
  ];
  const status = stageStatus(gates);
  const bad = gates.filter((g) => g.ok === false && g.severity === 'hard');
  return {
    status,
    measurements: { ...p, matchedVersion: m ? { ...m.version, off: m.off } : null, sha256: ctx.audioSha, fileBytes: statSync(ctx.audio).size, cached },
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

async function chordsStage(ctx: Ctx): Promise<StageReport> {
  const t0 = Date.now();
  const c = ctx.recipe.chords!;
  const raw = await getTab(c.url);
  const contentSha = sha256(raw.content);
  const song = songFromUG(raw);
  const req = chordSyncRequest(song);
  const shift = c.soundingShift;
  const shifted = { ...req, chords: req.chords.map((x) => ({ pcs: x.pcs.map((p) => mod12(p + shift)), bass: x.bass === null ? null : mod12(x.bass + shift) })) };
  const unparsed = req.chords.filter((x) => !x.pcs.length).length;

  // The app's aligner at the declared sounding shift, and at 0 (what the app does today).
  const atShift = await runSync<ChordSync>(ctx.id, { track: ctx.id, ...shifted }, 'none');
  const atZero = mod12(shift) === 0 ? atShift : await runSync<ChordSync>(ctx.id, { track: ctx.id, ...req }, 'none');
  const { result: scan, cached } = await probe<Scan>(ctx.id, { kind: 'chordscan', audio: ctx.audio, beatsPerBar: req.beatsPerBar, chords: req.chords, spotShifts: [mod12(shift), 0], spotCount: T.chords.spotCount }, ctx.audioSha!);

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
    gate('scan margin', scan.margin, '>=', T.chords.scanMargin, 'A clear winner: when two transpositions fit about as well, neither is trustworthy.'),
    gate('fit − evenlySpread', q.fit - q.evenlySpread, '>=', T.chords.fitOverEven, 'The alignment must explain the audio much better than chords spread evenly over the song.'),
    gate(`spot checks: chord ranked first (of ${spots?.n ?? 0})`, spots?.rank1 ?? null, '>=', T.chords.spotRankMin, 'Right after a change, the sheet\'s chord should be the best match among the song\'s chords.'),
    gate(`spot checks: bass right (of ${spots?.n ?? 0})`, spots?.bassMatch ?? null, '>=', T.chords.spotBassMin, 'Right after a change, the loudest low note should be the chord\'s bass.'),
    tempoG,
  ];
  const status = stageStatus(gates);
  const failed = gates.filter((g) => g.ok === false && g.severity === 'hard').map((g) => g.name);
  return {
    status,
    measurements: {
      declaredShift: shift,
      chordCount: req.chords.length,
      uniqueChords: new Set(req.chords.map((x) => JSON.stringify(x))).size,
      unparsedChords: unparsed,
      atDeclaredShift: { ...q, fitOverEven: round(q.fit - q.evenlySpread), tempo, cached: atShift.cached },
      atShiftZero: { ...atZero.result.quality, fitOverEven: round(atZero.result.quality.fit - atZero.result.quality.evenlySpread), cached: atZero.cached },
      scan: { fits, bestShift: scan.bestShift, secondShift: scan.secondShift, margin: scan.margin, cached },
      // The scan runs the same aligner with features computed once; it must agree with the real run.
      scanVsAlignerAtDeclared: round(Math.abs(scanAtShift.fit - q.fit)),
      spots: Object.fromEntries(Object.entries(scan.spots).map(([k, v]) => [k, v.summary])),
      tempo: { aligner: tempo, reference: ctx.refBpm, ratio, nearest },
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

async function loadScore(ctx: Ctx): Promise<{ score: Score; revision: string; part: any }> {
  const t = ctx.recipe.tab!;
  if (t.source === 'songsterr') {
    const { meta, part, partIndex } = (await songsterr(Number(t.id), t.partIndex)) as { meta: any; part: any; partIndex: number };
    return { score: scoreFromSongsterr(meta, part, partIndex), revision: String(meta.revisionId), part };
  }
  const { meta, score } = (await flatScore(t.id)) as { meta: any; score: any };
  return { score: scoreFromFlat(t.id, meta, score), revision: String(meta.modificationDate ?? ''), part: null };
}

/**
 * The note request exactly as the tab page builds it (src/components/ScorePage.tsx), with the
 * recipe's tempo scale applied to a real tempo (1 = unchanged).
 * TODO(pipeline): move ScorePage's request builder to src/lib and import it.
 */
export function notesRequest(score: Score, tempoScale = 1) {
  const sounding = score.measures.flatMap((m) => m.events).filter((e) => !e.rest);
  return {
    kind: 'notes',
    melody: score.melody ?? 'voice',
    bpm: score.tempoIsReal ? (tempoScale === 1 ? score.bpm : score.bpm * tempoScale) : undefined,
    barStarts: score.measures.map((m) => m.start),
    beatsPerBar: score.beatsPerBar,
    notes: sounding.map((e) => ({ t: e.t, dur: e.dur, midi: e.notes.map((n) => score.tuning[n.string] + n.fret), tied: e.notes.every((n) => n.tied) })),
  };
}

async function tabStage(ctx: Ctx): Promise<StageReport> {
  const t0 = Date.now();
  const t = ctx.recipe.tab!;
  const { score, revision, part } = await loadScore(ctx);
  const req = notesRequest(score, t.tempoScale);
  const own =
    t.source === 'songsterr'
      ? tempoMapLength(
          score.measures.map((m) => m.beats),
          ((part?.automations?.tempo ?? []) as any[]).map((m) => ({ measure: Number(m.measure), bpm: Number(m.bpm), type: Number(m.type) || 4 }) as TempoMarker),
        )
      : null;
  const base = { notes: req.notes.length, bars: score.measures.length, notatedBpm: score.bpm, tempoIsReal: !!score.tempoIsReal, melody: score.melody, revision, ownLengthSec: own ? round(own.seconds, 1) : null };
  let s: Awaited<ReturnType<typeof runSync<NoteSync>>>;
  try {
    s = await runSync<NoteSync>(ctx.id, { track: ctx.id, ...req }, t.alignerStems);
  } catch (e) {
    // An aligner crash is this stage's failure, with the real message, not the build's.
    const r = crashed(e, since(t0), base);
    r.gates.unshift(drift(check('same revision as recipe', revision, revision === (t.revision ?? ''), String(t.revision ?? '–'), 'The transcription was edited since the recipe was made.', 'soft')));
    r.message = `The tab couldn't be lined up: the aligner failed (${String((e as Error).message).replace(/^.*failed: /, '')}).`;
    return r;
  }
  const q = s.result.quality as Record<string, any>;
  const bars = s.result.bars;
  const lastLen = (score.measures[score.measures.length - 1]?.beats ?? score.beatsPerBar) * s.result.secondsPerBeat;
  const end = bars[bars.length - 1] + lastLen;
  const span = end - bars[0];
  const dur = ctx.durationSec;
  const instrument = t.melody === 'instrument';
  const gates: Gate[] = [drift(check('same revision as recipe', revision, revision === (t.revision ?? ''), String(t.revision ?? '–'), 'The transcription was edited since the recipe was made.', 'soft'))];
  if (instrument) {
    gates.push(
      check('beat grid locked', q.beatGrid ? `offset ${q.beatGrid.offsetBeats}` : 'no', !!q.beatGrid, 'locked', "An instrument part is placed on the record's beat grid; without it the notes drift."),
      gate('onsetWithin60ms', q.onsetWithin60ms, '>=', T.tab.onsetWithin60ms, 'Notes must start where the instrument stem has an attack.'),
    );
  } else gates.push(gate('sungPitchMatch', q.sungPitchMatch, '>=', T.tab.sungPitchMatch, 'A sung melody must match the pitch being sung.'));
  gates.push(
    check(
      'tab inside the recording',
      dur === null ? null : `${round(bars[0], 1)}–${round(end, 1)} of ${round(dur, 1)} s`,
      dur === null ? null : bars[0] >= -T.tab.endSlackSec && end <= dur + T.tab.endSlackSec,
      `first bar ≥ −${T.tab.endSlackSec} s, last ends ≤ length + ${T.tab.endSlackSec} s`,
      'A tab that runs off either end of the recording is placed wrong.',
    ),
  );
  if (own && Number.isFinite(own.seconds))
    gates.push(gate('span vs tab\'s own length', Math.abs(span / own.seconds - 1), '<=', T.tab.lengthTolerance, "A full transcription's tempo map is the record's: the aligned tab should last about as long.", 'soft'));
  const status = stageStatus(gates);
  return {
    status,
    measurements: { ...base, quality: q, secondsPerBeat: round(s.result.secondsPerBeat, 4), firstBarSec: round(bars[0], 2), endSec: round(end, 2), spanSec: round(span, 1), stemsUsed: s.stemsUsed, cached: s.cached },
    gates,
    message:
      status === 'pass'
        ? `The tab (${t.partName}) lines up with the recording.`
        : status === 'warn'
          ? doubts('The tab lines up', gates)
          : `The tab doesn't line up with this recording (${gates.filter((g) => g.ok === false && g.severity === 'hard').map((g) => g.name).join(', ')}).`,
    seconds: since(t0),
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

async function stemsStage(ctx: Ctx): Promise<StageReport> {
  const t0 = Date.now();
  const dir = join(STEMS6, ctx.id);
  let ran = false;
  if (stemStatus(ctx.id).state !== 'ready') {
    // The existing 6-stem job (server/audio.ts), one at a time, as the mixer's split button runs it.
    ctx.log('splitting stems (Demucs)…');
    ran = true;
    startStems(ctx.id);
    for (;;) {
      await new Promise((r) => setTimeout(r, 2000));
      const st = stemStatus(ctx.id);
      if (st.state === 'ready') break;
      if (st.state !== 'running') throw new Error(st.error ?? `stems ${st.state}`);
    }
  }
  const { result: p, cached } = await probe<StemProbe>(ctx.id, { kind: 'stems', audio: ctx.audio, dir }, ctx.audioSha!, ['soundfile']);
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
    gate('residual of the sum (dB)', p.residualDb ?? null, '<=', T.stems.residualMaxDb, 'Six stems should add back up to the original.'),
  ];
  const status = stageStatus(gates);
  return {
    status,
    measurements: { ...p, multiChannels: channels, separated, splitThisBuild: ran, cached },
    gates,
    message: status === 'pass' ? 'The stems are split and add back up to the recording.' : `The stems aren't usable: ${gates.filter((g) => g.ok !== true).map((g) => g.name).join(', ')}.`,
    seconds: since(t0),
  };
}

/* ---------------- the build ---------------- */

export async function buildSong(recipe: Recipe, log: Log = () => {}): Promise<Report> {
  const id = recipe.canonical.id;
  const ctx: Ctx = { recipe, id, audio: join(AUDIO, `${id}.m4a`), audioSha: null, durationSec: null, versions: [], matched: null, refBpm: null, log };
  const stages = {} as Record<StageName, StageReport>;
  const step = async (name: StageName, applies: boolean, why: string, fn: () => Promise<StageReport> | StageReport) => {
    const t0 = Date.now();
    log(`${name}…`);
    if (!applies) return (stages[name] = skipped(why));
    try {
      stages[name] = await fn();
    } catch (e) {
      stages[name] = crashed(e, since(t0));
    }
  };
  await step('reference', true, '', () => referenceStage(ctx));
  await step('recording', !!recipe.recording, 'No recording was found for this song.', () => recordingStage(ctx));
  const haveAudio = stages.recording.status !== 'skipped' && !!ctx.audioSha;
  await step('chords', !!recipe.chords && haveAudio, recipe.chords ? 'No recording to line the chords up with.' : 'No chord sheet for this song.', () => chordsStage(ctx));
  await step('tab', !!recipe.tab && haveAudio, recipe.tab ? 'No recording to line the tab up with.' : 'No tab for this song.', () => tabStage(ctx));
  await step('stems', haveAudio, 'No recording to split.', () => stemsStage(ctx));
  const actual = await toolVersions(id);
  const overall = overallOf(stages);
  for (const b of overall.blocked) stages[b].blockedBy = 'recording';
  return {
    pipeline: PIPELINE,
    id,
    artist: recipe.canonical.artist,
    title: recipe.canonical.title,
    builtAt: new Date().toISOString(),
    recipeHash: recipeHash(recipe),
    stages,
    overall,
    tools: { recipe: { ...recipe.tools }, actual: { ...actual }, mismatches: toolMismatches(recipe.tools, actual), nondeterminism: NONDETERMINISM },
  };
}
