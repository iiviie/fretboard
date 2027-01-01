/**
 * The catalog: every song with a recipe and a report in data/songs, distilled for the app. The
 * distilling is pure (recipe + report in, plain words out) so it can be tested without audio.
 * What a page may claim comes from here and nowhere else.
 */
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { hrefFor } from '../../src/lib/routes';
import { tabKey, validateRecipe, type Recipe, type RecipeTab } from '../pipeline/recipe';
import type { Gate, Report } from '../pipeline/report';

/** chords / tab verdicts. `synced-approx` is the pipeline's newest ("timing approximate"). */
export type SyncVerdict = 'synced' | 'synced-beats-unreliable' | 'synced-approx' | 'unsynced' | 'none';
export type RecordingVerdict = 'ok' | 'ok-unlisted-cut' | 'ok-other-cut' | 'unverified' | 'fail' | 'none';
export interface Verdicts {
  chords: SyncVerdict;
  tab: SyncVerdict;
  recording: RecordingVerdict;
  stems: 'ok' | 'none';
}

export interface View {
  label: 'chords' | 'tab';
  href: string;
  from: string;
}

export interface CatalogEntry {
  id: string;
  artist: string;
  title: string;
  views: View[];
  /** The song's other lined-up tabs (recipe alsoTabs): their pages follow as the tab's does. Not listed as views. */
  alsoTabs?: View[];
  verdicts: Verdicts;
  /** A few dim words for the list; null when there is nothing to say (everything follows the recording). */
  note: string | null;
  /** When the song was resolved (ISO): the list's "most recently added". */
  addedAt: string;
}

export interface PartInfo {
  index: number;
  name: string;
  instrument: string;
  vocal: boolean;
  /** The report measured this part (only the pinned one is). */
  checked: boolean;
}

export interface Fix {
  stage: 'recording' | 'chords' | 'tab';
  text: string;
  /** What the requester could give: a recording, another sheet, another tab. */
  needs: 'audio' | 'chords' | 'tab';
}

export interface SongDetail extends CatalogEntry {
  builtAt: string | null;
  /** One plain sentence per stage. */
  reasons: { recording: string; chords: string; tab: string; stems: string };
  chosen: {
    recording: { title: string; uploader: string; url: string; durationSec: number; why: string; origin: string } | null;
    chords: { url: string; version: number | null; capo: number; soundingShift: number; why: string } | null;
    tab: { source: 'songsterr' | 'flat'; id: string; partIndex: number; partName: string; url: string; tempoScale: number; why: string; parts: PartInfo[] } | null;
  };
  fixes: Fix[];
  /** The recording sits a little off concert pitch. */
  offPitch: boolean;
  /** Whose upload the recording is (absent in reports from before it was recorded). */
  provenance: Provenance | null;
  /** Semitones the sheet is shown moved by, to match the recording (0: as written). */
  displayTranspose: number;
}

export type Provenance = {
  kind: 'artist' | 'label' | 'requester' | 'third-party';
  uploader: string;
  file: boolean;
  /** A requester's YouTube link: whose channel it is (the artist's own, a label's, someone else's). */
  channel?: { name: string; provenance: string };
};

/** Whose upload the recording is: the recipe's recording.provenance (or the report's echo), with the uploader's name. */
export function provenanceOf(rec: Recipe, rep: Report | null): Provenance | null {
  const r = rec.recording as (Recipe['recording'] & { provenance?: Provenance['kind'] }) | null;
  if (!r) return null;
  const echo = (rep?.stages.recording.measurements as { provenance?: Provenance['kind'] } | undefined)?.provenance;
  const kind = r.provenance ?? echo ?? (r.origin === 'requester' ? 'requester' : null);
  const yt = ((r as { youtube?: { channel?: string; channelProvenance?: string } }).youtube ?? (rep?.stages.recording.measurements as { youtube?: { channel?: string; channelProvenance?: string } } | undefined)?.youtube) || null;
  const channel = yt?.channel && yt.channelProvenance ? { name: yt.channel, provenance: yt.channelProvenance } : undefined;
  return kind ? { kind, uploader: r.uploader, file: !!r.requesterFile, ...(channel ? { channel } : {}) } : null;
}

export const usable = (v: SyncVerdict) => v === 'synced' || v === 'synced-beats-unreliable' || v === 'synced-approx';

/* ---------------- views ---------------- */

