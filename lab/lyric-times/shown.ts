/**
 * When each line of a song's words lights up on its pages, by the app's own code, for every kind of page there is.
 * For measure.py. The words themselves are asked of LRCLIB once and kept in WORDS_DIR, which must be outside the
 * repo; what this prints has times and counts only. --rebuilt: the tab page as it would be if the song were built today,
 * with what the build's own check of the words (server/pipeline/lyricsAlign.ts) says of them.
 *
 *   FRETBOARD_CACHE=<scratch> npx vite-node -c scripts/song.config.ts lab/lyric-times/shown.ts \
 *     --cache <the .cache with sheets and tracks> --songs data/songs --words <WORDS_DIR> [--ear <folder of chords by ear>] [--rebuilt] > shown.json
 */
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join, resolve, sep } from 'node:path';
import { sheetLyrics } from '../../src/lib/chordTimeline';
import { wordsOf } from '../../src/lib/earSheet';
import { estimateLyricOffset, reconcileLyrics, type LyricLine, type RawSyncedLine } from '../../src/lib/lyrics';
import { chordSequence, parseSheet, type Section } from '../../src/lib/sheet';
import { displaySections } from '../../src/lib/sheetDisplay';
import { placeWordsOn, type LyricSync } from '../../server/pipeline/lyricsAlign';
import type { LrcResult } from '../../server/sources';

const arg = (name: string) => {
  const i = process.argv.indexOf(`--${name}`);
  return i < 0 ? null : process.argv[i + 1];
};
const [cache, songs, words, ear] = [arg('cache'), arg('songs') ?? 'data/songs', arg('words'), arg('ear')];
if (!cache || !words) throw new Error('--cache and --words are needed');
if ((resolve(words) + sep).startsWith(resolve('.') + sep)) throw new Error('--words must be outside the repo: words of songs are kept there');
mkdirSync(words, { recursive: true });

const json = (file: string) => (existsSync(file) ? JSON.parse(readFileSync(file, 'utf8')) : null);

/** The words as the page's route has them. Asked with a plain name, once. */
async function ask(id: string, artist: string, title: string, duration: number): Promise<LrcResult | null> {
  const file = join(words!, `${id}.json`);
  if (existsSync(file)) return json(file);
  const { lrclibLyrics } = await import('../../server/sources');
  const real = globalThis.fetch;
  globalThis.fetch = ((url: string, init?: RequestInit) => {
    if (new URL(url).hostname !== 'lrclib.net') throw new Error('only LRCLIB is asked');
    return real(url, { ...init, headers: { Accept: 'application/json', 'User-Agent': 'lyrics-client/1.0' } });
  }) as typeof fetch;
  const found = await lrclibLyrics(artist, title, duration).finally(() => (globalThis.fetch = real));
  writeFileSync(file, JSON.stringify(found));
  return found;
}

/**
 * On a chords page it is the chord that lights, not the word under it. For each line: the word (its number) its first
 * lined-up chord stands over, and null for a line without one, which nothing lights.
 */
function under(ls: LyricLine[], sections: Section[], time: (id: number) => number | null): (number | null)[] {
  const rows = sections.flatMap((s) => s.lines).flatMap((l) => (l.kind === 'pair' && l.lyric.trim() ? [{ text: l.lyric, chords: l.chords }] : l.kind === 'lyric' && l.text.trim() ? [{ text: l.text, chords: [] }] : []));
  let r = 0;
  return ls.map((l) => {
    const text = l.words.map((w) => w.text).join(' ');
    while (r < rows.length && rows[r].text.trim().split(/\s+/).join(' ') !== text) r++;
    const row = rows[r++];
    const first = row?.chords.find((c) => time(c.id) !== null);
    if (!first) return null;
    return Math.min(l.words.length - 1, [...row.text.slice(0, first.col + 1).matchAll(/\S+/g)].length - (/\S/.test(row.text[first.col] ?? ' ') ? 1 : 0));
  });
}

const starts = (ls: LyricLine[]) => ls.map((l) => ({ start: l.start, end: l.end, words: l.words.length, first: l.words[0].t }));

/** The lines' words, kept beside the others for measure.py --heard. */
const texts = (ls: LyricLine[] | null) => ls && ls.map((l) => l.words.map((w) => w.text).join(' '));

