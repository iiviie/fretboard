/**
 * Phase 1: resolve. May search, compare and choose; writes a recipe that pins every input and
 * decision. Milestone 1 uses today's selection rules only (what the app would open / play), and
 * records why.
 */
import { LEARNING } from '../../src/data/library';
import { normalizeUgUrl } from '../../src/lib/ugUrl';
import { parseFlatUrl, scoreFromFlat } from '../../src/lib/flat';
import { parseRoute } from '../../src/lib/routes';
import { scoreFromSongsterr, songsterrTracks } from '../../src/lib/songsterr';
import { readFileSync } from 'node:fs';
import { installTrack, trackIdFor, YOUTUBE_REFUSED_MESSAGE, YouTubeRefused, type YouTubeSource } from '../audio';
import { youtubeChannelProvenance } from '../sourcePick';
import { buildSong } from './build';
import { anotherSong, chooseRecording, fetchCandidate, ingestRequesterAudio, judgeProbe, probeFile, rankedSearch, recipeRecording, type ChooseDeps, type SearchSources } from './recording';
import { flatScore, search, songsterrSearch } from '../ug';
import { cleanSearchQueries, siteOn, songsterrVideoPoints, UA } from '../sources';
import { getTab, songsterr } from './net';
import { PIPELINE, tabKey, type Recipe, type RecipeChords, type RecipeRecording, type RecipeTab, type RecordingNone, type ReferenceSource } from './recipe';
import { knownVersions, loose, lrclibReference, musicbrainzReference, referenceOf, type KnownVersion, sameArtist, sameTitle, tempoMapLength, youtubeReference, type MbRecording, type TempoMarker } from './reference';
import { run, sha256 } from './run';
import { appChordsPick } from './select';
import { keyAgreement, soundingProfile } from './sheetKey';
import { THRESHOLDS } from './thresholds';
import { songFromUG } from '../../src/lib/song';
import { chordSyncRequest } from '../../src/lib/track';
import { matchSong } from '../../src/lib/sheetMatch';
import { declaredShift } from './sheetShift';
import { notAsGiven, notSurely } from './ear';
import { toolVersions } from './tools';

export interface ResolveOptions {
  chords?: string;
  tab?: string;
  /** The requester's recording: a link yt-dlp reads, or a local audio file. */
  audio?: string;
  /** What to call the requester's recording (an upload stored by its content hash has no useful name). */
  audioName?: string;
  /**
   * Links the requester gives as references for the song's length (a YouTube upload of it, say):
   * metadata only, never downloaded. Each counts as one known version.
   */
  referenceLinks?: string[];
  /** Each line of progress with the stage it belongs to (reference, recording, stems, chords, tab). */
  onStage?: (stage: 'reference' | 'recording' | 'stems' | 'chords' | 'tab' | 'words', line: string) => void;
  /** The song's current recipe, whose pins are kept unless refreshed. */
  existing?: Recipe | null;
  refresh?: RefreshPart[];
  /** No sheet and no tab: the song's chords are heard in its recording (./ear.ts), so that one has to be surely the song's. */
  ear?: boolean;
  log?: (s: string) => void;
}

const learning = (artist: string, title: string) => {
  const n = (s: string) => s.toLowerCase().replace(/[^a-z0-9]/g, '');
  return LEARNING.find((s) => n(s.artist) === n(artist) && n(s.title) === n(title));
};

/* ---------------- reference ---------------- */

/** Songsterr's best match for the song: same artist, same title (an exact title wins over "(…)" variants). */
export async function songsterrMatch(artist: string, title: string) {
  if (!siteOn('songsterr')) return null;
  for (const q of cleanSearchQueries(artist, title)) {
    const hits = await songsterrSearch(q).catch(() => []);
    const same = hits.filter((h) => sameArtist(h.artist, artist) && sameTitle(h.title, title));
    if (same.length) return same.find((h) => loose(h.title) === loose(title)) ?? same[0];
  }
  return null;
}

