/**
 * The songs of the Rock Corpus as scripts/old-hits.ts and scripts/rock-words.ts take them: its version 2.1 as it is unpacked (rs200_harmony, rs200_melody,
 * timing_data) and its list of songs (rs200.txt), both from http://rockcorpus.midside.com/ (CC BY 4.0).
 */
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { artistOf } from '../server/oldHits/names';
import { readRock } from '../server/oldHits/rock';

export interface RockSong {
  file: string;
  title: string;
  artist: string;
  year: number;
  /** Null, and why, where its files don't go together. */
  song: ReturnType<typeof readRock> | null;
  why?: string;
}
/** Files that have another name than the list gives, and its one slip of the pen. */
const FILES: Record<string, string> = { blue_suede_shoes_perkins: 'blue_suede_shoes', georgia_on_my_miind: 'georgia_on_my_mind', in_the_still_of_the_nite: 'in_the_still_of_the_night', brown_eyed_girl: 'brown-eyed_girl' };
const TIMES: Record<string, string> = { 'brown-eyed_girl': 'brown_eyed_girl', youve_lost_that_lovin_feelin: 'youve_got_that_lovin_feelin' };
const text = (path: string) => (existsSync(path) ? readFileSync(path, 'utf8') : null);

export function rockSongs(folder: string, list: string): RockSong[] {
  return readFileSync(list, 'utf8')
    .split(/\r?\n/)
    .filter((l) => l.trim())
    .map((line) => {
      const [name, , title, artist, year] = line.split('\t').map((x) => x.replace(/^"|"$/g, '').trim());
      const file = FILES[name] ?? name;
      const is = { file, title: title.replace('Miind', 'Mind'), artist: artistOf(artist).replace(/ and /g, ' & '), year: Number(year) };
      // Of the two who wrote each song down the first: his parts have names, and he is the nearer to McGill's people where they have the song too.
      const har = text(join(folder, 'rs200_harmony', `${file}_dt.har`));
      const tim = text(join(folder, 'timing_data', `${TIMES[file] ?? file}.tim`));
      const mel = text(join(folder, 'rs200_melody', `${file}_dt.mel`)) ?? text(join(folder, 'rs200_melody', `${file}_tdc.mel`));
      if (!har || !tim) return { ...is, song: null, why: 'no harmony or no times' };
      try {
        return { ...is, song: readRock(har, tim, mel) };
      } catch (e) {
        return { ...is, song: null, why: (e as Error).message };
      }
    });
}
