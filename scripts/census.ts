/**
 * What a new song would get today, counted over the list in census.songs.json (docs/sources.md, "The census"):
 *
 *   FRETBOARD_CACHE=<scratch>/cache npx vite-node -c scripts/song.config.ts scripts/census.ts <scratch> <step>
 *
 * Steps, in this order, each going on where it was stopped:
 *   names      the song a few typed words mean (the Worker's /api/guess), and its length by iTunes' search
 *   words      its timed words at LRCLIB, as the page and the placing ask for them
 *   search     its recording: the pipeline's search and choice, every candidate asked for and none downloaded
 *   flat       flat.io's own list of public scores (its sitemap), then whether the app can read a tab in the ones named like it
 *   fetch ID…  the pipeline's choice again with downloads, for these songs; never more than MOST files in all
 *   table      the counts
 *
 * One request at a time with a pause between. Ultimate Guitar and Songsterr are never asked. No words are kept, only how many lines.
 */
import '../server/pipeline/quiet';
import { copyFileSync, existsSync, mkdirSync, readdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { run, trackIdFor, YOUTUBE_FORMAT, YouTubeRefused } from '../server/audio';
import { notSurely, noRecordingWords } from '../server/pipeline/ear';
import { anotherSong, chooseRecording, fetchCandidate, probeFile, rankedSearch, type Choice, type ChooseDeps, type RecProbe, type SearchSources } from '../server/pipeline/recording';
import { knownVersions, primaryVersions, type KnownVersion } from '../server/pipeline/reference';
import { referenceSources } from '../server/pipeline/resolve';
import { fetchText, flatScore, lrclibLyrics, lrclibVersions, UA, useSites } from '../server/sources';
import type { RankedHit } from '../server/sourcePick';
import { scoreFromFlat } from '../src/lib/flat';
import { splits, type Guess, type Names } from '../src/lib/guess';
import { guessRoute } from '../worker/guess';

interface Song {
  kind: string;
  typed: string[];
  artists: string[];
  titles: string[];
  why?: string;
  /** How long it is as released, where iTunes' search doesn't find it. */
  seconds?: number;
  instrumental?: boolean;
}
interface Found {
  id: string;
  song: Song;
  names?: { typed: { q: string; place: number; offered: Guess[]; split: Names[] }[]; use: Names; seconds: number | null; released: string | null };
  words?: { page: { matched: string; seconds: number | null; lines: number } | null; versions: { id?: number; seconds: number | null; lines: number }[] };
  search?: Searched;
  flat?: { named: { id: string; slug: string }[]; asked: FlatSaid[] };
  fetched?: { file: string | null; sha256?: string; title?: string; uploader?: string; url?: string; seconds?: number; tuning?: number; said: string };
}
interface Picked {
  title: string;
  uploader: string;
  url: string;
  source: string;
  provenance: string;
  seconds: number | null;
  rank: number | null;
}
interface Searched {
  sources: SearchSources | null;
  versions: KnownVersion[];
  agreed: number[];
  all: Picked | null;
  soundcloud: Picked | null;
  said: string;
  decisions: string[];
  /** Of what says how long the song is, what didn't answer. */
  unanswered: string[];
}
interface FlatSaid {
  id: string;
  title: string;
  instruments: string[];
  license: string | null;
  /** One of the song's artists is named in it. */
  named: boolean;
  /** How long it is by its bars and tempo, over the song's own length. */
  long?: number | null;
  /** Read: notes that say string and fret, its bars, the share of them that have any, its strings. */
  frets?: number;
  bars?: number;
  played?: number;
  strings?: number;
  said?: string;
}

const words = (s: string) => s.normalize('NFKD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/['’`]/g, '').split(/[^\p{L}\p{M}\p{N}]+/u).filter(Boolean);
const plain = (s: string) => words(s.replace(/[([][^)\]]*[)\]]/g, ' ')).join(' ') || words(s).join(' ');
const within = (part: string, whole: string) => ` ${words(whole).join(' ')} `.includes(` ${words(part).join(' ')} `);
/** The song meant: one of its titles, and one of its artists somewhere in the credit. */
const isIt = (n: Names, s: Song) => s.titles.some((t) => plain(t) === plain(n.title)) && s.artists.some((a) => within(a, n.artist));

const MOST = 12;
const [out0, step, ...ids] = process.argv.slice(2);
if (!out0 || !step) throw new Error('census.ts <folder> names|words|search|flat|fetch|table');
const OUT = resolve(out0);
mkdirSync(OUT, { recursive: true });
const songs = JSON.parse(readFileSync('scripts/census.songs.json', 'utf8')) as Song[];
/** Each step keeps its own file, so that two can run beside each other; `table` puts them together in census.json. */
const PARTS = ['names', 'words', 'search', 'flat', 'fetched'] as const;
type Part = (typeof PARTS)[number];
const partFile = (k: Part) => join(OUT, `census.${k}.json`);
const all: Found[] = songs.map((song) => ({ id: trackIdFor(song.artists[0], song.titles[0]), song }));
for (const k of PARTS) {
  const had = existsSync(partFile(k)) ? (JSON.parse(readFileSync(partFile(k), 'utf8')) as Record<string, never>) : {};
  for (const f of all) if (had[f.id]) f[k] = had[f.id];
}
const write = (file: string, v: unknown) => (writeFileSync(`${file}.part`, JSON.stringify(v, null, 1)), renameSync(`${file}.part`, file));
const save = (k: Part) => write(partFile(k), Object.fromEntries(all.filter((f) => f[k]).map((f) => [f.id, f[k]])));
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
// What was offered is judged by the list as it is now.
for (const f of all) {
  if (!f.names) continue;
  for (const t of f.names.typed) t.place = t.offered.findIndex((g) => isIt(g, f.song)) + 1;
  f.names.seconds = f.song.seconds ?? f.names.seconds;
  const t = f.names.typed.find((x) => x.place);
  if (t) f.names.use = { artist: t.offered[t.place - 1].artist, title: t.offered[t.place - 1].title };
}

/* ---------------- gently, and never where it isn't wanted ---------------- */

useSites({});
const GAP: Record<string, number> = { 'lrclib.net': 1200, 'itunes.apple.com': 3500, 'musicbrainz.org': 1500, 'flat.io': 4000, 'api.flat.io': 4000 };
const real = globalThis.fetch;
const next = new Map<string, number>();
const asked: Record<string, number> = {};
globalThis.fetch = (async (to: RequestInfo | URL, init?: RequestInit) => {
  const host = new URL(to instanceof Request ? to.url : String(to)).hostname;
  if (!(host in GAP)) throw new Error(`the census doesn't ask ${host}`);
  const at = Math.max(Date.now(), next.get(host) ?? 0);
  next.set(host, at + GAP[host]);
  await sleep(at - Date.now());
  const res = await real(to, init);
  const k = `${host} ${res.status}`;
  asked[k] = (asked[k] ?? 0) + 1;
  return res;
}) as typeof fetch;
// (The Worker's cache: nothing is kept.)
(globalThis as unknown as { caches: unknown }).caches = { default: { match: async () => undefined, put: async () => {} } };

