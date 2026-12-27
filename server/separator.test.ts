/**
 * FRETBOARD_SEPARATOR: verifies demucs, htdemucs-rs (rust), rust-ensemble, kimmega and mega
 * stem separation paths, cache isolation between separators, and FRETBOARD_NO_DOWNLOAD.
 */
import { execFileSync } from 'node:child_process';
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, describe, expect, it, vi } from 'vitest';

const cache = mkdtempSync(join(tmpdir(), 'separator-'));
afterAll(() => rmSync(cache, { recursive: true, force: true }));

const FFMPEG_ENV = { ...process.env, PATH: `/opt/homebrew/bin:/usr/local/bin:${process.env.PATH}` };

async function audioWith(separator?: string, extraEnv: Record<string, string | undefined> = {}) {
  vi.resetModules();
  process.env.FRETBOARD_CACHE = cache;
  process.env.FRETBOARD_DEMUCS_LOCK = join(cache, 'demucs.lock');
  if (separator) process.env.FRETBOARD_SEPARATOR = separator;
  else delete process.env.FRETBOARD_SEPARATOR;
  for (const [k, v] of Object.entries(extraEnv)) {
    if (v === undefined) delete process.env[k];
    else process.env[k] = v;
  }
  return import('./audio');
}

function makeToneM4a(sid: string) {
  mkdirSync(join(cache, 'audio'), { recursive: true });
  const m4a = join(cache, 'audio', `${sid}.m4a`);
  execFileSync('ffmpeg', ['-v', 'error', '-y', '-f', 'lavfi', '-i', 'sine=frequency=440:duration=1', '-ac', '2', '-c:a', 'aac', m4a], { env: FFMPEG_ENV });
  return m4a;
}

const id = 'some-band-a-song';
const four = join(cache, 'stems', 'htdemucs', id);
const put = (f: string, body = 'x') => writeFileSync(join(four, f), body);

describe('separator switch', () => {
  it('Demucs (default in tests): the mp3 split', async () => {
    mkdirSync(four, { recursive: true });
    for (const s of ['vocals', 'drums', 'bass', 'other']) put(`${s}.mp3`);
    put('separated.json', JSON.stringify({ model: 'htdemucs', device: 'mps' }));
    const A = await audioWith();
    expect(A.SEPARATOR).toBe('demucs');
    expect(A.appAlignerStems(id).vocals).toBe(join(four, 'vocals.mp3'));
    expect(A.audioFile(id, 'vocals')).toEqual({ file: join(four, 'vocals.mp3'), type: 'audio/mpeg' });
  });

  it('htdemucs-rs: flac, and never uses a split Demucs made', async () => {
    const A = await audioWith('rust');
    expect(A.SEPARATOR).toBe('htdemucs-rs');
    expect(A.STEM4_EXT).toBe('flac');
    expect(A.appAlignerStems(id)).toEqual({});
    for (const s of ['vocals', 'drums', 'bass', 'other']) put(`${s}.flac`);
    expect(A.appAlignerStems(id)).toEqual({});
    put('separated.json', JSON.stringify({ separator: 'htdemucs-rs', model: 'htdemucs', device: 'cpu' }));
    expect(A.appAlignerStems(id)).toEqual({ vocals: join(four, 'vocals.flac'), other: join(four, 'other.flac'), bass: join(four, 'bass.flac') });
    expect(A.audioFile(id, 'drums')).toEqual({ file: join(four, 'drums.flac'), type: 'audio/flac' });
    const D = await audioWith();
    expect(D.appAlignerStems(id)).toEqual({});
  });

  it("htdemucs-rs' progress line is parsed like Demucs' tqdm", async () => {
    const A = await audioWith();
    expect(A.demucsProgress('\r 42%|████      | 122.9/292.5 [00:41<00:57,   2.97seconds/s]')).toBeCloseTo(122.9 / 292.5, 6);
    expect(A.demucsProgress('\r 50%|█████     | 1.5/3.0 [00:03<00:03,   0.55seconds/s]')).toBeCloseTo(0.5, 6);
  });
});

