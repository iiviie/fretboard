/**
 * Placing a song's words line by line, for a recording that no shift of all of them alike goes with: another cut, a verse
 * left out, a chorus once more, a free tempo. A recogniser hears the voice part (scripts/words_hear.py), and the lines of
 * each of LRCLIB's versions of the song are laid along what it heard (scripts/words_place.py); the version that goes best
 * is the one the page asks for, by its number.
 *
 * What was heard are words: it stays in this machine's .cache. What comes out of here are numbers.
 */
import { existsSync, mkdirSync, readFileSync, renameSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import type { EarWords } from '../../src/lib/ear';
import { CACHE, fileSha256, PYTHON, run, runPython } from '../audio';
import { lrclibVersions, type LrcResult } from '../sources';

/** What scripts/words_place.py says of one version. */
export interface Placed {
  /** As EarWords has them, the words' own times with them. */
  at: [number, number, number, number[]?][];
  /** The lines that are sung, each once. */
  sung: number[];
  /** Stretches of lines with one shift: [first, last, shift, lines, those clearly heard]. */
  runs: number[][];
  /** The share of the singing that is under the lines. */
  voiced: number;
  /** How far lines next to each other are off from the times they have to each other (the median, in seconds). */
  uneven: number;
}

/** A page with fewer lines than this, or with more of the singing under none of them, says less than bars do. */
const LINES = 6;
const VOICED = 0.6;
/** Versions this close are alike: the recording's length decides, then the older one. */
const ALIKE = 0.03;

const worth = (p: Placed, lines: number) => p.voiced + 0.2 * (p.sung.length / lines) - 0.03 * (p.runs.length - 1) - 0.2 * Math.min(1, p.uneven);

/** The version that goes best with the recording, or null when none goes well enough. */
export function bestPlaced<V extends Pick<LrcResult, 'id' | 'durationSec' | 'lines'>>(versions: V[], placed: Placed[], seconds: number): { version: V; placed: Placed } | null {
  const good = versions
    .map((version, i) => ({ version, placed: placed[i], worth: worth(placed[i], version.lines.length) }))
    .filter((x) => x.version.id && x.placed.sung.length >= LINES && x.placed.voiced >= VOICED);
  const top = Math.max(...good.map((x) => x.worth));
  const off = (v: V) => Math.abs((v.durationSec ?? 1e6) - seconds);
  return good.filter((x) => x.worth >= top - ALIKE).sort((a, b) => off(a.version) - off(b.version) || a.version.id! - b.version.id!)[0] ?? null;
}

const median = (xs: number[]) => [...xs].sort((a, b) => a - b)[Math.floor(xs.length / 2)] ?? 0;

/** As it is kept (src/lib/ear.ts): numbers only. */
export function placedWords(version: Pick<LrcResult, 'id' | 'lines'>, p: Placed): EarWords {
  const shift = Math.round(median(p.at.map(([n, t]) => t - version.lines[n].start)) * 100) / 100;
  return { lines: version.lines.length, first: version.lines[0].start, shift, id: version.id, at: p.at };
}

/** What the recogniser heard in this voice part: as it was kept here, or heard now. */
export async function heardIn(id: string, vocals: string, language: string): Promise<string> {
  const dir = join(CACHE, 'heard');
  const file = join(dir, `${id}.${(await fileSha256(vocals)).slice(0, 16)}.json`);
  if (existsSync(file)) return file;
  mkdirSync(dir, { recursive: true });
  const part = `${file}.part`;
  const { FRETBOARD_WORDS_MODEL: model, FRETBOARD_WORDS_THREADS: threads } = process.env;
  const args = ['scripts/words_hear.py', vocals, part, '--language', language, ...(model ? ['--model', model] : []), ...(threads ? ['--threads', threads] : [])];
  const baked = process.env.FRETBOARD_WORDS_PYTHON;
  try {
    await run(baked ?? 'uv', baked ? args : ['run', '--quiet', '--python', PYTHON, '--with-requirements', 'scripts/requirements-words.txt', 'python', ...args], undefined, 60 * 60_000);
    renameSync(part, file);
  } finally {
    rmSync(part, { force: true });
  }
  return file;
}

/** The language a recogniser should listen for: Hindi where LRCLIB has the song in Devanagari in any version, else English. */
export const languageOf = (versions: Pick<LrcResult, 'lines'>[]): 'hi' | 'en' => (versions.some((v) => v.lines.some((l) => /[\u0900-\u097f]/.test(l.text))) ? 'hi' : 'en');

/** The song's words placed on its voice part, with how that went in a line; null words when they can't be, surely enough. */
export async function placeSong(song: { id: string; artist: string; title: string; seconds: number }, vocals: string): Promise<{ words: EarWords | null; told: string }> {
  const versions = await lrclibVersions(song.artist, song.title, song.seconds);
  if (!versions.length) return { words: null, told: 'LRCLIB has none with times' };
  const heard = await heardIn(song.id, vocals, languageOf(versions));
  const ask = { vocals, heard: JSON.parse(readFileSync(heard, 'utf8')), versions: versions.map((v) => v.lines.map((l) => ({ start: l.start, text: l.text }))) };
  const placed = JSON.parse(await runPython('audio', ['scripts/words_place.py'], JSON.stringify(ask), 20 * 60_000)) as Placed[];
  const best = bestPlaced(versions, placed, song.seconds);
  if (!best) return { words: null, told: `none of ${versions.length} versions goes with it` };
  const { version, placed: p } = best;
  const twice = p.at.length - p.sung.length;
  // (A line that is only a sign for music isn't sung, and isn't missed.)
  const worded = version.lines.filter((l) => /\p{L}/u.test(l.text)).length;
  const told = `${p.sung.length} of ${worded} lines placed${p.sung.length < worded ? `, ${worded - p.sung.length} LEFT OUT` : ''}${twice ? `, ${twice} sung again` : ''}, in ${p.runs.length} stretch${p.runs.length > 1 ? 'es' : ''}; ${Math.round(100 * p.voiced)}% of the singing is under them (LRCLIB ${version.id}, of ${versions.length} versions)`;
  return { words: placedWords(version, p), told };
}
