/**
 * Reconciling a song's synced lyrics (LRCLIB) against the recording's isolated vocal stem
 * (`vocals.flac` from htdemucs-rs).
 *
 * Never stores lyric text: sends only times to `scripts/align_lyrics.py` and `scripts/words_shift.py`, and
 * returns numeric alignment & cover-reconciliation metadata (`offsetSec`, `scale`, `status`).
 *
 * The words are moved only where the voice says so: it comes in at the lines' beginnings, clearly, at one shift, the
 * same all through the song (`wordsGo`, `placeOf`). How much singing lies under the lines (align_lyrics.py) can't say
 * where they belong (it was up to 1.4 s off, or found nothing to move): it proposes a cover's tempo, which the voice then
 * has to confirm, and tells a recording nobody sings on.
 */
import { existsSync } from 'node:fs';
import { runPython } from '../audio';
import { lrclibLyrics } from '../sources';

export type LyricSyncStatus = 'matched' | 'cover-aligned' | 'instrumental' | 'mismatched';

export interface LyricSync {
  status: LyricSyncStatus;
  offsetSec: number;
  scale: number;
  overlap: number;
  lift: number;
  vocalDuty: number;
  note: string;
  /** Which words this was measured with: how many lines, and when the first begins. It says nothing of any others. */
  words?: { lines: number; first: number };
}

export interface RawLyricAlign {
  durationSec: number;
  vocalDuty: number;
  offsetSec: number;
  scale: number;
  overlap: number;
  precision: number;
  f1: number;
  lift: number;
  zeroOverlap: number;
}

/** What scripts/words_shift.py says. */
export interface VoiceShift {
  shift: number | null;
  lift: number | null;
  next: number | null;
  halves: (number | null)[];
  /** For each quarter of the lines: how much the voice rises at them when they are moved, and when they aren't. */
  parts?: (number | null)[][];
}

/**
 * Do the song's words with times (the ones its page will get: the app's lyrics route asks the same way) go with this
 * recording? Only their times are used. They do when the voice comes in at the lines' beginnings, clearly (6 dB), at one
 * shift clearly above every other (3 dB), the same one in both halves of the song. Else null, and nothing is moved.
 */
export function wordsGo(m: VoiceShift): number | null {
  const { shift, lift, next } = m;
  if (shift === null || lift === null || next === null) return null;
  return lift >= 6 && lift - next >= 3 && m.halves.every((h) => h !== null && Math.abs(h - shift) <= 0.5) ? shift : null;
}

/** Fewer lines than this can agree by chance. */
export const LINES_ENOUGH = 12;

/**
 * When the lines begin that can be measured: those with words, and not past the recording's end. (LRCLIB's times are often
 * another cut's: with a few lines after the end, the second half of the song has too few left to say anything.)
 */
export const measurable = (lines: { start: number; text: string }[], durationSec: number | null | undefined, scale = 1): number[] =>
  lines.filter((l) => /[\p{L}\p{N}]/u.test(l.text)).map((l) => l.start * scale).filter((t) => !durationSec || t < durationSec - 1);

/**
 * The seconds a tab page's words are to be moved by, or null when that isn't certain. Stricter than `wordsGo`: no quarter
 * of the song may be better off where it was, so words that jump part of the way through (another edit) stay as they are.
 */
export function placeOf(m: VoiceShift, lines: number): number | null {
  const shift = lines >= LINES_ENOUGH ? wordsGo(m) : null;
  const held = m.parts?.length === 4 && m.parts.every(([moved, not]) => moved !== null && moved >= 3 && (not === null || moved >= not));
  return shift !== null && held ? shift : null;
}

const signed = (s: number) => `${s >= 0 ? '+' : ''}${s.toFixed(2)} s`;

