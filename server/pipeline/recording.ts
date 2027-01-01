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
import { downloadTrack, downloadYouTube, isYouTube, run, searchSoundCloud, searchYouTube, TRANSCODE_ARGS, YouTubeRefused, type YouTubeSource } from '../audio';
import { alike, wordsOf } from '../../src/lib/spelling';
import { loose as folded, rankCandidates, scoreCandidates, youtubeChannelProvenance, type RankedHit } from '../sourcePick';
import type { CandidateProbe, RecipeRecording, RecordingCandidate, RecordingNone } from './recipe';
import { round, type Report } from './report';
import { matchVersion, primaryVersions, type KnownVersion } from './reference';
import { probe, PROBES, sha256File } from './run';
import { THRESHOLDS } from './thresholds';

/** At most this many candidates are downloaded and probed per song. */
export const MAX_PROBED = 4;

/** Somebody playing or singing the song, said in other scripts than server/sourcePick.ts reads. */
const COVER_ABROAD = ['커버', '노래방', 'カバー', 'カラオケ', '弾いてみた', '歌ってみた', 'кавер', 'караоке', 'минус', 'कवर', 'कराओके', '翻唱', '翻弹', '伴奏'].map(folded);
/** How much of a title has to be in an upload's. */
const SAYS = 0.6;

/**
 * Why an upload is another song than the one asked for, by its title, or null: for a song that no sheet or tab can vouch
 * for. The artist's own account has all their songs, so being theirs doesn't make it this one. A title in another
 * script can't be compared: it passes on the song's main length only.
 */
