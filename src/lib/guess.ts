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
/** (Of names whose spaces are single ones already: a long run of them would take this for ever.) */
const FEAT = / ?[([]? ?\b(feat|ft|featuring)\b\.? .*$/i;
const noise = (s: string) => NOISE.test(s) && !TAKE.test(s);
/** Beside such words after a dash, and still nothing of the song: "2011 Remaster", "Official Music Video". Any other word, and it is a name: "Video Killed the Radio Star". */
const BESIDE = /^(music|song|songs|version|album|single|ep|lp|cd|full|new|original|digital|digitally|stereo|mono|in|with|and|the|by|from|\d+|\d+(st|nd|rd|th|fps|k|p)|anniversary|edition|deluxe|clip|out|now|premiere|quality|high)$/i;
/** Longer than this is no name, and isn't read as one. */
const LONGEST = 300;

/** Words compared whatever their case, accents and punctuation. (Of Devanagari the vowel signs are marks, and stay.) */
const wordsOf = (s: string): string[] =>
  s.normalize('NFKD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/['’`]/g, '').split(/[^\p{L}\p{M}\p{N}]+/u).filter(Boolean);
const key = (s: string) => wordsOf(s).join(' ');

const spaces = (s: string) => s.replace(/\s+/g, ' ').trim();
/** `to`, unless nothing is left of it. */
const unless = (from: string, to: string) => (wordsOf(to).length ? spaces(to) : spaces(from));
/** Without who else sings on it. ("10 Ft. Ganja Plant" is a band's own name.) */
const unfeatured = (s: string) => (/^[\d\W]*$/.test(s.replace(FEAT, '')) ? s : s.replace(FEAT, ''));
const onlyNoise = (part: string) => noise(part) && wordsOf(part).every((w) => NOISE.test(w) || BESIDE.test(w));
/** A band with and without its "the" is one band. */
const bare = (s: string) => key(s).replace(/^the (?=.)/, '');
const unbracketed = (s: string) => s.replace(/[([][^)\]]*[)\]]/g, (b) => (noise(b) || /^[([]\s*from\b/i.test(b) ? ' ' : b));

/** A song's names without what uploads and releases add to them. Never empties one. */
export function tidyNames(names: Names): Names {
  const n = { artist: spaces(names.artist), title: spaces(names.title) };
  if (n.artist.length > LONGEST || n.title.length > LONGEST) return n;
  const artist = unless(n.artist, unfeatured(spaces(unbracketed(n.artist)).replace(/ - topic$/i, '')));
  let title = unless(n.title, unfeatured(spaces(unbracketed(n.title))));
  // "Oasis-Wonderwall" by Oasis, then "Oasis - Wonderwall - Remastered 2014".
  const own = title.toLowerCase().startsWith(artist.toLowerCase()) ? /^\s*[-–—:]\s*(?=\S)/.exec(title.slice(artist.length)) : null;
  if (own) title = unless(title, title.slice(artist.length + own[0].length));
  const parts = title.split(/\s+[-–—]\s+/);
  const rest = parts.filter((p) => !onlyNoise(p) && bare(p) !== bare(artist));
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

/** One letter more, less or other (or two changed places) in a word of some length: a slip of whoever typed it, or wrote it there. */
function near(a: string, b: string): boolean {
  if (a === b) return true;
  const [s, l] = a.length <= b.length ? [a, b] : [b, a];
  if (s.length < 4 || l.length < 5 || l.length - s.length > 1) return false;
  let i = 0;
  while (i < s.length && s[i] === l[i]) i++;
  if (s.length < l.length) return s.slice(i) === l.slice(i + 1);
  return s.slice(i + 1) === l.slice(i + 1) || (s[i] === l[i + 1] && s[i + 1] === l[i] && s.slice(i + 2) === l.slice(i + 2));
}
/** The same song in two spellings, as far as letters tell. */
const alike = (a: Names, b: Names) => {
  const [x, y] = [wordsOf(`${a.artist} ${a.title}`), wordsOf(`${b.artist} ${b.title}`)];
  return x.length === y.length && x.every((w, i) => near(w, y[i]));
};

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
    if (typeof r?.artistName !== 'string' || typeof r.trackName !== 'string' || r.artistName.length > LONGEST || r.trackName.length > LONGEST || !wordsOf(r.artistName).length || !wordsOf(r.trackName).length) continue;
    // (A letter lost on the way there: a name nobody would want on a page.)
    if (`${r.artistName}${r.trackName}`.includes('\ufffd')) continue;
    const track = wordsOf(r.trackName);
    const names = tidyNames({ artist: r.artistName, title: r.trackName });
    if (names.artist.length > 120 || names.title.length > 120) continue;
    const has = new Set([...wordsOf(names.artist), ...wordsOf(names.title)]);
    if (!typed.length || !typed.every((w) => has.has(w) || track.includes(w) || [...has].some((x) => near(w, x)))) continue;
    const id = `${bare(names.artist)}|${key(names.title)}`;
    const s: Counted = songs.get(id) ?? { spelt: new Map(), n: 0, secs: [], words: false, fits: [...has].filter((w) => typed.some((x) => near(w, x))).length / has.size };
    const spelling = `${names.artist}|${names.title}`;
    s.spelt.set(spelling, { n: (s.spelt.get(spelling)?.n ?? 0) + 1, names });
    s.n++;
    if (typeof r.duration === 'number' && r.duration > 0) s.secs.push(r.duration);
    s.words ||= typeof r.syncedLyrics === 'string' && !!r.syncedLyrics;
    songs.set(id, s);
  }
  // "Radiohead Creep" by "Radiohead Creep" is Creep by Radiohead, where that is among them.
  for (const [id, s] of songs) {
    const [a, t] = id.split('|');
    const of = a === t && a.includes(' ') ? [...songs].find(([x]) => x !== id && (x.replace('|', ' ') === a || x.split('|').reverse().join(' ') === a)) : undefined;
    if (!of) continue;
    of[1].n += s.n;
    songs.delete(id);
  }
  const score = (s: Counted) => s.n * s.fits ** 2;
  const spelt = (s: Counted) => [...s.spelt.values()].sort((a, b) => b.n - a.n)[0].names;
  const list = [...songs.values()].sort((a, b) => score(b) - score(a));
  const likely = list.filter((s) => score(s) >= FAR * score(list[0])).slice(0, MOST);
  // A name often misspelt there is offered with its other spelling beside it: nobody here knows which is right.
  const other = list.find((s) => !likely.includes(s) && likely.length && alike(spelt(s), spelt(likely[0])));
  if (other) likely.splice(1, likely.length === MOST ? 1 : 0, other);
  return likely
    .map((s) => ({
      ...spelt(s),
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
