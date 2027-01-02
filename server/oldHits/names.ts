/**
 * What the songs of the McGill Billboard set are called (its index, billboard-2.0-index.csv): as the charts had them, put right where the
 * file lost a sign or says more than the name. The same song under two entries is one.
 */
export interface IndexRow {
  id: string;
  year: number;
  title: string;
  artist: string;
}

/** A line of CSV with quoted fields. */
function fields(line: string): string[] {
  return [...line.matchAll(/(?:^|,)(?:"((?:[^"]|"")*)"|([^,]*))/g)].map((m) => (m[1] !== undefined ? m[1].replace(/""/g, '"') : m[2]));
}

/** "Don t", "Somebody s", "Goin  Down": the apostrophes were lost. */
const apostrophes = (s: string) =>
  s
    .replace(/\b([A-Za-z]+) (t|s|m|re|ll|ve|d)(?= |$)/g, "$1'$2")
    .replace(/in {2}(?=\S)/g, "in' ")
    .replace(/\s+/g, ' ')
    .trim();

export const titleOf = (s: string) => apostrophes(s).replace(/ \(From [^)]*\)$/i, '');
export const artistOf = (s: string) =>
  apostrophes(s)
    .replace(/,(?=\S)/g, ' & ')
    .replace(/ \(With ([^)]*)\)$/i, ' & $1')
    .replace(/ With (?=[A-Z])/, ' & ')
    .replace(/^Abba$/, 'ABBA');

/** The entries that have a song, by their number. */
export function readIndex(csv: string): Map<string, IndexRow> {
  const out = new Map<string, IndexRow>();
  for (const line of csv.split(/\r?\n/).slice(1)) {
    const [id, date, , , title, artist] = fields(line);
    if (title && artist) out.set(id, { id, year: Number(date.slice(0, 4)), title: titleOf(title), artist: artistOf(artist) });
  }
  return out;
}

const plain = (s: string) => s.normalize('NFKD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/\([^)]*\)/g, ' ').replace(/&/g, ' and ').replace(/\bin\b'?/g, 'ing').replace(/[^a-z0-9]+/g, ' ').trim();
/** Two entries with the same one are the same song: "The" and what stands in brackets don't tell songs apart. */
export const sameSong = (r: Pick<IndexRow, 'title' | 'artist'>) => `${plain(r.artist).replace(/^the /, '')}|${plain(r.title) || r.title.toLowerCase()}`;
/** "James Brown & The Famous Flames" → james brown, famous flames. */
const artistsIn = (s: string) => s.split(/\s*(?:&|,|\/|\band\b|\bwith\b|\bfeat(?:uring|\.)?)\s*/i).map((x) => plain(x).replace(/^the /, '')).filter(Boolean);
/** Whether two names mean the same artist: one of those named in the one is, whole, named in the other. */
export const sameArtist = (a: string, b: string): boolean => {
  const names = new Set(artistsIn(a));
  return artistsIn(b).some((x) => names.has(x));
};
