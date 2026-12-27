/**
 * Reconciling a song's synced lyrics (LRCLIB) against the recording's isolated vocal stem
 * (`vocals.flac` from htdemucs-rs).
 *
 * Never stores lyric text: sends only `[start, end]` intervals to `scripts/align_lyrics.py` and
 * returns numeric alignment & cover-reconciliation metadata (`offsetSec`, `scale`, `status`).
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

/**
 * Fetch LRCLIB timestamps live and align them against `vocalsPath` (`vocals.flac`).
 * Returns null if LRCLIB has no synced lyrics, the vocal stem is missing, or the check fails.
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
  const intervals = lrc.lines.map((l) => ({ start: l.start, end: l.end }));
  try {
    const out = await runPython('audio', ['scripts/align_lyrics.py'], JSON.stringify({ vocals: vocalsPath, lines: intervals }), 60_000);
    const parsed = JSON.parse(out) as RawLyricAlign & { error?: string };
    if (parsed.error || typeof parsed.overlap !== 'number') return null;
    return judgeLyricAlignment(parsed);
  } catch {
    return null;
  }
}