/* ---------------- names ---------------- */

async function names(f: Found) {
  const typed = [];
  let use: Names | null = null;
  for (const q of f.song.typed) {
    const res = await guessRoute({ ANY_SONG: 'on' } as never, new URL(`https://x/api/guess?${new URLSearchParams({ q })}`), { waitUntil: () => {} } as never);
    if (!res.ok) throw new Error(`guess: ${res.status} ${await res.text()}`);
    const offered = ((await res.json()) as { songs: Guess[] }).songs;
    const place = offered.findIndex((g) => isIt(g, f.song)) + 1;
    if (place && !use) use = { artist: offered[place - 1].artist, title: offered[place - 1].title };
    typed.push({ q, place, offered, split: offered.length ? [] : splits(q) });
  }
  const rows = await fetch(`https://itunes.apple.com/search?${new URLSearchParams({ term: `${f.song.artists[0]} ${f.song.titles[0]}`, entity: 'song', limit: '10', country: /hindi|recent/.test(f.song.kind) ? 'IN' : 'US' })}`, { headers: { 'User-Agent': UA } })
    .then((r) => r.json() as Promise<{ results: { artistName: string; trackName: string; trackTimeMillis?: number; releaseDate?: string }[] }>)
    .then((r) => r.results, () => []);
  const same = rows.filter((r) => isIt({ artist: r.artistName, title: r.trackName }, f.song));
  // (A film's song is often there as half a minute of it, or in the film's short cut.)
  const row = same.find((r) => (r.trackTimeMillis ?? 0) >= 140_000) ?? same[0];
  f.names = { typed, use: use ?? { artist: f.song.artists[0], title: f.song.titles[0] }, seconds: f.song.seconds ? f.song.seconds : row?.trackTimeMillis ? Math.round(row.trackTimeMillis / 1000) : null, released: row?.releaseDate?.slice(0, 10) ?? null };
  return typed.map((t) => `"${t.q}" ${t.place || 'no'}${t.place === 1 ? '' : ` (${t.offered.map((g) => `${g.artist} – ${g.title}`).join('; ') || 'nothing'})`}`).join(' · ') + ` · ${f.names.seconds ?? '?'} s`;
}

