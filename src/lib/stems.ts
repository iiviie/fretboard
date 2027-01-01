import { load, save } from './storage';

/**
 * The stem mixer's logic: which parts of the recording play, at what level, what to call the
 * mix and how to ask the server for it as a file. Pure (no React, no Web Audio) so the server
 * can share the validation and naming, and so it can be unit tested.
 *
 * Stems are Demucs htdemucs_6s's, with piano folded into "other" (the 6s piano stem is too
 * unreliable to offer alone). Their order is the channel order of the multichannel file:
 * stem i is channels 2i (left) and 2i + 1 (right).
 */

export const STEMS = ['vocals', 'drums', 'bass', 'guitar', 'other'] as const;
export type Stem = (typeof STEMS)[number];
export type Levels = Record<Stem, number>;

/** What the player shows: a level per stem (0..1, slider position) and whether it is on. */
export interface Mix {
  levels: Levels;
  on: Record<Stem, boolean>;
}

export type StemState = 'none' | 'running' | 'ready' | 'error';
export interface StemStatus {
  state: StemState;
  /** 0..1 while running, 1 when ready. */
  progress: number;
  stems: Stem[];
  error?: string;
  /** It can't be split: the recording isn't kept there. */
  never?: true;
}

/** Highest gain the mix API accepts. No boost: unity is the original, and nothing can clip. */
export const MAX_GAIN = 1;

/** Bumped when the stems file changes meaning (v2: "other" carries Demucs' residual). */
export const STEMS_VERSION = 2;

export const PRESETS = {
  full: STEMS,
  'no guitar': ['vocals', 'drums', 'bass', 'other'],
  'no vocals': ['drums', 'bass', 'guitar', 'other'],
  'drums only': ['drums'],
  backing: ['drums', 'bass'],
} as const satisfies Record<string, readonly Stem[]>;
export type PresetName = keyof typeof PRESETS;
export const PRESET_NAMES = Object.keys(PRESETS) as PresetName[];
/** A select's value is any string (a placeholder's '' included): only a real preset is a mix. */
export const isPresetName = (s: string): s is PresetName => (PRESET_NAMES as string[]).includes(s);

const each = <T>(f: (s: Stem) => T) => Object.fromEntries(STEMS.map((s) => [s, f(s)])) as Record<Stem, T>;
const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));

export const isStem = (s: string): s is Stem => (STEMS as readonly string[]).includes(s);

/** A preset is a whole mix: its stems on at full level, the rest off. */
export function presetMix(name: PresetName): Mix {
  const keep: readonly Stem[] = PRESETS[name];
  return { levels: each(() => 1), on: each((s) => keep.includes(s)) };
}

export const fullMix = () => presetMix('full');

/** Turning a stem on that was pulled all the way down brings it back to full. */
export function toggle(mix: Mix, stem: Stem): Mix {
  const on = !mix.on[stem];
  return { levels: { ...mix.levels, [stem]: on && mix.levels[stem] === 0 ? 1 : mix.levels[stem] }, on: { ...mix.on, [stem]: on } };
}

/** Moving a slider also switches the stem on (or off at zero), so the switch never lies. */
export function setLevel(mix: Mix, stem: Stem, v: number): Mix {
  const level = clamp(Number.isFinite(v) ? v : 0, 0, 1);
  return { levels: { ...mix.levels, [stem]: level }, on: { ...mix.on, [stem]: level > 0 } };
}

export const isSolo = (mix: Mix, stem: Stem) => STEMS.every((s) => mix.on[s] === (s === stem));

/** Only this stem; soloing it again brings everything back. Levels are kept either way. */
export function solo(mix: Mix, stem: Stem): Mix {
  if (isSolo(mix, stem)) return { levels: mix.levels, on: each(() => true) };
  return { levels: { ...mix.levels, [stem]: mix.levels[stem] || 1 }, on: each((s) => s === stem) };
}

/**
 * Slider position → linear gain. Squared, so the slider moves evenly in loudness (half way is
 * −12 dB rather than −6 dB, which barely sounds quieter) while 1 stays exactly the original.
 */
export const levelToGain = (level: number) => clamp(level, 0, 1) ** 2;
export const gainToLevel = (gain: number) => Math.sqrt(clamp(gain, 0, 1));

/** The gain each stem actually plays at. */
export const gains = (mix: Mix): Levels => each((s) => (mix.on[s] ? levelToGain(mix.levels[s]) : 0));

const EPS = 1e-3;
const sameSet = (a: readonly Stem[], b: readonly Stem[]) => a.length === b.length && a.every((s) => b.includes(s));

/**
 * A short name for what is playing, from the gains alone (the server names downloads with
 * it too): "full", a preset's name, "guitar only", "no vocals, no guitar", or "custom" when
 * any part is neither off nor at its original level.
 */
export function nameGains(g: Levels): string {
  if (STEMS.some((s) => g[s] > EPS && Math.abs(g[s] - 1) > EPS)) return 'custom';
  const on = STEMS.filter((s) => g[s] > EPS);
  const off = STEMS.filter((s) => !on.includes(s));
  if (!on.length) return 'silent';
  const preset = PRESET_NAMES.find((p) => sameSet(PRESETS[p], on));
  if (preset) return preset;
  if (on.length === 1) return `${on[0]} only`;
  if (off.length <= 2) return off.map((s) => `no ${s}`).join(', ');
  return on.join(' + ');
}