export function anotherSong(h: Pick<RankedHit, 'title'> & { uploader?: string; provenance?: RankedHit['provenance'] }, match: { primary?: boolean } | null, title: string): string | null {
  const [there, asked] = [folded(h.title), folded(title)];
  const cover = COVER_ABROAD.find((w) => there.includes(w) && !asked.includes(w));
  if (cover) return 'its title says that somebody else plays or sings it';
  // "The song (Somebody)", put up by Somebody: theirs, as a DJ's is.
  const by = folded(h.uploader ?? '').replaceAll(' ', '');
  if (h.provenance !== 'artist' && by.length > 2 && (h.title.match(/[([][^)\]]*[)\]]/g) ?? []).some((b) => folded(b).replaceAll(' ', '').includes(by))) return 'its title names who put it up beside the song';
  const plain = title.replace(/[([][^)\]]*[)\]]/g, ' ');
  const words = wordsOf(wordsOf(plain).length ? plain : title);
  const said = wordsOf(h.title);
  const has = words.filter((w) => said.some((s) => alike(s, w)) || (w.length > 3 && there.replaceAll(' ', '').includes(folded(w))));
  if (has.length >= SAYS * words.length || there.replaceAll(' ', '').includes(words.map(folded).join(''))) return null;
  const script = (s: string) => /\p{Script=Latin}/u.test(s);
  if (script(h.title) !== script(title) && match?.primary) return null;
  return 'its title doesn’t name the song';
}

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
export function judgeProbe(p: RecProbe, sha: string, versions: KnownVersion[], t = THRESHOLDS.recording): CandidateProbe & { inTune: boolean; sane: boolean; couldBeUnlistedCut: boolean; secondary: boolean; why: string } {
  // A match to the primary version first; a secondary one (a radio edit) only if no primary fits.
  const primary = primaryVersions(versions, t.versionTolerance);
  const mp = matchVersion(p.durationSec, primary, t.versionTolerance);
  const m = mp ?? matchVersion(p.durationSec, versions, t.versionTolerance);
  const secondary = !!m && !mp;
  const offs = versions.map((v) => (p.durationSec - v.durationSec) / v.durationSec).sort((a, b) => Math.abs(a) - Math.abs(b));
  const nearestOff = offs.length ? round(offs[0]) : null;
  const inTune = Math.abs(p.tuningOffsetSemitones) < t.tuningMaxAbs;
  const sane = p.rmsDb >= t.minRmsDb && p.longestInnerSilenceSec <= t.maxSilentRunSec;
  // Matched within the tolerance of a known version, a tuning offset is the recording's own pitch,
  // not evidence of a doctored copy: inside that window the known versions differ by 1–2% among
  // themselves, which is ±0.2–0.3 semitone of speed, so length can't tell an off-pitch original
  // (Buckley's Hallelujah, 0.14) from a slightly sped-up copy; speed changes we have seen are 5%+
  // and fail the length match. Unmatched (no known version, or an unlisted cut) it still counts.
  const passes = sane && (!!m || (!versions.length && inTune));
  const couldBeUnlistedCut = !m && inTune && sane && nearestOff !== null && Math.abs(nearestOff) <= t.unlistedCutMax;
  const pct = (x: number) => `${x >= 0 ? '+' : ''}${round(x * 100, 1)}%`;
  const why = !sane
    ? `broken file (${p.rmsDb} dBFS, ${p.longestInnerSilenceSec} s gap)`
    : m
      ? `${round(p.durationSec, 1)} s matches the ${secondary ? 'secondary version (a shorter or other edit): ' : ''}${m.version.source} ${m.version.kind} ${m.version.durationSec} s (${pct(m.off)}), ${inTune ? `in tune (${round(p.tuningOffsetSemitones, 2)})` : `sits off concert pitch by ${round(p.tuningOffsetSemitones, 2)} semitone (its own pitch: the length matches)`}`
      : !inTune
        ? `out of tune by ${round(p.tuningOffsetSemitones, 2)} semitone with no length match (a sped-up or pitch-shifted copy)`
        : nearestOff === null
          ? 'no known version of the song to check its length against'
          : `${round(p.durationSec, 1)} s matches no known version (nearest ${pct(nearestOff)})`;
  return {
    sha256: sha,
    durationSec: round(p.durationSec, 3),
    tuningOffsetSemitones: round(p.tuningOffsetSemitones, 3),
    matchedVersion: m ? { source: m.version.source, kind: m.version.kind, durationSec: m.version.durationSec, off: m.off, primary: !secondary } : null,
    nearestOff,
    passes,
    inTune,
    sane,
    couldBeUnlistedCut,
    secondary,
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
  /**
   * The key the chord scan finds on this file against the shift the sheet declares (capo + tuning).
   * Absent or null: no sheet to compare with.
   */
  keyCheck?(h: RankedHit, file: string, sha256: string): Promise<KeyCheck | null>;
  /** Another version of the sheet that sounds in the key this shift gives, if any (it then vouches for the key). */
  sheetVouch?(shift: number): Promise<string | null>;
  /** Why a file that passed isn't surely the song, if it isn't: for a song that no sheet or tab can vouch for (./ear.ts). */
  doubt?(h: RankedHit, match: { primary?: boolean } | null, seconds: number, all: RankedHit[]): string | null;
  log?(s: string): void;
}

export interface KeyCheck {
  sheetShift: number;
  scanShift: number;
  margin: number;
  vouchedBy?: string;
  /** The sheet it was measured against. */
  sheetUrl?: string;
}

/** The recording's key disagrees with the sheet's clearly: probably another performance. */
export const keyDisagrees = (k: KeyCheck, minMargin = THRESHOLDS.chords.scanOverrideMargin) =>
  ((k.scanShift - k.sheetShift) % 12 + 12) % 12 !== 0 && k.margin >= minMargin;

export interface Choice {
  chosen: { hit: RankedHit; file: string; probe: CandidateProbe; because: string; keyCheck?: KeyCheck } | null;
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
  provenance: h.provenance,
  uploaderSlug: h.uploaderSlug,
  ...(h.source === 'youtube' ? { source: 'youtube' as const } : {}),
});

/**
 * The choice itself, with downloading, probing and content measuring injected (so it can be tested
 * without audio). Deterministic given the same search results and the same measurements.
 */
