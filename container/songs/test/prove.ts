/**
 * Proves the image (container/songs/Dockerfile) end to end, with nothing real around it: a made-up
 * song (./song.py), the queue and the sources stood in for on this machine (./standin.ts), and a
 * Docker network that reaches nothing else. .github/workflows/song-box.yml runs it:
 *
 *   vite-node container/songs/test/prove.ts <image> <song dir> <tls dir> <what…>
 *
 *   formats   every kind of file an upload may be, read and converted by the image's own ffmpeg
 *   song      a request with an uploaded recording, published with chords that follow it; then, each
 *             in a fresh container: the split made again, a tab added to the song, and another sheet
 *             for it, which must not take the place of the checked one
 *   stop      told to stop: the job is given back; the limits; an empty queue; and the runner's
 *             token out of reach of the programs that open the file
 *   cost      one song, its CPU and memory by stage; COST names the machine sizes to measure
 */
import { execFileSync, spawn } from 'node:child_process';
import { appendFileSync, existsSync, readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import type { Usage } from '../../../server/cloud/meter';
import { HOSTS, queue, SHEET, sources, TAB, type Truth } from './standin';

const [image, songDir, tlsDir, ...what] = process.argv.slice(2);
const NET = 'song-box';
const TOKEN = `not-a-real-token-${process.pid}-0123456789abcdef`;
const truth = JSON.parse(readFileSync(join(songDir, 'song.json'), 'utf8')) as Truth;

let failed = 0;
const lines: string[] = [];
function check(name: string, ok: boolean, value: unknown = '') {
  const line = `${ok ? 'ok  ' : 'FAIL'} ${name}${value === '' ? '' : ` · ${typeof value === 'string' ? value : JSON.stringify(value)}`}`;
  console.log(line);
  lines.push(line);
  if (!ok) failed++;
}
const note = (line: string) => (console.log(line), lines.push(line));
const docker = (args: string[]) => execFileSync('docker', args, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });
const sleep = (ms: number) => new Promise((ok) => setTimeout(ok, ms));
const median = (v: number[]) => [...v].sort((a, b) => a - b)[Math.floor(v.length / 2)] ?? NaN;

const q = queue(TOKEN);
const s = sources(truth, { key: readFileSync(join(tlsDir, 'key.pem')), cert: readFileSync(join(tlsDir, 'cert.pem')) });

interface Ran {
  code: number;
  out: string;
  used: (Usage & { end: string; code: number; kind: string }) | null;
}
/** This machine as the containers see it, and the container that stands where the sites are. */
const gateway = docker(['network', 'inspect', NET, '-f', '{{(index .IPAM.Config 0).Gateway}}']).trim();
let sites = '';
const port = (x: { address(): unknown }) => (x.address() as { port: number }).port;

/**
 * The sites are asked for at port 443, which this machine may be using itself: a container of its own on
 * the network takes the calls and passes them on, bytes as they are, to the port the stand-in got.
 */
function standAtTheSites() {
  const pass = `const net = require('net');
    net.createServer((a) => {
      const b = net.connect(${port(s.server)}, '${gateway}');
      a.pipe(b).pipe(a);
      a.on('error', () => b.destroy());
      b.on('error', () => a.destroy());
    }).listen(443);
    process.on('SIGTERM', () => process.exit(0));`;
  docker(['run', '-d', '--rm', '--name', 'song-box-sites', '--network', NET, '--entrypoint', '/usr/local/bin/node', image, '-e', pass]);
  sites = docker(['inspect', 'song-box-sites', '-f', `{{(index .NetworkSettings.Networks "${NET}").IPAddress}}`]).trim();
}

