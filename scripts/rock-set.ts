/**
 * The songs of the Rock Corpus as scripts/old-hits.ts and scripts/rock-words.ts take them: its version 2.1 as it is unpacked (rs200_harmony, rs200_melody,
 * timing_data) and its list of songs (rs200.txt), both from http://rockcorpus.midside.com/ (CC BY 4.0).
 */
import { existsSync, readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { artistOf } from '../server/oldHits/names';
import { movedKeys, readRock } from '../server/oldHits/rock';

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
/**
 * Where the corpus is wrong about a song, by its file's name there, and how that is known (data/rock-corrections.json; docs/rock-keys.md has every song's key and who says so).
 * `by`: its keys are moved by so many half steps, to where the record sounds. `take`: the other author's version, where his is the nearer to the record. `out`: it is
 * left out, since nobody could be found to say what is right.
 */
export interface Correction {
  title: string;
  by?: number;
  take?: 'tdc';
  out?: true;
  why: string;
  proof?: string;
}
export const corrections = (): Record<string, Correction> => JSON.parse(readFileSync(resolve(import.meta.dirname, '../data/rock-corrections.json'), 'utf8'));
const text = (path: string) => (existsSync(path) ? readFileSync(path, 'utf8') : null);

export function rockSongs(folder: string, list: string, put: Record<string, Correction> = corrections()): RockSong[] {
  const songs = readFileSync(list, 'utf8')
    .split(/\r?\n/)
    .filter((l) => l.trim())
    .map((line) => {
      const [name, , title, artist, year] = line.split('\t').map((x) => x.replace(/^"|"$/g, '').trim());
      const file = FILES[name] ?? name;
      const is = { file, title: title.replace('Miind', 'Mind'), artist: artistOf(artist).replace(/ and /g, ' & '), year: Number(year) };
      // Of the two who wrote each song down the first: his parts have names, and he is the nearer to McGill's people where they have the song too.
      const har = text(join(folder, 'rs200_harmony', `${file}_${put[file]?.take ?? 'dt'}.har`));
      const tim = text(join(folder, 'timing_data', `${TIMES[file] ?? file}.tim`));
      const mel = text(join(folder, 'rs200_melody', `${file}_dt.mel`)) ?? text(join(folder, 'rs200_melody', `${file}_tdc.mel`));
      if (put[file]?.out) return { ...is, song: null, why: put[file].why };
      if (!har || !tim) return { ...is, song: null, why: 'no harmony or no times' };
      try {
        return { ...is, song: readRock(movedKeys(har, put[file]?.by ?? 0), tim, mel) };
      } catch (e) {
        return { ...is, song: null, why: (e as Error).message };
      }
    });
  const lost = Object.keys(put).filter((f) => !songs.some((s) => s.file === f));
  if (lost.length) throw new Error(`corrections of no song: ${lost.join(', ')}`);
  return songs;
}
