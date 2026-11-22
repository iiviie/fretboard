/**
 * Phase 1: resolve. May search, compare and choose; writes a recipe that pins every input and
 * decision. Milestone 1 uses today's selection rules only (what the app would open / play), and
 * records why.
 */
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { LEARNING } from '../../src/data/library';
import { normalizeUgUrl } from '../../src/lib/api';
import { parseFlatUrl, scoreFromFlat } from '../../src/lib/flat';
import { parseRoute } from '../../src/lib/routes';
import { scoreFromSongsterr, songsterrTracks } from '../../src/lib/songsterr';
import { ensureTrack, trackIdFor, trackInfo } from '../audio';
import { flatScore, getTab, search, songsterr, songsterrSearch } from '../ug';
import { PIPELINE, type Recipe, type RecipeChords, type RecipeRecording, type RecipeTab, type ReferenceSource } from './recipe';
import { loose, musicbrainzReference, referenceOf, sameArtist, sameTitle, tempoMapLength, youtubeReference, type MbRecording, type TempoMarker } from './reference';
import { run, sha256, sha256File, AUDIO, STEMS4 } from './run';
import { appChordsPick, findSourcePick, scoreCandidates, type ScHit } from './select';
import { declaredShift } from './sheetShift';
import { toolVersions } from './tools';

export interface ResolveOptions {
  chords?: string;
  tab?: string;
  audio?: string;
  log?: (s: string) => void;
}

const learning = (artist: string, title: string) => {
  const n = (s: string) => s.toLowerCase().replace(/[^a-z0-9]/g, '');
  return LEARNING.find((s) => n(s.artist) === n(artist) && n(s.title) === n(title));
};

/* ---------------- reference ---------------- */

/** Songsterr's best match for the song: same artist, same title (an exact title wins over "(…)" variants). */
export async function songsterrMatch(artist: string, title: string) {
  const hits = await songsterrSearch(`${artist} ${title}`).catch(() => []);
  const same = hits.filter((h) => sameArtist(h.artist, artist) && sameTitle(h.title, title));
  return same.find((h) => loose(h.title) === loose(title)) ?? same[0] ?? null;
}