async function songsterrReference(id: number): Promise<ReferenceSource> {
  const { meta, part, partIndex } = (await songsterr(id)) as { meta: any; part: any; partIndex: number };
  const score = scoreFromSongsterr(meta, part, partIndex);
  const markers: TempoMarker[] = (part?.automations?.tempo ?? []).map((m: any) => ({ measure: Number(m.measure), bpm: Number(m.bpm), type: Number(m.type) || 4 }));
  const { seconds, mainBpm } = tempoMapLength(
    score.measures.map((m) => m.beats),
    markers,
  );
  // Songsterr's official video-points carry the official YouTube videoId and per-bar timestamps.
  const vp = await songsterrVideoPoints(id, meta.revisionId).catch(() => null);
  const notes: string[] = [];
  if (markers.length > 1) notes.push(`tempo changes: ${markers.map((m) => `bar ${m.measure + 1} ${m.bpm}`).join(', ')}`);
  if (vp) notes.push(`official video-points: youtu.be/${vp.videoId} (${vp.points.length} bars, ${vp.durationSec}s)`);
  return {
    source: 'songsterr',
    what: `songsterr ${id} "${meta.title}" tempo map (part ${partIndex}, revision ${meta.revisionId}, ${markers.length} tempo markers)`,
    url: `https://www.songsterr.com/a/wsa/song-tab-s${id}`,
    durationSec: Number.isFinite(seconds) ? Math.round(seconds * 10) / 10 : null,
    bpm: mainBpm,
    ...(notes.length ? { note: notes.join('; ') } : {}),
  };
}

async function youtubeSource(artist: string, title: string): Promise<ReferenceSource> {
  const q = `${artist} ${title}`;
  try {
    // Search metadata only (no download: YouTube blocks yt-dlp's downloads here, and we don't try).
    const out = await run('yt-dlp', ['--no-update', '--flat-playlist', '-j', `ytsearch10:${q}`], undefined, 120_000);
    const hits = out
      .trim()
      .split('\n')
      .filter(Boolean)
      .map((l) => JSON.parse(l))
      .map((h: any) => ({ title: String(h.title ?? ''), durationSec: typeof h.duration === 'number' ? h.duration : null, url: String(h.url ?? h.webpage_url ?? '') }));
    const r = youtubeReference(hits, artist, title);
    return {
      source: 'youtube',
      what: `YouTube search "${q}": ${r.used.length} ${r.official ? '"official" ' : ''}upload(s) of the song agree (of ${hits.length} results)`,
      durationSec: r.value,
      values: r.used.map((h) => h.durationSec!),
      items: r.items,
    };
  } catch (e) {
    return { source: 'youtube', what: `YouTube search "${q}" failed`, durationSec: null, note: (e as Error).message.slice(0, 200) };
  }
}

async function musicbrainzSource(artist: string, title: string): Promise<ReferenceSource> {
  const query = `recording:"${title.replace(/"/g, '')}" AND artist:"${artist.replace(/"/g, '')}"`;
  const url = `https://musicbrainz.org/ws/2/recording?query=${encodeURIComponent(query)}&fmt=json&limit=100`;
  try {
    // The app's own name, nothing about the person running it.
    let res = await fetch(url, { headers: { 'User-Agent': UA, Accept: 'application/json' } });
    // MusicBrainz allows about one request a second and answers 503 when busy: try again, slowly
    // (2, 4, 8, 16, 32 s). A reference missing MusicBrainz changes which lengths are known, and so
    // the recording chosen (Hallelujah: a 503 left only YouTube's and the tab's lengths).
    for (let i = 0; i < 5 && res.status === 503; i++) {
      await new Promise((r) => setTimeout(r, 2000 * 2 ** i));
      res = await fetch(url, { headers: { 'User-Agent': UA, Accept: 'application/json' } });
    }
    if (!res.ok) throw new Error(`MusicBrainz returned ${res.status}`);
    const data: any = await res.json();
    const recs: MbRecording[] = (data.recordings ?? []).map((r: any) => ({
      title: String(r.title ?? ''),
      artist: String(r['artist-credit']?.[0]?.name ?? ''),
      lengthSec: typeof r.length === 'number' ? r.length / 1000 : null,
      disambiguation: String(r.disambiguation ?? ''),
      officialRelease: (r.releases ?? []).some((x: any) => x.status === 'Official'),
      release: String((r.releases ?? []).find((x: any) => x.status === 'Official')?.title ?? ''),
    }));
    const r = musicbrainzReference(recs, artist, title);
    return {
      source: 'musicbrainz',
      what: `MusicBrainz: ${r.considered} recording(s) of this title by this artist on official releases${/\b(live|unplugged)\b/i.test(title) ? '' : ', live ones left out'} (of ${recs.length} found)`,
      url,
      durationSec: r.value === null ? null : Math.round(r.value * 10) / 10,
      values: r.values.map((v) => Math.round(v * 10) / 10),
      items: r.items.map((x) => ({ ...x, durationSec: Math.round(x.durationSec * 10) / 10 })),
    };
  } catch (e) {
    return { source: 'musicbrainz', what: 'MusicBrainz search failed', url, durationSec: null, note: (e as Error).message.slice(0, 200) };
  }
}