let n = 0;
/** One start of the image: a fresh container, removed afterwards. `during` runs beside it. */
async function start(env: Record<string, string> = {}, args: string[] = [], during?: (name: string) => Promise<void>): Promise<Ran> {
  const name = `song-box-${++n}`;
  const all: Record<string, string> = { FRETBOARD_API: `http://${gateway}:${port(q.server)}`, NODE_EXTRA_CA_CERTS: '/tls/ca.pem',
    // Shorter than a split here: a job that goes quiet while it splits fails the proof, on a fast machine too.
    ...(what.includes('cost') ? {} : { FRETBOARD_STALL_MINUTES: '2' }), ...env };
  const p = spawn(
    'docker',
    ['run', '--name', name, '--rm', '--network', NET, ...HOSTS.flatMap((h) => ['--add-host', `${h}:${sites}`]), '-v', `${resolve(tlsDir, 'ca.pem')}:/tls/ca.pem:ro`,
      '-e', 'FRETBOARD_RUNNER_TOKEN', ...Object.entries(all).flatMap(([k, v]) => ['-e', `${k}=${v}`]), ...args, image],
    { env: { ...process.env, FRETBOARD_RUNNER_TOKEN: TOKEN }, stdio: ['ignore', 'pipe', 'pipe'] },
  );
  let out = '';
  for (const f of [p.stdout, p.stderr]) f.on('data', (d) => ((out += d), process.stdout.write(String(d).replace(/^(?=.)/gm, '    '))));
  const code = new Promise<number>((ok) => p.on('close', (c) => ok(c ?? -1)));
  if (during) await Promise.race([during(name), code]);
  const c = await code;
  const u = /^@@usage (.*)$/m.exec(out);
  return { code: c, out, used: u ? JSON.parse(u[1]) : null };
}

const id = 'the-test-tones-made-in-a-container';
const song = { artist: truth.artist, title: truth.title };
/** The recording as a visitor's file (a long one as m4a: an upload is at most 60 MB). */
const file = ['song.wav', 'song.m4a'].find((f) => existsSync(join(songDir, f))) ?? 'song.wav';
const upload = async () => (await q.page('POST', `/api/songs/uploads?name=${file}`, undefined, { bytes: readFileSync(join(songDir, file)), type: file.endsWith('.wav') ? 'audio/wav' : 'audio/mp4' })).body.upload as string;
const job = (jobId: string) => q.db.prepare('SELECT * FROM jobs WHERE id = ?').get(jobId) as { state: string; view: string; attempts: number; released: number };
const newest = () => q.db.prepare('SELECT * FROM jobs ORDER BY created_at DESC, rowid DESC').get() as { id: string; state: string; view: string };
const used = (label: string, r: Ran) => {
  const u = r.used;
  if (!u) return check(`${label}: says what it used`, false);
  note(`USED ${label}: ${u.wallSec} s, ${u.cpuSec} CPU s (${(u.cpuSec / truth.seconds).toFixed(2)} per second of music), peak ${u.peakMemoryMb} MB`);
  for (const [k, v] of Object.entries(u.stages)) note(`USED ${label}:   ${k}: ${v.wallSec} s, ${v.cpuSec} CPU s`);
  note(`USED ${label}:   by program: ${JSON.stringify(u.programs)}`);
};

/** The published answers a page gets, against where the chords and bars really are. */
async function follows(label: string, views: ('chords' | 'tab')[] = ['chords', 'tab']) {
  const chords = (await q.page('GET', `/api/songs/${id}/play?view=chords`)).body;
  check(`${label}: the chords follow the recording`, chords.follow === 'synced', { follow: chords.follow, why: chords.why });
  const got: (number | null)[] = chords.sync?.changes ?? [];
  const off = truth.chords.map((c, i) => (typeof got[i] === 'number' ? Math.abs((got[i] as number) - c.t) : Infinity));
  const near = off.filter((x) => x <= 0.15).length / off.length;
  check(`${label}: its ${truth.chords.length} chord changes are where they were played`, got.length === truth.chords.length && near >= 0.85, { found: got.length, median: +median(off).toFixed(3), within150ms: +near.toFixed(3) });
  // What a sheet without the recording could do at best: the same chords spread evenly over it.
  const even = truth.chords.map((c, i) => Math.abs((truth.seconds * (i + 0.5)) / truth.chords.length - c.t));
  note(`     (spread evenly they would be off by ${median(even).toFixed(2)} s)`);
  if (!views.includes('tab')) return { chords };
  const tab = (await q.page('GET', `/api/songs/${id}/play?view=tab`)).body;
  const bars: number[] = tab.sync?.bars ?? [];
  const barOff = truth.bars.map((t, i) => Math.abs((bars[i] ?? Infinity) - t));
  check(`${label}: the tab follows it too`, tab.follow === 'synced' && median(barOff) <= 0.06, { follow: tab.follow, why: tab.why, median: +median(barOff).toFixed(3) });
  return { chords };
}

