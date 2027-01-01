/**
 * Which song somebody means by a few typed words ("oasis wonderwall"), as an artist and a title: by LRCLIB's search,
 * which is open to programs and has most songs with their words, and without an answer there by how the words are
 * written. Pure, and shared with the Worker (worker/guess.ts), which tidies the names of a request the same way:
 * one song asked for in two spellings is one song.
 */
import { alike, latin, respelt, sameName, wordsOf } from './spelling';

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
const TAKE = /\b(live|acoustic|unplugged|demo|cover|remix|mix|instrumental|karaoke|rehearsal|session|slowed|sped|lo-?fi|mashup|flip|reprise)\b/i;
/** (Of names whose spaces are single ones already: a long run of them would take this for ever.) */
const FEAT = / ?[([]? ?\b(feat|ft|featuring)\b\.? .*$/i;
const noise = (s: string) => NOISE.test(s) && !TAKE.test(s);
/** Beside such words after a dash, and still nothing of the song: "2011 Remaster", "Official Music Video". Any other word, and it is a name: "Video Killed the Radio Star". */
const BESIDE = /^(music|song|songs|version|album|single|ep|lp|cd|full|new|original|digital|digitally|stereo|mono|in|with|and|the|by|from|\d+|\d+(st|nd|rd|th|fps|k|p)|anniversary|edition|deluxe|clip|out|now|premiere|quality|high)$/i;
/** Longer than this is no name, and isn't read as one. */
const LONGEST = 300;

const spaces = (s: string) => s.replace(/\s+/g, ' ').trim();
/** `to`, unless nothing is left of it. */
const unless = (from: string, to: string) => (wordsOf(to).length ? spaces(to) : spaces(from));
/** Without who else sings on it. ("10 Ft. Ganja Plant" is a band's own name.) */
const unfeatured = (s: string) => (/^[\d\W]*$/.test(s.replace(FEAT, '')) ? s : s.replace(FEAT, ''));
const onlyNoise = (part: string) => noise(part) && wordsOf(part).every((w) => NOISE.test(w) || BESIDE.test(w));
/** A band with and without its "the" is one band. */
const unthe = (s: string) => key(s).replace(/^the (?=.)/, '');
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
  const rest = parts.filter((p) => !onlyNoise(p) && unthe(p) !== unthe(artist));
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
const oneLetterOff = (a: Names, b: Names) => {
  const [x, y] = [wordsOf(`${a.artist} ${a.title}`), wordsOf(`${b.artist} ${b.title}`)];
  return x.length === y.length && x.every((w, i) => near(w, y[i]));
};

const MOST = 3;
/** One that is this much less likely than the first isn't offered beside it. */
const FAR = 0.15;
/** A word of a song that was typed in another spelling counts for this much of one typed as it is. */
const NEARLY = 0.7;
/** …and a whole title that sounds the same for this much of one that is the same. */
const SPELT = 0.85;

/** A song many people know (worker/knownSongs.ts), among those typed words may mean. */
export interface Known extends Names {
  /** Everybody it is by; `artist` is the first. */
  by: string[];
  /** In how many languages something is written about it. */
  fame: number;
}
/** What being known is worth, in versions of the song at LRCLIB: an answer there has 20 at most, and a well-known song's covers fill it. */
const worth = (k: Known) => 6 + k.fame / 2;

const key = (s: string) => wordsOf(s).join(' ');
/** Everybody a credit names: "Praagya & Jvstsayin", "KK, Roopkumar Rathod". */
export const people = (artist: string): string[] => [...new Set(artist.split(/\s*(?:[,;/&•]|\band\b|\bwith\b|\bx\b)\s*/i).map((p) => key(p).replace(/^the /, '')).filter((p) => p && p !== 'various artists'))];
/** A title without what stands in brackets, unless that says it is another take. */
const bare = (title: string) => key(unless(title, title.replace(/[([][^)\]]*[)\]]/g, (b) => (TAKE.test(b) ? b : ' '))));