export async function chooseRecording(ranked: RankedHit[], versions: KnownVersion[], deps: ChooseDeps, maxProbed = MAX_PROBED, song?: { artist: string; title: string }): Promise<Choice> {
  const log = deps.log ?? (() => {});
  const cands = ranked.map(toCandidate);
  const tried: { i: number; file: string; j: ReturnType<typeof judgeProbe> }[] = [];
  const keySuspects: { i: number; file: string; j: ReturnType<typeof judgeProbe>; kc: KeyCheck; primary: boolean }[] = [];
  let attempts = 0;
  let youtubeRefused = false;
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
    if (youtubeRefused && h.source === 'youtube') {
      c.decision = 'not tried: YouTube is refusing downloads from this network';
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
      const m = (e as Error).message;
      if (e instanceof YouTubeRefused) {
        // The network's bot check: no YouTube candidate can be fetched now. Doesn't use up a download.
        attempts--;
        youtubeRefused = true;
        c.decision = `not tried: ${e.message}`;
        continue;
      }
      if (/DRM|protected/i.test(m)) {
        // A protected upload (often the label's or the artist's own) can't be fetched at all: it
        // doesn't use up one of the downloads.
        attempts--;
        c.decision = 'not tried: protected (DRM), it can\'t be fetched';
        continue;
      }
      c.decision = `download or probe failed: ${m.slice(0, 200)}`;
      continue;
    }
    const j = judgeProbe(p, got.sha256, versions);
    const { inTune: _a, sane: _b, couldBeUnlistedCut: _c, secondary: _s, why: _d, ...pr } = j;
    c.probe = pr;
    tried.push({ i, file: got.file, j });
    if (!j.passes) {
      c.decision = `probe failed: ${j.why}`;
      continue;
    }
    const doubt = deps.doubt?.(h, pr.matchedVersion ?? null, pr.durationSec, ranked);
    if (doubt) {
      c.decision = `not taken: ${doubt}`;
      continue;
    }
    // The key against the sheet's: a clear disagreement means another performance (a cover in
    // another key), unless something independent vouches for it (below).
    const kc = deps.keyCheck ? await deps.keyCheck(h, got.file, got.sha256).catch(() => null) : null;
    if (kc) c.keyCheck = kc;
    const primary = !!j.matchedVersion && !j.secondary;
    const because = `rank ${h.rank} of ${ranked.filter((x) => x.rank !== null).length} SoundCloud candidates${h.versionMatch ? ` (its listed length matched ${h.versionMatch.primary ? 'the primary' : 'a secondary'} known version)` : ''}; probe: ${j.why}`;
    if (kc && keyDisagrees(kc)) {
      // The primary-length upload in another key than the requested sheet: before calling it another
      // performance, ask the sheet's other versions. If one SOUNDS in the recording's key, it is the
      // requested sheet that is written in other shapes (Basket Case's 158367 in G shapes against a
      // record in Eb), not the recording that is another performance.
      const v = primary && deps.sheetVouch ? await deps.sheetVouch(((kc.scanShift % 12) + 12) % 12).catch(() => null) : null;
      if (v) {
        const vk = { ...kc, vouchedBy: `another version of the sheet sounds in this key (${v}): the requested sheet is written in other shapes` };
        c.keyCheck = vk;
        c.chosen = true;
        c.decision = `chosen: ${j.why}; its key differs from the requested sheet's, but ${vk.vouchedBy}`;
        chosen = { hit: h, file: got.file, probe: pr, because: `${because}; key ${signedShift(kc.scanShift)} instead of the sheet's ${signedShift(kc.sheetShift)}, vouched for: ${vk.vouchedBy}`, keyCheck: vk };
        continue;
      }
      c.decision = `key: the recording fits ${signedShift(kc.scanShift)} best (margin ${round(kc.margin)}), the sheet declares ${signedShift(kc.sheetShift)}: probably another performance`;
      keySuspects.push({ i, file: got.file, j, kc, primary });
      continue;
    }
    // The scan's best is another shift than the sheet's, by less than the margin: the key is
    // inconclusive, not agreeing. It doesn't win by default over a primary-length upload passed
    // over only on its key.
    const inconclusive = !!kc && ((kc.scanShift - kc.sheetShift) % 12 + 12) % 12 !== 0;
    const keyWhy = kc ? (inconclusive ? `its key is inconclusive (the scan fits ${signedShift(kc.scanShift)} best, by ${round(kc.margin)}, under ${THRESHOLDS.chords.scanOverrideMargin}; the sheet declares ${signedShift(kc.sheetShift)})` : `its key agrees with the sheet (${signedShift(kc.scanShift)})`) : '';
    if (inconclusive && keySuspects.some((k) => k.primary)) {
      c.decision = `not taken: ${keyWhy}, and a primary-length upload was passed over only on its key`;
      continue;
    }
    c.chosen = true;
    c.decision = `chosen: ${j.why}${kc ? `; ${keyWhy}` : ''}`;
    chosen = { hit: h, file: got.file, probe: pr, because, ...(kc ? { keyCheck: kc } : {}) };
  }
  if (!chosen && keySuspects.length) {
    // Only recordings in another key than the sheet's: taken only if something independent vouches
    // for that key: a second, different upload with the same key, or another version of the sheet.
    const byShift = new Map<number, typeof keySuspects>();
    for (const k of keySuspects) byShift.set(((k.kc.scanShift % 12) + 12) % 12, [...(byShift.get(((k.kc.scanShift % 12) + 12) % 12) ?? []), k]);
    let pick: { k: (typeof keySuspects)[number]; why: string } | null = null;
    for (const [shift, list] of byShift) {
      const uploaders = new Set(list.map((k) => ranked[k.i].uploader.toLowerCase()));
      if (uploaders.size >= 2) pick ??= { k: list[0], why: `${uploaders.size} different uploads are in this key` };
      if (!pick && deps.sheetVouch) {
        const v = await deps.sheetVouch(shift).catch(() => null);
        if (v) pick = { k: list[0], why: `another version of the sheet sounds in it (${v})` };
      }
    }
    if (pick) {
      const c = cands[pick.k.i];
      const kc = { ...pick.k.kc, vouchedBy: pick.why };
      c.keyCheck = kc;
      c.chosen = true;
      c.decision = `chosen: ${pick.k.j.why}; its key differs from the sheet's, but ${pick.why}`;
      chosen = { hit: ranked[pick.k.i], file: pick.k.file, probe: c.probe!, because: `rank ${ranked[pick.k.i].rank}; probe: ${pick.k.j.why}; key ${signedShift(kc.scanShift)} instead of the sheet's ${signedShift(kc.sheetShift)}, vouched for: ${pick.why}`, keyCheck: kc };
    }
  }
  if (!chosen && deps.content) {
    // No outright pass: an unlisted cut whose chords or tab pass every hard gate, the best of them.
    // Only the artist's own upload (or a label's) may be cleared as an unlisted cut by its content:
    // a faithful cover passes every content gate (Nirvana's "Lithium" tribute did), so for a
    // third-party upload no length match means not eligible.
    const near = tried.filter((x) => {
      if (!x.j.couldBeUnlistedCut) return false;
      if (ranked[x.i].provenance === 'artist') return true;
      cands[x.i].decision += '; not eligible as an unlisted cut: a third-party upload that matches no known length';
      return false;
    });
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
  const keyOnly = !chosen && keySuspects.length > 0;
  return {
    chosen,
    candidates: cands,
    ...(chosen
      ? {}
      : {
          message: keyOnly
            ? `The only recordings found are in a different key from the song's chord sheet (${keySuspects.map((k) => `"${ranked[k.i].title}" by ${ranked[k.i].uploader}: ${signedShift(k.kc.scanShift)} vs the sheet's ${signedShift(k.kc.sheetShift)}`).join('; ')}): probably other performances. Add a link or a file: \`npm run song -- resolve "${song?.artist ?? '<artist>'}" "${song?.title ?? '<title>'}" --audio <audio file or link>\`.`
            : noneMessage(cands, versions, song),
        }),
  };
}

