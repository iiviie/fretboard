/**
 * npm run song -- resolve "<artist>" "<title>" [--chords <UG url>] [--tab <songsterr/flat url>] [--audio <url>]
 * npm run song -- build <id>…
 * npm run song -- report [<id>…]
 */
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { buildSong } from './build';
import { validateRecipe, type Recipe } from './recipe';
import { comparisonTable, reportTable, type Report } from './report';
import { resolveSong } from './resolve';

export const SONGS = resolve('data/songs');
const recipeFile = (id: string) => join(SONGS, `${id}.recipe.json`);
const reportFile = (id: string) => join(SONGS, `${id}.report.json`);
const write = (f: string, v: unknown) => {
  mkdirSync(SONGS, { recursive: true });
  writeFileSync(f, JSON.stringify(v, null, 2) + '\n');
};
const log = (s: string) => console.error(`  ${s}`);

function readRecipe(id: string): Recipe {
  if (!existsSync(recipeFile(id))) throw new Error(`No recipe for ${id}: run resolve first (data/songs/${id}.recipe.json).`);
  const v = validateRecipe(JSON.parse(readFileSync(recipeFile(id), 'utf8')));
  if (!v.ok) throw new Error(`${id}.recipe.json is invalid:\n  ${v.errors.join('\n  ')}`);
  return v.recipe;
}

function flags(args: string[]) {
  const pos: string[] = [];
  const opt: Record<string, string> = {};
  for (let i = 0; i < args.length; i++) {
    if (args[i].startsWith('--')) opt[args[i].slice(2)] = args[++i] ?? '';
    else pos.push(args[i]);
  }
  return { pos, opt };
}

export async function main(argv: string[]) {
  const [cmd, ...rest] = argv;
  const { pos, opt } = flags(rest);
  if (cmd === 'resolve') {
    const [artist, title] = pos;
    if (!artist || !title) throw new Error('usage: resolve "<artist>" "<title>" [--chords url] [--tab url] [--audio url]');
    const recipe = await resolveSong(artist, title, { chords: opt.chords, tab: opt.tab, audio: opt.audio, log });
    const v = validateRecipe(recipe);
    if (!v.ok) throw new Error(`resolve made an invalid recipe:\n  ${v.errors.join('\n  ')}`);
    write(recipeFile(recipe.canonical.id), recipe);
    const r = recipe;
    console.log(`${r.canonical.id}: recipe written (data/songs/${r.canonical.id}.recipe.json)`);
    console.log(`  reference   ${r.reference.durationSec ?? '–'} s, ${r.reference.bpm ?? '–'} bpm (${r.reference.sources.map((s) => `${s.source} ${s.durationSec ?? '–'}`).join(', ')})`);
    console.log(`  recording   ${r.recording ? `${r.recording.durationSec} s "${r.recording.title}" (${r.recording.uploader}) ${r.recording.url}` : 'none'}`);
    console.log(`  chords      ${r.chords ? `${r.chords.url} shift ${r.chords.soundingShift} (capo ${r.chords.capo}, tuning ${r.chords.tuningOffsetSemitones})` : 'none'}`);
    console.log(`  tab         ${r.tab ? `${r.tab.source} ${r.tab.id} part ${r.tab.partIndex} "${r.tab.partName}" (${r.tab.melody}, stems ${r.tab.alignerStems})` : 'none'}`);
    return;
  }
  if (cmd === 'build') {
    if (!pos.length) throw new Error('usage: build <id>…');
    for (const id of pos) {
      const t0 = Date.now();
      console.error(`${id}: building`);
      const report = await buildSong(readRecipe(id), log);
      write(reportFile(id), report);
      console.log(reportTable(report));
      console.log(`(${Math.round((Date.now() - t0) / 1000)} s; data/songs/${id}.report.json)\n`);
    }
    return;
  }
  if (cmd === 'report') {
    const ids = pos.length ? pos : readdirSync(SONGS).filter((f) => f.endsWith('.report.json')).map((f) => f.replace(/\.report\.json$/, '')).sort();
    const reports = ids.map((id) => JSON.parse(readFileSync(reportFile(id), 'utf8')) as Report);
    console.log(comparisonTable(reports, (r) => r.id.split('-').slice(-2).join('-')));
    return;
  }
  throw new Error('usage: song resolve "<artist>" "<title>" [--chords url] [--tab url] [--audio url] | build <id>… | report [<id>…]');
}
