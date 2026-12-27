import { mkdtempSync, readdirSync, rmSync, utimesSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { demucsProgress, pruneMixes } from '../../server/audio';
import {
  formatLevels,
  fullMix,
  gains,
  gainToLevel,
  isSolo,
  isTrackId,
  levelToGain,
  mixKey,
  dragLevel,
  levelDrag,
  nudgeLevel,
  shortMixName,
  mixFileName,
  mixName,
  mixUrl,
  isPresetName,
  isSilent,
  nameGains,
  parseLevels,
  presetMix,
  PRESET_NAMES,
  sanitizeMix,
  setLevel,
  solo,
  STEMS,
  toggle,
  type Levels,
} from './stems';
import { trackIdOf } from './track';

const g = (o: Partial<Levels>): Levels => ({ vocals: 1, drums: 1, bass: 1, guitar: 1, other: 1, ...o });

describe('presets', () => {
  it('turn on exactly their stems, at full level, and name themselves', () => {
    for (const p of PRESET_NAMES) expect(mixName(presetMix(p))).toBe(p);
    expect(presetMix('backing').on).toEqual({ vocals: false, drums: true, bass: true, guitar: false, other: false });
    expect(gains(presetMix('no guitar'))).toEqual(g({ guitar: 0 }));
  });
  it('reset levels', () => {
    const m = setLevel(fullMix(), 'vocals', 0.3);
    expect(presetMix('full').levels.vocals).toBe(1);
    expect(mixName(m)).toBe('custom');
  });
});

describe('toggle, level, solo', () => {
  it('toggle flips one stem and brings a pulled-down stem back to full', () => {
    const off = toggle(fullMix(), 'guitar');
    expect(mixName(off)).toBe('no guitar');
    expect(mixName(toggle(off, 'guitar'))).toBe('full');
    const zero = setLevel(fullMix(), 'bass', 0);
    expect(zero.on.bass).toBe(false);
    expect(toggle(zero, 'bass').levels.bass).toBe(1);
  });
  it('a level clamps to 0..1 and switches the stem on or off', () => {
    const m = setLevel(toggle(fullMix(), 'drums'), 'drums', 3);
    expect(m.levels.drums).toBe(1);
    expect(m.on.drums).toBe(true);
    expect(setLevel(fullMix(), 'drums', NaN).on.drums).toBe(false);
  });
  it('solo keeps only one stem; again restores everything, levels intact', () => {
    const start = setLevel(fullMix(), 'vocals', 0.5);
    const s = solo(start, 'drums');
    expect(isSolo(s, 'drums')).toBe(true);
    expect(mixName(s)).toBe('drums only');
    const back = solo(s, 'drums');
    expect(STEMS.every((x) => back.on[x])).toBe(true);
    expect(back.levels.vocals).toBe(0.5);
    expect(mixName(solo(fullMix(), 'guitar'))).toBe('guitar only');
  });
});

describe('level → gain', () => {
  it('is squared, exact at the ends, and inverts', () => {
    expect(levelToGain(0)).toBe(0);
    expect(levelToGain(1)).toBe(1);
    expect(levelToGain(0.5)).toBe(0.25);
    expect(levelToGain(2)).toBe(1);
    expect(gainToLevel(levelToGain(0.7))).toBeCloseTo(0.7);
  });
  it('off stems play at 0 whatever their level', () => {
    expect(gains(toggle(setLevel(fullMix(), 'other', 0.5), 'other')).other).toBe(0);
    expect(gains(setLevel(fullMix(), 'other', 0.5)).other).toBe(0.25);
  });
});

describe('mix names', () => {
  it('names common mixes', () => {
    expect(nameGains(g({}))).toBe('full');
    expect(nameGains(g({ vocals: 0, guitar: 0 }))).toBe('no vocals, no guitar');
    expect(nameGains(g({ vocals: 0, guitar: 0, other: 0 }))).toBe('backing');
    expect(nameGains(g({ vocals: 0, drums: 0, other: 0 }))).toBe('bass + guitar');
    expect(nameGains(g({ vocals: 0, drums: 0, bass: 0, guitar: 0, other: 0 }))).toBe('silent');
    expect(nameGains(g({ guitar: 0.5 }))).toBe('custom');
  });
});

describe('download URL and its parsing', () => {
  it('writes every stem in channel order and round-trips', () => {
    const m = setLevel(toggle(fullMix(), 'guitar'), 'vocals', 0.5);
    const url = mixUrl('chris-isaak-wicked-game', m, 'wav');
    expect(url).toBe('/api/mix/chris-isaak-wicked-game?levels=' + encodeURIComponent('vocals:0.25,drums:1,bass:1,guitar:0,other:1') + '&format=wav');
    const levels = new URL(url, 'http://x').searchParams.get('levels')!;
    expect(parseLevels(levels)).toEqual(gains(m));
    expect(formatLevels(g({ bass: 1 / 3 }))).toContain('bass:0.333');
  });
  it('parses strictly', () => {
    expect(parseLevels('')).toEqual(g({}));
    expect(parseLevels('guitar:0')).toEqual(g({ guitar: 0 }));
    expect(parseLevels('drums:0.5')).toEqual(g({ drums: 0.5 }));
    expect(() => parseLevels('piano:1')).toThrow(/Unknown stem/);
    expect(() => parseLevels('drums:1.01')).toThrow(/between 0 and 1/);
    expect(() => parseLevels('drums:-1')).toThrow(/Bad level/);
    expect(() => parseLevels('drums:1,drums:0')).toThrow(/twice/);
    expect(() => parseLevels('drums:1e3')).toThrow(/Bad level/);
    expect(() => parseLevels('drums')).toThrow(/Bad level/);
  });
  it('checks track ids', () => {
    expect(isTrackId('mitski-first-love-late-spring')).toBe(true);
    expect(isTrackId('../etc')).toBe(false);
    expect(isTrackId('')).toBe(false);
    expect(trackIdOf('/api/audio/chris-isaak-wicked-game')).toBe('chris-isaak-wicked-game');
    expect(trackIdOf('/api/audio/chris-isaak-wicked-game/multi')).toBe(null);
    expect(trackIdOf(null)).toBe(null);
  });
  it('makes ASCII file names', () => {
    expect(mixFileName('Wicked Game', g({ guitar: 0 }), 'm4a')).toBe('Wicked Game - no guitar.m4a');
    expect(mixFileName('First Love / Late Spring', g({ vocals: 0, guitar: 0, other: 0 }), 'wav')).toBe('First Love Late Spring - backing.wav');
    expect(mixFileName('Beyoncé "Halo"', g({}), 'm4a')).toBe('Beyonce Halo - full.m4a');
    expect(mixFileName('日本', g({}), 'm4a')).toBe('Song - full.m4a');
  });
});

describe('saved mixes', () => {
  it('fall back field by field', () => {
    expect(sanitizeMix(null)).toEqual(fullMix());
    expect(sanitizeMix({ levels: { vocals: 7, drums: 'x' }, on: { guitar: false, bass: 1 } })).toEqual({
      levels: { ...fullMix().levels, vocals: 1 },
      on: { ...fullMix().on, guitar: false },
    });
  });
});

describe('Demucs progress', () => {
  it('reads the last tqdm position in a chunk, not the model download bar', () => {
    expect(demucsProgress(' 17%|███ | 5.85/35.1 [00:04<00:21,  1.33seconds/s]\r 33%|███ | 11.7/35.1 [00:07<00:13')).toBeCloseTo(1 / 3);
    expect(demucsProgress(' 3%|▎ | 1.52M/52.4M [00:00<00:06, 8.72MB/s]')).toBe(null);
    expect(demucsProgress('Separating track x.wav')).toBe(null);
  });
});

describe('mix cache', () => {
  it('keeps the 12 most recently used of this version, and files still being written', () => {
    const dir = mkdtempSync(join(tmpdir(), 'mix-'));
    const at = (f: string, s: number) => {
      writeFileSync(join(dir, f), '');
      utimesSync(join(dir, f), s, s);
    };
    for (let i = 0; i < 14; i++) at(`v2-${i}.m4a`, 1000 + i);
    at('abc.m4a', 5000); // older version, however recent
    at('v2-x.part.wav', 1);
    pruneMixes(dir);
    expect(readdirSync(dir).sort()).toEqual([...Array.from({ length: 12 }, (_, i) => `v2-${i + 2}.m4a`), 'v2-x.part.wav'].sort());
    rmSync(dir, { recursive: true });
  });
});

describe('mixer controls', () => {
  it('number keys: 1–5 are the stems in display order, 0 is full, anything else is not ours', () => {
    expect(['1', '2', '3', '4', '5'].map(mixKey)).toEqual([...STEMS]);
    expect(mixKey('0')).toBe('full');
    for (const k of ['6', '9', 'a', ' ', '10', 'ArrowLeft']) expect(mixKey(k)).toBe(null);
  });
  it('slider keys move in clean steps and stop at the ends', () => {
    expect(nudgeLevel(0.5, 'ArrowRight')).toBe(0.55);
    expect(nudgeLevel(0.5, 'ArrowDown')).toBe(0.45);
    expect(nudgeLevel(0.15, 'ArrowLeft')).toBe(0.1); // no 0.09999…
    expect(nudgeLevel(0.9, 'PageUp')).toBe(1);
    expect(nudgeLevel(0.1, 'PageDown')).toBe(0);
    expect(nudgeLevel(0.4, 'Home')).toBe(0);
    expect(nudgeLevel(0.4, 'End')).toBe(1);
    expect(nudgeLevel(0.4, 'Enter')).toBe(null);
    expect(nudgeLevel(0.4, ' ')).toBe(null);
  });
  it('a finger on a slider moves the level only once it has gone sideways, and from where the level was', () => {
    expect(levelDrag(0, 0)).toBe(null);
    expect(levelDrag(4, -3)).toBe(null);
    expect(levelDrag(2, -14)).toBe('scroll');
    expect(levelDrag(-7, 7)).toBe('scroll');
    expect(levelDrag(-9, 3)).toBe('level');
    expect(dragLevel(1, 0, 84)).toBe(1);
    expect(dragLevel(1, -42, 84)).toBe(0.5);
    expect(dragLevel(0.5, 400, 84)).toBe(1);
    expect(dragLevel(0.5, -400, 84)).toBe(0);
  });
  it('the short name is the name when it fits, else how many parts are off (the same in the setup and the player)', () => {
    expect(shortMixName(presetMix('no guitar'))).toBe('no guitar');
    expect(shortMixName(presetMix('drums only'))).toBe('drums only');
    expect(shortMixName(toggle(toggle(fullMix(), 'vocals'), 'guitar'))).toBe('2 parts off');
    expect(shortMixName(toggle(toggle(toggle(fullMix(), 'vocals'), 'guitar'), 'bass'))).toBe('3 parts off');
    expect(shortMixName(setLevel(fullMix(), 'vocals', 0.4))).toBe('custom');
  });
  it("only a preset's name picks a mix: the select's placeholder and its 'choose parts…' don't", () => {
    for (const p of PRESET_NAMES) expect(isPresetName(p)).toBe(true);
    for (const v of ['', 'custom', 'choose parts…', 'silent', 'toString']) expect(isPresetName(v)).toBe(false);
  });
  it('a mix with every part off, or turned all the way down, is silent (nothing to save)', () => {
    let m = fullMix();
    for (const s of STEMS) m = toggle(m, s);
    expect(isSilent(m)).toBe(true);
    expect(isSilent(setLevel(presetMix('drums only'), 'drums', 0.01))).toBe(true); // gain 1e-4
    expect(isSilent(presetMix('drums only'))).toBe(false);
    expect(isSilent(setLevel(fullMix(), 'vocals', 0))).toBe(false);
  });
});