const signedShift = (n: number) => {
  const m = ((n % 12) + 12) % 12;
  const s = m > 6 ? m - 12 : m;
  return s > 0 ? `+${s}` : String(s);
};

/** What was found, plainly, and what the requester can supply. */
export function noneMessage(cands: RecordingCandidate[], versions: KnownVersion[], song = { artist: '<artist>', title: '<title>' }): string {
  const known = [...new Set(versions.map((v) => Math.round(v.durationSec)))].sort((a, b) => a - b);
  const len = known.length ? `its known length${known.length > 1 ? 's' : ''} (${known.map((s) => `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`).join(', ')})` : 'any known length';
  const probed = cands.filter((c) => c.probe);
  const rejected = cands.filter((c) => c.rejected);
  const drm = cands.filter((c) => /protected \(DRM\)/.test(c.decision ?? ''));
  const own = drm.filter((c) => c.score >= 2); // the uploader is the artist
  const kinds = [...new Set(rejected.map((c) => c.rejected!.replace(/:.*$/, '')))];
  const bits = [
    !cands.length ? 'SoundCloud had no results for it' : `SoundCloud had ${cands.length} result${cands.length > 1 ? 's' : ''}`,
    rejected.length ? `${rejected.length} of them ${rejected.length > 1 ? 'are' : 'is'} not the original (${kinds.join(', ')})` : '',
    drm.length ? (own.length ? `the artist's own upload${own.length > 1 ? 's are' : ' is'} protected (DRM) and can't be fetched` : `${drm.length} ${drm.length > 1 ? 'are' : 'is'} protected (DRM) and can't be fetched`) : '',
    probed.length ? `${probed.length > 1 ? `${probed.length} were downloaded and none is` : '1 was downloaded and it isn\'t'} the song as released (${probed.map((c) => `"${c.title}": ${c.decision?.replace(/^probe failed: /, '')}`).join('; ')})` : drm.length ? '' : 'none was close enough to try',
  ].filter(Boolean);
  const yt = versions.some((v) => v.source === 'youtube') ? ' YouTube lists the song, but downloads from YouTube are blocked here.' : '';
  return `No recording of this song matching ${len} was found: ${bits.join('; ')}.${yt} The chords and tab can still be played with the synth. To line them up with the record, supply a recording: \`npm run song -- resolve "${song.artist}" "${song.title}" --audio <audio file or link>\`.`;
}

