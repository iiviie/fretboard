/**
 * The browser's listener (src/lib/hear) held against the Python's (scripts/ear) on recordings of your own.
 *
 *   npx vite-node -c scripts/song.config.ts scripts/ear/browser/compare.ts -- WORK --songs FOLDER --models FOLDER [--size full|half|byte] [--wasm] [--threads N] [--only NAME,…] [--same]
 *
 * WORK/ref holds what reference.py made of the same files (docs/song-pipeline.md, "In the browser", has both commands). It builds a page, serves it on this machine alone
 * and opens it in a Chrome of its own, without a window; nothing leaves the machine. A line for each song, and WORK/<size>-<webgpu or wasm>.json. With no --threads the
 * page is as the site is, and has one; with them it is served so that a browser allows more. --same: both hear the very same samples, so that what still differs isn't how
 * the browser read the file.
 * --serve: only the page, for another browser.
 */
import { spawn, execFileSync } from 'node:child_process';
import { createReadStream, existsSync, mkdirSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { basename, extname, join, resolve } from 'node:path';
import { parseArgs } from 'node:util';
import { build } from 'vite';
import type { Told } from '../../../src/lib/hear/listen';
import { earFrom } from '../../../src/lib/ear';
import { gridOf } from '../../../src/lib/hear/tab';
import { parseChord } from '../../../src/lib/music';
import { differs, kept } from './kept';

const { values: o, positionals } = parseArgs({
  allowPositionals: true,
  args: process.argv.slice(2).filter((a) => a !== '--'),
  options: { songs: { type: 'string' }, models: { type: 'string' }, size: { type: 'string', default: 'half' }, wasm: { type: 'boolean' }, threads: { type: 'string' }, only: { type: 'string' }, same: { type: 'boolean' }, serve: { type: 'boolean' }, port: { type: 'string', default: '8931' }, chrome: { type: 'string', default: '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome' } },
});
const work = resolve(positionals[0]);
const port = Number(o.port);
const site = join(work, 'site');
const here = resolve('scripts/ear/browser');
await build({ root: here, configFile: false, logLevel: 'error', worker: { format: 'es' }, build: { outDir: site, emptyOutDir: true, target: 'es2022', rollupOptions: { input: join(here, 'page.html') } } });

// ---------------------------------------------------------------- the server

const songs = new Map(readdirSync(o.songs!).filter((f) => existsSync(join(work, 'ref', basename(f, extname(f)), 'ear.json'))).map((f) => [basename(f, extname(f)), join(o.songs!, f)]));
const heard = new Map<string, Buffer>();
const TYPES: Record<string, string> = { '.html': 'text/html', '.js': 'text/javascript', '.mjs': 'text/javascript', '.wasm': 'application/wasm' };
const server = createServer((req, res) => {
  const path = decodeURIComponent(new URL(req.url!, 'http://x').pathname);
  if (o.threads) for (const [k, v] of [['cross-origin-opener-policy', 'same-origin'], ['cross-origin-embedder-policy', 'require-corp']]) res.setHeader(k, v);
  if (req.method === 'POST') {
    const parts: Buffer[] = [];
    req.on('data', (b) => parts.push(b));
    req.on('end', () => {
      heard.set(path.slice(7), Buffer.concat(parts));
      if (o.serve && path.endsWith('/told')) say(path.split('/')[2], JSON.parse(Buffer.concat(parts).toString()).told);
      res.end();
    });
    return;
  }
  const file = path.startsWith('/models/') ? join(o.models!, basename(path)) : path.startsWith('/sound/') ? join(work, 'ref', basename(path), 'y.bin') : path.startsWith('/songs/') ? songs.get(basename(path)) : join(site, path);
  if (!file || !existsSync(file)) return void res.writeHead(404).end();
  res.writeHead(200, { 'content-type': TYPES[extname(file)] ?? 'application/octet-stream', 'content-length': statSync(file).size });
  createReadStream(file).pipe(res);
});
await new Promise<void>((r) => server.listen(port, '127.0.0.1', r));

// ---------------------------------------------------------------- how alike

const floats = (b: Buffer) => new Float32Array(b.buffer.slice(b.byteOffset, b.byteOffset + b.length));
const far = (a: ArrayLike<number>, b: ArrayLike<number>) => {
  let [s, n] = [0, Math.min(a.length, b.length)];
  for (let i = 0; i < n; i++) s += Math.abs(a[i] - b[i]);
  return Number((s / n).toPrecision(2));
};
/** The share of the time in which both say the same, by what is compared of a chord; what isn't sure enough to be shown is no chord. */
function agree(a: Told, b: Told, of: (chord: string) => string): number {
  const at = (x: Told) => {
    let i = 0;
    return (t: number) => {
      while (i + 1 < x.chords.length && x.chords[i].end <= t) i++;
      const c = x.chords[i];
      return c && c.t <= t && t < c.end && c.sure >= 0.5 ? of(c.chord) : '-';
    };
  };
  const [p, q] = [at(a), at(b)];
  let [same, n] = [0, 0];
  for (let t = 0.005; t < b.seconds; t += 0.01, n++) same += Number(p(t) === q(t));
  return same / n;
}
/** F1 of beats within 70 ms. */
function beats(a: number[], b: number[]): number {
  let [i, hit] = [0, 0];
  for (const t of a) {
    while (i < b.length && b[i] < t - 0.07) i++;
    if (i < b.length && b[i] <= t + 0.07) hit++, i++;
  }
  return (2 * hit) / (a.length + b.length);
}
const root = (c: string) => String(parseChord(c)?.root ?? c);
const pct = (x: number) => (100 * x).toFixed(1);

/** What another browser heard, beside the Python's. */
function say(name: string, told: Told) {
  const theirs = kept(join(work, 'ref', name)).told;
  console.log(`${name} · chord ${pct(agree(told, theirs, (c) => c))}% · root ${pct(agree(told, theirs, root))}% · beats F1 ${pct(beats(told.beats, theirs.beats))} · key ${told.key === theirs.key}`);
}

if (o.serve) {
  console.log(`http://127.0.0.1:${port}/page.html — there, hear({ name, size, gpu }) with one of ${[...songs.keys()].join(', ')}`);
  await new Promise(() => {});
}

// ---------------------------------------------------------------- the browser

const profile = join(work, 'chrome');
rmSync(profile, { recursive: true, force: true });
mkdirSync(profile, { recursive: true });
const chrome = spawn(o.chrome!, ['--headless=new', `--remote-debugging-port=${port + 1}`, `--user-data-dir=${profile}`, '--no-first-run', '--mute-audio', '--enable-precise-memory-info', 'about:blank'], { stdio: 'ignore' });
const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** What this Chrome's processes hold, MB: [pages, graphics]. */
function memory(): [number, number] {
  const rows = execFileSync('ps', ['-axo', 'pid=,ppid=,rss=,command='], { encoding: 'utf8', maxBuffer: 1 << 26 }).split('\n').map((l) => /^\s*(\d+)\s+(\d+)\s+(\d+)\s+(.*)$/.exec(l)).filter((m) => m && Number(m[2]) === chrome.pid);
  const of = (kind: string) => Math.max(0, ...rows.filter((m) => m![4].includes(`--type=${kind}`)).map((m) => Number(m![3]) / 1024));
  return [of('renderer'), of('gpu-process')];
}

/** One song on a page of its own, so that none has what another left behind. */
async function hear(name: string) {
  const call = (path: string, method = 'PUT') => fetch(`http://127.0.0.1:${port + 1}/json/${path}`, { method });
  const tab = (await (await call(`new?${encodeURIComponent(`http://127.0.0.1:${port}/page.html`)}`)).json()) as { id: string; webSocketDebuggerUrl: string };
  const ws = new WebSocket(tab.webSocketDebuggerUrl);
  await new Promise((r) => (ws.onopen = r));
  let id = 0;
  const ask = (expression: string) =>
    new Promise<unknown>((resolve, reject) => {
      const n = ++id;
      const on = (e: MessageEvent) => {
        const m = JSON.parse(e.data as string);
        if (m.id !== n) return;
        ws.removeEventListener('message', on);
        const bad = m.error ?? m.result.exceptionDetails;
        if (bad) reject(new Error(bad.exception?.description ?? bad.message ?? JSON.stringify(bad)));
        else resolve(m.result.result.value);
      };
      ws.addEventListener('message', on);
      ws.send(JSON.stringify({ id: n, method: 'Runtime.evaluate', params: { expression, awaitPromise: true, returnByValue: true } }));
    });
  for (let i = 0; i < 100 && (await ask('typeof window.hear').catch(() => '')) !== 'function'; i++) await wait(100);
  const most: [number, number] = [0, 0];
  const before = memory();
  const look = setInterval(() => memory().forEach((x, i) => (most[i] = Math.max(most[i], x))), 250);
  try {
    const r = (await ask(`hear(${JSON.stringify({ name, size: o.size, gpu: !o.wasm, same: o.same, threads: o.threads && Number(o.threads) })})`)) as { by: string; seconds: number; tune: number; decode: number; all: number; took: Record<string, number>; isolated: boolean };
    return { ...r, mb: most.map(Math.round), before: before.map(Math.round) };
  } finally {
    clearInterval(look);
    ws.close();
    await call(`close/${tab.id}`, 'GET');
  }
}

const rows: Record<string, unknown>[] = [];
try {
  for (let i = 0; ; i++) {
    if (await fetch(`http://127.0.0.1:${port + 1}/json/version`).then((r) => r.ok, () => false)) break;
    if (i > 100) throw new Error('Chrome didn’t start');
    await wait(100);
  }
  for (const name of [...songs.keys()].filter((n) => !o.only || o.only.split(',').includes(n))) {
    const r = await hear(name);
    const ref = kept(join(work, 'ref', name));
    // (The bars its rhythm is read on, for reference.py --tabs.)
    writeFileSync(join(work, 'ref', name, 'song.json'), JSON.stringify(gridOf(earFrom(ref.told, 'audio/x.0123456789abcdef.m4a', 'x'))));
    const got = (k: string) => floats(heard.get(`${name}/${k}`)!);
    const { told, tab } = JSON.parse(heard.get(`${name}/told`)!.toString()) as { told: Told; tab: unknown };
    const theirs = existsSync(join(work, 'ref', name, 'tab.json')) ? JSON.parse(readFileSync(join(work, 'ref', name, 'tab.json'), 'utf8')) : null;
    const y = ref.y();
    const row = {
      name,
      by: r.by,
      seconds: Math.round(r.seconds),
      'chord %': pct(agree(told, ref.told, (c) => c)),
      'root %': pct(agree(told, ref.told, root)),
      'beats F1': pct(beats(told.beats, ref.told.beats)),
      bars: told.bars && ref.told.bars ? pct(beats(told.bars.map((b) => b.t), ref.told.bars.map((b) => b.t))) : `${!!told.bars}/${!!ref.told.bars}`,
      key: told.key === ref.told.key,
      capo: told.capo?.fret === ref.told.capo?.fret,
      rhythm: theirs && !differs((tab as { rhythm: unknown } | null)?.rhythm, theirs.rhythm).length,
      's/4 min': ((r.all / r.seconds) * 0.24).toFixed(1),
      decode: r.decode,
      'page MB': r.mb[0],
      'gpu MB': r.mb[1],
    };
    rows.push({ ...row, took: r.took, isolated: r.isolated, before: r.before, all: r.all, told, tab, samples: [got('y').length, y.length], off: { y: far(got('y'), y), tune: r.tune - ref.heard.tune, ...Object.fromEntries((['beat', 'btc_w_n', 'two_w_n', 'chroma_w', 'bass_w'] as const).map((k) => [k, far(got(k), ref.heard[k]!.v)])), onset: far(got('onset'), ref.onset().v) } });
    console.log(Object.entries(row).map(([k, v]) => `${k === 'name' ? '' : `${k} `}${v}`).join(' · '));
    heard.clear();
  }
  writeFileSync(join(work, `${o.size}-${o.wasm ? `wasm${o.threads ?? 1}` : 'webgpu'}${o.same ? '-same' : ''}.json`), JSON.stringify(rows, null, 1));
} finally {
  chrome.kill();
  server.close();
}
