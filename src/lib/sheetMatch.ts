/**
 * Which search result is the same song as a tab: its artist AND its title must match, after the
 * same lower-casing the search page groups by, plus forgiving what tabs and recordings add to a
 * title: a parenthetical or bracketed note ("(MTV Unplugged)", "[Live]"), a trailing "tab",
 * "tabs", "chords" or "ver 2", "&" for "and", punctuation and spacing. Another song by the same
 * artist never counts: no match is better than the wrong song's chords and words.
 */

/** A title or artist reduced to what identifies it. */
export function normSong(s: string): string {
  let t = s.toLowerCase().replace(/&/g, ' and ');
  // Notes in brackets anywhere ("(live)", "[acoustic]", "(feat. x)"), then trailing kinds and versions.
  t = t.replace(/\([^)]*\)|\[[^\]]*\]/g, ' ');
  t = t.replace(/\b(official|acoustic|live|tabs?|chords?|bass|ukulele|ver(sion)?\.?\s*\d+)\s*$/g, ' ');
  t = t.replace(/\s+-\s+.*$/, ' '); // "Song - Live at …"
  t = t.normalize('NFKD').replace(/[̀-ͯ]/g, '');
  t = t.replace(/['’`]/g, '').replace(/[^a-z0-9]+/g, ' ').trim();
  // A leading "the" is often dropped from artists.
  return t.replace(/^the /, '');
}

/**
 * Ultimate Guitar files film, TV and game songs under catch-all artists ("Misc Soundtrack",
 * "Misc Television", "Misc Cartoons"…) with the work's name in the title: "Yeh Jawaani Hai
 * Deewani - Ilahi". Such a sheet names no artist, so it is this song when one of its title's
 * dash-separated parts is this title.
 */
function miscTitleMatches(g: { artist: string; song: string }, t: string): boolean {
  if (!/^misc\b/.test(normSong(g.artist))) return false;
  return g.song.split(/\s+[-–—]\s+/).some((part) => normSong(part) === t);
}

/**
 * The first group (search order: best first) that is this song by this artist, or null. Only when
 * no group names this artist does a catch-all "Misc …" group with this title count.
 */
export function matchSong<G extends { artist: string; song: string }>(groups: G[], artist: string, title: string): G | null {
  const a = normSong(artist);
  const t = normSong(title);
  if (!a || !t) return null;
  return groups.find((g) => normSong(g.artist) === a && normSong(g.song) === t) ?? groups.find((g) => miscTitleMatches(g, t)) ?? null;
}
