/**
 * How sure of a song, all through, its listener has to be: under HARDLY it gets no page, under SURELY its page says that many chords
 * may be wrong. Chord by chord its sureness says little, but of a whole song it does: of 268 songs and takes with known chords the 189
 * from 0.8 up have 12% of their time in chords that would sound wrong, the 77 from 0.6 to 0.8 have 25%, wherever between, and the two under it 43%
 * (docs/song-pipeline.md, "A song by ear alone"). That was with separated parts. Without them, as a browser hears, 0.8 missed 22 of the 59 songs that are wrong for over a
 * quarter of their time; under ALONE it is said of 47 of them, and of 67 that are less wrong (docs/song-pipeline.md, "In the browser").
 */
import type { Ear } from '../ear';

export const SURELY = 0.8;
export const ALONE = 0.84;
export const HARDLY = 0.6;
/** How sure the listener is of a song: of each chord, for as long as it sounds. Pure. */
export function howSure(ear: Pick<Ear, 'chords'>): number {
  const told = ear.chords.filter((c) => c.chord !== 'N');
  const long = told.reduce((n, c) => n + c.end - c.t, 0);
  return long ? told.reduce((n, c) => n + (c.end - c.t) * c.sure, 0) / long : 0;
}
