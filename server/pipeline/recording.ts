/**
 * Choosing the recording (resolve phase), and the requester's own recording.
 *
 * Search SoundCloud → filter and rank by what is known before downloading (server/sourcePick.ts)
 * → download and probe at most MAX_PROBED in rank order → the first that matches a known version
 * of the song and is in tune is taken. If none is, a probed candidate that qualifies as an
 * unlisted cut once its chords / tab are measured (judge.ts finalizeRecording) may be taken, the
 * best of those. Otherwise nothing is: recipe.recording = null with a plain message.
 *
 * Every candidate, its numbers and why it was or wasn't chosen go into the recipe.
 */
import { createHash } from 'node:crypto';
import { copyFileSync, existsSync, mkdirSync, readFileSync } from 'node:fs';
import { basename, join } from 'node:path';
import { downloadTrack, run, searchSoundCloud } from '../audio';
import { rankCandidates, scoreCandidates, type RankedHit } from '../sourcePick';
import type { CandidateProbe, RecipeRecording, RecordingCandidate, RecordingNone } from './recipe';
import { round } from './report';
import { knownVersions, matchVersion, type KnownVersion } from './reference';
import { probe, PROBES, sha256File } from './run';
import { THRESHOLDS } from './thresholds';

/** At most this many candidates are downloaded and probed per song. */
export const MAX_PROBED = 4;

/** What scripts/probe.py "recording" measures. */
export interface RecProbe {
  durationSec: number;
  tuningOffsetSemitones: number;
  rmsDb: number;
  peak: number;
  clipFraction: number;
  silentFraction: number;
  longestInnerSilenceSec: number;
}

/* ---------------- pure judgement ---------------- */

/** A probed file against the known versions: does it pass outright, could it be an unlisted cut. */
export function judgeProbe(p: RecProbe, sha: string, versions: KnownVersion[], t = THRESHOLDS.recording): CandidateProbe & { inTune: boolean; sane: boolean; couldBeUnlistedCut: boolean; why: string } {
  const m = matchVersion(p.durationSec, versions, t.versionTolerance);
  const offs = versions.map((v) => (p.durationSec - v.durationSec) / v.durationSec).sort((a, b) => Math.abs(a) - Math.abs(b));
  const nearestOff = offs.length ? round(offs[0]) : null;
  const inTune = Math.abs(p.tuningOffsetSemitones) < t.tuningMaxAbs;
  const sane = p.rmsDb >= t.minRmsDb && p.longestInnerSilenceSec <= t.maxSilentRunSec;
  // With no known version at all there is nothing to check the length against: the first sane,
  // in-tune candidate is taken and the build calls the recording 'unverified'.
  const passes = (!!m || !versions.length) && inTune && sane;
  const couldBeUnlistedCut = !m && inTune && sane && nearestOff !== null && Math.abs(nearestOff) <= t.unlistedCutMax;
  const pct = (x: number) => `${x >= 0 ? '+' : ''}${round(x * 100, 1)}%`;
  const why = !sane
    ? `broken file (${p.rmsDb} dBFS, ${p.longestInnerSilenceSec} s gap)`
    : !inTune
      ? `out of tune by ${round(p.tuningOffsetSemitones, 2)} semitone (a sped-up or pitch-shifted copy)`
      : m
        ? `${round(p.durationSec, 1)} s matches the ${m.version.source} ${m.version.kind} ${m.version.durationSec} s (${pct(m.off)}), in tune (${round(p.tuningOffsetSemitones, 2)})`
        : nearestOff === null
          ? 'no known version of the song to check its length against'
          : `${round(p.durationSec, 1)} s matches no known version (nearest ${pct(nearestOff)})`;
  return {
    sha256: sha,
    durationSec: round(p.durationSec, 3),
    tuningOffsetSemitones: round(p.tuningOffsetSemitones, 3),
    matchedVersion: m ? { source: m.version.source, kind: m.version.kind, durationSec: m.version.durationSec, off: m.off } : null,
    nearestOff,
    passes,
    inTune,
    sane,
    couldBeUnlistedCut,
    why,
  };
}

