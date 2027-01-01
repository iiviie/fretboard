/**
 * The runner's command line (scripts/runner.ts; docs/deploy.md):
 *   npm run runner                         claim → process → repeat (Ctrl-C: stop after this job; twice: now)
 *   npm run runner -- once                 at most one job, then exit with a code (./box.ts; what a container runs)
 *   npm run runner -- publish <id>… | --all [--dry] [--force]   (a song that was built later online is skipped; --force replaces it)
 *   npm run runner -- unpublish <id>
 *   npm run runner -- ear <folder | song.json>… [--dry]   chords by ear, for songs that are online already (--off <song>…: taken back; ./ear.ts)
 *   npm run runner -- ear-tabs <folder | song.json>… [--dry]   the tabs made from those chords (--off <song>… | --all: taken back, the chords stay; ./earTabs.ts)
 *   npm run runner -- words <id>… | --all [--dry]   where their words belong on the recording, for songs that are online already (--off <id>…: taken back; ./words.ts)
 *   npm run runner -- status               what the cloud has vs what is here
 */
import { join, resolve } from 'node:path';
import { CACHE, stemStatus } from '../audio';
import { SONGS } from '../pipeline/song';
import { readCatalog } from '../songs/catalog';
import { plainError } from '../songs/common';
import { closeToOthers, EXIT, oneJob, readableByTools } from './box';
import { clientFromEnv, loadConfig } from './client';
import { earCmd } from './ear';
import { earTabsCmd } from './earTabs';
import { loop } from './runner';
import { mediaOf, publish, type Published } from './publish';
import { wordsCmd } from './words';

const stamp = () => new Date().toTimeString().slice(0, 8);
export const log = (line: string) => console.log(`${stamp()} ${line}`);

const mb = (n: number) => `${(n / 1024 / 1024).toFixed(1)} MB`;

async function publishCmd(args: string[]) {
  const dry = args.includes('--dry') ? join(CACHE, 'publish-dry') : undefined;
  const all = args.includes('--all');
  const ids = all ? readCatalog(SONGS).map((s) => s.recipe.canonical.id) : args.filter((a) => !a.startsWith('--'));
  if (!ids.length) throw new Error('publish <songId>… or publish --all');
  const client = dry ? undefined : clientFromEnv(log);
  await client?.checkVersion();
  const state = client ? await client.state() : undefined;
  if (dry) log(`dry run: writing what would be uploaded to ${resolve(dry).replace(resolve('.') + '/', '')}/<song>/`);
  const done: Published[] = [];
  const failed: { id: string; why: string }[] = [];
  for (const id of ids) {
    try {
      done.push(await publish(id, { log, dry, client, state, force: args.includes('--force') }));
    } catch (e) {
      const why = plainError(e);
      log(`  ${id}: not published: ${why}`);
      failed.push({ id, why });
    }
  }
  const skipped = done.filter((p) => p.skipped);
  log(`${dry ? 'would publish' : 'published'} ${done.length - skipped.length} of ${ids.length}`);
  for (const p of skipped) log(`  ${p.id}: skipped: ${p.skipped}`);
  for (const p of done.filter((p) => !p.skipped)) {
    const media = p.media.map((m) => `${m.key} ${mb(m.bytes)}${m.uploaded ? ' (uploaded)' : ''}`).join(', ') || 'no media';
    log(`  ${p.id}: plays ${p.plays.join(' ')} · stems ${p.stems ? 'yes' : 'no'} · ${media}`);
    for (const n of p.notes) log(`    ${n}`);
  }
  for (const f of failed) log(`  ${f.id}: NOT published: ${f.why}`);
  if (failed.length) process.exitCode = 1;
}

async function statusCmd() {
  const client = clientFromEnv(log);
  const state = await client.state();
  log(`cloud ${client.base}: ${state.songs.length} songs, ${state.tracks.length} tracks`);
  const cloudSongs = new Map(state.songs.map((s) => [s.id, s]));
  const cloudTracks = new Map(state.tracks.map((t) => [t.id, t]));
  const local = readCatalog(SONGS);
  for (const s of local) {
    const id = s.recipe.canonical.id;
    const c = cloudSongs.get(id);
    const t = cloudTracks.get(id);
    const m = await mediaOf(id);
    const same = (k: string | null | undefined, here: string | undefined) => (!k ? 'none' : here === k ? 'same' : 'differs');
    log(
      `  ${id}: ${c ? `online (updated ${new Date(c.updatedAt).toISOString().slice(0, 16).replace('T', ' ')})` : 'not online'}` +
        (t ? ` · audio ${same(t.audioKey, m.audio?.key)} · stems ${same(t.multiKey, m.multi?.key)}` : '') +
        ` · here: stems ${stemStatus(id).state}`,
    );
  }
  const ids = new Set(local.map((s) => s.recipe.canonical.id));
  for (const s of state.songs) if (!ids.has(s.id)) log(`  ${s.id}: online, not in this catalog`);
}

export async function main(argv: string[]): Promise<void> {
  const [cmd, ...args] = argv;
  if (cmd === 'publish') return publishCmd(args);
  if (cmd === 'unpublish') {
    if (args.length !== 1) throw new Error('unpublish <songId>');
    await clientFromEnv(log).deleteSong(args[0]);
    return log(`${args[0]}: removed from the cloud`);
  }
  if (cmd === 'status') return statusCmd();
  if (cmd === 'ear') {
    if (!(await earCmd(args, log, () => (loadConfig().token ? clientFromEnv(log) : null)))) process.exitCode = 1;
    return;
  }
  if (cmd === 'ear-tabs') {
    if (!(await earTabsCmd(args, log, () => clientFromEnv(log)))) process.exitCode = 1;
    return;
  }
  if (cmd === 'words') {
    if (!(await wordsCmd(args, log, () => clientFromEnv(log)))) process.exitCode = 1;
    return;
  }
  if (cmd && cmd !== 'once') throw new Error(`unknown command ${cmd} (once, publish, unpublish, ear, ear-tabs, words, status)`);

  const client = clientFromEnv(log);
  // Read once, then gone from this process's environment too: nothing it starts gets it (server/proc.ts).
  const token = process.env.FRETBOARD_RUNNER_TOKEN;
  delete process.env.FRETBOARD_RUNNER_TOKEN;
  if (cmd === 'once') {
    if (process.env.FRETBOARD_PRIVATE) {
      closeToOthers(process.env.FRETBOARD_PRIVATE);
      if (token && readableByTools(token)) {
        log('not starting: the programs that open strangers’ files could read the runner’s token here');
        process.exitCode = EXIT.error;
        return;
      }
    }
    log(`runner: ${client.base}, one job`);
    process.exitCode = await oneJob(client, log);
    return;
  }
  let stopping = false;
  process.on('SIGINT', () => {
    if (stopping) {
      log('stopped (a job in the cloud is claimed again when its lease runs out)');
      process.exit(130);
    }
    stopping = true;
    log('stopping after this job · Ctrl-C again to stop now');
  });
  log(`runner: ${loadConfig().base}`);
  await loop(client, log, { stopping: () => stopping });
  log('runner stopped');
}