/* ---------------- downloading and probing candidates ---------------- */

const urlKey = (u: string) => createHash('sha1').update(u).digest('hex').slice(0, 12);
export const candidateDir = (id: string) => join(PROBES, id, 'candidates');

/** Download a candidate to the song's scratch folder (once). */
export async function fetchCandidate(id: string, h: { url: string; apiUrl?: string; title: string; uploader: string; durationSec: number | null; source?: 'soundcloud' | 'youtube' }): Promise<{ file: string; sha256: string }> {
  const dir = candidateDir(id);
  const key = urlKey(h.url);
  if (h.source === 'youtube' || isYouTube(h.url)) {
    // By the pinned format rule and transcode (downloadYouTube); its .json keeps the video, channel and format.
    const file = join(dir, `yt-${key}.m4a`);
    if (existsSync(file) && existsSync(file.replace(/\.m4a$/, '.json'))) return { file, sha256: await sha256File(file) };
    const y = await downloadYouTube(h.url, dir, `yt-${key}`);
    return { file: y.file, sha256: y.sha256 };
  }
  const file = join(dir, `${key}.m4a`);
  if (!existsSync(file)) await downloadTrack(key, h.apiUrl || h.url, { duration: h.durationSec, source: { title: h.title, uploader: h.uploader, url: h.url } }, dir);
  return { file, sha256: await sha256File(file) };
}

