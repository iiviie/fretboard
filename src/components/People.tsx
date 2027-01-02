/** Where the chords of an old hit are from (src/lib/oldHits.ts), in the facts line of its pages: people, with the way to their own page, and to the licence where it asks for that. */
import { ARRANGED, PEOPLE, TUNE, type OldHit } from '../lib/oldHits';
import { Hint } from './Controls';

export function People({ from = 'mcgill', sung = false, tab = false, tune = null, brief, said = false }: { from?: OldHit['from'] | 'mcgill'; /** The words are from there too. */ sung?: boolean; tab?: boolean; /** The tab is the written tune. */ tune?: { left: number } | null; brief: boolean; /** Of a tune on a phone: what it is, without whose sheet it is from (that is said on its own, after what matters more). */ said?: boolean }) {
  // (A phone's line, where it says a licence too, is only the names: the capo has to fit after it.)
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
  const why = [tab && (tune ? `${TUNE}${tune.left ? ' Its grace notes are left out.' : ''}` : ARRANGED), p.why, sung && p.sung].filter(Boolean).join(' ');
  return (
    <Hint text={why} side="bottom">
      <span className="by-ear">{tab && tune ? brief ? said ? 'written tune, program’s frets' : <>sheet by {they}</> : <>written tune from a sheet by {they} · frets by a program</> : tab ? brief ? p.licence ? <>arranged · {they}</> : <>arranged, {sung ? 'sheet' : 'chords'} by {they}</> : <>arranged by a program from {sung ? 'a sheet' : 'chords'} {p.by || 'by '}{p.by ? <>{they} wrote down</> : they}</> : brief ? p.licence ? they : <>{sung ? 'sheet' : 'chords'} by {they}</> : <>{sung ? 'chords and words' : 'chords'} written down by {p.by}{they}</>}</span>
    </Hint>
  );
}