/* ---------------- words ---------------- */

async function timed(f: Found) {
  const { use, seconds } = f.names!;
  const page = await lrclibLyrics(use.artist, use.title, seconds);
  const versions = await lrclibVersions(use.artist, use.title, seconds);
  f.words = { page: page && { matched: page.matched, seconds: page.durationSec, lines: page.lines.length }, versions: versions.map((v) => ({ id: v.id, seconds: v.durationSec, lines: v.lines.length })) };
  return `${page ? `${page.matched}, ${page.lines.length} lines, ${page.durationSec} s` : 'none'} · ${versions.length} versions`;
}

/* ---------------- a recording ---------------- */

/** YouTube's no, this many songs in a row, is taken as its answer for the rest. */
const NOES = 3;
let noes = 0;

/** Asked for as the download would ask, and not fetched: how long what it would give is. */
async function wouldFetch(h: RankedHit, kept: Map<string, { seconds: number } | Error>): Promise<number> {
  const k = kept.get(h.url);
  if (k instanceof Error) throw k;
  if (k) return k.seconds;
  try {
    if (h.source === 'youtube' && noes >= NOES) throw new YouTubeRefused('not asked again: it had refused the songs before this one');
    await sleep(2500);
    let seconds: number;
    if (h.source === 'youtube') {
      const text = await run('yt-dlp', ['--no-update', '--no-playlist', '-j', '--skip-download', '-f', YOUTUBE_FORMAT, h.url], undefined, 120_000).catch((e: Error) => {
        if (/sign in to confirm|not a bot|confirm you.{0,3}re not|before you continue|consent|try again later/i.test(e.message)) throw (noes++, new YouTubeRefused(e.message.slice(0, 200)));
        throw e;
      });
      noes = 0;
      seconds = Number(JSON.parse(text).duration);
    } else {
      const text = await run('yt-dlp', ['--no-update', '-q', '--no-playlist', '--simulate', '-x', '--audio-format', 'm4a', '--print', '%(duration)s|%(format_id)s', h.apiUrl || h.url], undefined, 120_000);
      const [d, format] = text.trim().split('|');
      // (Of a song that is for subscribers, half a minute.)
      seconds = /preview/i.test(format ?? '') ? 30 : Number(d);
    }
    if (!seconds) throw new Error('no length given');
    kept.set(h.url, { seconds });
    return seconds;
  } catch (e) {
    kept.set(h.url, e as Error);
    throw e;
  }
}

const picked = (c: Choice): Picked | null =>
  c.chosen && { title: c.chosen.hit.title, uploader: c.chosen.hit.uploader, url: c.chosen.hit.url, source: c.chosen.hit.source === 'youtube' ? 'youtube' : 'soundcloud', provenance: c.chosen.hit.provenance, seconds: c.chosen.hit.durationSec, rank: c.chosen.hit.rank };