describe('htdemucs-rs kimmega', () => {
  it('runs one kimmega --fast pass on ffmpeg float-wav decode, writes 6 flacs, and prefers guitar.flac for aligner', async () => {
    const sid = 'kimmega-test-song';
    makeToneM4a(sid);
    const log = join(cache, 'kimmega-args.txt');
    const wavHeader = join(cache, 'kimmega-wav.txt');
    const bin = join(cache, 'fake-htdemucs-rs-kimmega');
    writeFileSync(
      bin,
      `#!/bin/sh
echo "$@" >> ${log}
for a; do [ "$prev" = "-o" ] && o=$a; prev=$a; in=$a; done
n=$(basename "$in" .wav)
mkdir -p "$o/kimmega/$n"
for s in vocals drums bass guitar piano other; do echo x > "$o/kimmega/$n/$s.flac"; done
head -c 4 "$in" > ${wavHeader}
`,
    );
    chmodSync(bin, 0o755);
    const weights = join(cache, 'weights-km');
    mkdirSync(weights, { recursive: true });
    const A = await audioWith('kimmega', {
      FRETBOARD_HTDEMUCS_RS: bin,
      FRETBOARD_HTDEMUCS_WEIGHTS: weights,
      FRETBOARD_KIMMEGA_FAST: '1',
      FRETBOARD_HTDEMUCS_QUANT: undefined,
    });
    expect(A.SEPARATOR).toBe('htdemucs-rs-kimmega');
    expect(A.STEM4_EXT).toBe('flac');
    const stems = await A.ensureStems(sid);
    expect(stems.sort()).toEqual(['bass', 'drums', 'other', 'vocals']);
    // Second call uses cache, runs nothing.
    expect((await A.ensureStems(sid)).length).toBe(4);
    const runs = readFileSync(log, 'utf8').trim().split('\n');
    expect(runs.length).toBe(1);
    expect(runs[0]).toContain('separate -n kimmega');
    expect(runs[0]).toContain('--flac --clip-mode clamp --fast');
    expect(runs[0]).not.toContain('--shifts');
    expect(readFileSync(wavHeader, 'utf8')).toBe('RIFF');
    // Aligner reads kimmega's clean guitar.flac for `other` and vocals.flac for `vocals`.
    const aligner = A.appAlignerStems(sid);
    expect(aligner.vocals).toBe(join(cache, 'stems', 'kimmega', sid, 'vocals.flac'));
    expect(aligner.other).toBe(join(cache, 'stems', 'kimmega', sid, 'guitar.flac'));
    expect(aligner.bass).toBe(join(cache, 'stems', 'kimmega', sid, 'bass.flac'));
    expect(A.audioFile(sid, 'guitar')).toEqual({ file: join(cache, 'stems', 'kimmega', sid, 'guitar.flac'), type: 'audio/flac' });
    const sep = JSON.parse(readFileSync(join(cache, 'stems', 'kimmega', sid, 'separated.json'), 'utf8'));
    expect(sep).toMatchObject({ separator: 'htdemucs-rs-kimmega', model: 'kimmega', fast: true, quant: 'f32', format: 'flac' });
  });

  it('mega: Mega 53 alone in one pass, its stems under the names the app uses, in a folder of its own', async () => {
    const sid = 'mega-test-song';
    makeToneM4a(sid);
    const log = join(cache, 'mega-args.txt');
    const bin = join(cache, 'fake-htdemucs-rs-mega');
    writeFileSync(
      bin,
      `#!/bin/sh
echo "$@" >> ${log}
for a; do [ "$prev" = "-o" ] && o=$a; prev=$a; in=$a; done
n=$(basename "$in" .wav)
mkdir -p "$o/mega5/$n"
for s in vocal drums bass guitar keys rest; do echo $s > "$o/mega5/$n/$s.flac"; done
`,
    );
    chmodSync(bin, 0o755);
    const A = await audioWith('mega', { FRETBOARD_HTDEMUCS_RS: bin, FRETBOARD_HTDEMUCS_WEIGHTS: join(cache, 'weights-km'), FRETBOARD_KIMMEGA_FAST: undefined });
    expect(A.SEPARATOR).toBe('htdemucs-rs-mega');
    // A split kimmega made of the same song isn't taken for this one's.
    expect(A.appAlignerStems('kimmega-test-song')).toEqual({});
    expect((await A.ensureStems(sid)).sort()).toEqual(['bass', 'drums', 'other', 'vocals']);
    const runs = readFileSync(log, 'utf8').trim().split('\n');
    expect(runs.length).toBe(1);
    expect(runs[0]).toContain('separate -n mega5');
    expect(runs[0]).toContain('--fast');
    const dir = join(cache, 'stems', 'mega5', sid);
    for (const [ours, its] of [['vocals', 'vocal'], ['piano', 'keys'], ['other', 'rest'], ['drums', 'drums'], ['bass', 'bass'], ['guitar', 'guitar']]) expect(readFileSync(join(dir, `${ours}.flac`), 'utf8').trim()).toBe(its);
    expect(A.appAlignerStems(sid)).toEqual({ vocals: join(dir, 'vocals.flac'), other: join(dir, 'guitar.flac'), bass: join(dir, 'bass.flac') });
    expect(A.audioFile(sid, 'piano')).toEqual({ file: join(dir, 'piano.flac'), type: 'audio/flac' });
    expect(JSON.parse(readFileSync(join(dir, 'separated.json'), 'utf8'))).toMatchObject({ separator: 'htdemucs-rs-mega', model: 'mega5', fast: true });
  });
});

describe('htdemucs-rs ensemble', () => {
  it('one run on float-wav decode makes both stem sets', async () => {
    const sid = 'ensemble-test-song';
    makeToneM4a(sid);
    const log = join(cache, 'ens-args.txt');
    const bin = join(cache, 'fake-htdemucs-rs-ens');
    writeFileSync(
      bin,
      `#!/bin/sh
echo "$@" >> ${log}
for a; do [ "$prev" = "-o" ] && o=$a; prev=$a; in=$a; done
n=$(basename "$in" .wav)
mkdir -p "$o/htdemucs/$n" "$o/htdemucs_6s/$n"
for s in vocals drums bass other; do echo x > "$o/htdemucs/$n/$s.flac"; done
for s in vocals drums bass guitar piano other; do echo x > "$o/htdemucs_6s/$n/$s.flac"; done
`,
    );
    chmodSync(bin, 0o755);
    const weights = join(cache, 'weights-ens');
    mkdirSync(weights, { recursive: true });
    const A = await audioWith('rust-ensemble', {
      FRETBOARD_HTDEMUCS_RS: bin,
      FRETBOARD_HTDEMUCS_WEIGHTS: weights,
    });
    expect(A.SEPARATOR).toBe('htdemucs-rs-ensemble');
    expect((await A.ensureStems(sid)).sort()).toEqual(['bass', 'drums', 'other', 'vocals']);
    expect((await A.ensureStems(sid)).length).toBe(4);
    const runs = readFileSync(log, 'utf8').trim().split('\n');
    expect(runs.length).toBe(1);
    expect(runs[0]).toContain('separate -n ensemble --shifts 0');
    expect(runs[0]).toContain('--clip-mode clamp --clip-mode-4 rescale');
    expect(existsSync(join(cache, 'stems', 'htdemucs_6s', sid, 'separated.json'))).toBe(true);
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
