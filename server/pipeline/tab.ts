/**
 * What the tab of a song made by ear is made from, beside its chords (src/lib/ear.ts EarTab): scripts/ear/tab.py listens to the song's guitar part, and
 * src/lib/earScore.ts makes the tab of that and the chords on the page (docs/song-pipeline.md, "The tab").
 *
 *   npm run song -- tab <ear.json>… [--out <folder>] [--maps <maps.npz>] [--trust <trust.json>] [--from 0.9]
 *
 * makes one for a song that has its chords by ear already, as they are stored (EarWords and all), from its recording and parts in this cache. It writes
 * files and nothing else: <song>.json, the same chords with the tab in them, and <song>.txt, the tab to read.
 */
import { randomBytes } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { readEar, type Ear, type EarTab } from '../../src/lib/ear';
import { asText, earBars, earScore } from '../../src/lib/earScore';
import { audioFile, CACHE, ensureHarmonic, fileSha256, runPython, stem6File } from '../audio';
import { earModels } from './ear';

type Say = (line: string) => void;

/** With no rhythm heard: each chord on every beat. */
const plain = (ear: Ear): EarTab => ({ v: 1, by: 'scripts-ear-tab 2 (nothing heard)', capo: ear.capo?.fret ?? 0, from: 'band', heard: [], rhythm: [] });
const NAMES = { id: 'x', title: '', artist: '' };

/** A listener that isn't part of this (scripts/ear/tab.py): its answers in a file, how far to trust them, and from which chance on they are shown. */
export interface Elsewhere {
  maps?: string;
  trust?: string;
  from?: string;
}

/** The bars and beats the rhythm is read on, as scripts/ear/tab.py takes them; null without any. Pure. */
export function gridOf(ear: Ear) {
  const told = earBars(ear);
  return told && { seconds: ear.seconds, bpm: ear.bpm, beats: ear.beats, per: told.per, bars: told.bars, known: told.known, sections: told.known ? ear.sections.map(({ kind, t, end }) => ({ kind, t, end })) : [], capo: ear.capo?.fret ?? 0 };
}

/**
 * Null only for a song with no beats to strike a chord on. Where its guitar part can't be listened to, its chords are struck on every beat:
 * a song that has chords has a tab. `guitar`: the separated guitar; `band`: everything but voice and drums.
 */
export async function tabOf(ear: Ear, parts: { guitar: string; band: string }, say: Say = () => {}, other: Elsewhere = {}): Promise<EarTab | null> {
  const grid = gridOf(ear);
  if (!grid || !earScore(ear, plain(ear), NAMES)) return say('tab: none, there are no beats to put it on'), null;
  const dir = join(CACHE, 'tmp');
  mkdirSync(dir, { recursive: true });
  const at = join(dir, `tab-${randomBytes(6).toString('hex')}`);
  try {
    writeFileSync(`${at}.song.json`, JSON.stringify(grid));
    const guitar = existsSync(parts.guitar) ? parts.guitar : parts.band;
    const more = (['maps', 'trust', 'from'] as const).flatMap((k) => (other[k] ? [`--${k}`, other[k]!] : []));
    const used = await runPython('ear', ['scripts/ear/tab.py', `${at}.json`, '--song', `${at}.song.json`, '--guitar', guitar, '--band', parts.band, '--models', earModels(), ...more], undefined, 30 * 60_000);
    say(`tab: ${used.trim().split('\n').pop()}`);
    // (Read as it will be stored: what wouldn't be taken there isn't here either.)
    const tab = readEar({ ...ear, tab: JSON.parse(readFileSync(`${at}.json`, 'utf8')) }).tab!;
    return earScore(ear, tab, NAMES) ? tab : plain(ear);
  } catch (e) {
    say(`tab: the rhythm couldn’t be heard (${(e as Error).message.slice(0, 200)}), so every beat is struck`);
    return plain(ear);
  } finally {
    for (const x of ['.json', '.json.part', '.song.json']) rmSync(at + x, { force: true });
  }
}

/** What the request page says of it. Pure. */
export function tabLine(ear: Ear): { state: 'done' | 'skipped'; line: string } {
  const s = ear.tab && earScore(ear, ear.tab, NAMES);
  if (!s) return { state: 'skipped', line: 'none · no beat could be told' };
  const heard = s.made.filter((m) => m === 'heard').length;
  return { state: 'done', line: heard ? `${heard} of ${s.made.length} bars as heard · the rest arranged` : 'arranged from the chords' };
}

/** The command: for each file of stored chords, the same with a tab. */
export async function tabCmd(files: string[], o: Elsewhere & { out?: string }, log: Say): Promise<boolean> {
  const out = resolve(o.out ?? join(CACHE, 'tabs'));
  mkdirSync(out, { recursive: true });
  let well = true;
  for (const file of files) {
    try {
      const ear = readEar(JSON.parse(readFileSync(file, 'utf8')));
      const id = /^audio\/(.+)\.[0-9a-f]{16}\.m4a$/.exec(ear.audio)![1];
      const { file: audio } = audioFile(id);
      if (!existsSync(audio) || `audio/${id}.${(await fileSha256(audio)).slice(0, 16)}.m4a` !== ear.audio) throw new Error('the recording its chords were heard on isn’t in this cache');
      const tab = await tabOf(ear, { guitar: stem6File(id, 'guitar'), band: await ensureHarmonic(id) }, (l) => log(`${id}: ${l}`), o);
      if (!tab) throw new Error('it has no beats to put a tab on');
      const s = earScore(ear, tab, NAMES)!;
      writeFileSync(join(out, `${id}.json`), JSON.stringify({ ...ear, tab }));
      const rows = Array.from({ length: Math.ceil(s.made.length / 4) }, (_, i) => `bar ${i * 4 + 1}\n${asText(s, i * 4)}`);
      writeFileSync(join(out, `${id}.txt`), `${rows.join('\n\n')}\n`);
      log(`${id}: ${tabLine({ ...ear, tab }).line} · ${s.made.length} bars, ${s.made.filter((m) => m === 'empty').length} without a chord · ${join(out, id)}.json and .txt`);
    } catch (e) {
      well = false;
      log(`${file}: ${(e as Error).message}`);
    }
  }
  return well;
}