async function proveSong() {
  // Nobody has written a tab of it yet.
  s.has.tab = false;
  const token = await upload();
  const asked = await q.page('POST', '/api/songs', { ...song, audioUpload: token });
  check('a visitor asks for a song with a file of their own', asked.status === 202, asked.status);
  const jobId = asked.body.job.id as string;
  // What the page's progress shows while it works.
  const seen = new Set<string>();
  let leases = 0;
  let last = 0;
  const r = await start({}, [], async () => {
    for (;;) {
      await sleep(500);
      const row = q.db.prepare('SELECT view, lease_until, state FROM jobs WHERE id = ?').get(jobId) as { view: string; lease_until: number; state: string };
      for (const [k, v] of Object.entries(JSON.parse(row.view).stages ?? {}) as [string, { state: string }][]) if (v.state === 'active') seen.add(k);
      if (row.lease_until && row.lease_until !== last) (leases++, (last = row.lease_until));
      if (row.state === 'done' || row.state === 'failed') return;
    }
  });
  check('one start did the one job and ended with 0', r.code === 0 && job(jobId).state === 'done', { code: r.code, state: job(jobId).state, error: JSON.parse(job(jobId).view).error });
  check('the page saw it move', seen.size >= 3 && leases > 3, { stages: [...seen], renewals: leases });
  check('the upload is gone once used', q.uploads.objects.size === 0);
  used('a new song', r);
  const first = await follows('the published song', ['chords']);
  const d = (await q.page('GET', `/api/songs/${id}`)).body;
  note(`     verdicts: ${JSON.stringify(d.verdicts ?? (await q.page('GET', '/api/songs')).body.songs[0]?.verdicts)}`);
  check('its split is there for the mixer', !!first.chords.track.multiSrc, first.chords.track.multiSrc);
  const kept = q.db.prepare('SELECT length(recipe) AS recipe, length(report) AS report FROM recipes WHERE song_id = ?').get(id) as { recipe: number; report: number };
  check('its recipe and report outlived the container', kept?.recipe > 1000 && kept?.report > 1000, kept);
  const sha = () => (q.db.prepare('SELECT audio_key FROM tracks WHERE id = ?').get(id) as { audio_key: string }).audio_key;
  const audio = sha();
  if (failed) return;

  // An empty disk: only the split is missing online.
  q.db.prepare('UPDATE tracks SET multi_key = NULL WHERE id = ?').run(id);
  for (const k of [...q.media.objects.keys()]) if (k.startsWith('multi/')) q.media.objects.delete(k);
  const st = await q.page('POST', `/api/stems/${id}`);
  check('a visitor asks for the split', st.body.state === 'running', st.body);
  const r2 = await start();
  const after = await q.page('GET', `/api/stems/${id}`);
  check('a fresh container fetched the recording and split it', r2.code === 0 && after.body.state === 'ready' && q.calls.includes(`GET /api/runner/media/${audio}`), { code: r2.code, state: after.body });
  used('a split', r2);

  // An empty disk again: now there is a tab, and a visitor brings it.
  const recipe = () => JSON.parse((q.db.prepare('SELECT recipe FROM recipes WHERE song_id = ?').get(id) as { recipe: string }).recipe) as { chords?: { url: string }; tab?: { id: unknown } };
  check('the song has no tab yet', !recipe().tab && !!recipe().chords);
  s.has.tab = true;
  const more = await q.page('POST', '/api/songs', { ...song, tabUrl: TAB });
  check('a visitor brings a tab for it', more.status === 202, more.status);
  const r3 = await start();
  const j3 = JSON.parse(job(more.body.job.id).view);
  check('a fresh container did the follow-up job', r3.code === 0 && j3.state === 'done' && !(j3.notes ?? []).length, { code: r3.code, state: j3.state, error: j3.error, notes: j3.notes });
  used('a tab added to it', r3);
  await follows('the changed song');
  check('from the same recording', sha() === audio, sha());
  check('its sheet is the one it had, and it has a tab now', recipe().chords?.url === SHEET(1) && !!recipe().tab, recipe().chords?.url);

  // And again: another sheet. Which one a song is learned from isn't a visitor's choice (keepsOld in
  // server/songs/catalog.ts), and only the recipe from the queue can tell this container there was one.
  const before = JSON.stringify(recipe());
  const again = await q.page('POST', '/api/songs', { ...song, chordsUrl: SHEET(2) });
  check('a visitor brings another sheet', again.status === 202, again.status);
  const r4 = await start();
  const j4 = JSON.parse(job(again.body.job.id).view);
  check('a fresh container measured it, and said the checked one stays', r4.code === 0 && j4.state === 'done' && /keeps its checked sheet/.test((j4.notes ?? []).join()), { code: r4.code, state: j4.state, error: j4.error, notes: j4.notes });
  check('the song is as it was', JSON.stringify(recipe()) === before && sha() === audio);
  await follows('the song that stayed');
  const strays = [...new Set(s.calls.map((c) => c.split('/')[0]))].filter((h) => !HOSTS.includes(h));
  check('nothing else was asked', strays.length === 0, strays);
}