/** One song among the answers: how it is spelt, by how many; how many versions, and their lengths; how much of its title was typed. */
interface Counted {
  title: string;
  people: Set<string>;
  spelt: Map<string, { n: number; names: Names }>;
  n: number;
  secs: number[];
  words: boolean;
  fits: number;
  known: number;
}
/** How much of a title was typed: 1 for each word that was, a little less for one spelt otherwise; and less when it isn't the title as it stands ("Ashke Ashke" for "ashke"). */
function typedOf(title: string, typed: string[]): number {
  const words = wordsOf(title);
  const n = words.reduce((n, w) => n + (typed.includes(w) ? 1 : typed.some((t) => alike(t, w)) ? NEARLY : 0), 0) / Math.max(1, words.length);
  const at = typed.map((_, i) => typed.slice(i, i + words.length));
  if (at.some((some) => some.join(' ') === words.join(' '))) return 1;
  return at.some((some) => sameName(some, words)) ? Math.max(n, SPELT) : n * NEARLY * (TAKE.test(title) && !TAKE.test(typed.join(' ')) ? NEARLY : 1);
}

/**
 * The songs these answers are versions of, the likeliest first: what most of them are, how well known it is, and how much of
 * its title was typed. Somebody's song is one song, whoever else its versions name.
 */
export function guessesFrom(rows: unknown, q: string, known: Known[] = []): Guess[] {
  const all = wordsOf(q);
  const naming = all.filter((w) => !ASKING.has(w));
  const typed = naming.length ? naming : all;
  const songs: Counted[] = [];
  const songOf = (title: string, by: string[], fits: number): Counted => {
    const had = songs.find((s) => (s.title === title || sameName(s.title.split(' '), title.split(' '))) && by.some((p) => s.people.has(p)));
    if (had) return by.forEach((p) => had.people.add(p)), (had.fits = Math.max(had.fits, fits)), had;
    const s: Counted = { title, people: new Set(by), spelt: new Map(), n: 0, secs: [], words: false, fits, known: 0 };
    songs.push(s);
    return s;
  };
  for (const k of known) {
    const s = songOf(bare(k.title), k.by.map((p) => key(p).replace(/^the /, '')), typedOf(k.title, typed));
    s.known = Math.max(s.known, worth(k));
    if (!s.spelt.size) s.spelt.set('', { n: 0, names: { artist: k.artist, title: k.title } });
  }
  for (const r of (Array.isArray(rows) ? rows : []) as Row[]) {
    if (typeof r?.artistName !== 'string' || typeof r.trackName !== 'string' || r.artistName.length > LONGEST || r.trackName.length > LONGEST || !wordsOf(r.artistName).length || !wordsOf(r.trackName).length) continue;
    // (A letter lost on the way there: a name nobody would want on a page.)
    if (`${r.artistName}${r.trackName}`.includes('\ufffd')) continue;
    const names = tidyNames({ artist: r.artistName, title: r.trackName });
    if (names.artist.length > 120 || names.title.length > 120) continue;
    const has = [...new Set([...wordsOf(names.artist), ...wordsOf(names.title), ...wordsOf(r.trackName)])];
    // (Of a known song a version is one, also where its names are in another spelling than what was typed.)
    const by = people(names.artist);
    const its = known.find((k) => sameName(wordsOf(bare(k.title)), wordsOf(bare(names.title))) && k.by.some((p) => by.includes(key(p).replace(/^the /, ''))));
    if (!its && (!typed.length || !typed.every((w) => has.some((h) => alike(w, h))))) continue;
    const s = songOf(bare(names.title), by.length ? by : [key(names.artist)], typedOf(names.title, typed));
    const spelling = `${names.artist}|${names.title}`;
    s.spelt.set(spelling, { n: (s.spelt.get(spelling)?.n ?? 0) + 1, names });
    s.n++;
    if (typeof r.duration === 'number' && r.duration > 0) s.secs.push(r.duration);
    s.words ||= typeof r.syncedLyrics === 'string' && !!r.syncedLyrics;
  }
  // "Radiohead Creep" by "Radiohead Creep" is Creep by Radiohead, where that is among them.
  for (const s of [...songs]) {
    if (!s.title.includes(' ') || !s.people.has(s.title)) continue;
    const of = songs.find((x) => x !== s && [...x.people].some((p) => `${p} ${x.title}` === s.title || `${x.title} ${p}` === s.title));
    if (!of) continue;
    of.n += s.n;
    songs.splice(songs.indexOf(s), 1);
  }
  const score = (s: Counted) => (s.n + s.known) * s.fits ** 2;
  // (Of two spellings as frequent the shorter: one name is found where three in a row aren't.)
  const spellings = (s: Counted) => [...s.spelt.values()].sort((a, b) => b.n - a.n || a.names.artist.length - b.names.artist.length).map((x) => x.names);
  const speltAs = (s: Counted) => spellings(s)[0];
  const list = songs.sort((a, b) => score(b) - score(a));
  const likely = list.filter((s) => score(s) >= FAR * score(list[0])).slice(0, MOST);
  // A name often misspelt there is offered with its other spelling beside it: nobody here knows which is right.
  const offered = likely.map((s) => ({ s, names: speltAs(s) }));
  const first = offered[0];
  const other = first && !first.s.known && spellings(first.s).find((n) => bare(n.title) !== bare(first.names.title) && oneLetterOff(n, first.names));
  if (other) offered.splice(1, offered.length === MOST ? 1 : 0, { s: first.s, names: other });
  return offered
    .map(({ s, names }) => ({
      ...names,
      seconds: s.secs.length ? Math.round(s.secs.sort((a, b) => a - b)[Math.floor(s.secs.length / 2)]) : null,
      words: s.words,
    }));
}