const out: Record<string, unknown> = {};
for (const f of readdirSync(songs).filter((x) => x.endsWith('.recipe.json')).sort()) {
  const id = f.replace('.recipe.json', '');
  const { canonical } = json(join(songs, f));
  const report = json(join(songs, `${id}.report.json`));
  const track = json(join(cache, 'audio', `${id}.json`));
  if (!track) {
    out[id] = { none: 'no recording here' };
    continue;
  }
  const found = await ask(id, canonical.artist, canonical.title, track.duration);
  const raw: RawSyncedLine[] | null = found && found.lines.length >= 2 ? found.lines : null;
  const kept = report?.stages.recording.measurements?.lyricSync ?? null;
  const sheet = json(join(cache, 'pipeline', id, 'sheet.json'));
  const changes = report?.stages.chords.measurements?.changeTimes ?? null;

  let ofSheet: LyricLine[] | null = null;
  let over: (number | null)[] = [];
  // A sheet that didn't line up follows nothing, on either page.
  if (sheet && changes && report.stages.chords.status !== 'fail') {
    const sections = parseSheet(sheet.content);
    const order = chordSequence(sections);
    const shown = displaySections(sections, new Set(order.map((c) => c.id))).shown;
    ofSheet = sheetLyrics(shown, changes);
    over = under(ofSheet, shown, (id) => changes[order.findIndex((c) => c.id === id)] ?? null);
  }
  // As ScorePage does (its lyricsInfo).
  const page = (ls: LyricSync | null, sheetLines: LyricLine[] | null) =>
    reconcileLyrics(ls && (ls.status === 'instrumental' || ls.status === 'mismatched') ? null : raw, sheetLines, ls && (ls.status === 'matched' || ls.status === 'cover-aligned') ? { offsetSec: ls.offsetSec, scale: ls.scale } : {});
  const withSheet = page(kept, ofSheet);
  const withoutSheet = page(kept, null);
  const voice = join(cache, 'stems/htdemucs_6s', id, 'vocals.flac');
  const today = process.argv.includes('--rebuilt') && raw ? await placeWordsOn(resolve(voice), found!.lines, track.duration) : null;
  // (Nothing certain: the page a song without it has.)
  const rebuilt = process.argv.includes('--rebuilt') ? page(today, ofSheet) : null;
  const rebuiltAlone = process.argv.includes('--rebuilt') ? page(today, null) : null;
  const heard = ear ? json(join(ear, `${id}.json`)) : null;
  const byEar = heard ? wordsOf(raw, heard) : null;
  writeFileSync(join(words, `${id}.pages.json`), JSON.stringify({ tab: texts(withSheet.lines), 'tab, rebuilt': texts(rebuilt && rebuilt.lines), 'tab, no sheet': texts(withoutSheet.lines), 'tab, rebuilt, no sheet': texts(rebuiltAlone && rebuiltAlone.lines), chords: texts(ofSheet), 'chords by ear': texts(byEar) }));
  out[id] = {
    recording: track.duration,
    source: raw && { lines: raw.length, duration: found!.durationSec, starts: raw.map((l) => l.start) },
    kept,
    today,
    guess: raw && ofSheet ? estimateLyricOffset(raw, ofSheet) : null,
    pages: {
      tab: { from: withSheet.source, moved: withSheet.offsetSec, lines: starts(withSheet.lines) },
      'tab, no sheet': { from: withoutSheet.source, moved: withoutSheet.offsetSec, lines: starts(withoutSheet.lines) },
      'tab, rebuilt': rebuilt && { from: rebuilt.source, moved: rebuilt.offsetSec, lines: starts(rebuilt.lines) },
      'tab, rebuilt, no sheet': rebuiltAlone && { from: rebuiltAlone.source, moved: rebuiltAlone.offsetSec, lines: starts(rebuiltAlone.lines) },
      chords: ofSheet && { from: 'sheet', moved: 0, lines: starts(ofSheet).map((l, i) => ({ ...l, over: over[i] })) },
      'chords by ear': byEar && { from: 'lrclib', moved: heard.words.shift, lines: starts(byEar) },
    },
  };
}
console.log(JSON.stringify(out));
