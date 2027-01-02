/** Where the chords of an old hit are from (src/lib/oldHits.ts), in the facts line of its pages: people, with the way to their own page, and to the licence where it asks for that. */
import { ARRANGED, PEOPLE, type OldHit } from '../lib/oldHits';
import { Hint } from './Controls';

export function People({ from = 'mcgill', tab = false, brief }: { from?: OldHit['from'] | 'mcgill'; tab?: boolean; brief: boolean }) {
  const p = PEOPLE[from];
  const they = (
    <>
      <a className="link people" href={p.href} target="_blank" rel="noreferrer">
        {!brief ? p.who : tab && from === 'mcgill' ? 'McGill' : p.short}
      </a>
      {p.licence && (
        <>
          {' · '}
          <a className="link people" href={p.licence.href} target="_blank" rel="noreferrer">
            {brief ? p.licence.short : p.licence.name}
          </a>
        </>
      )}
    </>
  );
  return (
    <Hint text={tab ? `${ARRANGED} ${p.why}` : p.why} side="bottom">
      <span className="by-ear">{tab ? brief ? p.licence ? <>arranged · {they}</> : <>arranged, chords by {they}</> : <>arranged by a program from chords {p.by || 'by '}{p.by ? <>{they} wrote down</> : they}</> : brief ? <>chords by {they}</> : <>chords written down by {p.by}{they}</>}</span>
    </Hint>
  );
}