async function search(f: Found) {
  const { artist, title } = f.names!.use;
  const sources = await referenceSources(artist, title, true);
  const unanswered = sources.filter((s) => /failed$/.test(s.what)).map((s) => `${s.source}: ${s.note ?? ''}`);
  const versions = knownVersions(sources);
  await sleep(2500);
  const agreed = primaryVersions(versions).map((v) => v.durationSec);
  let found: Awaited<ReturnType<typeof rankedSearch>>;
  try {
    found = await rankedSearch(artist, title, versions);
  } catch (e) {
    f.search = { sources: null, versions, agreed, all: null, soundcloud: null, said: `the search failed: ${(e as Error).message.slice(0, 200)}`, decisions: [], unanswered };
    return f.search.said;
  }
  const kept = new Map<string, { seconds: number } | Error>();
  const deps: ChooseDeps = {
    fetch: async (h) => ({ file: String(await wouldFetch(h, kept)), sha256: 'not fetched' }),
    // In tune, as loud as it should be: only the length is known without the file.
    probe: async (file) => ({ durationSec: Number(file), tuningOffsetSemitones: 0, rmsDb: -12, peak: 1, clipFraction: 0, silentFraction: 0, longestInnerSilenceSec: 0 }) satisfies RecProbe,
    doubt: (h, m, seconds) => anotherSong(h, m, title) ?? notSurely(h, m, versions, `${artist} ${title}`, { seconds, all: found.ranked }),
  };
  const every = await chooseRecording(found.ranked, versions, deps, undefined, { artist, title });
  const sc = await chooseRecording(found.ranked.filter((h) => h.source !== 'youtube'), versions, deps, undefined, { artist, title });
  const refused = every.candidates.some((c) => /YouTube is refusing/.test(c.decision ?? ''));
  const none = { message: every.message ?? '', candidatesConsidered: every.candidates, sources: refused ? { ...found.sources, youtube: 'refused' as const } : found.sources };
  f.search = {
    sources: none.sources,
    versions,
    agreed,
    all: picked(every),
    soundcloud: picked(sc),
    said: every.chosen ? 'found' : noRecordingWords(none, false),
    decisions: every.candidates.map((c) => `${c.source ?? 'soundcloud'} ${c.rank ?? '-'} [${c.provenance}] "${c.title}" (${c.uploader}, ${Math.round(c.durationSec ?? 0)} s): ${c.decision}`),
    unanswered,
  };
  const say = (p: Picked | null) => (p ? `${p.source} "${p.title}" by ${p.uploader} (${p.provenance}), ${Math.round(p.seconds ?? 0)} s` : 'none');
  return `all: ${say(f.search.all)} · SoundCloud alone: ${say(f.search.soundcloud)} · youtube ${none.sources?.youtube}${unanswered.length ? ` · no answer from ${unanswered.join(', ')}` : ''}`;
}

/* ---------------- flat.io ---------------- */