const tabView = (t: RecipeTab): View =>
  t.source === 'songsterr' ? { label: 'tab', href: hrefFor.songsterr(Number(t.id), t.partIndex), from: 'songsterr' } : { label: 'tab', href: hrefFor.flat(t.id), from: 'flat.io' };

export function viewsOf(r: Recipe): View[] {
  const out: View[] = [];
  if (r.chords) out.push({ label: 'chords', href: hrefFor.ug(r.chords.url), from: 'ultimate guitar' });
  if (r.tab) out.push(tabView(r.tab));
  return out;
}

/**
 * The song as one of its other tabs sees it: that tab as the tab, its own stage and verdict as the
 * tab's (everything else, the recording and chords, is the song's). Null when the song has no such
 * tab; the song itself for its own tab.
 */
export function withTab(song: Song, key: string): Song | null {
  const { recipe, report } = song;
  if (recipe.tab && tabKey(recipe.tab) === key) return song;
  const alt = recipe.alsoTabs?.find((t) => tabKey(t) === key);
  if (!alt) return null;
  const built = report?.alsoTabs?.find((a) => a.key === key);
  const { alsoTabs: _r, ...rest } = recipe;
  return {
    recipe: { ...rest, tab: alt },
    report: report && built ? { ...report, stages: { ...report.stages, tab: built.stage }, overall: { ...report.overall, tab: built.verdict } } : report ? { ...report, overall: { ...report.overall, tab: 'unsynced' } } : null,
  };
}

/* ---------------- words ---------------- */

const mmss = (secs: number) => {
  const s = Math.round(secs);
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
};

/** "the official video", "a release": what a recording's length matched, in a musician's words. */
export function matchPhrase(kind: string | undefined): string {
  if (!kind) return 'a known length';
  if (/official video/.test(kind)) return 'the official video';
  if (/official audio/.test(kind)) return 'the official audio';
  if (/video/.test(kind)) return 'a video of it';
  if (/tab tempo map/.test(kind)) return 'the transcription';
  if (/upload/.test(kind)) return 'its uploads';
  return 'a release';
}

/** What each failing gate means, for a person. */
const GATE_WORDS: Record<string, string> = {
  'scan best = declared shift': 'the recording fits these chords best in another key than the sheet says',
  'scan margin': 'no key fits these chords clearly better than the others',
  'fit − evenlySpread': "they don't follow it closely enough to trust",
  'spot checks: chord ranked first (share)': "right after the changes, the sheet's chord often isn't the one sounding",
  'spot checks: bass right (share)': "the bass under the changes often isn't the chord's",
  'tempo vs reference': "the beat found doesn't match the song's tempo",
  'beat grid locked': "the tab couldn't be locked onto the record's beat",
  onsetWithin60ms: "too few of the tab's notes start where the instrument plays",
  sungPitchMatch: "the tab's notes don't match the sung melody closely enough",
  'tab inside the recording': 'the tab runs off the ends of the recording',
  'matches a known version': "its length matches no known version of the song (a sped-up copy, a remix or an edit)",
  'tuning offset |semitones|': 'it sits between semitones, as a sped-up or pitch-shifted copy does',
  'loudness (dBFS RMS)': 'it is nearly silent',
  'longest gap inside (s)': 'it has a long silent hole in it',
};

/** Gates whose names carry numbers or detail (the tab's placement checks): matched by their start. */
const GATE_PATTERNS: [RegExp, string][] = [
  [/^kick\/snare prefer the placement/, 'the drums can’t confirm where its bars start (it could be a beat off)'],
  [/^kick\/snare confirm the tempo/, 'the drums don’t confirm its tempo'],
  [/^pitch: placement beats every feasible shift/, 'the notes’ pitches don’t confirm where it is placed'],
  [/^placement evidence/, 'nothing confirms where it is placed'],
  [/^pitch offset/, 'the notes’ pitches can’t place it'],
];
const gateWords = (name: string) => GATE_WORDS[name] ?? GATE_PATTERNS.find(([r]) => r.test(name))?.[1] ?? null;

const failedGates = (gates: Gate[]) => gates.filter((g) => g.ok === false && g.severity === 'hard');

function gateReason(gates: Gate[], fallback: string): string {
  const ran = gates.find((g) => g.name === 'ran' && g.ok === false);
  if (ran) return `lining up failed: ${String(ran.value).replace(/^.*failed: /, '').slice(0, 160)}`;
  const words = failedGates(gates).map((g) => gateWords(g.name)).filter(Boolean);
  return words.length ? words.join('; ') : fallback;
}