/** Runs `sh -c` in a running container, as its user. */
const inside = (name: string, sh: string) => {
  try {
    return docker(['exec', name, 'sh', '-c', sh]);
  } catch (e) {
    return `${(e as { stdout?: string }).stdout ?? ''}`;
  }
};

async function proveStop() {
  const idle = await start();
  check('nothing queued: ends at once with 3', idle.code === 3, idle.code);

  const asked = await q.page('POST', '/api/songs', { ...song, audioUpload: await upload() });
  const jobId = asked.body.job.id as string;
  const working = async (name: string) => {
    for (;;) {
      await sleep(400);
      if (inside(name, 'cat /proc/[0-9]*/comm').includes('htdemucs-rs')) return;
    }
  };
  let took = 0;
  const r = await start({}, [], async (name) => {
    await working(name);
    // While the separator, and before it ffprobe, ffmpeg and the song's own worker, run as this user.
    // (Not the shell that looks: Docker gives an exec what the container was started with.)
    const envs = inside(name, 'for p in /proc/[0-9]*; do [ $p = /proc/$$ ] && continue; echo "$p $(cat $p/comm) $(tr "\\0" "\\n" < $p/environ 2>/dev/null | wc -l) $(tr "\\0" "\\n" < $p/environ 2>/dev/null | grep -c TOKEN)"; done');
    note(envs.trim().replace(/^/gm, '     '));
    const rows = envs.trim().split('\n').map((l) => l.split(' '));
    check('no program’s environment gives the token away', rows.length > 3 && rows.every((x) => x[3] === '0'), rows.length);
    check('the runner’s own can’t be read, the separator’s can', rows.find((x) => x[0] === '/proc/1')?.[2] === '0' && Number(rows.find((x) => x[1] === 'htdemucs-rs')?.[2]) > 5);
    check('nor its memory', !/bytes/.test(inside(name, 'head -c 16 /proc/1/mem 2>&1; ls -l /proc/1/fd >/dev/null 2>&1 && echo bytes')));
    check('nor any file in the image or its work', inside(name, `grep -rl "${TOKEN}" /work /app /etc 2>/dev/null | head`).trim() === '');
    check('its user can write only its work', inside(name, 'id -u; for d in /app /app/js /opt/weights /usr/local/bin /etc; do touch $d/x 2>/dev/null && echo "wrote $d"; done').trim() === '10001');
    const t0 = Date.now();
    // Not waited for in this thread: the queue it has to tell runs here.
    await new Promise((ok) => spawn('docker', ['stop', '-t', '60', name], { stdio: 'ignore' }).on('close', ok));
    took = (Date.now() - t0) / 1000;
  });
  const j = job(jobId);
  check('told to stop, it gave the job back and ended with 4', r.code === 4 && j.state === 'queued' && j.released === 1, { code: r.code, state: j.state, released: j.released, seconds: took });
  check('quickly', took < 10, took);
  check('the upload is still there for the next start', q.uploads.objects.size === 1);

  const big = await start({ FRETBOARD_JOB_MEMORY_MB: '700' });
  const b = JSON.parse(job(jobId).view);
  check('over its memory limit: failed in plain words, 5', big.code === 5 && b.state === 'failed' && /memory/.test(b.error), { code: big.code, error: b.error });

  // The same on a machine that is simply too small, whether the runner or the kernel sees it first.
  await q.page('POST', '/api/songs', { ...song, audioUpload: await upload() });
  const oom = await start({}, ['--memory', '900m', '--memory-swap', '900m']);
  const o = JSON.parse(newest().view);
  check('out of the machine’s memory: failed in plain words, and no worse song put online', (oom.code === 5 || oom.code === 0) && o.state === 'failed' && /memory/.test(o.error) && !(q.db.prepare('SELECT count(*) AS n FROM songs').get() as { n: number }).n, { code: oom.code, error: o.error });

  await q.page('POST', '/api/songs', { ...song, audioUpload: await upload() });
  const slow = await start({ FRETBOARD_JOB_MINUTES: '0.3' });
  const sl = JSON.parse(newest().view);
  check('over its time limit: failed in plain words, 5', slow.code === 5 && sl.state === 'failed' && /longer than/.test(sl.error), { code: slow.code, error: sl.error });
}