/** Classify vocal-to-LRCLIB alignment into a musician-readable reconciliation verdict. */
export function judgeLyricAlignment(raw: RawLyricAlign): LyricSync {
  const { vocalDuty, offsetSec, scale, overlap, lift } = raw;
  if (vocalDuty < 0.06) {
    return {
      status: 'instrumental',
      offsetSec: 0,
      scale: 1,
      overlap,
      lift,
      vocalDuty,
      note: 'instrumental recording — no vocals found to match lyrics',
    };
  }

  const goodMatch = overlap >= 0.45 && (lift >= 0.08 || overlap >= 0.72);
  if (!goodMatch) {
    return {
      status: 'mismatched',
      offsetSec: 0,
      scale: 1,
      overlap,
      lift,
      vocalDuty,
      note: 'vocals do not follow the song’s lyric timing (different cut or restructured cover)',
    };
  }

  const shiftedIntro = Math.abs(offsetSec) >= 0.4;
  const coverTempo = Math.abs(scale - 1) >= 0.025;
  if (coverTempo || Math.abs(offsetSec) >= 1.5) {
    const parts: string[] = [];
    if (coverTempo) parts.push(`${(1 / scale).toFixed(2)}× tempo`);
    if (shiftedIntro) parts.push(`${offsetSec >= 0 ? '+' : ''}${offsetSec.toFixed(1)} s offset`);
    return {
      status: 'cover-aligned',
      offsetSec,
      scale,
      overlap,
      lift,
      vocalDuty,
      note: `lyrics reconciled to this recording’s vocals (${parts.join(', ')})`,
    };
  }

  return {
    status: 'matched',
    offsetSec: shiftedIntro ? offsetSec : 0,
    scale: 1,
    overlap,
    lift,
    vocalDuty,
    note: shiftedIntro
      ? `lyrics aligned to vocals (${offsetSec >= 0 ? '+' : ''}${offsetSec.toFixed(1)} s intro offset)`
      : 'lyrics line up with the vocals',
  };
}

/** For tests: the two measurements, by hand. */
export interface Measures {
  overlap: () => Promise<RawLyricAlign | null>;
  voice: (starts: number[]) => Promise<VoiceShift | null>;
}

/**
 * Where these words belong on this recording. Null when nothing is certain: the page then does what it does for a song that
 * was never measured (src/lib/lyrics.ts reconcileLyrics).
 */
export async function placeWords(lines: { start: number; text: string }[], durationSec: number | null | undefined, m: Measures): Promise<LyricSync | null> {
  const raw = await m.overlap();
  if (!raw) return null;
  const words = { lines: lines.length, first: lines[0].start };
  const judged = judgeLyricAlignment(raw);
  if (judged.status === 'instrumental') return { ...judged, words };
  const { overlap, lift, vocalDuty } = raw;
  for (const scale of raw.scale === 1 ? [1] : [1, raw.scale]) {
    const starts = measurable(lines, durationSec, scale);
    if (starts.length < LINES_ENOUGH) continue;
    const voice = await m.voice(starts);
    const shift = voice && placeOf(voice, starts.length);
    if (shift === null) continue;
    return scale === 1
      ? { status: 'matched', offsetSec: shift, scale, overlap, lift, vocalDuty, note: `lyrics placed by the voice (${signed(shift)})`, words }
      : { status: 'cover-aligned', offsetSec: shift, scale, overlap, lift, vocalDuty, note: `lyrics reconciled to this recording’s vocals (${(1 / scale).toFixed(2)}× tempo, ${signed(shift)})`, words };
  }
  return judged.status === 'mismatched' ? { ...judged, words } : null;
}

/**
 * Fetch LRCLIB timestamps live and place them on `vocalsPath` (`vocals.flac`).
 * Returns null if LRCLIB has no synced lyrics, the vocal stem is missing, the check fails, or nothing is certain.
 */
export async function measureLyricSync(
  vocalsPath: string | null | undefined,
  artist: string,
  title: string,
  durationSec?: number | null,
): Promise<LyricSync | null> {
  if (!vocalsPath || !existsSync(vocalsPath)) return null;
  if (process.env.FRETBOARD_SKIP_LRCLIB === '1' || process.env.VITEST) return null;
  const lrc = await lrclibLyrics(artist, title, durationSec ?? null).catch(() => null);
  if (!lrc || lrc.lines.length < 3) return null;
  return placeWordsOn(vocalsPath, lrc.lines, durationSec);
}

/** The same with the words in hand. */
export async function placeWordsOn(vocals: string, lines: { start: number; end: number; text: string }[], durationSec?: number | null): Promise<LyricSync | null> {
  const ask = async <T>(script: string, input: object) => JSON.parse(await runPython('audio', [script], JSON.stringify(input), 60_000)) as T & { error?: string };
  try {
    return await placeWords(lines, durationSec, {
      overlap: async () => {
        const raw = await ask<RawLyricAlign>('scripts/align_lyrics.py', { vocals, lines: lines.map((l) => ({ start: l.start, end: l.end })) });
        return raw.error || typeof raw.overlap !== 'number' ? null : raw;
      },
      voice: (starts) => ask<VoiceShift>('scripts/words_shift.py', { vocals, starts }),
    });
  } catch {
    return null;
  }
}
