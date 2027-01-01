/**
 * npm run song -- resolve "<artist>" "<title>" [--chords <UG url>] [--tab <songsterr/flat url>] [--audio <url or file>] [--refresh recording,chords,tab,reference|all]
 * npm run song -- build <id>… [--tab-part <n> --out <file>]   (a throwaway variant: another Songsterr part)
 * npm run song -- report [<id>…]
 * npm run song -- tab <chords by ear.json>… [--out <folder>]   (a tab made from a song's stored chords by ear: files only, ./tab.ts)
 * npm run song -- words <id>… [--out <folder>]   (where a built song's words belong on its recording, and nothing else of it)
 */
import { readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { stopSplit, trackInfo, whenOutOfMemory } from '../audio';
import { buildSong, keepLyricSync, voiceFile } from './build';
import { measureLyricSync } from './lyricsAlign';
import { validateRecipe } from './recipe';
import { comparisonTable, reportTable, type Report } from './report';
import { repairSong } from './repair';
import { type RefreshPart } from './resolve';
import { readRecipe, recipeFile, reportFile, requestSong, SONGS, writeAtomic, writeSong } from './song';
import { compareReports, freshBuild, verifyResult } from './verify';
import { evalInChild, runEval } from './eval';
import { tabCmd } from './tab';
import { toolVersions } from './tools';

export { SONGS };
const log = (s: string) => console.error(`  ${s}`);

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
    const refresh = (opt.refresh ?? '').split(',').map((s) => s.trim()).filter(Boolean);
    const parts = ['reference', 'recording', 'chords', 'tab'];
    const bad = refresh.filter((p) => p !== 'all' && !parts.includes(p));
    if (bad.length) throw new Error(`--refresh takes ${parts.join(', ')} or all (comma-separated), not ${bad.join(', ')}`);
    // resolve → repair → build, recipe and report written together at the end.
    const { recipe, report } = await requestSong(artist, title, { chords: opt.chords, tab: opt.tab, audio: opt.audio, audioName: opt['audio-name'], refresh: refresh as (RefreshPart | 'all')[] }, log);
    console.log(`${recipe.canonical.id}: recipe and report written (data/songs/${recipe.canonical.id}.*.json)`);
    const r = recipe;
    console.log(`${r.canonical.id}: recipe written (data/songs/${r.canonical.id}.recipe.json)`);
    console.log(`  reference   ${r.reference.durationSec ?? '–'} s, ${r.reference.bpm ?? '–'} bpm (${r.reference.sources.map((s) => `${s.source} ${s.durationSec ?? '–'}`).join(', ')})`);
    console.log(`  recording   ${r.recording ? `${r.recording.durationSec} s "${r.recording.title}" (${r.recording.uploader}) ${r.recording.url}\n              ${r.recording.chosenBecause}` : `none: ${r.recordingNone?.message ?? 'not searched'}`}`);
    for (const c of r.recording?.candidatesConsidered ?? r.recordingNone?.candidatesConsidered ?? [])
      if (c.probe || c.chosen) console.log(`    ${c.chosen ? '*' : ' '} #${c.rank ?? '-'} ${c.durationSec ?? '?'} s "${c.title}" (${c.uploader}): ${c.decision ?? ''}`);
    console.log(reportTable(report));
    console.log(`  chords      ${r.chords ? `${r.chords.url} shift ${r.chords.soundingShift} (capo ${r.chords.capo}, tuning ${r.chords.tuningOffsetSemitones})` : 'none'}`);
    console.log(`  tab         ${r.tab ? `${r.tab.source} ${r.tab.id} part ${r.tab.partIndex} "${r.tab.partName}" (${r.tab.melody}, stems ${r.tab.alignerStems})` : 'none'}`);
    return;
  }
  if (cmd === 'eval') {
    const code = await evalInChild(pos);
    if (code) process.exitCode = code;
    return;
  }
  if (cmd === 'eval-child') {
    const misses = await runEval(pos, log);
    if (misses) process.exitCode = 1;
    return;
  }
  if (cmd === 'request-scratch') {
    // The child of requestSongScratch: a request on stdin, written to FRETBOARD_SONGS_OUT.
    const { artist, title, opts: o } = JSON.parse(await new Promise<string>((ok) => {
      let s = '';
      process.stdin.on('data', (d) => (s += d));
      process.stdin.on('end', () => ok(s));
    }));
    const stage = (st: string, line: string) => process.env.FRETBOARD_PROGRESS && console.error(`@@stage ${st}\t${line.replace(/\n/g, ' ')}`);
    // Measured on a machine that couldn't do all of it: not this song's result, so it ends there
    // and then, with that as its last line (requestSongScratch takes it for the reason).
    whenOutOfMemory((why) => {
      stopSplit();
      console.error(why);
      process.exit(1);
    });
    await requestSong(artist, title, { ...o, dryRun: false }, log, stage);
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
      writeAtomic(recipeFile(id), recipe);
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
      else writeSong(recipe, report);
      console.log(reportTable(report));
      console.log(`(${Math.round((Date.now() - t0) / 1000)} s; ${out})\n`);
    }
    return;
  }
  if (cmd === 'verify') {
    const ids = pos.length ? pos : readdirSync(SONGS).filter((f) => f.endsWith('.recipe.json')).map((f) => f.replace(/\.recipe\.json$/, '')).sort();
    let bad = 0;
    // --device cpu: the fresh builds split on the CPU (bit-stable; the Apple GPU isn't under load).
    if (opt.device === 'cpu') process.env.FRETBOARD_DEMUCS_DEVICE = 'cpu';
    else if (opt.device !== undefined && opt.device !== 'mps') throw new Error('--device cpu | mps');
    for (const id of ids) {
      readRecipe(id);
      const committed = JSON.parse(readFileSync(reportFile(id), 'utf8')) as Report;
      const { report, seconds, dir } = await freshBuild(id, log, opt.keep !== undefined);
      const diffs = compareReports(committed, report);
      const result = verifyResult(diffs);
      const head = result === 'same' ? 'same' : result === 'same-stems' ? 'same result; stems not bit-identical (was the GPU busy?)' : 'DIFFERS';
      console.log(`${id}: ${head} (fresh build ${seconds} s${opt.device === 'cpu' ? ', Demucs on the CPU' : ''}${opt.keep !== undefined ? `, kept in ${dir}` : ''})`);
      for (const d of diffs) console.log(`  ${d.kind.padEnd(8)} ${d.what}`);
      if (result === 'differs') bad++;
    }
    if (bad) process.exitCode = 1;
    return;
  }
  if (cmd === 'tab') {
    if (!pos.length) throw new Error('usage: tab <chords by ear.json>… [--out <folder>] [--maps <file> --trust <file> --from <0 to 1>]');
    if (!(await tabCmd(pos, opt, log))) process.exitCode = 1;
    return;
  }
  if (cmd === 'words') {
    // For songs built before the voice was asked: only a certain place is written, everything else of the report stays.
    if (!pos.length) throw new Error('usage: words <id>… [--out <folder>]');
    for (const id of pos) {
      const { canonical } = readRecipe(id);
      const report = JSON.parse(readFileSync(reportFile(id), 'utf8')) as Report;
      const voice = voiceFile(id);
      if (!voice) {
        console.log(`${id}: left as it is: its voice part isn’t on this machine`);
        continue;
      }
      // The length its page asks for the words with; without the recording here, the one the report measured.
      const long = trackInfo(id)?.duration ?? Number(report.stages.recording.measurements.durationSec);
      if (!(long > 0)) {
        console.log(`${id}: left as it is: how long its recording is isn’t known`);
        continue;
      }
      const l = await measureLyricSync(voice, canonical.artist, canonical.title, long);
      if (!l || (l.status !== 'matched' && l.status !== 'cover-aligned')) {
        console.log(`${id}: left as it is: no words with times were found, or where they belong isn’t certain`);
        continue;
      }
      keepLyricSync(report.stages.recording, l);
      const out = opt.out ? resolve(opt.out, `${id}.report.json`) : reportFile(id);
      writeAtomic(out, report);
      console.log(`${id}: ${l.note}; ${out}`);
    }
    return;
  }
  if (cmd === 'report') {
    const ids = pos.length ? pos : readdirSync(SONGS).filter((f) => f.endsWith('.report.json')).map((f) => f.replace(/\.report\.json$/, '')).sort();
    const reports = ids.map((id) => JSON.parse(readFileSync(reportFile(id), 'utf8')) as Report);
    console.log(comparisonTable(reports, (r) => r.id.split('-').slice(-2).join('-')));
    return;
  }
  throw new Error('usage: song verify [<id>…] [--keep] | resolve "<artist>" "<title>" [--chords url] [--tab url] [--audio url] | build <id>… | report [<id>…] | words <id>…');
}
