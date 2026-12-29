/**
 * A song's other views and its tempo, gathered when one of its pages opens (GET /api/related):
 * UG's search for "artist song" grouped as the search page groups it, Songsterr's search, and the
 * tempo, read in order of trust (src/lib/related.ts decides; this file only fetches).
 *
 * Runtime-neutral (fetch only, no node: imports): the local server (server/ug.ts) and the
 * Cloudflare Worker (worker/proxy.ts) both answer with it. A miss reads Songsterr's search, song
 * and one part (only its tempo slice is parsed) and at most three UG pages: the search (its second
 * page only when the first lacks the song's bass or ukulele), then chord sheets and the tab only
 * while no Songsterr tempo settles it.
 *
 * A site that isn't read (server/sources.ts `useSites`) is left out, and the answer isn't missing
 * anything for it: with neither read, it is no views and a guessed tempo, at once.
 */
import {
  chooseTempo,
  chordSheets,
  relatedSongsterr,
  RELATED_VERSION,
  songsterrMatch,
  songsterrTempo,
  strummingTempo,
  textTempo,
  ugViews,
  type Related,
  type TempoClues,
} from '../src/lib/related';
import { SEARCH_PAGES } from '../src/lib/ugSearch';
import { cached, cleanSearchQueries, getTab, HttpError, Refused, search, siteOn, songsterrHits, songsterrText, type RawTab } from './sources';

const MAX_NAME = 200;
/** UG pages (search pages and sheets) one call may read. */
const UG_PAGES = 3;

/** The artist and song asked about, checked: both given, neither absurdly long. */
export function relatedQuery(artist: string | null, song: string | null): { artist: string; song: string } {
  const a = (artist ?? '').trim();
  const s = (song ?? '').trim();
  if (!a || !s) throw new HttpError(400, 'Missing artist or song');
  if (a.length > MAX_NAME || s.length > MAX_NAME) throw new HttpError(400, 'Artist or song is too long');
  return { artist: a, song: s };
}

/** The cache key: one entry per song however its names are spaced or cased, and per set of sites it was gathered from. */
export function relatedKey(artist: string, song: string): string {
  const k = (x: string) => x.normalize('NFKC').toLowerCase().replace(/\s+/g, ' ').trim();
  const from = (['ug', 'songsterr'] as const).filter(siteOn).join('+') || 'none';
  return `v${RELATED_VERSION}|${from}|${k(artist)}|${k(song)}`;
}

export async function related(artist: string, song: string): Promise<Related> {
  return cached(`related:${relatedKey(artist, song)}`, () => gather(artist, song), (r) => !r.partial);
}

async function gather(artist: string, song: string): Promise<Related> {
  let partial = false;
  const failed = <T>(fallback: T) => (e: unknown) => {
    // UG answers 404 when its search finds nothing: that's an answer, not a failure. So is a refusal: not to be asked again soon.
    if (!(e instanceof Refused || (e instanceof HttpError && e.status === 404))) partial = true;
    return fallback;
  };
  const queries = cleanSearchQueries(artist, song);
  const q = queries[0] ?? `${artist} ${song}`;
  // Every UG page read (a search page, a sheet) costs 1–1.5 ms of CPU to unpack: at most UG_PAGES
  // per call keeps a miss under about 5 ms of the Worker's 10.
  let ugPages = 0;
  const ugPage = <T>(read: () => Promise<T>) => {
    ugPages++;
    return read();
  };
  // UG's search: fall back to a cleaned query when the literal search has no match for this song,
  // or read page 2 when page 1 lacks bass / ukulele (staying within UG_PAGES).
  const ugSearch = async () => {
    const first = await ugPage(() => search(q));
    if (ugViews(first.results, artist, song).length === 0 && queries.length > 1 && ugPages < UG_PAGES) {
      const alt = await ugPage(() => search(queries[1])).then((r) => r.results, failed([]));
      if (alt.length) return [...first.results, ...alt];
    }
    if (first.pages < 2 || SEARCH_PAGES < 2 || !lacksKinds(first.results)) return first.results;
    const second = await ugPage(() => search(q, 2)).then((r) => r.results, failed([]));
    return [...first.results, ...second];
  };
  const ssSearch = async () => {
    const first = await songsterrHits(q);
    if (songsterrMatch(first, artist, song) || queries.length < 2) return first;
    const alt = await songsterrHits(queries[1]).catch(failed([]));
    return alt.length ? [...first, ...alt] : first;
  };
  const lacksKinds = (hits: Awaited<ReturnType<typeof search>>['results']) => {
    const kinds = ugViews(hits, artist, song).map((v) => v.label);
    return !kinds.length || !kinds.includes('bass') || !kinds.includes('ukulele');
  };
  const [ugHits, ssHits] = await Promise.all([siteOn('ug') ? ugSearch().catch(failed([])) : [], siteOn('songsterr') ? ssSearch().catch(failed([])) : []]);

  const views = ugViews(ugHits, artist, song);
  const sheets = chordSheets(ugHits, artist, song);
  const tabUrl = views.find((v) => v.label === 'tab')?.url;
  const match = songsterrMatch(ssHits, artist, song);

  const page = (url: string | undefined): Promise<RawTab | null> => (url && ugPages < UG_PAGES ? ugPage(() => getTab(url)).catch(failed(null)) : Promise.resolve(null));
  const clues: Required<TempoClues> = { songsterr: null, strumming: [], text: [], witnesses: [] };
  const read = (t: RawTab | null) => {
    if (!t) return;
    const strum = strummingTempo(t.strummings);
    if (strum) clues.strumming.push({ bpm: strum, url: t.url, votes: t.votes });
    const text = textTempo(t.content);
    if (text) clues.text.push({ bpm: text, url: t.url });
  };

  // Songsterr's part first (its tempo, and whether a machine made it): its tempo wins, so then no sheet is read.
  const ss = match ? await songsterrText(match.hit.songId).then((t) => ({ tempo: songsterrTempo(t.part), ai: !!t.meta?.aiGenerated }), failed(null)) : null;
  const songsterr = relatedSongsterr(ssHits, artist, song, ss?.ai ?? false);
  // A machine transcription not offered isn't the song's tempo, but may still say a sheet counted double time.
  if (songsterr && ss?.tempo) clues.songsterr = { bpm: ss.tempo, url: `https://www.songsterr.com/a/wsa/song-tab-s${songsterr.id}` };
  else if (ss?.tempo) clues.witnesses.push(ss.tempo);
  // Settled: Songsterr's, or a voted sheet's strumming that can't be double time.
  const settled = () => {
    const t = chooseTempo(clues);
    return t.from === 'songsterr' || (t.from === 'strumming' && !t.guess && t.bpm <= 140);
  };
  // Then the most voted sheet; still unsettled (or maybe double time), the next sheet's strumming and
  // the tab's text, as many as UG_PAGES leaves room for (the next sheet first).
  if (!settled()) read(await page(sheets[0]?.url));
  if (!settled()) {
    const [second, tab] = await Promise.all([page(sheets[1]?.url), page(tabUrl)]);
    read(second);
    read(tab);
  }
  return { v: RELATED_VERSION, artist, song, views, songsterr, tempo: chooseTempo(clues), ...(partial ? { partial: true } : {}) };
}