export const probeFile = (id: string) => async (file: string, sha: string) => (await probe<RecProbe>(id, { kind: 'recording', audio: file }, sha)).result;

/** How each search went: YouTube's 'refused' is the network's bot check (reported once, never got around). */
export interface SearchSources {
  youtube: 'ok' | 'refused' | 'failed' | 'off';
  soundcloud: 'ok' | 'failed';
  /** What went wrong, when something did. */
  notes?: string[];
  /** The one extra YouTube query made for the primary take on an artist channel, when one was. */
  albumQuery?: string;
}

/**
 * YouTube's and SoundCloud's results for the song, filtered, scored and ranked together against
 * the known versions (rankCandidates: the artist's release audio, own audio and official video
 * before anyone else's). YouTube refusing this network leaves SoundCloud's results, as before.
 * `youtube: false`: SoundCloud only.
 */
export async function rankedSearch(artist: string, title: string, versions: KnownVersion[], opts: { youtube?: boolean } = {}): Promise<{ ranked: RankedHit[]; sources: SearchSources }> {
  const sources: SearchSources = { youtube: opts.youtube === false ? 'off' : 'ok', soundcloud: 'ok' };
  const notes: string[] = [];
  const yt =
    opts.youtube === false
      ? []
      : await searchYouTube(artist, title).catch((e) => {
          sources.youtube = e instanceof YouTubeRefused ? 'refused' : 'failed';
          notes.push(`YouTube: ${e instanceof YouTubeRefused ? e.message : (e as Error).message.slice(0, 160)}`);
          return [];
        });
  const sc = await searchSoundCloud(artist, title).catch((e) => {
    sources.soundcloud = 'failed';
    notes.push(`SoundCloud: ${(e as Error).message.slice(0, 160)}`);
    return [];
  });
  if (sources.youtube !== 'ok' && sources.soundcloud === 'failed') throw new Error(notes.join('; '));
  let ranked = rankCandidates(scoreCandidates([...yt, ...sc], artist, title), versions);
  // No artist upload at the primary length: one more query for it, naming the release the primary
  // version is on ("<artist> <title> <release>"; release audio on the artist's channel is what it
  // finds). One query, not a ladder.
  const album = primaryVersions(versions).find((v) => v.source === 'musicbrainz')?.labels?.find((l) => l && !/^https?:/.test(l));
  if (sources.youtube === 'ok' && album && !ranked.some((h) => h.rank !== null && h.provenance === 'artist' && h.versionMatch?.primary)) {
    sources.albumQuery = `${artist} ${title} ${album}`;
    const more = await searchYouTube(artist, title, 3, [`ytsearch5:${sources.albumQuery}`]).catch((e) => {
      notes.push(`YouTube (${sources.albumQuery}): ${(e as Error).message.slice(0, 160)}`);
      return [];
    });
    const seen = new Set(yt.map((h) => h.url));
    ranked = rankCandidates(scoreCandidates([...yt, ...more.filter((h) => !seen.has(h.url)), ...sc], artist, title), versions);
  }
  return { ranked, sources: notes.length ? { ...sources, notes } : sources };
}

/* ---------------- the requester's recording ---------------- */

/**
 * For a song made by ear alone: a visitor's own recording is used as they gave it, however long (what was played in a room
 * begins late or ends early). That it is the song is for its words to tell (server/cloud/publish.ts). Changes the report.
 */
export function takenAsGiven(report: Report): void {
  if (report.overall.recording !== 'fail') return;
  report.overall.recording = 'unverified';
  report.overall.blocked = [];
  report.stages.recording = { ...report.stages.recording, status: 'warn', message: 'The visitor’s own recording, as long as no version of the song that is known.' };
}

export { isYouTube };

/** A requester's YouTube recording as the recipe pins it (RecipeRecording.youtube). */
export type RequesterYouTube = Omit<YouTubeSource, 'url' | 'title' | 'durationSec'> & { channelProvenance: 'artist' | 'third-party'; channelKind: 'topic' | 'vevo' | 'channel' | null };