export interface ChooseDeps {
  /** Download a candidate (or find it already downloaded): its file and sha256. */
  fetch(h: RankedHit): Promise<{ file: string; sha256: string }>;
  probe(file: string, sha256: string): Promise<RecProbe>;
  /**
   * Measure the chords / tab on this file and say which pass every hard gate as an unlisted cut
   * (judge.ts' clearedBy). Absent: unlisted cuts can't be taken (the app's findSource).
   */
  content?(h: RankedHit, file: string, sha256: string): Promise<string[]>;
  log?(s: string): void;
}

export interface Choice {
  chosen: { hit: RankedHit; file: string; probe: CandidateProbe; because: string } | null;
  candidates: RecordingCandidate[];
  /** When nothing was chosen: what was found and what a requester can do. */
  message?: string;
}

const toCandidate = (h: RankedHit): RecordingCandidate => ({
  title: h.title,
  uploader: h.uploader,
  url: h.url,
  durationSec: h.durationSec,
  score: h.score,
  ...(h.rejected ? { rejected: h.rejected } : {}),
  chosen: false,
  rank: h.rank,
  versionMatch: h.versionMatch,
});

/**
 * The choice itself, with downloading, probing and content measuring injected (so it can be tested
 * without audio). Deterministic given the same search results and the same measurements.
 */
export async function chooseRecording(ranked: RankedHit[], versions: KnownVersion[], deps: ChooseDeps, maxProbed = MAX_PROBED, song?: { artist: string; title: string }): Promise<Choice> {
  const log = deps.log ?? (() => {});
  const cands = ranked.map(toCandidate);
  const tried: { i: number; file: string; j: ReturnType<typeof judgeProbe> }[] = [];
  let attempts = 0;
  let chosen: Choice['chosen'] = null;
  for (let i = 0; i < ranked.length; i++) {
    const h = ranked[i];
    const c = cands[i];
    if (h.rank === null) {
      c.decision = h.rejected ? `not tried: ${h.rejected}` : h.skipped ? `not tried: ${h.skipped}` : `not tried: doesn't look like the song (score ${h.score})`;
      continue;
    }
    if (chosen) {
      c.decision = `not tried: rank ${chosen.hit.rank} was taken`;
      continue;
    }
    if (attempts >= maxProbed) {
      c.decision = `not tried: only the first ${maxProbed} are downloaded`;
      continue;
    }
    attempts++;
    log(`candidate ${h.rank}: "${h.title}" (${h.uploader}, ${h.durationSec ?? '?'} s)…`);
    let got: { file: string; sha256: string };
    let p: RecProbe;
    try {
      got = await deps.fetch(h);
      p = await deps.probe(got.file, got.sha256);
    } catch (e) {
      c.decision = `download or probe failed: ${(e as Error).message.slice(0, 200)}`;
      continue;
    }
    const j = judgeProbe(p, got.sha256, versions);
    const { inTune: _a, sane: _b, couldBeUnlistedCut: _c, why: _d, ...pr } = j;
    c.probe = pr;
    tried.push({ i, file: got.file, j });
    if (j.passes) {
      c.chosen = true;
      c.decision = `chosen: ${j.why}`;
      chosen = { hit: h, file: got.file, probe: pr, because: `rank ${h.rank} of ${ranked.filter((x) => x.rank !== null).length} SoundCloud candidates${h.versionMatch ? ' (its listed length matched a known version)' : ''}; probe: ${j.why}` };
    } else c.decision = `probe failed: ${j.why}`;
  }
  if (!chosen && deps.content) {
    // No outright pass: an unlisted cut whose chords or tab pass every hard gate, the best of them.
    const near = tried.filter((x) => x.j.couldBeUnlistedCut);
    const cleared: { i: number; file: string; j: ReturnType<typeof judgeProbe>; ev: string[] }[] = [];
    for (const x of near) {
      log(`measuring chords / tab on candidate ${ranked[x.i].rank} as a possible unlisted cut…`);
      let ev: string[] = [];
      try {
        ev = await deps.content(ranked[x.i], x.file, x.j.sha256);
      } catch (e) {
        cands[x.i].decision += `; content check failed: ${(e as Error).message.slice(0, 160)}`;
        continue;
      }
      cands[x.i].probe!.clearedBy = ev;
      if (ev.length) cleared.push({ ...x, ev });
      else cands[x.i].decision += '; as an unlisted cut: neither the chords nor the tab pass every hard gate on it';
    }
    cleared.sort((a, b) => b.ev.length - a.ev.length || Math.abs(a.j.nearestOff ?? 1) - Math.abs(b.j.nearestOff ?? 1) || a.i - b.i);
    const best = cleared[0];
    if (best) {
      const c = cands[best.i];
      c.chosen = true;
      c.decision = `chosen as an unlisted cut: ${best.j.why}; cleared by ${best.ev.join(' and ')}`;
      for (const o of cleared.slice(1)) cands[o.i].decision += `; also an unlisted cut, but rank ${ranked[best.i].rank} has more or closer evidence`;
      chosen = { hit: ranked[best.i], file: best.file, probe: c.probe!, because: `no candidate matched a known version; rank ${ranked[best.i].rank} is an unlisted cut (${best.j.why}) cleared by ${best.ev.join(' and ')}` };
    }
  }
  return { chosen, candidates: cands, ...(chosen ? {} : { message: noneMessage(cands, versions, song) }) };
}

