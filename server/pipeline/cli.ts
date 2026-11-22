/**
 * npm run song -- resolve "<artist>" "<title>" [--chords <UG url>] [--tab <songsterr/flat url>] [--audio <url or file>] [--refresh recording,chords,tab,reference|all]
 * npm run song -- build <id>… [--tab-part <n> --out <file>]   (a throwaway variant: another Songsterr part)
 * npm run song -- report [<id>…]
 */
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { buildSong } from './build';
import { validateRecipe, type Recipe } from './recipe';
import { comparisonTable, reportTable, type Report } from './report';
import { repairSong } from './repair';
import { resolveSong, type RefreshPart } from './resolve';
import { compareReports, freshBuild } from './verify';
import { toolVersions } from './tools';
import { trackIdFor } from '../audio';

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
    // --keep is a switch; every other option takes a value.
    if (args[i] === '--keep') opt.keep = 'true';
    else if (args[i].startsWith('--')) opt[args[i].slice(2)] = args[++i] ?? '';
    else pos.push(args[i]);
  }
  return { pos, opt };
}

export async function main(argv: string[]) {
  const [cmd, ...rest] = argv;
  const { pos, opt } = flags(rest);
  if (cmd === 'resolve') {
    const [artist, title] = pos;
    if (!artist || !title) throw new Error('usage: resolve "<artist>" "<title>" [--chords url] [--tab url] [--audio url-or-file] [--refresh recording,chords,tab,reference|all]');
    const id = trackIdFor(artist, title);
    const existing = existsSync(recipeFile(id)) ? readRecipe(id) : null;
    const refresh = (opt.refresh ?? '').split(',').map((s) => s.trim()).filter(Boolean);
    const parts = ['reference', 'recording', 'chords', 'tab'];
    const bad = refresh.filter((p) => p !== 'all' && !parts.includes(p));
    if (bad.length) throw new Error(`--refresh takes ${parts.join(', ')} or all (comma-separated), not ${bad.join(', ')}`);
    const recipe = await resolveSong(artist, title, {
      chords: opt.chords,
      tab: opt.tab,
      audio: opt.audio,
      existing,
      refresh: (refresh.includes('all') ? parts : refresh) as RefreshPart[],
      log,
    });
    await repairSong(recipe, log);
    const v = validateRecipe(recipe);
    if (!v.ok) throw new Error(`resolve made an invalid recipe:\n  ${v.errors.join('\n  ')}`);
    write(recipeFile(recipe.canonical.id), recipe);
    const r = recipe;
    console.log(`${r.canonical.id}: recipe written (data/songs/${r.canonical.id}.recipe.json)`);
    console.log(`  reference   ${r.reference.durationSec ?? '–'} s, ${r.reference.bpm ?? '–'} bpm (${r.reference.sources.map((s) => `${s.source} ${s.durationSec ?? '–'}`).join(', ')})`);
    console.log(`  recording   ${r.recording ? `${r.recording.durationSec} s "${r.recording.title}" (${r.recording.uploader}) ${r.recording.url}\n              ${r.recording.chosenBecause}` : `none: ${r.recordingNone?.message ?? 'not searched'}`}`);
    for (const c of r.recording?.candidatesConsidered ?? r.recordingNone?.candidatesConsidered ?? [])
      if (c.probe || c.chosen) console.log(`    ${c.chosen ? '*' : ' '} #${c.rank ?? '-'} ${c.durationSec ?? '?'} s "${c.title}" (${c.uploader}): ${c.decision ?? ''}`);
    console.log(`  chords      ${r.chords ? `${r.chords.url} shift ${r.chords.soundingShift} (capo ${r.chords.capo}, tuning ${r.chords.tuningOffsetSemitones})` : 'none'}`);
    console.log(`  tab         ${r.tab ? `${r.tab.source} ${r.tab.id} part ${r.tab.partIndex} "${r.tab.partName}" (${r.tab.melody}, stems ${r.tab.alignerStems})` : 'none'}`);
    return;
  }
  if (cmd === 'repair') {
    if (!pos.length) throw new Error('usage: repair <id>…');
    for (const id of pos) {
      console.error(`${id}: repairing`);
      const recipe = await repairSong(readRecipe(id), log);
      // The tools this repair measured with are the ones the recipe now pins.
      recipe.tools = await toolVersions(id);
      const v = validateRecipe(recipe);
      if (!v.ok) throw new Error(`repair made an invalid recipe:\n  ${v.errors.join('\n  ')}`);
      write(recipeFile(id), recipe);
      console.log(`${id}: recipe written; repairs: ${[...(recipe.chords?.repairs ?? []), ...(recipe.tab?.repairs ?? [])].join('; ') || 'none'}`);
    }
    return;
  }
  if (cmd === 'build') {
    if (!pos.length) throw new Error('usage: build <id>…');
    for (const id of pos) {
      const t0 = Date.now();
      console.error(`${id}: building`);
      const recipe = readRecipe(id);
      // A throwaway variant: another part of the same tab, reported to --out (never to data/songs).
      const variant = opt['tab-part'] !== undefined;
      if (variant) {
        if (!recipe.tab || recipe.tab.source !== 'songsterr') throw new Error('--tab-part needs a Songsterr tab in the recipe');
        const n = Number(opt['tab-part']);
        recipe.tab = { ...recipe.tab, partIndex: n, partName: `part ${n} (variant)`, url: recipe.tab.url.replace(/t\d+$/, `t${n}`), chosenBecause: 'variant from the command line' };
      }
      const report = await buildSong(recipe, log);
      // --out: a report somewhere else (a variant, or verify's fresh build), never data/songs.
      const out = opt.out ? resolve(opt.out) : variant ? resolve(`${id}.tab-part-${opt['tab-part']}.report.json`) : reportFile(id);
      if (out !== reportFile(id)) writeFileSync(out, JSON.stringify(report, null, 2) + '\n');
      else write(out, report);
      console.log(reportTable(report));
      console.log(`(${Math.round((Date.now() - t0) / 1000)} s; ${out})\n`);
    }
    return;
  }
  if (cmd === 'verify') {
    const ids = pos.length ? pos : readdirSync(SONGS).filter((f) => f.endsWith('.recipe.json')).map((f) => f.replace(/\.recipe\.json$/, '')).sort();
    let bad = 0;
    for (const id of ids) {
      readRecipe(id);
      const committed = JSON.parse(readFileSync(reportFile(id), 'utf8')) as Report;
      const { report, seconds, dir } = await freshBuild(id, log, opt.keep !== undefined);
      const diffs = compareReports(committed, report);
      const own = diffs.filter((d) => d.kind !== 'upstream' && d.kind !== 'tools');
      console.log(`${id}: ${own.length ? 'DIFFERS' : 'same'} (fresh build ${seconds} s${opt.keep !== undefined ? `, kept in ${dir}` : ''})`);
      for (const d of diffs) console.log(`  ${d.kind.padEnd(8)} ${d.what}`);
      if (own.length) bad++;
    }
    if (bad) process.exitCode = 1;
    return;
  }
  if (cmd === 'report') {
    const ids = pos.length ? pos : readdirSync(SONGS).filter((f) => f.endsWith('.report.json')).map((f) => f.replace(/\.report\.json$/, '')).sort();
    const reports = ids.map((id) => JSON.parse(readFileSync(reportFile(id), 'utf8')) as Report);
    console.log(comparisonTable(reports, (r) => r.id.split('-').slice(-2).join('-')));
    return;
  }
  throw new Error('usage: song verify [<id>…] [--keep] | resolve "<artist>" "<title>" [--chords url] [--tab url] [--audio url] | build <id>… | report [<id>…]');
}
