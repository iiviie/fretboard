/**
 * The song pipeline's command line (see docs/song-pipeline.md):
 *   npm run song -- resolve "<artist>" "<title>" [--chords <UG url>] [--tab <songsterr/flat url>] [--audio <url>]
 *   npm run song -- build <id>…
 *   npm run song -- report [<id>…]
 */
import '../server/pipeline/quiet';
import { main } from '../server/pipeline/cli';

main(process.argv.slice(2)).then(
  // verify sets a failing exit code when a song differs: keep it.
  () => process.exit(process.exitCode ?? 0),
  (e) => {
    console.error(e instanceof Error ? e.message : e);
    process.exit(1);
  },
);