async function songsterrReference(id: number): Promise<ReferenceSource> {
  const { meta, part, partIndex } = (await songsterr(id)) as { meta: any; part: any; partIndex: number };
  const score = scoreFromSongsterr(meta, part, partIndex);
  const markers: TempoMarker[] = (part?.automations?.tempo ?? []).map((m: any) => ({ measure: Number(m.measure), bpm: Number(m.bpm), type: Number(m.type) || 4 }));
  const { seconds, mainBpm } = tempoMapLength(
    score.measures.map((m) => m.beats),
    markers,
  );
  return {
    source: 'songsterr',
    what: `songsterr ${id} "${meta.title}" tempo map (part ${partIndex}, revision ${meta.revisionId}, ${markers.length} tempo markers)`,
    url: `https://www.songsterr.com/a/wsa/song-tab-s${id}`,
    durationSec: Number.isFinite(seconds) ? Math.round(seconds * 10) / 10 : null,
    bpm: mainBpm,
    note: markers.length > 1 ? `tempo changes: ${markers.map((m) => `bar ${m.measure + 1} ${m.bpm}`).join(', ')}` : undefined,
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
    // A generic client name, nothing about the person running it.
    let res = await fetch(url, { headers: { 'User-Agent': 'fretboard-dev/0.1', Accept: 'application/json' } });
    // MusicBrainz allows about one request a second and answers 503 when busy: try again, slowly.
    for (let i = 0; i < 3 && res.status === 503; i++) {
      await new Promise((r) => setTimeout(r, 2000 * (i + 1)));
      res = await fetch(url, { headers: { 'User-Agent': 'fretboard-dev/0.1', Accept: 'application/json' } });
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

async function resolveRecording(id: string, artist: string, title: string, link: string | undefined, log: (s: string) => void): Promise<RecipeRecording | null> {
  let info = trackInfo(id);
  let because = '';
  if (link) {
    if (info && info.source.url !== link)
      throw new Error(`A different recording of this song is already cached (${info.source.url}). In milestone 1 resolve doesn't replace it: delete .cache/audio/${id}.* first.`);
    if (!info) throw new Error('Downloading a requested recording link is not built yet (milestone 2); the cached or found recording is used.');
    because = 'the requester linked this recording';
  } else if (info) {
    because = 'already cached: the recording the app plays for this song today';
  } else {
    log('finding a recording (findSource)…');
    try {
      info = await ensureTrack(artist, title);
      because = "findSource's pick: the best-scoring SoundCloud search hit (title words + artist), none rejected";
    } catch (e) {
      log(`no recording: ${(e as Error).message}`);
      return null;
    }
  }
  // What findSource sees today, for the record (it is not used to choose).
  let candidates: ReturnType<typeof scoreCandidates> = [];
  try {
    const out = await run('yt-dlp', ['--no-update', '--flat-playlist', '-j', `scsearch15:${artist} ${title}`], undefined, 120_000);
    const hits: ScHit[] = out
      .trim()
      .split('\n')
      .filter(Boolean)
      .map((l) => JSON.parse(l));
    candidates = scoreCandidates(hits, artist, title);
  } catch (e) {
    log(`SoundCloud search for the record failed: ${(e as Error).message}`);
  }
  const pick = findSourcePick(candidates);
  const src = info!.source;
  const isChosen = (c: { url: string; apiUrl: string; title: string; uploader: string }) => c.url === src.url || c.apiUrl === src.url || (c.title === src.title && c.uploader === src.uploader);
  const chosenIn = candidates.some(isChosen);
  if (pick && !isChosen(pick)) because += `; findSource would pick "${pick.title}" (${pick.uploader}) today`;
  if (!chosenIn) because += '; not among today\'s search results';
  return {
    url: src.url,
    title: src.title,
    uploader: src.uploader,
    durationSec: info!.duration,
    sha256: await sha256File(join(AUDIO, `${id}.m4a`)),
    chosenBecause: because,
    candidatesConsidered: candidates.map(({ apiUrl: _a, ...c }) => ({ ...c, chosen: isChosen({ ...c, apiUrl: _a }) })),
  };
}

/* ---------------- chords ---------------- */

async function resolveChords(artist: string, title: string, link: string | undefined): Promise<RecipeChords | null> {
  let url: string | undefined;
  let because: string;
  const lib = learning(artist, title);
  const libChords = lib?.views.find((v) => v.label === 'chords');
  if (link) {
    url = normalizeUgUrl(link);
    because = 'the requester linked this sheet';
  } else if (libChords) {
    const r = parseRoute(libChords.href);
    url = r.name === 'ug' ? r.url : undefined;
    because = 'the learning list (src/data/library.ts) links this sheet';
  } else {
    const { results } = await search(`${artist} ${title}`);
    const p = appChordsPick(results, artist, title);
    if (!p) return null;
    url = p.hit.url;
    because = `the version the app opens: UG search "${artist} ${title}", group "${p.group}", best of ${p.versionsInGroup} chords version(s) by rating × votes (score ${p.score})`;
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
  };
}

/* ---------------- tab ---------------- */

const stems4Exist = (id: string) => ['vocals', 'drums', 'bass', 'other'].every((s) => existsSync(join(STEMS4, id, `${s}.mp3`)));

async function resolveTab(id: string, artist: string, title: string, link: string | undefined): Promise<RecipeTab | null> {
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
  if (!src) return null;
  const alignerStems = stems4Exist(id) ? 'htdemucs' : 'none';
  const stemsWhy = alignerStems === 'htdemucs' ? 'the 4-stem split exists for this song, so the app aligns with it' : 'no 4-stem split for this song, so the app aligns on the mix';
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

export async function resolveSong(artist: string, title: string, opts: ResolveOptions = {}): Promise<Recipe> {
  const log = opts.log ?? (() => {});
  const id = trackIdFor(artist, title);
  log(`id ${id}`);
  const ss = await songsterrMatch(artist, title);
  log('reference: Songsterr, YouTube metadata, MusicBrainz…');
  const sources = await Promise.all([
    ss ? songsterrReference(ss.id).catch((e) => ({ source: 'songsterr', what: `songsterr ${ss.id} failed`, durationSec: null, note: String(e.message) }) as ReferenceSource) : null,
    youtubeSource(artist, title),
    musicbrainzSource(artist, title),
  ]);
  const ref = referenceOf(sources.filter((s): s is ReferenceSource => !!s));
  log('recording…');
  const recording = await resolveRecording(id, artist, title, opts.audio, log);
  log('chords…');
  const chords = await resolveChords(artist, title, opts.chords);
  log('tab…');
  const tab = await resolveTab(id, artist, title, opts.tab);
  const tools = await toolVersions(id);
  return {
    pipeline: PIPELINE,
    requested: { artist, title },
    canonical: { artist, title, id },
    reference: { durationSec: ref.duration.value === null ? null : Math.round(ref.duration.value * 10) / 10, bpm: ref.bpm.value, sources: sources.filter((s): s is ReferenceSource => !!s) },
    recording,
    chords,
    tab,
    tools,
    requesterLinks: { ...(opts.chords ? { chords: opts.chords } : {}), ...(opts.tab ? { tab: opts.tab } : {}), ...(opts.audio ? { audio: opts.audio } : {}) },
    resolvedAt: new Date().toISOString(),
  };
}
