/**
 * Proves the image (container/songs/Dockerfile) end to end, with nothing real around it: a made-up
 * song (./song.py), the queue and the sources stood in for on this machine (./standin.ts), and a
 * Docker network that reaches nothing else. .github/workflows/song-box.yml runs it:
 *
 *   vite-node container/songs/test/prove.ts <image> <song dir> <tls dir> <what…>
 *
 *   formats   every kind of file an upload may be, read and converted by the image's own ffmpeg
 *   song      a request with an uploaded recording, published with chords and tab that follow it;
 *             then, each in a fresh container: the split made again, its tab taken anew after a
 *             correction, and another sheet for it, which must not take the place of the checked one
 *   stop      told to stop: the job is given back; the limits, the runner's own and the kernel's; an
 *             empty queue; a site older than the runner; and the runner's token out of reach of the
 *             programs that open the file
 *   killed    the songs' own starter (worker/maker.ts, ./object.ts) from the visitor's request to the
 *             song online, its first container killed -9 in the middle of the split
 *   sources   a recording by search and by link: yt-dlp and ffmpeg of the image on every way such
 *             sites stream (SoundCloud and a plain site stood in for)
 *   outage    the site gone twice for more than a minute at the end of a job
 *   ear       a song by its names alone, with no site of tabs to ask: its recording searched for, its chords heard and
 *             published, against what was really played
 *   long      a recording near the longest one that is taken
 *   cost      one song, its CPU and memory by stage; COST names the machine sizes to measure
 *   score     one song: how far off its chords and bars are, for the separator settings in COST
 *
 * sources, outage and long have a perfect split put in the separator's place (the parts the song was
 * mixed from): what they prove is everything around it, and the real one is slow here.
 */
