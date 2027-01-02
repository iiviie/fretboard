/** What reference.py wrote of a recording, read back. */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { Heard } from '../../../src/lib/hear/decide';
import type { Told } from '../../../src/lib/hear/listen';
import type { Mat } from '../../../src/lib/hear/num';

const json = (file: string) => JSON.parse(readFileSync(file, 'utf8'));
export const floats = (file: string): Float32Array => {
  const b = readFileSync(file);
  return new Float32Array(b.buffer.slice(b.byteOffset, b.byteOffset + b.length));
};

export function kept(folder: string) {
  const d = json(join(folder, 'd.json')) as Record<string, number | number[]>;
  const table = (k: string): Mat => {
    const [n, w = 1] = d[k] as number[];
    return { n, k: w, v: floats(join(folder, `${k}.bin`)) };
  };
  const heard: Heard = { seconds: d.seconds as number, tune: d.tune as number, rms: table('rms').v, beat: table('beat'), btc_w_n: table('btc_w_n'), two_w_n: table('two_w_n'), chroma_w: table('chroma_w'), bass_w: table('bass_w') };
  return { heard, y: () => floats(join(folder, 'y.bin')), onset: () => table('notes-onset'), told: json(join(folder, 'ear.json')) as Told, cost: json(join(folder, 'cost.json')) as { hear: number; tell: number; notes: number; seconds: number } };
}

/** What differs between two answers, in words; nothing where they are the same. */
export function differs(a: unknown, b: unknown, at = ''): string[] {
  if (Object.is(a, b) || (a === 0 && b === 0)) return [];
  if (a && b && typeof a === 'object' && typeof b === 'object') {
    const keys = new Set([...Object.keys(a), ...Object.keys(b)]);
    return [...keys].flatMap((k) => differs((a as Record<string, unknown>)[k], (b as Record<string, unknown>)[k], `${at}.${k}`));
  }
  return [`${at}: ${JSON.stringify(a)} for ${JSON.stringify(b)}`];
}