/* ---------------- recording ---------------- */

/**
 * Choose the recording (server/pipeline/recording.ts) or take the requester's, and put it in the
 * track's cache. `checkContent`: measures the chords / tab on a candidate file (for unlisted cuts).
 */
async function resolveRecording(
  id: string,
  artist: string,
  title: string,
  versions: KnownVersion[],
  link: string | undefined,
  checkContent: ChooseDeps['content'],
  log: (s: string) => void,
  linkName?: string,
  keyDeps: Pick<ChooseDeps, 'keyCheck' | 'sheetVouch' | 'doubt'> & { given?: (got: { title: string; seconds: number }) => string | null } = {},
): Promise<{ recording: RecipeRecording | null; none?: RecordingNone }> {
  const song = { artist, title };
  if (link) {
    log(`the requester's recording: ${link}`);
    let got: Awaited<ReturnType<typeof ingestRequesterAudio>>;
    try {
      got = await ingestRequesterAudio(id, link, linkName, artist);
    } catch (e) {
      // YouTube refusing this network: said plainly, and the request goes on without a recording
      // (as for any recording that can't be used). Nothing tries to get around the refusal.
      if (!(e instanceof YouTubeRefused)) throw e;
      log(`YouTube refused: ${e.detail}`);
      return {
        recording: null,
        none: { message: e.message, candidatesConsidered: [{ title: '', uploader: '', url: link, durationSec: null, score: 0, chosen: false, rank: null, decision: `not used: ${e.message} (${e.detail.slice(0, 120)})` }] },
      };
    }
    const p = judgeProbe(await probeFile(id)(got.file, got.sha256), got.sha256, versions);
    const { inTune: _a, sane, couldBeUnlistedCut: _c, secondary: _s, why, ...pr } = p;
    // (By ear alone it would be split first, for many minutes, and nothing heard in it then.)
    if (keyDeps.doubt && !sane) throw new Error('that recording is silent, or has a long silence in it · give another, or play it louder');
    const not = keyDeps.given?.({ title: got.title, seconds: pr.durationSec });
    if (not) return { recording: null, none: { message: not, candidatesConsidered: [{ title: got.title, uploader: got.uploader, url: got.url, durationSec: got.durationSec, score: 0, chosen: false, rank: null, probe: pr, decision: `not used: ${not}` }] } };
    await installTrack(id, got.file, { duration: got.durationSec ?? pr.durationSec, ...song, source: { title: got.title, uploader: got.uploader, url: got.url } });
    const kc = keyDeps.keyCheck ? await keyDeps.keyCheck({ url: got.url, title: got.title, uploader: got.uploader } as never, got.file, got.sha256).catch(() => null) : null;
    return {
      recording: {
        url: got.url,
        title: got.title,
        uploader: got.uploader,
        durationSec: got.durationSec ?? pr.durationSec,
        sha256: got.sha256,
        chosenBecause: `the requester supplied it; probe: ${why}${p.passes ? '' : ' (used as asked, judged by the build and labelled unverified if it fails)'}`,
        candidatesConsidered: [{ title: got.title, uploader: got.uploader, url: got.url, durationSec: got.durationSec, score: 0, chosen: true, rank: null, probe: pr, decision: 'chosen: the requester supplied it' }],
        origin: 'requester',
        provenance: 'requester',
        ...(kc ? { keyCheck: { ...kc, vouchedBy: 'the requester supplied this recording' } } : {}),
        ...(got.requesterFile ? { requesterFile: got.requesterFile } : {}),
        ...(got.youtube ? { youtube: got.youtube } : {}),
      },
    };
  }
  // YouTube is searched first unless FRETBOARD_YOUTUBE=off (SoundCloud alone, as before PIPELINE 6).
  const youtube = process.env.FRETBOARD_YOUTUBE !== 'off';
  log(`finding a recording: ${youtube ? 'YouTube and SoundCloud' : 'SoundCloud'} search, ranked by the known versions, at most 4 probed…`);
  let ranked: Awaited<ReturnType<typeof rankedSearch>>['ranked'] = [];
  let sources: SearchSources;
  try {
    ({ ranked, sources } = await rankedSearch(artist, title, versions, { youtube }));
  } catch (e) {
    log(`search failed: ${(e as Error).message}`);
    return { recording: null, none: { message: `The search for a recording failed (${(e as Error).message.slice(0, 160)}); nothing was chosen. Run resolve again, or supply a recording with --audio.`, candidatesConsidered: [] } };
  }
  if (sources.youtube === 'refused') log(YOUTUBE_REFUSED_MESSAGE);
  const c = await chooseRecording(ranked, versions, { fetch: (h) => fetchCandidate(id, h), probe: probeFile(id), content: checkContent, ...keyDeps, log }, undefined, song);
  // A refusal met while downloading counts too (the search may have gone through).
  if (c.candidates.some((x) => /^not tried: YouTube is refusing/.test(x.decision ?? ''))) sources = { ...sources, youtube: 'refused' };
  if (!c.chosen) return { recording: null, none: { message: `${c.message!}${sources.youtube === 'refused' ? ` (${YOUTUBE_REFUSED_MESSAGE}.)` : ''}`, candidatesConsidered: c.candidates, sources } };
  const h = c.chosen.hit;
  await installTrack(id, c.chosen.file, { duration: h.durationSec ?? c.chosen.probe.durationSec, ...song, source: { title: h.title, uploader: h.uploader, url: h.url } });
  const rec = recipeRecording(c, h, 'search');
  if (h.source === 'youtube') {
    // The video, its channel (as its own page names it) and the format taken, as downloadYouTube recorded them.
    const y = JSON.parse(readFileSync(c.chosen.file.replace(/\.m4a$/, '.json'), 'utf8')).youtube as YouTubeSource;
    // The verified mark as the video's page gave it, else as the search did (a candidate downloaded
    // before the mark was recorded has none in its .json).
    const verified = y.channelIsVerified ?? h.channelIsVerified ?? false;
    const cp = youtubeChannelProvenance(y.channel, artist, verified);
    const { url: _u, title: _t, durationSec: _d, ...pin } = y;
    Object.assign(rec, { uploader: y.channel || rec.uploader, provenance: cp.provenance, uploaderSlug: y.channelId, youtube: { ...pin, channelIsVerified: verified, channelProvenance: cp.provenance, channelKind: cp.kind } });
  }
  return { recording: { ...rec, sources } };
}