/** Every public score flat.io lists for programs (https://flat.io/robots.txt names the lists): `id-slug` lines. */
async function flatList(): Promise<{ id: string; slug: string }[]> {
  const file = join(OUT, 'flat-list.txt');
  if (!existsSync(file)) {
    const get = async (u: string) => [...(await fetchText(u, 'flat')).matchAll(/<loc>([^<]+)<\/loc>/g)].map((m) => m[1]);
    const lines: string[] = [];
    for (const u of await get('https://flat.io/sitemaps/scores.xml')) {
      for (const s of await get(u)) lines.push(s.replace(/^.*\/score\//, ''));
      console.log(u, lines.length);
    }
    writeFileSync(file, lines.join('\n'));
  }
  return readFileSync(file, 'utf8').split('\n').map((l) => ({ id: l.slice(0, 24), slug: l.slice(25) }));
}

const FRETTED = /guitar|ukulele|bass|banjo|mandolin/i;
/** Asked of one song at most: what these scores are, and the notes of the likeliest. */
const ASK = 8;
const READ = 4;
/** Notes enough to be a tab of something. */
const SOME = 20;
/** A guitar's tab of the song from end to end: about as long as it is, and played in at least half of its bars. */
const whole = (s: FlatSaid) => s.named && (s.frets ?? 0) >= SOME && (s.strings ?? 0) >= 6 && (s.played ?? 0) >= 0.5 && (s.long ?? 0) >= 0.7 && (s.long ?? 9) <= 1.4;
const some = (s: FlatSaid) => s.named && (s.frets ?? 0) >= SOME;
const two = (x: number) => Math.round(x * 100) / 100;

async function flat(f: Found, list: { id: string; slug: string }[]) {
  const seconds = f.names!.seconds;
  const titles = f.song.titles.map((t) => words(t.replace(/[([][^)\]]*[)\]]/g, ' ')).join('-'));
  const by = f.song.artists.map((a) => words(a).join('-').replace(/^the-/, ''));
  const slugOf = (s: string) => `-${words(s).join('-')}-`;
  const near = list
    .map((x) => ({ ...x, s: slugOf(x.slug) }))
    .filter((x) => titles.some((t) => x.s.includes(`-${t}-`)))
    .map((x) => {
      const rest = Math.min(...titles.filter((t) => x.s.includes(`-${t}-`)).map((t) => x.s.length - t.length - 2));
      return { id: x.id, slug: x.slug, artist: by.some((a) => x.s.includes(`-${a}-`)), tab: /-(tab|tabs|guitar|ukulele|acoustic|fingerstyle)-/.test(x.s), rest };
    })
    .sort((a, b) => Number(b.artist) - Number(a.artist) || Number(b.tab) - Number(a.tab) || a.rest - b.rest);
  const asked: FlatSaid[] = [];
  for (const x of near.slice(0, ASK)) {
    try {
      const m = JSON.parse(await fetchText(`https://api.flat.io/v2/scores/${x.id}`, 'flat'));
      const told = slugOf([x.slug, m.title, m.subtitle, m.composer, m.lyricist, m.arranger, m.description].filter(Boolean).join(' '));
      const long = m.numberMeasures && m.mainTempoQpm && seconds ? two((m.numberMeasures * 240) / m.mainTempoQpm / seconds) : null;
      asked.push({ id: x.id, title: String(m.title ?? ''), instruments: m.instrumentsNames ?? [], license: m.license ?? null, named: by.some((a) => told.includes(`-${a}-`)), long });
    } catch (e) {
      asked.push({ id: x.id, title: x.slug, instruments: [], license: null, named: x.artist, said: (e as Error).message });
    }
  }
  const off = (s: FlatSaid) => Math.abs(Math.log(s.long || 0.01));
  const fretted = asked.filter((s) => s.named && s.instruments.some((i) => FRETTED.test(i))).sort((a, b) => off(a) - off(b));
  for (const s of fretted.slice(0, READ)) {
    if (asked.some(whole)) break;
    try {
      const got = await flatScore(s.id);
      const score = scoreFromFlat(s.id, got.meta, got.score);
      const notes = score.measures.map((b) => b.events.reduce((k, e) => k + e.notes.length, 0));
      Object.assign(s, { bars: notes.length, frets: notes.reduce((a, b) => a + b, 0), played: two(notes.filter(Boolean).length / notes.length), strings: score.tuning.length, ...(seconds ? { long: two((score.totalBeats * 60) / score.bpm / seconds) } : {}) });
    } catch (e) {
      s.said = (e as Error).message;
    }
  }
  f.flat = { named: near.map(({ id, slug }) => ({ id, slug })).slice(0, 40), asked };
  const say = (s: FlatSaid) => `${s.id} "${s.title}" ${s.frets ?? '?'} frets in ${s.bars} bars, played ${s.played}, long ${s.long}, ${s.strings} strings${s.said ? ` (${s.said})` : ''}`;
  return `${near.length} named like it, ${asked.filter((s) => s.named).length} of ${asked.length} name the artist · ${asked.some(whole) ? 'WHOLE' : asked.some(some) ? 'PART' : 'none'} · ${asked.filter((s) => s.frets !== undefined || s.said).map(say).join(' | ')}`;
}

/* ---------------- a few recordings for the next stages ---------------- */

const REC = join(OUT, 'rec');
const filesIn = (dir: string): number => (existsSync(dir) ? readdirSync(dir, { recursive: true }).filter((n) => String(n).endsWith('.m4a')).length : 0);

