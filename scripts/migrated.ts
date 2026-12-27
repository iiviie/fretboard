/**
 * `npm run cf:migrated`: stops (with a code, so a deploy after it doesn't happen) unless the live
 * database has every migration in worker/migrations. A Worker deployed before its migration fails
 * in the middle of a job; `npm run cf:migrate` first, then the deploy. It only reads.
 */
import { execFileSync } from 'node:child_process';
import { pendingMigrations } from '../worker/migrated';

let said: string;
try {
  said = execFileSync('wrangler', ['d1', 'migrations', 'list', 'fretboard', '--remote'], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'inherit'], env: { ...process.env, CI: '1', NO_COLOR: '1' } });
} catch (e) {
  console.error(`couldn't ask the live database which migrations it has: ${e instanceof Error ? e.message : String(e)}`);
  process.exit(1);
}
const left = pendingMigrations(said);
if (left === null || left.length) {
  console.error(left ? `the live database lacks ${left.join(', ')}: npm run cf:migrate, then deploy` : `not sure what the live database has; wrangler said:\n${said}`);
  process.exit(1);
}
console.log('the live database has every migration');
