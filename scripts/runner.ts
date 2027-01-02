/**
 * The runner: processes the Cloudflare Worker's queue on this machine and publishes songs
 * (docs/deploy.md, server/cloud/cli.ts):
 *   npm run runner [-- once | publish <id>… | publish --all [--dry] [--force] | unpublish <id> | ear <files>… [--dry] | ear --off <id>… | ear-tabs <files>… [--dry] | ear-tabs --off <id>… | status]
 */
import '../server/pipeline/quiet';
import { main } from '../server/cloud/cli';

main(process.argv.slice(2)).then(
  () => process.exit(process.exitCode ?? 0),
  (e) => {
    console.error(e instanceof Error ? e.message : e);
    process.exit(1);
  },
);
