/**
 * How the server starts other programs: with which environment, which Python and which Node.
 * ffmpeg, yt-dlp, Python and the separator open files and pages strangers made, so none of them
 * ever gets a secret in its environment.
 */
import { writeFileSync } from 'node:fs';
import { basename, join, resolve } from 'node:path';

/** Names that hold a secret: the runner's token, and whatever else the machine's shell carries. */
const SECRET = /(^|_)(TOKEN|SECRET|PASSWORD|PASSWD|PASSPHRASE|CREDENTIALS?|API_?KEY|ACCESS_?KEY|PRIVATE_?KEY)(_|$)/i;

/** The environment for a program this server starts: this process's own without its secrets, plus `extra`. */
export function toolEnv(extra: Record<string, string | undefined> = {}, env: NodeJS.ProcessEnv = process.env): NodeJS.ProcessEnv {
  const out: NodeJS.ProcessEnv = {};
  for (const [k, v] of Object.entries(env)) if (!SECRET.test(k)) out[k] = v;
  return { ...out, ...extra };
}

/**
 * One of the server's own scripts as a command in a process of its own: vite-node on the sources,
 * or plain Node on its bundle where they were bundled (the container image: FRETBOARD_BUNDLES names
 * the folder, FRETBOARD_NODE the Node to run them with; container/songs/Dockerfile).
 */
export function scriptCommand(script: 'server/songs/worker.ts' | 'scripts/song.ts', args: string[], env: NodeJS.ProcessEnv = process.env): { cmd: string; args: string[] } {
  const node = env.FRETBOARD_NODE || process.execPath;
  if (env.FRETBOARD_BUNDLES) return { cmd: node, args: [join(env.FRETBOARD_BUNDLES, basename(script).replace(/\.ts$/, '.mjs')), ...args] };
  return { cmd: node, args: [resolve('node_modules/vite-node/vite-node.mjs'), '-c', 'scripts/song.config.ts', script, ...args] };
}

/**
 * Linux: when memory runs out, the kernel stops this process (and what it starts) before the one
 * that has to say so. Raising the score needs no rights; elsewhere this does nothing.
 */
export function stopFirst(pid: number | undefined) {
  if (process.platform !== 'linux' || !pid) return;
  try {
    writeFileSync(`/proc/${pid}/oom_score_adj`, '700');
  } catch {
    /* gone already, or not ours to change */
  }
}