/** What was found, plainly, and what the requester can supply. */
export function noneMessage(cands: RecordingCandidate[], versions: KnownVersion[], song = { artist: '<artist>', title: '<title>' }): string {
  const known = [...new Set(versions.map((v) => Math.round(v.durationSec)))].sort((a, b) => a - b);
  const len = known.length ? `its known length${known.length > 1 ? 's' : ''} (${known.map((s) => `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`).join(', ')})` : 'any known length';
  const probed = cands.filter((c) => c.probe);
  const rejected = cands.filter((c) => c.rejected);
  const kinds = [...new Set(rejected.map((c) => c.rejected!.replace(/:.*$/, '')))];
  const bits = [
    !cands.length ? 'SoundCloud had no results for it' : `SoundCloud had ${cands.length} result${cands.length > 1 ? 's' : ''}`,
    rejected.length ? `${rejected.length} of them ${rejected.length > 1 ? 'are' : 'is'} not the original (${kinds.join(', ')})` : '',
    probed.length ? `${probed.length > 1 ? `${probed.length} were downloaded and none is` : '1 was downloaded and it isn\'t'} the song as released (${probed.map((c) => `"${c.title}": ${c.decision?.replace(/^probe failed: /, '')}`).join('; ')})` : 'none was close enough to try',
  ].filter(Boolean);
  const yt = versions.some((v) => v.source === 'youtube') ? ' YouTube lists the song, but downloads from YouTube are blocked here.' : '';
  return `No recording of this song matching ${len} was found: ${bits.join('; ')}.${yt} The chords and tab can still be played with the synth. To line them up with the record, supply a recording: \`npm run song -- resolve "${song.artist}" "${song.title}" --audio <audio file or link>\`.`;
}

/* ---------------- downloading and probing candidates ---------------- */

const urlKey = (u: string) => createHash('sha1').update(u).digest('hex').slice(0, 12);
export const candidateDir = (id: string) => join(PROBES, id, 'candidates');

/** Download a candidate to the song's scratch folder (once). */
export async function fetchCandidate(id: string, h: { url: string; apiUrl?: string; title: string; uploader: string; durationSec: number | null }): Promise<{ file: string; sha256: string }> {
  const dir = candidateDir(id);
  const key = urlKey(h.url);
  const file = join(dir, `${key}.m4a`);
  if (!existsSync(file)) await downloadTrack(key, h.apiUrl || h.url, { duration: h.durationSec, source: { title: h.title, uploader: h.uploader, url: h.url } }, dir);
  return { file, sha256: await sha256File(file) };
}

export const probeFile = (id: string) => async (file: string, sha: string) => (await probe<RecProbe>(id, { kind: 'recording', audio: file }, sha)).result;

/** SoundCloud's results for the song, filtered, scored and ranked against the known versions. */
export async function rankedSearch(artist: string, title: string, versions: KnownVersion[]): Promise<RankedHit[]> {
  return rankCandidates(scoreCandidates(await searchSoundCloud(artist, title), artist, title), versions);
}

/* ---------------- the requester's recording ---------------- */

export const isYouTube = (link: string) => /(^|\/\/|\.)(youtube\.com|youtu\.be|music\.youtube\.com)\//i.test(link);

/**
 * The requester's link or local file, brought into the song's scratch folder as an m4a like the
 * cache's (a local file through ffmpeg, AAC). A YouTube link fails at YouTube's bot check; that is
 * said plainly, and nothing tries to get around it.
 */
