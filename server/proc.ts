/** Process helpers that behave the same on macOS, Linux and Windows. */
import { spawnSync } from 'node:child_process';
import { resolve } from 'node:path';

export const WINDOWS = process.platform === 'win32';

/** `spawn(process.execPath, [VITE_NODE, …])`: node_modules/.bin holds shell shims Windows can't spawn. */
export const VITE_NODE = resolve('node_modules/vite-node/vite-node.mjs');

/** Kill a process spawned detached and everything it started. Never throws. */
export function killTree(pid: number) {
  if (WINDOWS) {
    // Windows has no process groups to signal: taskkill walks the children instead.
    spawnSync('taskkill', ['/PID', String(pid), '/T', '/F'], { stdio: 'ignore', windowsHide: true });
    return;
  }
  try {
    process.kill(-pid, 'SIGKILL');
  } catch {
    /* gone */
  }
}