/* ---------------- chords ---------------- */

/** The song's chord sheet; null when there is none, or Ultimate Guitar, where every sheet is, isn't read (server/sources.ts). */
export async function resolveChords(artist: string, title: string, link: string | undefined): Promise<RecipeChords | null> {
  if (!siteOn('ug')) return null;
  let url: string | undefined;
  let because: string;
  const lib = learning(artist, title);
  const libChords = lib?.views.find((v) => v.label === 'chords');
  if (link) {
    url = normalizeUgUrl(link);
    because = 'the requester linked this sheet';
    // A linked sheet must be this song: its own artist and title, as the search rows are matched.
    const linked = await getTab(url);
    if (!matchSong([{ artist: linked.artist, song: linked.song }], artist, title))
      throw new Error(`The chord sheet linked is "${linked.artist} – ${linked.song}", not "${artist} – ${title}": that link wasn't used. Link a sheet of this song.`);
  } else if (libChords) {
    const r = parseRoute(libChords.href);
    url = r.name === 'ug' ? r.url : undefined;
    because = 'the learning list (src/data/library.ts) links this sheet';
  } else {
    // Try literal "artist title" first, then cleaned fallback queries (stripping soundtrack prefixes,
    // parentheticals, featured artists, or slashes) if UG answers empty / 404.
    let picked: ReturnType<typeof appChordsPick> = null;
    let usedQuery = `${artist} ${title}`;
    for (const q of cleanSearchQueries(artist, title)) {
      const { results } = await search(q).catch((e) => {
        if ((e as { status?: number }).status === 404) return { results: [] };
        throw e;
      });
      picked = appChordsPick(results, artist, title);
      if (picked) {
        usedQuery = q;
        break;
      }
    }
    if (!picked) return null;
    url = picked.hit.url;
    because = `the version the app opens: UG search "${usedQuery}", group "${picked.group}", best of ${picked.versionsInGroup} chords version(s) by rating × votes (score ${picked.score})`;
  }
  if (!url) return null;
  const raw = await getTab(url);
  const shift = declaredShift({ capo: raw.capo, tuning: raw.tuning }, raw.content);
  const version = raw.versions.find((v) => v.url === url)?.version ?? null;
  return {
    url,
    version,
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

/* ---------------- tab ---------------- */

/** The song's tab; null when there is none, or its site isn't read. A flat.io link works whatever Songsterr says. */
export async function resolveTab(artist: string, title: string, link: string | undefined): Promise<RecipeTab | null> {
  let src: { kind: 'songsterr'; id: number; part?: number } | { kind: 'flat'; id: string; key?: string } | null = null;
  let because = '';
  const lib = learning(artist, title)?.views.find((v) => v.label === 'tab');
  if (link) {
    const flat = parseFlatUrl(link);
    const ss = /songsterr\.com\/.*-s(\d+)(?:t(\d+))?/.exec(link);
    if (flat) src = { kind: 'flat', id: flat.id, key: flat.key };
    else if (ss) src = { kind: 'songsterr', id: Number(ss[1]), part: ss[2] ? Number(ss[2]) : undefined };
    else throw new Error(`Not a Songsterr or flat.io link: ${link}`);
    because = 'the requester linked this tab';
  } else if (lib) {
    const r = parseRoute(lib.href);
    if (r.name === 'songsterr') src = { kind: 'songsterr', id: r.id, part: r.part };
    if (r.name === 'flat') src = { kind: 'flat', id: r.id, key: r.key };
    because = 'the learning list (src/data/library.ts) links this tab';
  } else {
    const m = await songsterrMatch(artist, title);
    if (!m) return null;
    src = { kind: 'songsterr', id: m.id };
    because = `Songsterr search "${artist} ${title}": "${m.artist} – ${m.title}" (same artist and title), its default guitar part`;
  }
  if (!src || !siteOn(src.kind)) return null;
  return tabFrom(src, because);
}

/**
 * The learning list's other tab links for the song (src/data/library.ts `alsoTabs`), each pinned
 * as the tab is; the song's own tab isn't repeated.
 */
async function resolveAlsoTabs(artist: string, title: string, own: RecipeTab | null, had: RecipeTab[] = []): Promise<RecipeTab[]> {
  const out: RecipeTab[] = [];
  for (const v of learning(artist, title)?.alsoTabs ?? []) {
    const r = parseRoute(v.href);
    const src = r.name === 'songsterr' ? ({ kind: 'songsterr', id: r.id, part: r.part } as const) : r.name === 'flat' ? ({ kind: 'flat', id: r.id, key: r.key } as const) : null;
    if (!src) throw new Error(`Not a Songsterr or flat.io tab: ${v.href}`);
    // Its site isn't read now: as it was pinned before, or not at all.
    const t = siteOn(src.kind) ? await tabFrom(src, 'the learning list (src/data/library.ts) links this tab too') : had.find((h) => h.source === src.kind && h.id === String(src.id));
    if (!t) continue;
    if ((!own || tabKey(t) !== tabKey(own)) && !out.some((o) => tabKey(o) === tabKey(t))) out.push(t);
  }
  return out;
}

async function tabFrom(src: { kind: 'songsterr'; id: number; part?: number } | { kind: 'flat'; id: string; key?: string }, because: string): Promise<RecipeTab> {
  // The aligner reads the 4-stem split, which the build makes (and the app makes before aligning a tab).
  const alignerStems = 'htdemucs' as const;
  const stemsWhy = 'aligned on the 4-stem split (htdemucs): vocals for a sung part, "other" for an instrument';
  if (src.kind === 'songsterr') {
    const { meta, part, partIndex } = (await songsterr(src.id, src.part)) as { meta: any; part: any; partIndex: number };
    const score = scoreFromSongsterr(meta, part, partIndex);
    const track = songsterrTracks(meta)[partIndex];
    return {
      source: 'songsterr',
      id: String(src.id),
      revision: String(meta.revisionId),
      partIndex,
      partName: track?.name ?? `part ${partIndex}`,
      parts: songsterrTracks(meta).map((p) => ({ index: p.index, name: p.name, instrument: p.instrument, vocal: p.vocal })),
      melody: score.melody ?? 'instrument',
      tempoScale: 1,
      alignerStems,
      url: `https://www.songsterr.com/a/wsa/song-tab-s${src.id}t${partIndex}`,
      chosenBecause: `${because}${src.part === undefined ? ` (part ${partIndex}: Songsterr's popular guitar part)` : ''}; ${stemsWhy}`,
    };
  }
  const { meta, score: json } = (await flatScore(src.id, src.key)) as { meta: any; score: any };
  const score = scoreFromFlat(src.id, meta, json);
  return {
    source: 'flat',
    id: src.id,
    revision: String(meta.modificationDate ?? ''),
    partIndex: 0,
    partName: String(meta.instrumentsNames?.[0] ?? 'part 1'),
    melody: score.melody ?? 'voice',
    tempoScale: 1,
    alignerStems,
    url: String(meta.htmlUrl ?? `https://flat.io/score/${src.id}`),
    chosenBecause: `${because}; ${stemsWhy}`,
  };
}

/* ---------------- the recipe ---------------- */

/** The requester's reference links: each one's length from its metadata (yt-dlp, never a download). */
async function requesterReference(links: string[], log: (s: string) => void): Promise<ReferenceSource> {
  const items: { durationSec: number; kind: string; label: string }[] = [];
  for (const l of links) {
    try {
      const j = JSON.parse(await run('yt-dlp', ['--no-update', '-j', '--skip-download', '--no-playlist', l], undefined, 120_000));
      if (typeof j.duration === 'number') items.push({ durationSec: j.duration, kind: 'requester link', label: l });
    } catch (e) {
      log(`reference link ${l}: no metadata (${(e as Error).message.slice(0, 120)})`);
    }
  }
  return { source: 'youtube', what: `requester link(s): ${items.length} of ${links.length} with a length`, durationSec: items[0]?.durationSec ?? null, values: items.map((i) => i.durationSec), items };
}

/** LRCLIB's versions of the song, for their lengths: its words are neither read nor kept here. */
async function lrclibSource(artist: string, title: string): Promise<ReferenceSource> {
  const url = `https://lrclib.net/api/search?${new URLSearchParams({ track_name: title, artist_name: artist })}`;
  try {
    const res = await fetch(url, { headers: { 'User-Agent': UA, Accept: 'application/json' }, signal: AbortSignal.timeout(20_000) });
    if (!res.ok) throw new Error(`LRCLIB returned ${res.status}`);
    const rows = (await res.json()) as unknown;
    const r = lrclibReference(Array.isArray(rows) ? rows : [], artist, title);
    return { source: 'lrclib', what: `LRCLIB: ${r.items.length} version(s) of this title by this artist`, url, durationSec: r.value, values: r.items.map((i) => i.durationSec), items: r.items };
  } catch (e) {
    return { source: 'lrclib', what: 'LRCLIB search failed', url, durationSec: null, note: (e as Error).message.slice(0, 200) };
  }
}

/** Every reference source for the song: Songsterr's tempo map, YouTube metadata, MusicBrainz; for one made by ear alone LRCLIB too. */
export async function referenceSources(artist: string, title: string, ear = false): Promise<ReferenceSource[]> {
  const ss = await songsterrMatch(artist, title);
  const sources = await Promise.all([
    ss ? songsterrReference(ss.id).catch((e) => ({ source: 'songsterr', what: `songsterr ${ss.id} failed`, durationSec: null, note: String(e.message) }) as ReferenceSource) : null,
    youtubeSource(artist, title),
    musicbrainzSource(artist, title),
    ear ? lrclibSource(artist, title) : null,
  ]);
  return sources.filter((s): s is ReferenceSource => !!s);
}

export type RefreshPart = 'reference' | 'recording' | 'chords' | 'tab';

/**
 * Resolve a song. With an existing recipe, everything it pins is kept unless `refresh` names it (or
 * the requester gives a new link for it): a pinned recording is never searched for again by
 * accident. `refresh: ['recording']` chooses again on purpose.
 */
export async function resolveSong(artist: string, title: string, opts: ResolveOptions = {}): Promise<Recipe> {
  const log0 = opts.log ?? (() => {});
  const log = (s: string) => (log0(s), opts.onStage?.('reference', s));
  const recLog = (s: string) => (log0(s), opts.onStage?.('recording', s));
  const id = trackIdFor(artist, title);
  const old = opts.existing ?? null;
  const fresh = (p: RefreshPart) => !old || (opts.refresh ?? []).includes(p);
  log(`id ${id}${old ? ` (existing recipe; refreshing ${(opts.refresh ?? []).join(', ') || 'nothing it pins'})` : ''}`);
  let sources: ReferenceSource[];
  if (fresh('reference')) {
    log('reference: Songsterr, YouTube metadata, MusicBrainz…');
    sources = await referenceSources(artist, title, !!opts.ear);
  } else sources = old!.reference.sources;
  if (opts.referenceLinks?.length) sources = [...sources.filter((s) => !s.what.startsWith('requester link')), await requesterReference(opts.referenceLinks, log)];
  const ref = referenceOf(sources);
  const versions = knownVersions(sources);
  const { ear } = opts;
  if (!ear) log('chords…');
  // What an unread site's sheet or tab was pinned as stays: it can't be looked for again.
  const chords = ear ? null : opts.chords || fresh('chords') ? ((await resolveChords(artist, title, opts.chords)) ?? (siteOn('ug') ? null : old?.chords ?? null)) : old!.chords;
  if (!ear) log('tab…');
  const tab = ear ? null : opts.tab || fresh('tab') ? ((await resolveTab(artist, title, opts.tab)) ?? (siteOn('songsterr') ? null : old?.tab ?? null)) : old!.tab;
  const alsoTabs = ear ? [] : fresh('tab') ? await resolveAlsoTabs(artist, title, tab, old?.alsoTabs) : (old?.alsoTabs ?? []);
  const tools = await toolVersions(id);
  const base: Recipe = {
    pipeline: PIPELINE,
    requested: { artist, title },
    canonical: { artist, title, id },
    reference: { durationSec: ref.duration.value === null ? null : Math.round(ref.duration.value * 10) / 10, bpm: ref.bpm.value, sources },
    recording: null,
    chords,
    tab,
    ...(alsoTabs.length ? { alsoTabs } : {}),
    tools,
    requesterLinks: { ...(old?.requesterLinks ?? {}), ...(opts.chords ? { chords: opts.chords } : {}), ...(opts.tab ? { tab: opts.tab } : {}), ...(opts.audio ? { audio: opts.audio.startsWith('/') || !/^https?:/i.test(opts.audio) ? `file:${opts.audio.split('/').pop()}` : opts.audio } : {}) },
    resolvedAt: new Date().toISOString(),
  };
  log('recording…');
  if (!opts.audio && !fresh('recording')) {
    base.recording = old!.recording;
    if (old!.recordingNone) base.recordingNone = old!.recordingNone;
    return base;
  }
  // An unlisted cut is taken only when the chords or the tab pass every hard gate on it.
  const checkContent: ChooseDeps['content'] = async (h, file, sha) => {
    const prov: Recipe = {
      ...base,
      recording: { url: h.url, title: h.title, uploader: h.uploader, durationSec: h.durationSec ?? 0, sha256: sha, chosenBecause: 'candidate', candidatesConsidered: [], origin: 'search' },
    };
    const r = await buildSong(prov, (l) => log0(`    ${l}`), { audio: file, only: ['reference', 'recording', 'chords', 'tab'], onStage: opts.onStage });
    return (r.stages.recording.measurements.clearedBy as string[] | undefined) ?? [];
  };
  // The key check: the chord scan on a candidate file against the sheet's declared shift (capo +
  // tuning, never a scan shift an earlier recording produced).
  const keyCheck: ChooseDeps['keyCheck'] = async (h, file, sha) => {
    if (!base.chords) return null;
    const sheetShift = base.chords.capo + base.chords.tuningOffsetSemitones;
    const prov: Recipe = {
      ...base,
      chords: { ...base.chords, soundingShift: sheetShift, shiftSource: 'sheet' },
      recording: { url: h.url, title: h.title, uploader: h.uploader, durationSec: h.durationSec ?? 0, sha256: sha, chosenBecause: 'candidate', candidatesConsidered: [], origin: 'search' },
    };
    const r = await buildSong(prov, (l) => log0(`    ${l}`), { audio: file, only: ['reference', 'recording', 'chords'], onStage: opts.onStage });
    const scan = r.stages.chords.measurements.scan as { bestShift: number; margin: number } | undefined;
    // Which sheet it was measured against: a later chord repair may choose another version.
    return scan ? { sheetShift, scanShift: scan.bestShift > 6 ? scan.bestShift - 12 : scan.bestShift, margin: scan.margin, sheetUrl: base.chords.url } : null;
  };
  // Another version of the sheet that SOUNDS in the key the recording is in vouches for it: each
  // sheet's chords moved by its own declared shift and compared as pitch-class profiles (shift
  // numbers alone mean nothing across sheets written in different shapes).
  const sheetVouch: ChooseDeps['sheetVouch'] = async (shift) => {
    if (!base.chords) return null;
    const raw = await getTab(base.chords.url);
    const ours = soundingProfile(chordSyncRequest(songFromUG(raw)).chords, shift);
    for (const v of raw.versions.filter((x) => x.url !== base.chords!.url && /chord/i.test(x.type)).slice(0, 6)) {
      const o = await getTab(v.url).catch(() => null);
      if (!o) continue;
      const d = declaredShift({ capo: o.capo, tuning: o.tuning }, o.content);
      const k = keyAgreement(ours, soundingProfile(chordSyncRequest(songFromUG(o)).chords, d.soundingShift));
      if (k.offset === 0 && k.margin >= THRESHOLDS.chords.scanOverrideMargin) return `${v.url} (capo ${d.capo}) sounds in this key (margin ${k.margin})`;
    }
    return null;
  };
  const r = await resolveRecording(id, artist, title, versions, opts.audio, ear ? undefined : checkContent, recLog, opts.audioName, ear ? { doubt: (h, m, seconds, all) => anotherSong(h, m, title) ?? notSurely(h, m, versions, `${artist} ${title}`, { seconds, all }), given: (got) => notAsGiven(got, versions, { artist, title }) } : { keyCheck, sheetVouch });
  base.recording = r.recording;
  // A new recording: every repair decided on the old one (a scan shift, a beat grid, a tempo
  // scale, other sheet versions tried) is undone, and the repairs run again on this one.
  if (base.chords && (!old || old.recording?.sha256 !== r.recording?.sha256)) {
    const { beatBpm: _b, versionsTried: _v, ...c } = base.chords;
    base.chords = { ...c, soundingShift: c.capo + c.tuningOffsetSemitones, shiftSource: c.shiftSource === 'requester' ? 'requester' : 'sheet', shiftEvidence: c.shiftEvidence.filter((e) => !e.startsWith('scan:')), repairs: [] };
  }
  if (base.tab && (!old || old.recording?.sha256 !== r.recording?.sha256)) base.tab = { ...base.tab, tempoScale: 1, repairs: [] };
  if (base.alsoTabs && (!old || old.recording?.sha256 !== r.recording?.sha256)) base.alsoTabs = base.alsoTabs.map((t) => ({ ...t, tempoScale: 1, repairs: [] }));
  if (r.none) base.recordingNone = r.none;
  return base;
}
