/**
 * FRETBOARD_SEPARATOR: the 4-stem split's file type and which split counts follow the separator,
 * and a split made by the other separator is never used (so it is made again).
 */
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, describe, expect, it, vi } from 'vitest';

const cache = mkdtempSync(join(tmpdir(), 'separator-'));
afterAll(() => rmSync(cache, { recursive: true, force: true }));

async function audioWith(separator?: string) {
  vi.resetModules();
  process.env.FRETBOARD_CACHE = cache;
  if (separator) process.env.FRETBOARD_SEPARATOR = separator;
  else delete process.env.FRETBOARD_SEPARATOR;
  return import('./audio');
}

const id = 'some-band-a-song';
const four = join(cache, 'stems', 'htdemucs', id);
const put = (f: string, body = 'x') => writeFileSync(join(four, f), body);

describe('separator switch', () => {
  it('Demucs (default): the mp3 split', async () => {
    mkdirSync(four, { recursive: true });
    for (const s of ['vocals', 'drums', 'bass', 'other']) put(`${s}.mp3`);
    put('separated.json', JSON.stringify({ model: 'htdemucs', device: 'mps' }));
    const A = await audioWith();
    expect(A.SEPARATOR).toBe('demucs');
    expect(A.appAlignerStems(id).vocals).toBe(join(four, 'vocals.mp3'));
    expect(A.audioFile(id, 'vocals')).toEqual({ file: join(four, 'vocals.mp3'), type: 'audio/mpeg' });
  });

  it('htdemucs-rs: flac, and never a split Demucs made', async () => {
    const A = await audioWith('rust');
    expect(A.SEPARATOR).toBe('htdemucs-rs');
    expect(A.STEM4_EXT).toBe('flac');
    // Only Demucs' mp3 split there: nothing to use.
    expect(A.appAlignerStems(id)).toEqual({});
    for (const s of ['vocals', 'drums', 'bass', 'other']) put(`${s}.flac`);
    // flacs without htdemucs-rs' separated.json (an interrupted split, or Demucs'): still nothing.
    expect(A.appAlignerStems(id)).toEqual({});
    put('separated.json', JSON.stringify({ separator: 'htdemucs-rs', model: 'htdemucs', device: 'cpu' }));
    expect(A.appAlignerStems(id)).toEqual({ vocals: join(four, 'vocals.flac'), other: join(four, 'other.flac'), bass: join(four, 'bass.flac') });
    expect(A.audioFile(id, 'drums')).toEqual({ file: join(four, 'drums.flac'), type: 'audio/flac' });
    // And back on Demucs, htdemucs-rs' split is not taken for Demucs'.
    const D = await audioWith();
    expect(D.appAlignerStems(id)).toEqual({});
  });

  it("htdemucs-rs' progress line is read like Demucs' tqdm", async () => {
    const A = await audioWith();
    expect(A.demucsProgress('\r 42%|████      | 122.9/292.5 [00:41<00:57,   2.97seconds/s]')).toBeCloseTo(122.9 / 292.5, 6);
    expect(A.demucsProgress('\r  0%|          | 0.0/46.8 [00:00<?,   0.00seconds/s]\r 12%|█         | 5.8/46.8 [00:03<00:23,   1.74seconds/s]')).toBeCloseTo(5.8 / 46.8, 6);
  });
});