export async function ingestRequesterAudio(id: string, link: string, displayName?: string): Promise<{ file: string; sha256: string; url: string; title: string; uploader: string; durationSec: number | null; requesterFile?: { name: string; sha256: string } }> {
  const dir = candidateDir(id);
  mkdirSync(dir, { recursive: true });
  if (existsSync(link)) {
    const srcSha = await sha256File(link);
    const file = join(dir, `requester-${srcSha.slice(0, 12)}.m4a`);
    if (!existsSync(file)) {
      // AAC in an m4a, as yt-dlp leaves SoundCloud downloads; no video, metadata dropped.
      await run('ffmpeg', ['-v', 'error', '-y', '-i', link, '-vn', '-map_metadata', '-1', '-c:a', 'aac', '-b:a', '256k', '-ar', '44100', `${file}.part.m4a`], undefined, 300_000);
      copyFileSync(`${file}.part.m4a`, file);
      (await import('node:fs')).rmSync(`${file}.part.m4a`, { force: true });
    }
    const name = basename(link);
    const dur = Number((await run('ffprobe', ['-v', 'error', '-show_entries', 'format=duration', '-of', 'default=nw=1:nk=1', file])).trim()) || null;
    const shown = displayName?.trim() || name.replace(/\.[^.]+$/, '');
    return { file, sha256: await sha256File(file), url: `file:${displayName?.trim() || name}`, title: shown, uploader: 'requester (local file)', durationSec: dur, requesterFile: { name: displayName?.trim() || name, sha256: srcSha } };
  }
  if (!/^https?:\/\//i.test(link)) throw new Error(`--audio: "${link}" is neither a file on this machine nor an http(s) link.`);
  try {
    const got = await fetchCandidate(id, { url: link, title: '', uploader: '', durationSec: null });
    const meta = JSON.parse(readFileSync(got.file.replace(/\.m4a$/, '.json'), 'utf8'));
    let title = '';
    let uploader = '';
    try {
      const info = JSON.parse(await run('yt-dlp', ['--no-update', '-j', '--skip-download', link], undefined, 120_000));
      title = String(info.title ?? '');
      uploader = String(info.uploader ?? info.channel ?? '');
    } catch {
      /* the file is what matters */
    }
    return { ...got, url: meta.source?.url || link, title: displayName?.trim() || title, uploader, durationSec: null };
  } catch (e) {
    const m = (e as Error).message;
    if (isYouTube(link))
      throw new Error(
        `YouTube refused the download (${/sign in|bot/i.test(m) ? 'it asks to sign in to confirm this is not a bot' : m.slice(0, 120)}). This pipeline doesn't get around YouTube's block. Supply the recording as a file (--audio /path/to/song.m4a) or as a link on another site yt-dlp can read (SoundCloud, Bandcamp…).`,
      );
    throw new Error(`Couldn't download ${link}: ${m.slice(0, 200)}`);
  }
}

/** The recipe's recording for a chosen candidate. */
export function recipeRecording(c: Choice, h: RankedHit, origin: 'search'): RecipeRecording {
  return {
    url: h.url,
    ...(h.apiUrl && h.apiUrl !== h.url ? { apiUrl: h.apiUrl } : {}),
    title: h.title,
    uploader: h.uploader,
    durationSec: h.durationSec ?? c.chosen!.probe.durationSec,
    sha256: c.chosen!.probe.sha256,
    chosenBecause: c.chosen!.because,
    candidatesConsidered: c.candidates,
    origin,
  };
}
export type { RecordingNone };

/**
 * The app's findSource for a song without a recipe: the same reference, filter, ranking and probe
 * as resolve, without the content check (an unlisted cut needs the chords or tab measured, which
 * only resolve does). Null when nothing qualifies outright.
 */
export async function findRecording(id: string, artist: string, title: string): Promise<{ file: string; url: string; title: string; uploader: string; durationSec: number | null } | null> {
  const { referenceSources } = await import('./resolve');
  const versions = knownVersions(await referenceSources(artist, title));
  const c = await chooseRecording(await rankedSearch(artist, title, versions), versions, { fetch: (h) => fetchCandidate(id, h), probe: probeFile(id) });
  if (!c.chosen) return null;
  const h = c.chosen.hit;
  return { file: c.chosen.file, url: h.url, title: h.title, uploader: h.uploader, durationSec: h.durationSec };
}
