/**
 * Words as people write them down hold more than what is sung: "[Chorus]", "Verse 1:", "(Repeat to fade)", who wrote or typed them, where they were copied from.
 * None of that is a lyric, so no page shows it. Only what is surely no lyric goes; a line in doubt stays.
 */

const PART = String.raw`(?:intro|outro|verse|(?:pre[- ]?)?chorus|bridge|refrain|coda|interlude|instrumental|solo)`;
const KIND = String.raw`(?:\d+(?:st|nd|rd|th)|first|second|third|last|final|repeat|long|short|lead|guitar|sax(?:ophone)?|piano|organ|drum|harmonica|steel|and|&|,|-)`;
const NAMES = String.raw`(?:${KIND}\s*)*${PART}s?(?:\s*(?:\d+|break|repeat|,|-|&|and|${PART}))*`;
/** A part's name as a line of its own. */
const NAME = new RegExp(String.raw`^${NAMES}$`, 'i');
/** …and some that are told from a lyric only by how they stand: "Rap:", "(Lead)". */
const MARKED = /^(?:rap|hook|break|recitation|spoken|lead|fade(?:s|[ -]?(?:in|out))?)$/i;
const BEFORE = new RegExp(String.raw`^(?:${PART}|rap|recitation)\s*\d*\s*:\s*`, 'i');
/** What to do, not what to sing: at a line's end, or all of it. */
const REPEAT = /[\s.…'"]*\(\s*(?:repeat(?:s|ed)?\b(?=\s*(?:\)|$|and|to|till?|until|chorus|verse|intro|x|\d))[^)]*|fades?(?:[ -]?out)?)\s*\)?\s*$/i;
const FADE = /(?:^|[\s.…]+)&\s*fades?\W*$|\s*:\s*fade (?:in|out|to silence)\s*:?\s*$/i;
const TIMES = /\s*[([]?(?:\bx\s?\d{1,2}|\b\d{1,2}\s?x)\b[)\]]?\W*$/i;
const NOTE = /^\((?:backing|background)\b.*\b(?:heard|continues?|throughout)\b/i;
const CREDIT = /top ?40 ?db|\blyrics? (?:site|courtesy|by|from)\b|https?:|\bwww\.|\b[\w-]+\.(?:com|net|org)\b|\b(?:transcribed|submitted|corrected) by\b|^peaked at (?:#|no)|all rights reserved/i;
/** Only at the beginning or the end: in the middle somebody may sing it. */
const AT_ENDS = /^\W*(?:(?:words|lyrics|music|written|composed)(?: (?:and|&) (?:words|lyrics|music|written|composed))* by|(?:from|by|artist|album|title)\s*:)|^\([A-Z][\w.' -]+(?:\/[A-Z][\w.' -]+)+\)$|^traduire en |^translate to |翻[譯译]/i;

const bare = (s: string) => s.toLowerCase().normalize('NFKD').replace(/[\u0300-\u036f'’]/g, '').replace(/[^\p{L}\p{N}]+/gu, ' ').trim().replace(/^the /, '');
const worded = (s: string) => /[\p{L}\p{N}]/u.test(s);

function cleaned(line: string): string {
  let l = line.replace(/\[[^\]]*\]|\{\s*x?\s?\d+\s?x?\s*\}|\uFFFC/gi, ' ').replace(/^(?:\s*\{[^}]*\})+\s*$/, ' ').replace(/\s+/g, ' ').trim();
  if (CREDIT.test(l) || NOTE.test(l)) return '';
  l = l.replace(FADE, '').replace(REPEAT, '').replace(BEFORE, '').replace(TIMES, '').trim();
  const core = l.replace(/^[\s.…:*(-]+|[\s.…:*)-]+$/g, '');
  if (NAME.test(core) || (MARKED.test(core) && /^\(.*\)$|:$/.test(l))) return '';
  return worded(l) ? l : '';
}

/** The same lines, each with only what is sung in it: "" where nothing is. `of`: whose words they are, as a heading may say that first. */
export function onlySung(lines: string[], of?: { title: string; artist: string }): string[] {
  const out = lines.map(cleaned);
  const full = lines.flatMap((l, i) => (worded(l) ? [i] : []));
  const ends = [...full.slice(0, 3), ...full.slice(-3)];
  for (const i of ends) if (AT_ENDS.test(lines[i].trim())) out[i] = '';
  const last = full[full.length - 1];
  if (last !== undefined && /^\W*end\W*$/i.test(lines[last])) out[last] = '';
  // A heading: title and artist, or the artist; the title alone only with a list of credits or in capitals, as a song may well begin with it.
  if (of) {
    const [title, artist] = [bare(of.title), bare(of.artist)];
    const credits = ends.filter((i) => CREDIT.test(lines[i]) || AT_ENDS.test(lines[i].trim()));
    const named = credits.map((i) => bare(lines[i].replace(/^.*?(?:\bby\b|:)/i, '')));
    const loud = (s: string) => s === s.toUpperCase();
    const talks = !loud(lines.slice(1).join(' '));
    // (All over the artist's name is heading too.)
    const top = full.slice(0, 6);
    const says = [artist, `${title} ${artist}`, `${artist} ${title}`, ...named];
    const under = artist === title ? -1 : top.reduce((at, i, k) => (says.includes(bare(lines[i])) ? k : at), -1);
    for (const i of top.slice(0, under + 1)) out[i] = '';
    const first = full[0];
    if (first !== undefined && bare(lines[first]) === title && (credits.length || (loud(lines[first]) && talks))) out[first] = '';
  }
  return out;
}