async function fetchOne(f: Found) {
  const { artist, title } = f.names!.use;
  const { versions } = f.search!;
  const { ranked } = await rankedSearch(artist, title, versions);
  const c = await chooseRecording(
    ranked,
    versions,
    {
      fetch: async (h) => {
        if (filesIn(join(process.env.FRETBOARD_CACHE!, 'pipeline')) >= MOST) throw new Error(`${MOST} recordings were fetched already`);
        await sleep(2500);
        return fetchCandidate(f.id, h);
      },
      probe: probeFile(f.id),
      doubt: (h, m, seconds) => anotherSong(h, m, title) ?? notSurely(h, m, versions, `${artist} ${title}`, { seconds, all: ranked }),
    },
    undefined,
    { artist, title },
  );
  if (!c.chosen) {
    f.fetched = { file: null, said: c.candidates.filter((x) => x.rank !== null).map((x) => `"${x.title}": ${x.decision}`).join('; ') };
    return f.fetched.said;
  }
  mkdirSync(REC, { recursive: true });
  const { hit, probe, because, file } = c.chosen;
  copyFileSync(file, join(REC, `${f.id}.m4a`));
  f.fetched = { file: `${f.id}.m4a`, sha256: probe.sha256, title: hit.title, uploader: hit.uploader, url: hit.url, seconds: probe.durationSec, tuning: probe.tuningOffsetSemitones, said: because };
  return because;
}

/* ---------------- the counts ---------------- */

function table() {
  const kinds = [...new Set(all.map((f) => f.song.kind)), 'all'];
  const row = (name: string, yes: (f: Found) => boolean) => [name, ...kinds.map((k) => all.filter((f) => (k === 'all' || f.song.kind === k) && yes(f)).length)];
  const close = (a: number | null | undefined, b: number | null | undefined) => !!a && !!b && Math.abs(a / b - 1) <= 0.02;
  const rows = [
    ['', ...kinds],
    row('songs', () => true),
    row('first for the words typed', (f) => f.names?.typed[0].place === 1),
    row('offered, not first', (f) => (f.names?.typed[0].place ?? 0) > 1),
    row('timed words', (f) => !!f.words?.page),
    row('… of its released length', (f) => !!f.words?.versions.some((v) => close(v.seconds, f.names?.seconds))),
    row('a recording, YouTube asked', (f) => !!f.search?.all),
    row('a recording, SoundCloud alone', (f) => !!f.search?.soundcloud),
    row('… the artist’s own', (f) => f.search?.soundcloud?.provenance === 'artist'),
    row('scores named like it at flat.io', (f) => !!f.flat?.named.length),
    row('… a guitar tab of some of the song', (f) => !!f.flat?.asked.some(some)),
    row('… of the whole song', (f) => !!f.flat?.asked.some(whole)),
    row('words and a recording (SoundCloud)', (f) => !!f.words?.page && !!f.search?.soundcloud),
  ];
  for (const r of rows) console.log(`| ${r.join(' | ')} |`);
  for (const f of all) console.log([f.id, f.names?.typed.map((t) => t.place || 'no').join('/'), f.words?.page ? 'words' : '-', f.search?.all?.source ?? '-', f.search?.soundcloud?.provenance ?? '-', f.flat?.asked.some(whole) ? 'whole' : f.flat?.asked.some(some) ? 'part' : '-', f.fetched?.file ? 'kept' : ''].join('\t'));
}

/* ---------------- */

const each = async (k: 'names' | 'words' | 'search' | 'flat', fn: (f: Found) => Promise<string>) => {
  for (const f of all.filter((x) => !x[k] && (!ids.length || ids.includes(x.id)))) {
    try {
      console.log(`${f.id}: ${await fn(f)}`);
      save(k);
    } catch (e) {
      console.log(`${f.id}: FAILED ${(e as Error).message}`);
    }
  }
};
if (step === 'names') await each('names', names);
else if (step === 'words') await each('words', timed);
else if (step === 'search') await each('search', search);
else if (step === 'flat') {
  const list = await flatList();
  console.log(`${list.length} public scores listed`);
  await each('flat', (f) => flat(f, list));
} else if (step === 'fetch') {
  for (const f of all.filter((x) => ids.includes(x.id) && !x.fetched?.file)) console.log(`${f.id}: ${await fetchOne(f)}`), save('fetched');
  writeFileSync(join(REC, 'index.json'), JSON.stringify(all.filter((f) => f.fetched?.file).map((f) => ({ id: f.id, kind: f.song.kind, ...f.names!.use, released: f.names!.released, releasedSeconds: f.names!.seconds, words: f.words?.page?.lines ?? 0, ...f.fetched })), null, 1));
} else if (step === 'table') {
  table();
  write(join(OUT, 'census.json'), { made: new Date().toISOString(), songs: all });
}
console.log('asked', JSON.stringify(asked));
process.exit(0);