export const mixName = (mix: Mix) => nameGains(gains(mix));

/** Nothing would sound: no file to save (the mix API refuses an all-zero mix). */
export const isSilent = (mix: Mix) => nameGains(gains(mix)) === 'silent';

/**
 * The mix's name where room is short (the setup's mix row, the player beside the speed: both say
 * the same): its name when it fits, else how many parts are off ("2 parts off"); "custom" for
 * levels in between. The hints carry the full name ("no vocals, no guitar").
 */
export function shortMixName(mix: Mix, fits = 11): string {
  const name = mixName(mix);
  if (name.length <= fits || name === 'custom') return name;
  const off = STEMS.filter((s) => gains(mix)[s] <= EPS).length;
  return `${off} part${off === 1 ? '' : 's'} off`;
}

/** Number keys: 1–5 switch a stem in display order, 0 brings the full mix back. */
export function mixKey(key: string): Stem | 'full' | null {
  if (key === '0') return 'full';
  const n = /^[1-9]$/.test(key) ? Number(key) : 0;
  return STEMS[n - 1] ?? null;
}

/** A level slider's keyboard: arrows move 5%, page keys 25%, Home / End the ends. Null: not ours. */
export function nudgeLevel(level: number, key: string): number | null {
  const step = { ArrowRight: 0.05, ArrowUp: 0.05, ArrowLeft: -0.05, ArrowDown: -0.05, PageUp: 0.25, PageDown: -0.25 }[key];
  if (step !== undefined) return clamp(Math.round((level + step) * 100) / 100, 0, 1);
  return key === 'Home' ? 0 : key === 'End' ? 1 : null;
}

/** What a finger that landed on a level slider is doing: moving the level, scrolling the panel, or not clear yet. */
export function levelDrag(dx: number, dy: number): 'level' | 'scroll' | null {
  if (Math.max(Math.abs(dx), Math.abs(dy)) < 6) return null;
  return Math.abs(dx) > Math.abs(dy) ? 'level' : 'scroll';
}

/** The level after a finger moved `dx` px along a slider `width` px wide, from the level it had. */
export const dragLevel = (from: number, dx: number, width: number) => clamp(Math.round((from + dx / Math.max(1, width)) * 100) / 100, 0, 1);

/** Gains as the API writes them: every stem, in channel order, 3 decimals. */
export const formatLevels = (g: Levels) => STEMS.map((s) => `${s}:${+g[s].toFixed(3)}`).join(',');

export type MixFormat = 'm4a' | 'wav';

/** The local server's mix render (gone on the public site: the app renders mixes itself, src/lib/mixdown.ts). */
export const mixUrl = (trackId: string, mix: Mix, format: MixFormat = 'm4a') =>
  `/api/mix/${trackId}?levels=${encodeURIComponent(formatLevels(gains(mix)))}&format=${format}`;

/**
 * Strict parse of `vocals:0,drums:1,…` (linear gains, 0..MAX_GAIN). Stems left out play at 1.
 * Throws with a message fit to show the user.
 */
export function parseLevels(raw: string): Levels {
  const out = each(() => 1);
  const seen = new Set<string>();
  if (raw.length > 200) throw new Error('Levels too long');
  for (const part of raw.split(',').filter(Boolean)) {
    const m = /^([a-z]+):(\d+(?:\.\d+)?)$/.exec(part.trim());
    if (!m) throw new Error(`Bad level "${part.slice(0, 30)}" (expected stem:gain)`);
    const [, stem, v] = m;
    if (!isStem(stem)) throw new Error(`Unknown stem "${stem}"`);
    if (seen.has(stem)) throw new Error(`"${stem}" given twice`);
    seen.add(stem);
    const g = Number(v);
    if (!(g >= 0 && g <= MAX_GAIN)) throw new Error(`Level for ${stem} must be between 0 and ${MAX_GAIN}`);
    out[stem] = g;
  }
  return out;
}

export const isTrackId = (id: string) => /^[a-z0-9-]{1,100}$/.test(id);

/** "Wicked Game - no guitar.m4a", safe for any filesystem and a plain-ASCII header. */
export function mixFileName(title: string, g: Levels, format: MixFormat): string {
  const ascii = (s: string) =>
    s
      .normalize('NFKD')
      .replace(/[̀-ͯ]/g, '')
      .replace(/[^A-Za-z0-9 ,.+()'&-]+/g, ' ')
      .replace(/\s+/g, ' ')
      .trim();
  const base = ascii(title).slice(0, 80) || 'Song';
  return `${base} - ${ascii(nameGains(g))}.${format}`;
}

/** Saved mixes are checked field by field: an old or hand-edited value falls back to full. */
export function sanitizeMix(raw: unknown): Mix {
  const m = fullMix();
  const r = raw as Partial<Mix> | null;
  if (!r || typeof r !== 'object') return m;
  for (const s of STEMS) {
    const l = r.levels?.[s];
    if (typeof l === 'number' && Number.isFinite(l)) m.levels[s] = clamp(l, 0, 1);
    const o = r.on?.[s];
    if (typeof o === 'boolean') m.on[s] = o;
  }
  return m;
}

export const loadMix = (trackId: string) => sanitizeMix(load<unknown>('mix:' + trackId, null));
export const saveMix = (trackId: string, mix: Mix) => save('mix:' + trackId, mix);