/**
 * The requester's link or local file, brought into the song's scratch folder as an m4a like the
 * cache's (TRANSCODE_ARGS). A YouTube link: its audio by the pinned format rule (downloadYouTube),
 * with its video id, channel and format recorded. A YouTube bot check or consent gate throws
 * YouTubeRefused (from ../audio): reported, and nothing tries to get around it.
 */
export async function ingestRequesterAudio(
  id: string,
  link: string,
  displayName?: string,
  artist = '',
): Promise<{ file: string; sha256: string; url: string; title: string; uploader: string; durationSec: number | null; requesterFile?: { name: string; sha256: string }; youtube?: RequesterYouTube }> {
  const dir = candidateDir(id);
  mkdirSync(dir, { recursive: true });
  if (existsSync(link)) {
    const srcSha = await sha256File(link);
    const file = join(dir, `requester-${srcSha.slice(0, 12)}.m4a`);
    if (!existsSync(file)) {
      // AAC in an m4a, as yt-dlp leaves SoundCloud downloads; no video, metadata dropped.
      await run('ffmpeg', ['-v', 'error', '-y', '-i', link, ...TRANSCODE_ARGS, `${file}.part.m4a`], undefined, 300_000).catch((e: Error) => {
        if (!/^ffmpeg failed: /.test(e.message) || /out of memory|took longer than/.test(e.message)) throw e;
        // Its own words are for the log.
        console.error(e.message);
        throw new Error('that file is damaged and can’t be read to its end · try another');
      });
      copyFileSync(`${file}.part.m4a`, file);
      (await import('node:fs')).rmSync(`${file}.part.m4a`, { force: true });
    }
    const name = basename(link);
    const dur = Number((await run('ffprobe', ['-v', 'error', '-show_entries', 'format=duration', '-of', 'default=nw=1:nk=1', file])).trim()) || null;
    const shown = displayName?.trim() || name.replace(/\.[^.]+$/, '');
    return { file, sha256: await sha256File(file), url: `file:${displayName?.trim() || name}`, title: shown, uploader: 'requester (local file)', durationSec: dur, requesterFile: { name: displayName?.trim() || name, sha256: srcSha } };
  }
  if (!/^https?:\/\//i.test(link)) throw new Error(`--audio: "${link}" is neither a file on this machine nor an http(s) link.`);
  if (isYouTube(link)) {
    const y = await downloadYouTube(link, dir, `yt-${urlKey(link)}`);
    const { url, title, durationSec, ...rest } = y.info;
    const cp = youtubeChannelProvenance(y.info.channel, artist, y.info.channelIsVerified);
    return { file: y.file, sha256: y.sha256, url, title: displayName?.trim() || title, uploader: y.info.channel, durationSec, youtube: { ...rest, channelProvenance: cp.provenance, channelKind: cp.kind } };
  }
  try {
    const got = await fetchCandidate(id, { url: link, title: '', uploader: '', durationSec: null });
    const meta = JSON.parse(readFileSync(got.file.replace(/\.m4a$/, '.json'), 'utf8'));
    let title = '';
    let uploader = '';
    try {
      const info = JSON.parse(await run('yt-dlp', ['--no-update', '-j', '--skip-download', '--no-playlist', link], undefined, 120_000));
      title = String(info.title ?? '');
      uploader = String(info.uploader ?? info.channel ?? '');
    } catch {
      /* the file is what matters */
    }
    return { ...got, url: meta.source?.url || link, title: displayName?.trim() || title, uploader, durationSec: null };
  } catch (e) {
    const m = (e as Error).message;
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
    ...(c.chosen!.keyCheck ? { keyCheck: c.chosen!.keyCheck } : {}),
    provenance: h.provenance,
    uploaderSlug: h.uploaderSlug,
    origin,
  };
}
export type { RecordingNone };