const cap = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);
const sentence = (s: string) => cap(s.trim()).replace(/[.;:,\s]*$/, '.');

/** The recipe's "nothing qualified" message without the command-line advice in it. */
export function plainNone(message: string | undefined): string {
  if (!message) return 'No recording of this song was found.';
  // The pipeline's reasons, in a musician's words (its own text names files, keys and commands).
  if (/different key from the song's chord sheet/i.test(message)) return 'The recordings found look like other performances of the song: they are in another key than its chord sheet.';
  if (/artist's own uploads? (is|are) protected/i.test(message)) return 'The artist’s own uploads are protected and can’t be fetched, and no other upload is the song as released.';
  return message
    .replace(/\s*Add a link or a file:.*$/s, '')
    .replace(/\s*The chords and tab can still be played with the synth\..*$/s, '')
    .replace(/\s*To line them up with the record.*$/s, '')
    .replace(/`[^`]*`/g, '')
    .trim();
}

/** The recording's tuning gate didn't pass (a soft failure: usable, but a little off concert pitch). */
export function offPitch(rep: Report | null): boolean {
  return !!rep?.stages.recording.gates.some((g) => /^tuning/.test(g.name) && g.ok === false);
}

function recordingReason(rec: Recipe, rep: Report | null): string {
  if (!rec.recording) return plainNone(rec.recordingNone?.message);
  if (!rep) return 'The recording is chosen but not checked yet.';
  const v = rep.overall.recording as RecordingVerdict;
  const m = rep.stages.recording.measurements as { durationSec?: number; matchedVersion?: { kind: string } | null; nearestVersion?: { off: number } | null; clearedBy?: string[] };
  const len = m.durationSec ? mmss(m.durationSec) : rec.recording.durationSec ? mmss(rec.recording.durationSec) : '';
  const pitch = offPitch(rep) ? 'sits a little off concert pitch' : 'in tune';
  if (v === 'fail') return sentence(`this recording looks wrong for the song: ${gateReason(rep.stages.recording.gates, 'it failed its checks')}`);
  if (v === 'ok') return sentence(`${len}, matches ${matchPhrase(m.matchedVersion?.kind)}, ${pitch}`);
  if (v === 'ok-other-cut') return sentence(`${len}, another cut of the song (it matches ${matchPhrase(m.matchedVersion?.kind)}, not the main release), ${pitch}`);
  if (v === 'ok-unlisted-cut')
    return sentence(`${len}, a cut no source lists (${Math.round(Math.abs((m.nearestVersion?.off ?? 0) * 100))}% from the nearest), taken because the ${(m.clearedBy ?? []).map((c) => c.split(' ')[0]).join(' and ') || 'content'} line${(m.clearedBy ?? []).length > 1 ? '' : 's'} up with it`);
  // A requester's recording that matches neither the song's length nor its key: the pipeline says it looks like another song.
  if (v === 'unverified' && /different song|another song/i.test(rep.stages.recording.message)) return rep.stages.recording.message;
  if (v === 'unverified')
    return rec.recording.origin === 'requester'
      ? sentence(`${len}, the recording you gave; it couldn't be checked against a known length of the song`)
      : sentence(`${len}, sounds right, but no known length of the song was found to check it against`);
  return rep.stages.recording.message;
}

function syncReason(kind: 'chords' | 'tab', rec: Recipe, rep: Report | null): string {
  const has = kind === 'chords' ? !!rec.chords : !!rec.tab;
  const what = kind === 'chords' ? 'chord sheet' : 'tab';
  if (!has) return `No ${what} was found for this song.`;
  if (!rep) return `The ${what} is chosen but not checked yet.`;
  const v = rep.overall[kind] as SyncVerdict;
  const st = rep.stages[kind];
  const name = kind === 'chords' ? 'The chords' : `The tab${rec.tab ? ` (${shortPart(rec.tab.partName)})` : ''}`;
  const [follow, are] = kind === 'chords' ? ['follow', 'aren’t'] : ['follows', 'isn’t'];
  if (v === 'synced') return `${name} ${follow} the recording.`;
  if (v === 'synced-beats-unreliable') return `${name} ${follow} the recording, but the beat grid is unchecked, so beat and strum markers are hidden.`;
  if (v === 'synced-approx') return `${name} ${follow} the recording, but the timing is approximate.`;
  if (v === 'none') return `No ${what} was found for this song.`;
  // unsynced
  if (!rec.recording) return `${name} play${kind === 'chords' ? '' : 's'} with the synth only: there is no recording to line ${kind === 'chords' ? 'them' : 'it'} up with.`;
  if (rep.overall.recording === 'fail') return `${name} ${are} lined up: the recording itself looks wrong.`;
  return sentence(`${name} ${are} lined up with this recording: ${gateReason(st.gates, st.message)}`);
}

/** "Kurt Cobain | Martin D-18E 1959 | Lead Guitar" → "lead guitar". */
export const shortPart = (name: string) => (name.split('|').pop() ?? name).trim().toLowerCase() || 'part';

function stemsReason(rep: Report | null): string {
  if (!rep) return 'Not split yet.';
  return rep.overall.stems === 'ok' ? 'Split into vocals, drums, bass, guitar and other for the mixer.' : 'Not split: there is no recording to split.';
}

/** The quiet words a list row carries. A song that follows its recording everywhere says nothing. */
export function listNote(v: Verdicts, hasRecipeRecording: boolean): string | null {
  if (v.recording === 'none' || !hasRecipeRecording) return 'no recording';
  if (v.recording === 'fail') return 'recording looks wrong';
  const views = (['chords', 'tab'] as const).filter((k) => v[k] !== 'none');
  const off = views.filter((k) => !usable(v[k]));
  if (views.length && off.length === views.length) return 'not lined up';
  if (off.length) return `${off[0]} not lined up`;
  return null;
}

/** What would fix what didn't work, in the words the request form uses. */
export function fixesOf(rec: Recipe, v: Verdicts): Fix[] {
  const out: Fix[] = [];
  if (!rec.recording || v.recording === 'fail' || v.recording === 'none')
    out.push({ stage: 'recording', needs: 'audio', text: 'no recording could be used · paste a YouTube or SoundCloud link, or drop an audio file' });
  else {
    if (rec.chords && v.chords === 'unsynced') out.push({ stage: 'chords', needs: 'chords', text: 'another chord sheet might line up · paste an Ultimate Guitar link' });
    if (rec.tab && v.tab === 'unsynced') out.push({ stage: 'tab', needs: 'tab', text: 'another tab might line up · paste a Songsterr or flat.io link' });
  }
  // (Neither: a song made by ear alone, which lacks nothing.)
  if (!rec.chords && !rec.tab) return out;
  if (!rec.chords) out.push({ stage: 'chords', needs: 'chords', text: 'no chord sheet found · paste an Ultimate Guitar link' });
  if (!rec.tab) out.push({ stage: 'tab', needs: 'tab', text: 'no tab found · paste a Songsterr or flat.io link' });
  return out;
}

export function verdictsOf(rec: Recipe, rep: Report | null): Verdicts {
  if (!rep) return { chords: rec.chords ? 'unsynced' : 'none', tab: rec.tab ? 'unsynced' : 'none', recording: rec.recording ? 'unverified' : 'none', stems: 'none' };
  const o = rep.overall as unknown as Verdicts;
  return { chords: o.chords, tab: o.tab, recording: o.recording, stems: o.stems };
}

export function entryOf(rec: Recipe, rep: Report | null): CatalogEntry {
  const verdicts = verdictsOf(rec, rep);
  const also = (rec.alsoTabs ?? []).map(tabView);
  return { id: rec.canonical.id, artist: rec.canonical.artist, title: rec.canonical.title, views: viewsOf(rec), ...(also.length ? { alsoTabs: also } : {}), verdicts, note: listNote(verdicts, !!rec.recording), addedAt: rec.resolvedAt };
}

export function detailOf(rec: Recipe, rep: Report | null): SongDetail {
  const e = entryOf(rec, rep);
  const r = rec.recording;
  const t = rec.tab;
  const parts: PartInfo[] = t
    ? [
        { index: t.partIndex, name: t.partName, instrument: t.parts?.find((p) => p.index === t.partIndex)?.instrument ?? '', vocal: t.melody === 'voice', checked: true },
        ...(t.parts ?? []).filter((p) => p.index !== t.partIndex).map((p) => ({ ...p, checked: false })),
      ]
    : [];
  return {
    ...e,
    builtAt: rep?.builtAt ?? null,
    reasons: { recording: recordingReason(rec, rep), chords: syncReason('chords', rec, rep), tab: syncReason('tab', rec, rep), stems: stemsReason(rep) },
    chosen: {
      recording: r ? { title: r.title, uploader: r.uploader, url: r.url, durationSec: r.durationSec, why: r.chosenBecause, origin: r.origin ?? 'search' } : null,
      chords: rec.chords ? { url: rec.chords.url, version: rec.chords.version, capo: rec.chords.capo, soundingShift: rec.chords.soundingShift, why: rec.chords.chosenBecause } : null,
      tab: t ? { source: t.source, id: t.id, partIndex: t.partIndex, partName: t.partName, url: t.url, tempoScale: t.tempoScale, why: t.chosenBecause, parts } : null,
    },
    fixes: fixesOf(rec, e.verdicts),
    offPitch: offPitch(rep),
    provenance: provenanceOf(rec, rep),
    // Where the pipeline puts it: the report's chords measurements (the recipe's, from older reports, as a fallback).
    displayTranspose: Number((rep?.stages.chords.measurements as { displayTranspose?: number } | undefined)?.displayTranspose ?? (rec.chords as { displayTranspose?: number } | null)?.displayTranspose) || 0,
  };
}

/* ---------------- reading data/songs ---------------- */

export interface Song {
  recipe: Recipe;
  report: Report | null;
}

const readJson = (f: string): unknown => JSON.parse(readFileSync(f, 'utf8'));

/** One song's recipe (validated) and report; null when there is no valid recipe. */
export function readSong(dir: string, id: string): Song | null {
  if (!/^[a-z0-9-]{1,100}$/.test(id)) return null;
  const rf = join(dir, `${id}.recipe.json`);
  if (!existsSync(rf)) return null;
  let v;
  let raw: unknown;
  try {
    raw = readJson(rf);
    v = validateRecipe(raw);
  } catch {
    return null;
  }
  // A recipe from another pipeline version is still the song (its report says what was measured then).
  if (!v.ok && !v.errors.every((e) => e.startsWith('$.pipeline'))) return null;
  const recipe = (v.ok ? v.recipe : (raw as Recipe));
  let report: Report | null = null;
  try {
    const pf = join(dir, `${id}.report.json`);
    if (existsSync(pf)) report = readJson(pf) as Report;
  } catch {
    report = null;
  }
  return { recipe, report };
}

export function readCatalog(dir: string): Song[] {
  let files: string[] = [];
  try {
    files = readdirSync(dir).filter((f) => f.endsWith('.recipe.json'));
  } catch {
    return [];
  }
  return files
    .map((f) => readSong(dir, f.replace(/\.recipe\.json$/, '')))
    .filter((s): s is Song => !!s)
    .sort((a, b) => a.recipe.canonical.artist.localeCompare(b.recipe.canonical.artist) || a.recipe.canonical.title.localeCompare(b.recipe.canonical.title));
}

/* ---------------- a job's five lines ---------------- */

export type LineState = 'done' | 'failed' | 'skipped';
export type StageLines = Record<'reference' | 'recording' | 'stems' | 'chords' | 'tab', { state: LineState; line: string; hint?: string }>;

/** A known version's kind, in a musician's word. */
const KIND_WORD: [RegExp, string][] = [
  [/video/, 'video'],
  [/tab tempo map/, 'tab'],
  [/official audio/, 'audio'],
  [/upload/, 'upload'],
  [/recording|release/, 'release'],
];
const kindWord = (k: string) => KIND_WORD.find(([r]) => r.test(k))?.[1] ?? k;

/** "found · 4:26": the length the song is known at (the one the recording matched, else the first). */
export function foundLine(versions: { source: string; kind: string; durationSec: number }[], matched?: { kind: string; durationSec?: number } | null): string {
  if (!versions.length) return 'no known length found';
  const isMatch = (v: { kind: string; durationSec: number }) => !!matched && v.kind === matched.kind && (matched.durationSec === undefined || v.durationSec === matched.durationSec);
  const main = versions.find(isMatch) ?? versions[0];
  return `found · ${mmss(main.durationSec)}`;
}

/** Every known length with where it comes from, for the hint. */
export function foundHint(versions: { source: string; kind: string; durationSec: number }[]): string {
  const seen = new Set<string>();
  const items: string[] = [];
  for (const v of versions) {
    const t = `${mmss(v.durationSec)} ${kindWord(v.kind)} (${v.source})`;
    if (seen.has(t)) continue;
    seen.add(t);
    items.push(t);
  }
  return `The song's known lengths: ${items.join(', ')}. A recording has to match one of them.`;
}

/** The one-line result of each stage, for the request page (short: they never wrap). */
export function stageLines(rec: Recipe, rep: Report): StageLines {
  const v = verdictsOf(rec, rep);
  const versions = (rep.stages.reference.measurements.knownVersions as { source: string }[] | undefined) ?? [];
  const m = rep.stages.recording.measurements as { durationSec?: number; matchedVersion?: { kind: string } | null; clearedBy?: string[] };
  const len = m.durationSec ? mmss(m.durationSec) : rec.recording ? mmss(rec.recording.durationSec) : '';
  const recording =
    v.recording === 'none'
      ? { state: 'failed' as const, line: 'none could be used', hint: plainNone(rec.recordingNone?.message) }
      : v.recording === 'fail'
        ? { state: 'failed' as const, line: `${len} · looks wrong for the song` }
        : v.recording === 'ok'
          ? { state: 'done' as const, line: `${len} · matches ${matchPhrase(m.matchedVersion?.kind)}${offPitch(rep) ? ' · a little off pitch' : ''}`, ...(m.matchedVersion ? { hint: `It matches the length of: ${m.matchedVersion.kind}.` } : {}) }
          : v.recording === 'ok-other-cut'
            ? { state: 'done' as const, line: `${len} · another cut of the song${offPitch(rep) ? ' · a little off pitch' : ''}`, ...(m.matchedVersion ? { hint: `It matches the length of: ${m.matchedVersion.kind} (not the main release).` } : {}) }
          : v.recording === 'unverified' && /different song/i.test(rep.stages.recording.message)
            ? { state: 'failed' as const, line: `${len} · looks like a different song · check the link or file`, hint: rep.stages.recording.message }
          : v.recording === 'ok-unlisted-cut'
            ? { state: 'done' as const, line: `${len} · a cut no source lists, confirmed by the ${(m.clearedBy ?? []).map((c) => c.split(' ')[0]).join(' and ') || 'content'}` }
            : { state: 'done' as const, line: `${len} · unverified${rec.recording?.origin === 'requester' ? ' (yours)' : ''}` };
  const sync = (k: 'chords' | 'tab') => {
    const has = k === 'chords' ? !!rec.chords : !!rec.tab;
    const who = k === 'tab' && rec.tab ? `${shortPart(rec.tab.partName)} · ` : '';
    const x = v[k];
    if (!has || x === 'none') return { state: 'failed' as const, line: k === 'chords' ? 'no chord sheet found' : 'no tab found' };
    if (x === 'synced') return { state: 'done' as const, line: `${who}follows the recording` };
    if (x === 'synced-beats-unreliable') return { state: 'done' as const, line: `${who}follows the recording · beats unchecked` };
    if (x === 'synced-approx') return { state: 'done' as const, line: `${who}follows the recording · timing approximate` };
    if (!rec.recording || v.recording === 'none') return { state: 'skipped' as const, line: `${who}synth only · no recording to line up with` };
    return { state: 'failed' as const, line: `${who}not lined up with this recording` };
  };
  return {
    reference: {
      state: 'done',
      line: foundLine(versions as { source: string; kind: string; durationSec: number }[], m.matchedVersion as { kind: string; durationSec?: number } | null),
      ...(versions.length ? { hint: foundHint(versions as { source: string; kind: string; durationSec: number }[]) } : {}),
    },
    recording,
    stems: v.stems === 'ok' ? { state: 'done', line: 'vocals, drums, bass, guitar, other', hint: 'The recording split into five parts for the mixer: turn any of them down or off while it plays.' } : { state: 'skipped', line: 'no recording to split' },
    chords: sync('chords'),
    tab: sync('tab'),
  };
}

/* ---------------- a request for a song already in the catalog ---------------- */

const recordingOk = (v: RecordingVerdict) => v === 'ok' || v === 'ok-unlisted-cut' || v === 'ok-other-cut' || v === 'unverified';

/**
 * Whether a request's result may replace the song's committed one. Null: it may. Otherwise why
 * not, in words for the request page: a request never makes a song worse (a view that followed
 * its recording stops following, a usable recording is lost), and never switches a song's checked
 * sheet or tab part to another that also lines up — which one a song is learned from is the
 * owner's choice, not a click's.
 */
export function keepsOld(prev: Song, next: { recipe: Recipe; report: Report }): string | null {
  const was = verdictsOf(prev.recipe, prev.report);
  const now = verdictsOf(next.recipe, next.report);
  // Made by ear alone, and this is a tab for it: beside the recording its chords were heard on, or not at all.
  if (!prev.recipe.chords && !prev.recipe.tab && (next.recipe.chords || next.recipe.tab)) {
    if (!usable(now.chords) && !usable(now.tab)) return `that ${next.recipe.tab ? 'tab' : 'sheet'} isn’t lined up · the song keeps its chords by ear`;
    // (A visitor's own sound isn't kept, so there is none to stand beside: the tab brings its recording.)
    if (!prev.recipe.recording?.requesterFile && (!next.recipe.recording || next.recipe.recording.sha256 !== prev.recipe.recording?.sha256)) return 'that goes with another recording · the song keeps its own';
  }
  if (recordingOk(was.recording) && !recordingOk(now.recording)) return 'the recording found isn’t usable · the song keeps its own';
  for (const k of ['chords', 'tab'] as const) {
    if (usable(was[k]) && !usable(now[k])) {
      const what = k === 'tab' && next.recipe.tab ? `${shortPart(next.recipe.tab.partName)} isn’t lined up` : `that ${k === 'chords' ? 'sheet' : 'tab'} isn’t lined up`;
      return `${what} · the song keeps its checked ${k === 'chords' ? 'sheet' : 'tab'}`;
    }
  }
  const pt = prev.recipe.tab;
  const nt = next.recipe.tab;
  if (pt && nt && usable(was.tab) && (pt.id !== nt.id || pt.partIndex !== nt.partIndex))
    return `${shortPart(nt.partName)} lines up too · the song keeps ${shortPart(pt.partName)} as its checked tab`;
  if (prev.recipe.chords && next.recipe.chords && usable(was.chords) && prev.recipe.chords.url !== next.recipe.chords.url) return 'that sheet lines up too · the song keeps its checked sheet';
  return null;
}

/* ---------------- a rebuild under a newer pipeline ---------------- */

const SYNC_RANK: Record<SyncVerdict, number> = { synced: 3, 'synced-approx': 2, 'synced-beats-unreliable': 2, unsynced: 1, none: 0 };
const REC_RANK: Record<RecordingVerdict, number> = { ok: 3, 'ok-other-cut': 2, 'ok-unlisted-cut': 2, unverified: 1, fail: 0, none: 0 };

/** Which verdicts a newer result has that are worse than the older one's ("chords synced → unsynced"); empty: none worse. */
export function worseVerdicts(was: Verdicts, now: Verdicts): string[] {
  const out: string[] = [];
  for (const k of ['chords', 'tab'] as const) if (SYNC_RANK[now[k]] < SYNC_RANK[was[k]]) out.push(`${k} ${was[k]} → ${now[k]}`);
  if (REC_RANK[now.recording] < REC_RANK[was.recording]) out.push(`recording ${was.recording} → ${now.recording}`);
  if (was.stems === 'ok' && now.stems !== 'ok') out.push('stems ok → none');
  return out;
}

/** True when a stored "result differs (...)" build failure only reported verdict upgrades/ties from an older worker. */
export function isStaleUpgradeDiff(error?: string | null): boolean {
  if (!error) return false;
  const m = /result differs \(([^)]+)\)/.exec(error);
  if (!m) return false;
  const parts = m[1].split(',').map((s) => s.trim()).filter(Boolean);
  if (!parts.length) return false;
  for (const p of parts) {
    const pm = /^(chords|tab|recording|stems)\s+([a-z-]+)\s+→\s+([a-z-]+)$/.exec(p);
    if (!pm) return false;
    const [, field, was, now] = pm;
    if (field === 'chords' || field === 'tab') {
      const a = SYNC_RANK[was as SyncVerdict];
      const b = SYNC_RANK[now as SyncVerdict];
      if (a === undefined || b === undefined || b < a) return false;
    } else if (field === 'recording') {
      const a = REC_RANK[was as RecordingVerdict];
      const b = REC_RANK[now as RecordingVerdict];
      if (a === undefined || b === undefined || b < a) return false;
    } else if (field === 'stems') {
      if (was === 'ok' && now !== 'ok') return false;
    }
  }
  return true;
}
