/**
 * Which song somebody means by a few typed words ("oasis wonderwall"), as an artist and a title: by LRCLIB's search,
 * which is open to programs and has most songs with their words, and without an answer there by how the words are
 * written. Pure, and shared with the Worker (worker/guess.ts), which tidies the names of a request the same way:
 * one song asked for in two spellings is one song.
 */
export interface Names {
  artist: string;
  title: string;
}
export interface Guess extends Names {
  /** How long it is, where that is known. */
  seconds: number | null;
  /** Its words are known, with their times. */
  words: boolean;
}

/** In brackets or after a dash: what an upload is called, and nothing of the song. ("Live" and "acoustic" are another recording of it: they stay.) */
const NOISE = /\b(official|lyrics?|lyrical|visuali[sz]er|remaster(ed)?|audio|video|hd|hq|4k|explicit|album version|single version|lp version|cd single)\b/i;
/** …and another take is never noise, whatever else stands beside it. */
const TAKE = /\b(live|acoustic|unplugged|demo|cover|remix|mix|instrumental|karaoke|rehearsal|session|slowed|sped)\b/i;
const FEAT = /\s*[([]?\s*\b(feat|ft|featuring)\b\.?\s.*$/i;
const noise = (s: string) => NOISE.test(s) && !TAKE.test(s);

/** Words compared whatever their case, accents and punctuation. (Of Devanagari the vowel signs are marks, and stay.) */
const wordsOf = (s: string): string[] =>
  s.normalize('NFKD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/['’`]/g, '').split(/[^\p{L}\p{M}\p{N}]+/u).filter(Boolean);
const key = (s: string) => wordsOf(s).join(' ');

const spaces = (s: string) => s.replace(/\s+/g, ' ').trim();
/** `to`, unless nothing is left of it. */
const unless = (from: string, to: string) => (wordsOf(to).length ? spaces(to) : spaces(from));
const unbracketed = (s: string) => s.replace(/[([][^)\]]*[)\]]/g, (b) => (noise(b) || /^[([]\s*from\b/i.test(b) ? ' ' : b));

/** A song's names without what uploads and releases add to them. Never empties one. */
export function tidyNames(n: Names): Names {
  const artist = unless(n.artist, unbracketed(n.artist).replace(/\s+-\s+topic\s*$/i, '').replace(FEAT, ''));
  let title = unless(n.title, unbracketed(n.title).replace(FEAT, ''));
  // "Oasis-Wonderwall" by Oasis, then "Oasis - Wonderwall - Remastered 2014".
  const own = title.toLowerCase().startsWith(artist.toLowerCase()) ? /^\s*[-–—:]\s*(?=\S)/.exec(title.slice(artist.length)) : null;
  if (own) title = unless(title, title.slice(artist.length + own[0].length));
  const parts = title.split(/\s+[-–—]\s+/);
  const rest = parts.filter((p) => !noise(p) && key(p) !== key(artist));
  if (parts.length > 1 && rest.length) title = rest.join(' - ');
  return { artist, title: spaces(title) };
}

/** What LRCLIB says of one version of a song, as far as it is asked here. */
interface Row {
  artistName?: unknown;
  trackName?: unknown;
  duration?: unknown;
  syncedLyrics?: unknown;
}

/** Words of a search that name no song ("wonderwall by oasis chords"): looked for without them when nothing is found with them. */
const ASKING = new Set(['by', 'chords', 'chord', 'lyrics', 'tab', 'tabs', 'song', 'guitar', 'ukulele']);
export const plainQuery = (q: string): string => wordsOf(q).filter((w) => !ASKING.has(w)).join(' ');

const MOST = 3;
/** One that is this much less likely than the first isn't offered beside it. */
const FAR = 0.15;
/** One song among the answers: how it is spelt, by how many; how many versions, and their lengths; how much of its names was typed. */
interface Counted {
  spelt: Map<string, { n: number; names: Names }>;
  n: number;
  secs: number[];
  words: boolean;
  fits: number;
}
/** The songs these answers are versions of, the likeliest first: what most of them are, and what was typed in full. */
export function guessesFrom(rows: unknown, q: string): Guess[] {
  const all = wordsOf(q);
  const naming = all.filter((w) => !ASKING.has(w));
  const typed = naming.length ? naming : all;
  const songs = new Map<string, Counted>();
  for (const r of (Array.isArray(rows) ? rows : []) as Row[]) {
    if (typeof r?.artistName !== 'string' || typeof r.trackName !== 'string' || !wordsOf(r.artistName).length || !wordsOf(r.trackName).length) continue;
    const track = wordsOf(r.trackName);
    const names = tidyNames({ artist: r.artistName, title: r.trackName });
    if (names.artist.length > 120 || names.title.length > 120) continue;
    const has = new Set([...wordsOf(names.artist), ...wordsOf(names.title)]);
    if (!typed.length || !typed.every((w) => has.has(w) || track.includes(w))) continue;
    const id = `${key(names.artist)}|${key(names.title)}`;
    const s: Counted = songs.get(id) ?? { spelt: new Map(), n: 0, secs: [], words: false, fits: [...has].filter((w) => typed.includes(w)).length / has.size };
    const spelling = `${names.artist}|${names.title}`;
    s.spelt.set(spelling, { n: (s.spelt.get(spelling)?.n ?? 0) + 1, names });
    s.n++;
    if (typeof r.duration === 'number' && r.duration > 0) s.secs.push(r.duration);
    s.words ||= typeof r.syncedLyrics === 'string' && !!r.syncedLyrics;
    songs.set(id, s);
  }
  const score = (s: Counted) => s.n * s.fits ** 2;
  const list = [...songs.values()].sort((a, b) => score(b) - score(a));
  return list
    .filter((s) => score(s) >= FAR * score(list[0]))
    .slice(0, MOST)
    .map((s) => ({
      ...[...s.spelt.values()].sort((a, b) => b.n - a.n)[0].names,
      seconds: s.secs.length ? Math.round(s.secs.sort((a, b) => a - b)[Math.floor(s.secs.length / 2)]) : null,
      words: s.words,
    }));
}

/** An answer of /api/guess as the page takes it: only what is known of it. */
export function readGuesses(v: unknown): Guess[] {
  const list = (v as { songs?: unknown } | null)?.songs;
  return (Array.isArray(list) ? list : [])
    .filter((g) => typeof g?.artist === 'string' && g.artist && typeof g.title === 'string' && g.title)
    .slice(0, MOST)
    .map((g) => ({ artist: g.artist, title: g.title, seconds: typeof g.seconds === 'number' ? g.seconds : null, words: g.words === true }));
}

/**
 * The names typed words could be, when nobody knows the song: as they are written ("artist - title", "title by artist"),
 * the likelier first; of two bare words, either may be the artist. None when nothing tells where one name ends.
 */
export function splits(q: string): Names[] {
  const t = spaces(q);
  const dash = /^(.+?)\s+[-–—]\s+(.+)$/.exec(t) ?? /^(.+?)\s*[–—]\s*(.+)$/.exec(t);
  if (dash) return [{ artist: dash[1], title: dash[2] }, { artist: dash[2], title: dash[1] }];
  const by = /^(.+)\s+by\s+(.+)$/i.exec(t);
  if (by) return [{ artist: by[2], title: by[1] }];
  const two = t.split(' ');
  return two.length === 2 ? [{ artist: two[0], title: two[1] }, { artist: two[1], title: two[0] }] : [];
}