/** Every kind of file an upload may be (server/songs/upload.ts), with a cover picture where the kind has one. */
function proveFormats() {
  const files = ['a.mp3', 'cover.mp3', 'a.m4a', 'cover.m4a', 'alac.m4a', 'video.mov', 'a.wav', 'a24.wav', 'a.flac', 'cover.flac', 'a.ogg', 'opus.ogg', 'a.webm', 'video.webm', 'a.aiff'];
  for (const f of files) {
    const dir = resolve(songDir, 'formats');
    if (!existsSync(join(dir, f))) {
      check(`reads ${f}`, false, 'the file wasn’t made');
      continue;
    }
    const sh = `ffprobe -v error -show_entries stream=codec_type:format=format_name,duration -of json /in/${f} && ffmpeg -v error -y -i /in/${f} -vn -map_metadata -1 -c:a aac -b:a 256k -ar 44100 -fflags +bitexact -flags:a +bitexact /work/tmp/out.m4a && ffprobe -v error -show_entries format=duration -of default=nw=1:nk=1 /work/tmp/out.m4a`;
    try {
      const out = docker(['run', '--rm', '--network', 'none', '-v', `${dir}:/in:ro`, '--entrypoint', '/bin/sh', image, '-c', sh]);
      const sec = Number(out.trim().split('\n').pop());
      check(`reads ${f}`, Math.abs(sec - 5) < 0.2 && /"codec_type": "audio"/.test(out), `${sec} s`);
    } catch (e) {
      check(`reads ${f}`, false, String((e as { stderr?: string }).stderr ?? e).slice(0, 300));
    }
  }
}

async function cost() {
  // <label>;<docker args>;<env>, one per line
  for (const line of (process.env.COST ?? '').split('\n').map((l) => l.trim()).filter(Boolean)) {
    const [label, args = '', env = ''] = line.split(';');
    await q.page('POST', '/api/songs', { ...song, audioUpload: await upload() });
    const r = await start(Object.fromEntries(env.split(' ').filter(Boolean).map((e) => e.split('=') as [string, string])), args.split(' ').filter(Boolean));
    const j = newest();
    check(`${label}: done`, r.code === 0 && j.state === 'done', { code: r.code, state: j.state, error: JSON.parse(j.view).error });
    used(label, r);
    if (r.used) note(`COST ${JSON.stringify({ label, seconds: truth.seconds, ...r.used })}`);
    if (j.state === 'done') await follows(label);
    // As if it had never been asked for.
    for (const t of ['jobs', 'plays', 'recipes', 'songs', 'tracks', 'uploads']) q.db.exec(`DELETE FROM ${t}`);
    q.media.objects.clear();
    q.uploads.objects.clear();
  }
}

await new Promise<void>((ok) => q.server.listen(0, '0.0.0.0', ok));
await new Promise<void>((ok) => s.server.listen(0, '0.0.0.0', ok));
standAtTheSites();
await sleep(1000);
try {
  if (what.includes('formats')) proveFormats();
  if (what.includes('song')) await proveSong();
  if (what.includes('stop')) await proveStop();
  if (what.includes('cost')) await cost();
} catch (e) {
  check('ran to the end', false, e instanceof Error ? (e.stack ?? e.message) : String(e));
}
if (process.env.GITHUB_STEP_SUMMARY) appendFileSync(process.env.GITHUB_STEP_SUMMARY, `### ${what.join(', ')}\n\n\`\`\`\n${lines.join('\n')}\n\`\`\`\n`);
console.log(failed ? `${failed} failed` : 'all ok');
process.exit(failed ? 1 : 0);
