/**
 * FRETBOARD_SEPARATOR: the 4-stem split's file type and which split counts follow the separator,
 * and a split made by the other separator is never used (so it is made again).
 */
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, describe, expect, it, vi } from 'vitest';

const cache = mkdtempSync(join(tmpdir(), 'separator-'));
afterAll(() => rmSync(cache, { recursive: true, force: true }));

async function audioWith(separator?: string) {
  vi.resetModules();
  process.env.FRETBOARD_CACHE = cache;
  // A lock of our own: a real split elsewhere on the machine must not hold these tests up.
  process.env.FRETBOARD_DEMUCS_LOCK = join(cache, 'demucs.lock');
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

describe('htdemucs-rs 4-stem split', () => {
  it("reads ffmpeg's float-wav decode, not the m4a, and records the separator", async () => {
    const A = await audioWith('rust');
    const sid = 'other-band-b-song';
    mkdirSync(join(cache, 'audio'), { recursive: true });
    // A real (tiny) AAC-LC m4a, so the ffmpeg decode runs for real.
    const m4a = join(cache, 'audio', `${sid}.m4a`);
    const wavOf = join(cache, 'tone.wav');
    const { execFileSync } = await import('node:child_process');
    execFileSync('ffmpeg', ['-v', 'error', '-y', '-f', 'lavfi', '-i', 'sine=frequency=440:duration=1', '-ac', '2', '-c:a', 'aac', m4a], { env: { ...process.env, PATH: `/opt/homebrew/bin:/usr/local/bin:${process.env.PATH}` } });
    // A stand-in htdemucs-rs: logs its arguments and writes the four flacs where the real one would.
    const log = join(cache, 'args.txt');
    const bin = join(cache, 'fake-htdemucs-rs');
    writeFileSync(bin, `#!/bin/sh\necho "$@" > ${log}\nfor a; do [ "$prev" = "-o" ] && o=$a; prev=$a; in=$a; done\nd=$o/htdemucs/$(basename "$in" .wav)\nmkdir -p $d && for s in vocals drums bass other; do echo x > $d/$s.flac; done\nhead -c 4 "$in" > ${wavOf}\n`);
    chmodSync(bin, 0o755);
    process.env.FRETBOARD_HTDEMUCS_RS = bin;
    process.env.FRETBOARD_HTDEMUCS_WEIGHTS = join(cache, 'weights');
    const stems = await A.ensureStems(sid);
    expect(stems.sort()).toEqual(['bass', 'drums', 'other', 'vocals']);
    const args = readFileSync(log, 'utf8').trim().split(' ');
    expect(args.slice(0, 3)).toEqual(['separate', '-n', 'htdemucs']);
    expect(args).toContain('--flac');
    expect(args[args.length - 1]).toMatch(new RegExp(`/${sid}\\.wav$`));
    expect(readFileSync(wavOf, 'utf8')).toBe('RIFF'); // it was given a wav
    expect(existsSync(args[args.length - 1])).toBe(false); // and the wav was removed afterwards
    const sep = JSON.parse(readFileSync(join(cache, 'stems', 'htdemucs', sid, 'separated.json'), 'utf8'));
    expect(sep).toMatchObject({ separator: 'htdemucs-rs', model: 'htdemucs', device: 'cpu', format: 'flac', shifts: 2, seed: 0 });
  });
});

describe('htdemucs-rs ensemble', () => {
  it('one run on the float-wav decode makes both stem sets, each recorded as the ensemble', async () => {
    const A = await audioWith('rust-ensemble');
    expect(A.SEPARATOR).toBe('htdemucs-rs-ensemble');
    expect(A.STEM4_EXT).toBe('flac');
    const sid = 'third-band-c-song';
    mkdirSync(join(cache, 'audio'), { recursive: true });
    const m4a = join(cache, 'audio', `${sid}.m4a`);
    const { execFileSync } = await import('node:child_process');
    execFileSync('ffmpeg', ['-v', 'error', '-y', '-f', 'lavfi', '-i', 'sine=frequency=330:duration=1', '-ac', '2', '-c:a', 'aac', m4a], { env: { ...process.env, PATH: `/opt/homebrew/bin:/usr/local/bin:${process.env.PATH}` } });
    const log = join(cache, 'ens-args.txt');
    const bin = join(cache, 'fake-htdemucs-rs-ens');
    // Counts its runs, logs its arguments, writes the two folders the real one writes.
    writeFileSync(bin, `#!/bin/sh\necho "$@" >> ${log}\nfor a; do [ "$prev" = "-o" ] && o=$a; prev=$a; in=$a; done\nn=$(basename "$in" .wav)\nmkdir -p $o/htdemucs/$n $o/htdemucs_6s/$n\nfor s in vocals drums bass other; do echo x > $o/htdemucs/$n/$s.flac; done\nfor s in vocals drums bass guitar piano other; do echo x > $o/htdemucs_6s/$n/$s.flac; done\n`);
    chmodSync(bin, 0o755);
    process.env.FRETBOARD_HTDEMUCS_RS = bin;
    process.env.FRETBOARD_HTDEMUCS_WEIGHTS = join(cache, 'weights');
    expect((await A.ensureStems(sid)).sort()).toEqual(['bass', 'drums', 'other', 'vocals']);
    // The 6-stem set came from the same run: asking again runs nothing.
    expect((await A.ensureStems(sid)).length).toBe(4);
    const runs = readFileSync(log, 'utf8').trim().split('\n');
    expect(runs.length).toBe(1);
    const args = runs[0].split(' ');
    expect(args.slice(0, 3)).toEqual(['separate', '-n', 'ensemble']);
    expect(args.join(' ')).toContain('--shifts 0');
    expect(args.join(' ')).toContain('--clip-mode clamp --clip-mode-4 rescale');
    expect(args[args.length - 1]).toMatch(new RegExp(`/${sid}\\.wav$`));
    for (const set of ['htdemucs', 'htdemucs_6s']) {
      const sep = JSON.parse(readFileSync(join(cache, 'stems', set, sid, 'separated.json'), 'utf8'));
      expect(sep).toMatchObject({ separator: 'htdemucs-rs-ensemble', shifts: 0, seed: 0, device: 'cpu' });
    }
    expect(A.stemStatus(sid).state).toBe('none'); // stems split, but the mixer file is still to make
  });

  it('FRETBOARD_ENSEMBLE_4=htdemucs (the hybrid) and FRETBOARD_DEMUCS_SEED reach the one run and its records', async () => {
    process.env.FRETBOARD_ENSEMBLE_4 = 'htdemucs';
    process.env.FRETBOARD_DEMUCS_SEED = '2';
    process.env.FRETBOARD_ENSEMBLE_CHORDS = '6s';
    try {
      const A = await audioWith('rust-ensemble');
      const sid = 'third-band-hybrid';
      mkdirSync(join(cache, 'audio'), { recursive: true });
      const { execFileSync } = await import('node:child_process');
      execFileSync('ffmpeg', ['-v', 'error', '-y', '-f', 'lavfi', '-i', 'sine=frequency=330:duration=1', '-ac', '2', '-c:a', 'aac', join(cache, 'audio', `${sid}.m4a`)], { env: { ...process.env, PATH: `/opt/homebrew/bin:/usr/local/bin:${process.env.PATH}` } });
      const log = join(cache, 'hyb-args.txt');
      const bin = join(cache, 'fake-htdemucs-rs-hyb');
      writeFileSync(bin, `#!/bin/sh\necho "$@" >> ${log}\nfor a; do [ "$prev" = "-o" ] && o=$a; prev=$a; in=$a; done\nn=$(basename "$in" .wav)\nmkdir -p $o/htdemucs/$n $o/htdemucs_6s/$n\nfor s in vocals drums bass other; do echo x > $o/htdemucs/$n/$s.flac; done\nfor s in vocals drums bass guitar piano other; do echo x > $o/htdemucs_6s/$n/$s.flac; done\n`);
      chmodSync(bin, 0o755);
      process.env.FRETBOARD_HTDEMUCS_RS = bin;
      process.env.FRETBOARD_HTDEMUCS_WEIGHTS = join(cache, 'weights');
      expect((await A.ensureStems(sid)).length).toBe(4);
      const runs = readFileSync(log, 'utf8').trim().split('\n');
      expect(runs.length).toBe(1);
      expect(runs[0]).toContain('--seed 2');
      expect(runs[0]).toContain('--ensemble-4 htdemucs');
      expect(runs[0]).toContain('--ensemble-own-6s');
      const four = JSON.parse(readFileSync(join(cache, 'stems', 'htdemucs', sid, 'separated.json'), 'utf8'));
      const six = JSON.parse(readFileSync(join(cache, 'stems', 'htdemucs_6s', sid, 'separated.json'), 'utf8'));
      expect(four).toMatchObject({ model: 'htdemucs (from the ensemble run)', seed: 2 });
      expect(six).toMatchObject({ model: 'ensemble (htdemucs + htdemucs_6s)', seed: 2, chords: "htdemucs_6s' own stems (htdemucs_6s.own)" });
    } finally {
      delete process.env.FRETBOARD_ENSEMBLE_4;
      delete process.env.FRETBOARD_DEMUCS_SEED;
      delete process.env.FRETBOARD_ENSEMBLE_CHORDS;
    }
  });
});

describe('FRETBOARD_NO_DOWNLOAD', () => {
  it('refuses recording downloads before running anything', async () => {
    const A = await audioWith();
    process.env.FRETBOARD_NO_DOWNLOAD = '1';
    try {
      await expect(A.downloadTrack('x-y', 'https://soundcloud.com/a/b', { duration: 1, source: { title: '', uploader: '', url: '' } })).rejects.toThrow(/download refused/);
      await expect(A.downloadYouTube('https://www.youtube.com/watch?v=x', cache, 'k')).rejects.toThrow(/download refused/);
    } finally {
      delete process.env.FRETBOARD_NO_DOWNLOAD;
    }
  });
});