import { execFileSync, spawn, spawnSync } from 'node:child_process';
import { appendFileSync, chmodSync, existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import type { Usage } from '../../../server/cloud/meter';
import { starter } from './object';
import { FILES, HOSTS, queue, SHEET, sources, TRACK_PAGE, type Truth } from './standin';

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
/** The same, not waited for in this thread: whoever needs the stand-ins needs it free. */
const dockerAside = (args: string[]) =>
  new Promise<{ code: number; out: string }>((ok) => {
    const p = spawn('docker', args, { stdio: ['ignore', 'pipe', 'pipe'] });
    let out = '';
    for (const f of [p.stdout, p.stderr]) f.on('data', (d) => (out += d));
    p.on('close', (c) => ok({ code: c ?? -1, out }));
  });
const sleep = (ms: number) => new Promise((ok) => setTimeout(ok, ms));
const median = (v: number[]) => [...v].sort((a, b) => a - b)[Math.floor(v.length / 2)] ?? NaN;

const q = queue(TOKEN);
const s = sources(truth, { key: readFileSync(join(tlsDir, 'key.pem')), cert: readFileSync(join(tlsDir, 'cert.pem')) }, resolve(songDir, 'stream'));

interface Ran {
  code: number;
  out: string;
  used: (Usage & { end: string; code: number; kind: string }) | null;
  /** The kernel stopped something in it to have memory. */
  oom: boolean;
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

/**
 * What a container needs to find the stand-ins and believe them: their names, and the certificate's maker
 * for Node and, in place of the list it brings (certifi), for yt-dlp.
 */
const around = () => ['--network', NET, ...HOSTS.flatMap((h) => ['--add-host', `${h}:${sites}`]), '-v', `${resolve(tlsDir, 'ca.pem')}:/tls/ca.pem:ro`,
  '-v', `${resolve(tlsDir, 'ca.pem')}:/opt/ytdlp/lib/python3.11/site-packages/certifi/cacert.pem:ro`, '-e', 'NODE_EXTRA_CA_CERTS=/tls/ca.pem'];
const api = () => `http://${gateway}:${port(q.server)}`;

/** Whether what splits is the real separator. */
let perfect = false;
/** The parts the song was mixed from, given as the separator's answer (its arguments and files as htdemucs-rs has them). */
function perfectSplit(): string[] {
  perfect = true;
  const dir = resolve(songDir, 'parts');
  writeFileSync(join(dir, 'split'), `#!/usr/local/bin/node
const { cpSync, mkdirSync, statSync } = require('node:fs');
const { basename, join } = require('node:path');
const a = process.argv.slice(2);
const model = a[a.indexOf('-n') + 1];
const out = join(a[a.indexOf('-o') + 1], model, basename(a.at(-1), '.wav'));
const names = { mega5: { vocal: 'voice', keys: 'none', rest: 'none' }, kimmega: { vocals: 'voice', piano: 'none', other: 'none' } }[model];
mkdirSync(out, { recursive: true });
// AAC that comes in pieces keeps the 1024 samples its encoder starts with (the input is 32-bit stereo): so must the parts.
const late = statSync(a.at(-1)).size / 8 - ${Math.round(truth.seconds * 44100)} > 900 ? 'late-' : '';
for (const [to, from] of Object.entries({ drums: 'drums', bass: 'bass', guitar: 'guitar', ...names })) cpSync('/parts/' + late + from + '.flac', join(out, to + '.flac'));
`);
  chmodSync(join(dir, 'split'), 0o755);
  return ['-v', `${dir}:/parts:ro`, '-e', 'FRETBOARD_HTDEMUCS_RS=/parts/split'];
}

let n = 0;
/** One start of the image: a fresh container, removed afterwards. `during` runs beside it. */
async function start(env: Record<string, string> = {}, args: string[] = [], during?: (name: string) => Promise<void>, which = image, command: string[] = []): Promise<Ran> {
  const name = `song-box-${++n}`;
  const all: Record<string, string> = { FRETBOARD_API: api(),
    // Shorter than a split here: a job that goes quiet while it splits fails the proof, on a fast machine too.
    ...(what.some((w) => ['cost', 'score', 'long'].includes(w)) ? {} : { FRETBOARD_STALL_MINUTES: '2' }), ...env };
  const p = spawn(
    'docker',
    ['run', '--name', name, ...around(), '-e', 'FRETBOARD_RUNNER_TOKEN', ...Object.entries(all).flatMap(([k, v]) => ['-e', `${k}=${v}`]), ...args, which, ...command],
    { env: { ...process.env, FRETBOARD_RUNNER_TOKEN: TOKEN }, stdio: ['ignore', 'pipe', 'pipe'] },
  );
  let out = '';
  for (const f of [p.stdout, p.stderr]) f.on('data', (d) => ((out += d), process.stdout.write(String(d).replace(/^(?=.)/gm, '    '))));
  const code = new Promise<number>((ok) => p.on('close', (c) => ok(c ?? -1)));
  if (during) await Promise.race([during(name), code]);
  const c = await code;
  const u = /^@@usage (.*)$/m.exec(out);
  const oom = docker(['inspect', name, '-f', '{{.State.OOMKilled}}']).trim() === 'true';
  docker(['rm', '-f', name]);
  return { code: c, out, used: u ? JSON.parse(u[1]) : null, oom };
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
  for (const [k, v] of Object.entries(u.stages)) note(`USED ${label}:   ${k}: ${v.wallSec} s, ${v.cpuSec} CPU s, up to ${v.peakMemoryMb} MB`);
  note(`USED ${label}:   by program: ${JSON.stringify(u.programs)}`);
};

/** The published answers a page gets, against where the chords and bars really are. */
async function play() {
  const chords = (await q.page('GET', `/api/songs/${id}/play?view=chords`)).body;
  const got: (number | null)[] = chords.sync?.changes ?? [];
  const off = truth.chords.map((c, i) => (typeof got[i] === 'number' ? Math.abs((got[i] as number) - c.t) : Infinity));
  const near = off.filter((x) => x <= 0.15).length / off.length;
  const tab = (await q.page('GET', `/api/songs/${id}/play?view=tab`)).body;
  const bars: number[] = tab.sync?.bars ?? [];
  const barOff = truth.bars.map((t, i) => Math.abs((bars[i] ?? Infinity) - t));
  return { chords, tab, got, off, near, barOff };
}

/** ... and what they have to be. `tabToo`: for a recording short enough to line its tab up. */
async function follows(label: string, tabToo = true) {
  const p = await play();
  const { chords, tab, got, off, near, barOff } = p;
  check(`${label}: the chords follow the recording`, chords.follow === 'synced', { follow: chords.follow, why: chords.why });
  const kept = q.db.prepare('SELECT report FROM recipes WHERE song_id = ?').get(id) as { report: string } | undefined;
  const stages = (JSON.parse(kept?.report ?? '{}').stages ?? {}) as Record<string, { status: string; gates: { name: string; value: unknown; threshold: string; ok: boolean | null }[] }>;
  if (!perfect) check(`${label}: its split passes every check`, stages.stems?.status === 'pass', stages.stems?.status);
  for (const [k, st] of Object.entries(stages))
    for (const g of st.gates) if (g.ok !== true) note(`     ${k}, ${g.ok === false ? 'not passed' : 'not measured'}: ${g.name} ${String(g.value)} (${g.threshold})`);
  check(`${label}: its ${truth.chords.length} chord changes are where they were played`, got.length === truth.chords.length && near >= 0.85, { found: got.length, median: +median(off).toFixed(3), within150ms: +near.toFixed(3) });
  // What a sheet without the recording could do at best: the same chords spread evenly over it.
  const even = truth.chords.map((c, i) => Math.abs((truth.seconds * (i + 0.5)) / truth.chords.length - c.t));
  note(`     (spread evenly they would be off by ${median(even).toFixed(2)} s)`);
  if (tabToo) check(`${label}: the tab follows it too`, tab.follow === 'synced' && median(barOff) <= 0.06, { follow: tab.follow, why: tab.why, median: +median(barOff).toFixed(3) });
  return p;
}

async function proveSong() {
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
  const first = await follows('the published song');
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

  // An empty disk again: the tab was corrected at its site, and a visitor asks for it anew.
  const recipe = () => JSON.parse((q.db.prepare('SELECT recipe FROM recipes WHERE song_id = ?').get(id) as { recipe: string }).recipe) as { chords: { url: string }; tab: { id: string; revision: string } };
  const had = recipe();
  s.tab.revision = 2;
  const more = await q.page('POST', '/api/songs', { ...song, refresh: ['tab'] });
  check('a visitor asks for its tab again', more.status === 202, more.status);
  const r3 = await start();
  const j3 = JSON.parse(job(more.body.job.id).view);
  check('a fresh container did the follow-up job', r3.code === 0 && j3.state === 'done' && !(j3.notes ?? []).length, { code: r3.code, state: j3.state, error: j3.error, notes: j3.notes });
  used('its tab taken anew', r3);
  await follows('the changed song');
  check('from the same recording', sha() === audio, sha());
  check('with the corrected tab, and the sheet it had', had.tab.revision === '1' && recipe().tab.revision === '2' && recipe().chords.url === had.chords.url, { tab: [had.tab.revision, recipe().tab.revision], sheet: recipe().chords.url });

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

/** How much of the song's time the published chords have right: the root, and the whole name. */
function heardRight(chords: { t: number; end: number; chord: string }[]) {
  const named = (x: string) => /^([A-G][#b]?)(.*)$/.exec(x)?.slice(1) ?? ['', ''];
  const pitch = (x: string) => (x ? ({ C: 0, D: 2, E: 4, F: 5, G: 7, A: 9, B: 11 }[x[0]]! + (x[1] === '#' ? 1 : x[1] === 'b' ? 11 : 0)) % 12 : -1);
  let [all, root, whole] = [0, 0, 0];
  const last = truth.chords.at(-1)!;
  for (let t = truth.chords[0].t; t < last.t + 1; t += 0.05) {
    const [r, k] = named(truth.chords.filter((c) => c.t <= t).at(-1)!.sounding);
    const [hr, hk] = named(chords.find((c) => c.t <= t && t < c.end)?.chord ?? '');
    all++;
    if (pitch(r) !== pitch(hr)) continue;
    root++;
    if (k === hk) whole++;
  }
  return { root: +(root / all).toFixed(3), whole: +(whole / all).toFixed(3) };
}

async function proveEar() {
  Object.assign(q.env, { ANY_SONG: 'on', READ_ULTIMATE_GUITAR: 'off', READ_SONGSTERR: 'off' });
  const asked = await q.page('POST', '/api/songs', song);
  check('a visitor asks for a song by its names alone', asked.status === 202 && asked.body.job.ear === true, { status: asked.status, job: asked.body.job ?? asked.body });
  const off = await start();
  check('a container that isn’t told to make such songs leaves it', off.code === 3 && job(asked.body.job.id).attempts === 0, off.code);
  // (YouTube isn't stood in for: only SoundCloud answers here.)
  const r = await start({ NEW_SONGS_BY_EAR: 'on', FRETBOARD_YOUTUBE: 'off' });
  const j = JSON.parse(job(asked.body.job.id).view);
  check('one start found its recording, heard it and ended with 0', r.code === 0 && j.state === 'done', { code: r.code, state: j.state, error: j.error, stages: j.stages });
  used('a song by ear', r);
  const p = (await q.page('GET', `/api/songs/${id}/play?view=ear`)).body;
  const right = heardRight(p.ear?.chords ?? []);
  check('most of its chords are the ones that were played', right.root >= 0.8 && right.whole >= 0.7, right);
  check('no words are made up for it', p.ear?.words === null, p.ear?.words);
  const asks = s.calls.filter((c) => /ultimate-guitar|songsterr|cloudfront/.test(c));
  check('no site of tabs was asked', asks.length === 0, asks);
}

/** Runs `sh -c` in a running container, as its user. */
const inside = (name: string, sh: string) => {
  try {
    return docker(['exec', '-u', '10001', name, 'sh', '-c', sh]);
  } catch (e) {
    return `${(e as { stdout?: string }).stdout ?? ''}`;
  }
};

/** Waits until the separator runs in a container. */
const working = async (name: string) => {
  for (;;) {
    await sleep(400);
    if (inside(name, 'cat /proc/[0-9]*/comm').includes('htdemucs-rs')) return;
  }
};

/**
 * A command started as Cloudflare starts an image: as its user, but with every capability root has
 * (api/durable-object-container, 22 December 2026; Docker gives a normal user none).
 */
function asOnCloudflare(command: string[]): { args: string[]; command: string[] } {
  const gid = docker(['run', '--rm', '--network', 'none', '--entrypoint', 'id', image, '-g']).trim();
  return { args: ['--user', '0', '--cap-add', 'ALL', '--entrypoint', '/usr/bin/setpriv'], command: ['--reuid=10001', `--regid=${gid}`, '--clear-groups', '--inh-caps=+all', '--ambient-caps=+all', ...command] };
}

async function proveStop() {
  const idle = await start();
  check('nothing queued: ends at once with 3', idle.code === 3, idle.code);
  q.trouble.older = true;
  q.calls.length = 0;
  const early = await start();
  check('a site older than this runner: ends with 1 and says so, before it claims anything', early.code === 1 && /older version than this runner/.test(early.out) && !q.calls.some((c) => c.includes('/claim')), { code: early.code, asked: q.calls });
  q.trouble.older = false;

  const asked = await q.page('POST', '/api/songs', { ...song, audioUpload: await upload() });
  const jobId = asked.body.job.id as string;
  // Without the first step of its start (giving up what Cloudflare gives every process), the runner sees that its token is open to all, and refuses.
  const own = JSON.parse(docker(['image', 'inspect', image, '-f', '{{json .Config.Entrypoint}}'])) as string[];
  const open = asOnCloudflare(own.slice(own.indexOf('/usr/local/bin/node')));
  const refused = await start({}, open.args, undefined, image, open.command);
  check('with root’s capabilities kept it doesn’t start: a program could read its token', refused.code === 1 && /not starting/.test(refused.out) && job(jobId).attempts === 0, { code: refused.code, attempts: job(jobId).attempts });

  for (const [i, [label, how]] of ([['as Docker starts it', { args: [], command: [] }], ['as Cloudflare starts it', asOnCloudflare(own)]] as const).entries()) {
    let took = 0;
    const r = await start({}, [...how.args], async (name) => {
      await working(name);
      // While the separator, and before it ffprobe, ffmpeg and the song's own worker, run as this user.
      // (Not the shell that looks: Docker gives an exec what the container was started with.)
      const envs = inside(name, 'for p in /proc/[0-9]*; do [ $p = /proc/$$ ] && continue; echo "$p $(cat $p/comm) $(tr "\\0" "\\n" < $p/environ 2>/dev/null | wc -l) $(tr "\\0" "\\n" < $p/environ 2>/dev/null | grep -c TOKEN)"; done');
      note(envs.trim().replace(/^/gm, '     '));
      const rows = envs.trim().split('\n').map((l) => l.split(' '));
      const caps = inside(name, 'cat /proc/[0-9]*/status').split('\n').filter((l) => /^Cap(Inh|Prm|Eff|Amb):/.test(l));
      check(`${label}: no program of it has any capability`, caps.length > 12 && caps.every((l) => /:\s*0+$/.test(l)), [...new Set(caps)]);
      check(`${label}: no program’s environment gives the token away`, rows.length > 3 && rows.every((x) => x[3] === '0'), rows.length);
      check(`${label}: the runner’s own can’t be read, the separator’s can`, rows.find((x) => x[0] === '/proc/1')?.[2] === '0' && Number(rows.find((x) => x[1] === 'htdemucs-rs')?.[2]) > 5);
      check(`${label}: nor its memory`, !/bytes/.test(inside(name, 'head -c 16 /proc/1/mem 2>&1; ls -l /proc/1/fd >/dev/null 2>&1 && echo bytes')));
      check(`${label}: nor any file in the image or its work`, inside(name, `grep -rl "${TOKEN}" /work /app /etc 2>/dev/null | head`).trim() === '');
      check(`${label}: its user can write only its work`, inside(name, 'id -u; for d in /app /app/js /opt/weights /usr/local/bin /etc; do touch $d/x 2>/dev/null && echo "wrote $d"; done').trim() === '10001');
      const t0 = Date.now();
      // Not waited for in this thread: the queue it has to tell runs here.
      await new Promise((ok) => spawn('docker', ['stop', '-t', '60', name], { stdio: 'ignore' }).on('close', ok));
      took = (Date.now() - t0) / 1000;
    }, image, [...how.command]);
    const j = job(jobId);
    check(`${label}: told to stop, it gave the job back and ended with 4`, r.code === 4 && j.state === 'queued' && j.released === i + 1, { code: r.code, state: j.state, released: j.released, seconds: took });
    check(`${label}: quickly`, took < 10, took);
  }
  check('the upload is still there for the next start', q.uploads.objects.size === 1);

  const big = await start({ FRETBOARD_JOB_MEMORY_MB: '450' });
  const b = JSON.parse(job(jobId).view);
  check('over its memory limit: failed in plain words, 5', big.code === 5 && b.state === 'failed' && /memory/.test(b.error), { code: big.code, error: b.error });

  // The same on a machine that is simply too small, with the runner's own limit out of the way: only
  // the kernel stops anything, and what it stops is a program in the middle of its work.
  await q.page('POST', '/api/songs', { ...song, audioUpload: await upload() });
  const small = process.env.SMALL_MB || '600';
  const oom = await start({ FRETBOARD_JOB_MEMORY_MB: '1000000' }, ['--memory', `${small}m`, '--memory-swap', `${small}m`]);
  const o = JSON.parse(newest().view);
  used('on a machine too small', oom);
  check('out of the machine’s memory: the kernel stopped a program of it', oom.oom, { memory: `${small} MB` });
  check('the job failed in plain words, nothing was measured on without it, and no worse song put online', oom.code === 0 && o.state === 'failed' && /needed more memory than one song may use/.test(o.error) && !/\[(chords|tab)\]/.test(oom.out.slice(oom.out.lastIndexOf('splitting stems'))) && !(q.db.prepare('SELECT count(*) AS n FROM songs').get() as { n: number }).n, { code: oom.code, error: o.error, stages: oom.used && Object.keys(oom.used.stages) });

  await q.page('POST', '/api/songs', { ...song, audioUpload: await upload() });
  const slow = await start({ FRETBOARD_JOB_MINUTES: '0.3' });
  const sl = JSON.parse(newest().view);
  check('over its time limit: failed in plain words, 5', slow.code === 5 && sl.state === 'failed' && /longer than/.test(sl.error), { code: slow.code, error: sl.error });
}

/** From a visitor's request to the song online with nobody's machine in it, and a container that dies on the way. */
async function proveKilled() {
  const box = starter({ DB: q.env.DB, APP_ORIGIN: api(), RUNNER_TOKEN: TOKEN, MAKE_SONGS: 'on', SONG_BOXES: '1' }, image, [...around(), '-e', 'FRETBOARD_STALL_MINUTES=2']);
  // The cron's minute goes by in five seconds here.
  const until = async (done: () => boolean, minutes: number) => {
    for (const t0 = Date.now(); !done() && Date.now() - t0 < minutes * 60_000; await sleep(5000)) await box.tick();
    return done();
  };
  await until(() => false, 0.2);
  check('nothing asked for: no container', box.starts.length === 0);
  const asked = await q.page('POST', '/api/songs', { ...song, audioUpload: await upload() });
  const jobId = asked.body.job.id as string;
  check('a song asked for starts one', await until(() => box.starts.length === 1, 1));
  await working(box.starts[0].name);
  await sleep(20_000);
  const before = JSON.parse(job(jobId).view);
  docker(['kill', '-s', 'KILL', box.starts[0].name]);
  check('killed -9 while it splits: it had no word left to say', (await until(() => box.starts[0].code !== null, 1)) && box.starts[0].code === 137 && job(jobId).state === 'running', { code: box.starts[0].code, job: job(jobId).state, at: before.text });
  await until(() => false, 1.3);
  check('while its lease runs nobody else starts on it', box.starts.length === 1 && Date.now() > box.rest(), { starts: box.starts.length });
  // Ten minutes later.
  q.db.prepare('UPDATE jobs SET lease_until = ? WHERE id = ?').run(Date.now() - 1, jobId);
  check('once it has run out the next container starts', await until(() => box.starts.length === 2, 3));
  await until(() => box.starts[1]?.code !== null, 30);
  const j = job(jobId);
  check('and finishes the job', box.starts[1]?.code === 0 && j.state === 'done' && j.attempts === 2 && q.uploads.objects.size === 0, { code: box.starts[1]?.code, state: j.state, attempts: j.attempts, released: j.released, error: JSON.parse(j.view).error });
  await follows('the song of the second start');
  await until(() => false, 0.5);
  check('nothing left to do: no third', box.starts.length === 2, box.starts.length);
  const month = q.db.prepare(`SELECT * FROM usage`).all() as { month: string; cpu_sec: number; jobs: number }[];
  const said = /^@@usage (.*)$/m.exec(box.starts[1]?.out ?? '');
  check('both are on the month’s bill', month.length === 1 && month[0].month.startsWith('songs:') && month[0].jobs === 2, { ...month[0], secondSaid: said ? (JSON.parse(said[1]) as Usage).cpuSec : null });
}

/** As if it had never been asked for. */
function forgetAll() {
  for (const t of ['jobs', 'plays', 'recipes', 'songs', 'tracks', 'uploads']) q.db.exec(`DELETE FROM ${t}`);
  q.media.objects.clear();
  q.uploads.objects.clear();
}

/** The recording found on the web: by the image's own yt-dlp and ffmpeg, as the site would stream it. */
async function proveSources() {
  // The two ways server/audio.ts takes a recording: SoundCloud's (downloadTrack), and YouTube's (downloadYouTube, TRANSCODE_ARGS).
  // (`<?`, not `<`: a plain file doesn't say how long it is.)
  const track = (u: string) => `yt-dlp --no-update -q --no-playlist --match-filter 'duration <? 1320' --max-filesize 300M --no-simulate --print after_move:webpage_url -x --audio-format m4a -o '/work/tmp/a.%(ext)s' '${u}' && mv /work/tmp/a.m4a /work/tmp/out.m4a`;
  const video = (u: string) => `yt-dlp --no-update --no-playlist -j --skip-download -f 'bestaudio/best' '${u}' >/dev/null && yt-dlp --no-update --no-playlist -q --no-simulate --max-filesize 300M -f 'bestaudio/best' -o /work/tmp/src '${u}' && ffmpeg -v error -y -i /work/tmp/src -vn -map_metadata -1 -c:a aac -b:a 256k -ar 44100 -fflags +bitexact -flags:a +bitexact /work/tmp/out.m4a`;
  for (const f of ['opus.webm', 'aac.m4a', 'dash.m4a', 'song.mp3', 'hls-ts/list.m3u8', 'hls-fmp4/list.m3u8', 'hls-mp3/list.m3u8'])
    for (const [how, cmd] of [['as a track', track], ['as a video’s sound', video]] as const) {
      const { code, out } = await dockerAside(['run', '--rm', ...around(), '--entrypoint', '/bin/sh', image, '-c', `${cmd(`https://${FILES}/${f}`)} && ffprobe -v error -show_entries stream=codec_name:format=format_name,duration -of csv=p=0 /work/tmp/out.m4a`]);
      const sec = Number(/,([\d.]+)\s*$/.exec(out)?.[1]);
      check(`${f} ${how}: yt-dlp fetched it, ffmpeg made an m4a of all of it`, code === 0 && /^aac\b/m.test(out) && Math.abs(sec - truth.seconds) < 0.5, out.trim().split('\n').slice(-3).join(' | ').slice(-400));
    }

  const known = perfectSplit();
  // Nobody brings a recording: the song is searched for.
  const asked = await q.page('POST', '/api/songs', song);
  check('a visitor asks for a song and nothing else', asked.status === 202, asked.status);
  const r = await start({}, known);
  const j = JSON.parse(job(asked.body.job.id).view);
  check('found by search, fetched as it is streamed (fMP4 HLS), and published', r.code === 0 && j.state === 'done', { code: r.code, state: j.state, error: j.error });
  if (j.state === 'done') {
    await follows('the song found by search');
    const rec = (JSON.parse((q.db.prepare('SELECT recipe FROM recipes WHERE song_id = ?').get(id) as { recipe: string }).recipe) as { recording: { url: string; candidatesConsidered: { title: string; decision?: string }[] } }).recording;
    check('its own upload, not the cover', rec.url === TRACK_PAGE, { url: rec.url, others: rec.candidatesConsidered.map((c) => `${c.title}: ${c.decision?.slice(0, 60)}`) });
  }
  used('a song found by search (a perfect split in the separator’s place)', r);

  forgetAll();
  Object.assign(s.stream, { file: 'song.mp3', preset: 'mp3_1_0', mime: 'audio/mpeg', protocol: 'progressive' });
  const linked = await q.page('POST', '/api/songs', { ...song, audioUrl: TRACK_PAGE });
  check('a visitor brings a link', linked.status === 202, linked.body);
  const r2 = await start({}, known);
  const j2 = JSON.parse(job(linked.body.job.id).view);
  check('that very recording fetched (mp3) and published', r2.code === 0 && j2.state === 'done', { code: r2.code, state: j2.state, error: j2.error });
  if (j2.state === 'done') await follows('the song by its link');
}

/** The site goes away for longer than the old patience (15 s) just as the result is there: once for its files, once for the queue. */
async function proveOutage() {
  const token = await upload();
  const asked = await q.page('POST', '/api/songs', { ...song, audioUpload: token });
  const jobId = asked.body.job.id as string;
  const downs: string[] = [];
  const down = (why: string, sec: number) => {
    downs.push(why);
    q.trouble.down = true;
    setTimeout(() => (q.trouble.down = false), sec * 1000);
  };
  const order: string[] = [];
  q.trouble.answered = (call, status) => {
    if (!downs.length && /PUT .*\/media\/audio/.test(call)) down('after the first file went up', 75);
    if (/PUT .*\/runner\/songs\//.test(call) && status === 200 && downs.length === 1) down('after the song was put online', 75);
    if (status === 200 && /\/finish$|DELETE .*uploads/.test(call)) order.push(call.split(' ')[0] === 'DELETE' ? 'upload removed' : 'finished');
  };
  const r = await start({}, perfectSplit());
  const j = job(jobId);
  check('the site gone twice for 75 s at the end: the job is done all the same, on its first try', downs.length === 2 && r.code === 0 && j.state === 'done' && j.attempts === 1 && j.released === 0, { downs, refused: q.trouble.refused, code: r.code, state: j.state, attempts: j.attempts, error: JSON.parse(j.view).error });
  check('its upload stayed until the queue knew', order.join(', ') === 'finished, upload removed', order);
  await follows('the song of that job');
}

/** Near the longest recording there is (20 minutes): what it needs besides the split, on the machine it gets. */
async function proveLong() {
  await q.page('POST', '/api/songs', { ...song, audioUpload: await upload() });
  const r = await start({}, ['--memory=4g', '--memory-swap=4g', ...perfectSplit()]);
  const j = newest();
  check(`${(truth.seconds / 60).toFixed(1)} minutes in 4 GiB: done`, r.code === 0 && j.state === 'done' && !r.oom, { code: r.code, state: j.state, error: JSON.parse(j.view).error });
  used('a long one (a perfect split in the separator’s place)', r);
  if (j.state !== 'done') return;
  const { tab } = await follows('the long song', false);
  check('its tab is there to read, and says why it doesn’t follow', tab.follow !== 'synced' && !tab.preparing, { follow: tab.follow, why: tab.why });
  note(`     ${(JSON.parse(j.view).stages as Record<string, { line?: string }>).tab?.line ?? JSON.stringify(JSON.parse(j.view).stages?.tab)}`);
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

/** COST: <label>;<docker args>;<env>;<image>, one per line. */
const settings = () =>
  (process.env.COST ?? '')
    .split('\n')
    .map((l) => l.trim())
    .filter(Boolean)
    .map((line) => {
      const [label, args = '', env = '', which = ''] = line.split(';').map((x) => x.trim());
      const vars = Object.fromEntries(env.split(' ').filter(Boolean).map((e) => e.split('=') as [string, string]));
      return [label, () => start(vars, args.split(' ').filter(Boolean), undefined, which || image)] as const;
    });

async function cost() {
  for (const [label, run] of settings()) {
    await q.page('POST', '/api/songs', { ...song, audioUpload: await upload() });
    const r = await run();
    const j = newest();
    check(`${label}: done`, r.code === 0 && j.state === 'done', { code: r.code, state: j.state, error: JSON.parse(j.view).error });
    used(label, r);
    if (r.used) note(`COST ${JSON.stringify({ label, seconds: truth.seconds, ...r.used })}`);
    if (j.state === 'done') await follows(label);
    forgetAll();
  }
}

/** One song under each separator setting: the numbers, whatever they are (a comparison, not a proof). */
async function score() {
  for (const [label, run] of settings()) {
    await q.page('POST', '/api/songs', { ...song, audioUpload: await upload() });
    const r = await run();
    const j = newest();
    check(`${label}: done`, r.code === 0 && j.state === 'done', { code: r.code, state: j.state, error: JSON.parse(j.view).error });
    if (j.state === 'done') {
      const f = await play();
      const report = JSON.parse((q.db.prepare('SELECT report FROM recipes WHERE song_id = ?').get(id) as { report: string }).report) as { overall: { chords: string; tab: string }; stages: Record<string, { gates: { name: string; value: unknown; ok: boolean | null }[] }> };
      const gate = (st: string, name: RegExp) => report.stages[st]?.gates.filter((g) => name.test(g.name)).map((g) => `${g.name} ${String(g.value)}${g.ok ? '' : ' (not passed)'}`);
      note(`SCORE ${JSON.stringify({ song: songDir.split('/').pop(), seconds: truth.seconds, label, chords: report.overall.chords, tab: report.overall.tab, chordsMedian: +median(f.off).toFixed(3), chordsWithin150ms: +f.near.toFixed(3), barsMedian: +median(f.barOff).toFixed(3), cpuSec: r.used?.cpuSec, notPassed: Object.values(report.stages).flatMap((x) => x.gates).filter((g) => g.ok !== true).map((g) => `${g.name}: ${String(g.value)}`), fit: gate('chords', /fit|margin/i) })}`);
    }
    forgetAll();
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
  if (what.includes('killed')) await proveKilled();
  if (what.includes('ear')) await proveEar();
  if (what.includes('sources')) await proveSources();
  if (what.includes('outage')) await proveOutage();
  if (what.includes('long')) await proveLong();
  if (what.includes('cost')) await cost();
  if (what.includes('score')) await score();
} catch (e) {
  check('ran to the end', false, e instanceof Error ? (e.stack ?? e.message) : String(e));
}
if (process.env.GITHUB_STEP_SUMMARY) appendFileSync(process.env.GITHUB_STEP_SUMMARY, `### ${what.join(', ')}\n\n\`\`\`\n${lines.join('\n')}\n\`\`\`\n`);
spawnSync('docker', ['rm', '-f', 'song-box-sites'], { stdio: 'ignore' });
console.log(failed ? `${failed} failed` : 'all ok');
process.exit(failed ? 1 : 0);
