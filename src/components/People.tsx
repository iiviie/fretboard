/** Where the chords of an old hit are from (src/lib/oldHits.ts), in the facts line of its pages: people, with the way to their own page. */
import { PEOPLE } from '../lib/oldHits';
import { Hint } from './Controls';

export function People({ tab = false, brief }: { tab?: boolean; brief: boolean }) {
  const they = (
    <a className="link" href={PEOPLE.href} target="_blank" rel="noreferrer">
      {tab && brief ? 'McGill' : 'McGill University'}
    </a>
  );
  return (
    <Hint text={tab ? `${PEOPLE.arranged} ${PEOPLE.why}` : PEOPLE.why} side="bottom">
      <span className="by-ear">{tab ? brief ? <>arranged, chords by {they}</> : <>arranged by a program from chords written down at {they}, not what the guitarist plays</> : brief ? <>chords by {they}</> : <>chords written down by people at {they}</>}</span>
    </Hint>
  );
}