/** Whether what was typed is a song's whole title and something of who it is by: then it was spelt as it is. */
function named(g: Guess | undefined, q: string): boolean {
  if (!g) return false;
  const [typed, title, by] = [wordsOf(q), wordsOf(g.title), wordsOf(g.artist)];
  return title.every((w) => typed.includes(w)) && typed.some((w) => !title.includes(w)) && typed.every((w) => title.includes(w) || by.includes(w));
}

/** At most this many questions to LRCLIB for one that is asked here. */
const QUESTIONS = 3;
/**
 * Which songs typed words mean: by LRCLIB's search (`ask`), by the songs many people know (`known`), and where neither has
 * the song for certain, by what LRCLIB says to the same words in another spelling. Throws only when LRCLIB gives no answer at all.
 */
export async function meant(q: string, ask: (q: string) => Promise<unknown>, known: Known[] = []): Promise<Guess[]> {
  const rows: unknown[] = [];
  const asked = new Set<string>();
  const more = async (words: string) => {
    if (!words || asked.has(words) || asked.size >= QUESTIONS) return;
    asked.add(words);
    const got = await ask(words).catch((e) => {
      // (The known songs alone would have no words and no length, and be kept so for a day.)
      if (asked.size === 1) throw e;
      return [];
    });
    if (Array.isArray(got)) rows.push(...got.filter((r) => typeof r?.id !== 'number' || !rows.some((x) => (x as { id?: number }).id === r.id)));
  };
  await more(q);
  // The likeliest of the known songs, when its covers crowd it out of the answer, or what was typed isn't its spelling (somebody's "Bohemian Rapsody" is there too).
  const first = known[0];
  if (first && !guessesFrom(rows, q, [first]).some((g) => g.seconds !== null && bare(g.title) === bare(first.title) && first.by.some((p) => people(g.artist).includes(key(p).replace(/^the /, ''))))) await more(`${first.artist} ${first.title}`.toLowerCase());
  const plain = plainQuery(q);
  if (!guessesFrom(rows, q, known).length) await more(plain);
  if (!known.length && !named(guessesFrom(rows, q)[0], plain || q)) for (const other of respelt(plain || q)) await more(other);
  // (What was typed in Devanagari is often there in Latin letters only.)
  const songs = guessesFrom(rows, q, known);
  const said = latin(q);
  return songs.length || !said ? songs : guessesFrom(rows, said, known);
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
