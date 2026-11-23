/**
 * A song's other views and its tempo, gathered when one of its pages opens (GET /api/related):
 * UG's search for "artist song" grouped as the search page groups it, Songsterr's search, and the
 * tempo, read in order of trust (src/lib/related.ts decides; this file only fetches).
 *
 * Runtime-neutral (fetch only, no node: imports): the local server (server/ug.ts) and the
 * Cloudflare Worker (worker/proxy.ts) both answer with it. At most 7 upstream reads on a miss:
 * two searches, Songsterr's song and one part (only its tempo slice is parsed), and up to three
 * UG pages, fetched only while no tempo is known yet.
 */
import {
  bestTempo,
  chordSheets,
  relatedSongsterr,
  RELATED_VERSION,
  songsterrTempo,
  strummingTempo,
  textTempo,
  ugViews,
  type Related,
  type Tempo,
} from '../src/lib/related';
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
  const [ugHits, ssHits] = await Promise.all([search(q).then((r) => r.results, failed([])), songsterrHits(q).catch(failed([]))]);

  const views = ugViews(ugHits, artist, song);
  const songsterr = relatedSongsterr(ssHits, artist, song);
  const sheets = chordSheets(ugHits, artist, song);
  const tabUrl = views.find((v) => v.label === 'tab')?.url;

  const page = (url: string | undefined): Promise<RawTab | null> => (url ? getTab(url).catch(failed(null)) : Promise.resolve(null));
  const fromSheet = (t: RawTab | null): Tempo | null => {
    const bpm = t && strummingTempo(t.strummings);
    return bpm ? { bpm, from: 'strumming', url: t!.url } : null;
  };
  const fromText = (t: RawTab | null): Tempo | null => {
    const bpm = t && textTempo(t.content);
    return bpm ? { bpm, from: 'text', url: t!.url } : null;
  };

  // Songsterr's tempo and the best chord sheet at once (the sheet is the fallback, and often needed).
  const [ssTempo, first] = await Promise.all([
    songsterr
      ? songsterrText(songsterr.id).then(
          (t): Tempo | null => {
            const bpm = songsterrTempo(t.part);
            return bpm ? { bpm, from: 'songsterr', url: `https://www.songsterr.com/a/wsa/song-tab-s${songsterr.id}` } : null;
          },
          failed(null),
        )
      : null,
    page(sheets[0]),
  ]);
  let tempo = ssTempo ?? fromSheet(first);
  if (!tempo) {
    // Nothing yet: the next chord sheet's strumming, then a tempo written in a sheet or the tab.
    const [second, tab] = await Promise.all([page(sheets[1]), page(tabUrl)]);
    tempo = bestTempo([fromSheet(second), fromText(first), fromText(second), fromText(tab)]);
  }
  return { v: RELATED_VERSION, artist, song, views, songsterr, tempo, ...(partial ? { partial: true } : {}) };
}
