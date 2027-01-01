/**
 * The songs many people know, to tell which one a few typed words mean: LRCLIB's answers come in no order of fame, and
 * covers crowd the known song out of them. A list that comes with the Worker (knownSongs.data.ts, made by
 * scripts/known_songs.py from Wikidata, CC0), so nobody is asked; looked through as text, because reading it into
 * objects would cost a request more time than it has.
 */
import { plainQuery, type Known } from '../src/lib/guess';
import { apart, latin, sameName, sound, wordsOf } from '../src/lib/spelling';
import { KNOWN } from './knownSongs.data';

const MOST = 3;
/** The words of longer questions aren't tried every way. */
const LONGEST = 14;

/** The lines for a title that sounds like this: "<sound>\t<title>\t<artist>|<artist>\t<fame>". */
function* lines(text: string, words: string[]) {
  const head = `\n${words.map(sound).join(' ')}\t`;
  for (let at = text.indexOf(head); at >= 0; at = text.indexOf(head, at + 1)) yield text.slice(at + head.length, text.indexOf('\n', at + 1)).split('\t');
}

/** The known songs these words may name: a whole title, alone or with (some of) who it is by on either side; the best known first. */
export function knownSongs(q: string, text = KNOWN): Known[] {
  const found = new Map<string, Known & { off: number }>();
  for (const said of [plainQuery(q), latin(q)]) {
    const w = wordsOf(said ?? '');
    if (w.length > LONGEST) continue;
    for (let i = 1; i <= w.length; i++)
      for (const [title, rest] of [[w.slice(0, i), w.slice(i)], ...(i < w.length ? [[w.slice(i), w.slice(0, i)]] : [])]) {
        for (const [name, by, fame] of lines(text, title)) {
          const real = wordsOf(name);
          if (!sameName(title, real)) continue;
          const off = apart(title.join(' '), real.join(' '), 3);
          const artists = wordsOf(by.replaceAll('|', ' '));
          if (!rest.every((r) => r === 'the' || artists.some((a) => a === r || sameName([r], [a])))) continue;
          const all = by.split('|');
          const k = { artist: all[0], title: name, by: all, fame: Number(fame), off };
          const id = `${name}\t${by}`;
          if (!((found.get(id)?.off ?? Infinity) <= off)) found.set(id, k);
        }
      }
  }
  return [...found.values()]
    .sort((a, b) => a.off - b.off || b.fame - a.fame)
    .slice(0, MOST)
    .map(({ off: _, ...k }) => k);
}
