/**
 * A song's other views and its tempo, gathered when one of its pages opens (GET /api/related):
 * UG's search for "artist song" grouped as the search page groups it, Songsterr's search, and the
 * tempo, read in order of trust (src/lib/related.ts decides; this file only fetches).
 *
 * Runtime-neutral (fetch only, no node: imports): the local server (server/ug.ts) and the
 * Cloudflare Worker (worker/proxy.ts) both answer with it. At most 8 upstream reads on a miss:
 * UG's search (two pages) and Songsterr's, Songsterr's song and one part (only its tempo slice is
 * parsed), and up to three UG pages, fetched only while the tempo isn't settled.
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
import { cached, getTab, HttpError, search, songsterrHits, songsterrText, type RawTab } from './sources';

const MAX_NAME = 200;

/** The artist and song asked about, checked: both given, neither absurdly long. */
export function relatedQuery(artist: string | null, song: string | null): { artist: string; song: string } {
  const a = (artist ?? '').trim();
  const s = (song ?? '').trim();
  if (!a || !s) throw new HttpError(400, 'Missing artist or song');
  if (a.length > MAX_NAME || s.length > MAX_NAME) throw new HttpError(400, 'Artist or song is too long');
  return { artist: a, song: s };
}

/** The cache key: one entry per song however its names are spaced or cased. */
export function relatedKey(artist: string, song: string): string {
  const k = (x: string) => x.normalize('NFKC').toLowerCase().replace(/\s+/g, ' ').trim();
  return `v${RELATED_VERSION}|${k(artist)}|${k(song)}`;
}

export async function related(artist: string, song: string): Promise<Related> {
  return cached(`related:${relatedKey(artist, song)}`, () => gather(artist, song), (r) => !r.partial);
}

async function gather(artist: string, song: string): Promise<Related> {
  let partial = false;
  const failed = <T>(fallback: T) => (e: unknown) => {
    // UG answers 404 when its search finds nothing: that's an answer, not a failure.
    if (!(e instanceof HttpError && e.status === 404)) partial = true;
    return fallback;
  };
  const q = `${artist} ${song}`;
  // The pages of UG's search the search page reads too (SEARCH_PAGES), so both see the same versions.
  const ugSearch = async () => {
    const first = await search(q);
    if (first.pages < 2 || SEARCH_PAGES < 2) return first.results;
    const second = await search(q, 2).then((r) => r.results, failed([]));
    return [...first.results, ...second];
  };
  const [ugHits, ssHits] = await Promise.all([ugSearch().catch(failed([])), songsterrHits(q).catch(failed([]))]);

  const views = ugViews(ugHits, artist, song);
  const sheets = chordSheets(ugHits, artist, song);
  const tabUrl = views.find((v) => v.label === 'tab')?.url;
  const match = songsterrMatch(ssHits, artist, song);

  const page = (url: string | undefined): Promise<RawTab | null> => (url ? getTab(url).catch(failed(null)) : Promise.resolve(null));
  const clues: Required<TempoClues> = { songsterr: null, strumming: [], text: [], witnesses: [] };
  const read = (t: RawTab | null) => {
    if (!t) return;
    const strum = strummingTempo(t.strummings);
    if (strum) clues.strumming.push({ bpm: strum, url: t.url, votes: t.votes });
    const text = textTempo(t.content);
    if (text) clues.text.push({ bpm: text, url: t.url });
  };

  // Songsterr's part (its tempo, and whether a machine made it) and the most voted chord sheet at once.
  const [ss, first] = await Promise.all([
    match ? songsterrText(match.hit.songId).then((t) => ({ tempo: songsterrTempo(t.part), ai: !!t.meta?.aiGenerated }), failed(null)) : null,
    page(sheets[0]?.url),
  ]);
  read(first);
  const songsterr = relatedSongsterr(ssHits, artist, song, ss?.ai ?? false);
  // A machine transcription not offered isn't the song's tempo, but may still say a sheet counted double time.
  if (songsterr && ss?.tempo) clues.songsterr = { bpm: ss.tempo, url: `https://www.songsterr.com/a/wsa/song-tab-s${songsterr.id}` };
  else if (ss?.tempo) clues.witnesses.push(ss.tempo);
  // Settled: Songsterr's, or a voted sheet's strumming that can't be double time.
  const settled = (t: ReturnType<typeof chooseTempo>) => t.from === 'songsterr' || (t.from === 'strumming' && !t.guess && t.bpm <= 140);
  if (!settled(chooseTempo(clues))) {
    // Not known for sure yet (or maybe double time): the next sheet's strumming and the tab's text.
    const [second, tab] = await Promise.all([page(sheets[1]?.url), page(tabUrl)]);
    read(second);
    read(tab);
  }
  return { v: RELATED_VERSION, artist, song, views, songsterr, tempo: chooseTempo(clues), ...(partial ? { partial: true } : {}) };
}
