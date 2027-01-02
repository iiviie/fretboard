/**
 * #/hear: a visitor's own sound file, heard in their browser (src/lib/hear). They give it here, or on the page they came from; put its names right; and are told how far it is. Then
 * the song's own page opens. What is heard goes on while they look around (src/lib/hear/line.ts), and what an earlier visit left undone stands here to go on with.
 */
import { useEffect, useRef, useState, useSyncExternalStore } from 'react';
import { useHeard } from '../lib/heard';
import { atWork, line, refused, type InLine, type Stage } from '../lib/hear/line';
import { megabytes, netsHere } from '../lib/hear/models';
import { onHanded, takeSound } from '../lib/pasted';
import { hrefFor } from '../lib/routes';
import { useMe } from '../lib/session';
import { useFileDrop } from './fileDrop';
import { SOUND } from './HearLink';

const ROWS = ['fetching', 'hearing', 'words'] as const;
const WORDS: Record<(typeof ROWS)[number], string> = { fetching: 'program', hearing: 'chords', words: 'words' };
const ORDER: Stage[] = ['waiting', 'reading', 'fetching', 'hearing', 'words', 'done'];

export default function HearPage({ params }: { params: Record<string, string> }) {
  const { hear } = useMe();
  const all = useSyncExternalStore(line.subscribe, line.all);
  const heard = useHeard();
  const input = useRef<HTMLInputElement>(null);
  const [looking, setLooking] = useState(false);
  const give = (files: File[]) => {
    setLooking(true);
    void line.give(files, params).finally(() => setLooking(false));
  };
  const latest = useRef(give);
  latest.current = give;
  useEffect(() => {
    line.clear();
    // What is left undone; looked at again while another window is at one (or the page that had it is just closing), and when one comes back here.
    let [live, late] = [true, 0];
    const look = () => {
      clearTimeout(late);
      void line.look().then((more) => live && more && (late = window.setTimeout(look, 1500)), () => {});
    };
    look();
    addEventListener('focus', look);
    const get = () => {
      const files = takeSound();
      if (files.length) latest.current(files);
    };
    get();
    const off = onHanded(get);
    return () => {
      live = false;
      clearTimeout(late);
      removeEventListener('focus', look);
      off();
    };
  }, []);
  const over = useFileDrop(!!hear, (_, files) => give(files));
  // Whether the networks are in this browser: asked again when one is done, which brought them.
  const [here, setHere] = useState<boolean | null>(null);
  const done = all.filter((x) => x.stage === 'done').length;
  useEffect(() => {
    let live = true;
    if (hear) void netsHere(hear).then((is) => live && setHere(is));
    return () => void (live = false);
  }, [hear, done]);

  // One file, and nothing else asked for here: its page opens by itself.
  const taken = all.filter((x) => !refused(x));
  const only = taken.length === 1 && taken[0].stage === 'done' ? taken[0] : null;
  const began = useRef(false);
  if (all.some((x) => atWork(x.stage))) began.current = true;
  useEffect(() => {
    if (only?.id && began.current) location.replace(hrefFor.ear(only.id));
  }, [only?.id]);

  const ready = all.filter((x) => x.stage === 'ready');
  const busy = all.some((x) => atWork(x.stage));
  const start = (key?: number) => {
    began.current = true;
    if (hear) void line.start(hear, key);
  };
  const asks = ready.length > 0 || all.some((x) => x.stage === 'left' || (x.stage === 'failed' && x.id));
  return (
    <div className="page request hear">
      <h1 className="label">chords from your own file</h1>
      <p className="req-note">Programs listen to the song here, in your browser, and work out its chords and a tab. They may be wrong in places. The file stays in this browser and is sent nowhere. <a className="link" href="/hear-licences.txt">the programs’ licences</a></p>
      {!hear && <p className="req-note">New files can’t be heard here just now.</p>}

      {all.filter(refused).map((x) => (
        <p key={x.key} className="req-note" role="alert">
          {x.file} · <span className="req-bad">{x.why}</span>
        </p>
      ))}
      {taken.map((x) => (
        <One key={x.key} x={x} start={hear ? start : null} />
      ))}

      {looking && <p className="req-note pulse">looking at the file…</p>}
      {ready.length > 0 && hear && (
        <div className="req-actions">
          <button type="button" className="text-btn req-go" onClick={() => start()} disabled={ready.some((x) => !x.title.trim())}>
            {ready.length > 1 ? `hear all ${ready.length}` : 'hear its chords'}
          </button>
          <span className="req-hint">a minute or so on a computer, a few on a phone</span>
        </div>
      )}
      {asks && here === false && hear && <p className="req-note">The first time, the programs are fetched: {megabytes('half')} MB, kept in this browser.</p>}
      {ready.length > 0 && <p className="req-note">Its words are looked for at LRCLIB by these names and its length, once it has an artist.</p>}
      {busy && <p className="req-note">Leave this page open, and a phone’s screen on, until it is done. You can look around Fretboard meanwhile.</p>}

      {hear && !busy && (
        <p className="give-ways">
          <button type="button" className={`text-btn link ${all.length ? '' : 'accent'}`} onClick={() => input.current?.click()}>
            {over ? 'drop it here' : all.length ? 'choose another' : 'choose a sound file'}
          </button>
          {!all.length && <span className="by-key dim-note">or drop one here</span>}
        </p>
      )}
      <input
        ref={input}
        type="file"
        accept={SOUND}
        multiple
        hidden
        aria-label="Your sound files"
        onChange={(e) => {
          const files = [...(e.target.files ?? [])];
          e.target.value = '';
          if (files.length) give(files);
        }}
      />
      {heard.length > 0 && !busy && (
        <p className="give-ways">
          <a className="link" href={hrefFor.add()}>
            the {heard.length === 1 ? 'song' : `${heard.length} songs`} you have heard here
          </a>
        </p>
      )}
    </div>
  );
}

/** One file: its names, then how far it is, then what became of it. */
function One({ x, start }: { x: InLine; start: ((key: number) => void) | null }) {
  const named = x.title || x.file;
  if (x.stage === 'ready')
    return (
      <section className="hear-one" aria-label={x.file}>
        <p className="req-end hear-file">
          <span>
            {x.file}
            {x.seconds !== null && ` · ${line.clock(x.seconds)}`}
          </span>
          <button type="button" className="text-btn" onClick={() => void line.drop(x.key)} aria-label={`Take out ${x.file}`}>
            take it out
          </button>
        </p>
        {(['title', 'artist'] as const).map((k) => (
          <label key={k} className="req-row">
            <span className="req-label">{k}</span>
            <input value={x[k]} onChange={(e) => line.name(x.key, { [k]: e.target.value })} maxLength={120} spellCheck={false} autoComplete="off" />
          </label>
        ))}
      </section>
    );
  const at = ORDER.indexOf(x.stage);
  return (
    <section className="hear-one" aria-live="polite">
      <p className="req-song">
        <span className="row-title">{named}</span> <span className="row-sub">{x.artist}</span>
      </p>
      {atWork(x.stage) && (
        <>
          {x.stage === 'waiting' ? (
            <p className="req-end">{x.elsewhere ? 'waiting · another page of this browser is hearing a song' : 'waiting for the one before it'}</p>
          ) : (
            <ol className="stages">
              {ROWS.filter((r) => r !== 'fetching' || x.stage === 'fetching').map((r) => {
                const on = r === x.stage || (r === 'hearing' && x.stage === 'reading');
                const is = on ? 'active' : ORDER.indexOf(r) < at ? 'done' : 'waiting';
                return (
                  <li key={r} className={`st ${is}`}>
                    <span className="st-name">{WORDS[r]}</span>
                    {/* (How far it is isn't read out at every hundredth.) */}
                    <span className="st-line" aria-live="off">
                      {is === 'done' ? 'done' : !on ? '' : r === 'words' ? 'looking for them' : r === 'fetching' ? `fetching it · ${Math.round(x.part * 100)}%` : x.stage === 'reading' ? 'opening the file' : `listening${x.part ? ` · ${Math.round(x.part * 100)}%` : ''}`}
                    </span>
                  </li>
                );
              })}
            </ol>
          )}
          {x.passing && <p className="req-note">This browser wouldn’t keep the file, so the song is here until you close the page.</p>}
          <p className="give-ways">
            <button type="button" className="text-btn" onClick={() => void line.drop(x.key)}>
              stop
            </button>
          </p>
        </>
      )}
      {x.stage === 'done' && (
        <p className="give-ways">
          <a className="link accent" href={hrefFor.ear(x.id!)}>
            open its chords
          </a>
        </p>
      )}
      {(x.stage === 'failed' || x.stage === 'left') && (
        <>
          <p className="req-end" role={x.stage === 'failed' ? 'alert' : undefined}>
            <span className="req-bad">{x.why}</span>
          </p>
          <p className="give-ways">
            {x.id && start && (
              <button type="button" className="text-btn link accent" onClick={() => start(x.key)}>
                {x.stage === 'left' ? 'hear it now' : 'try again'}
              </button>
            )}
            <button type="button" className="text-btn" onClick={() => void line.drop(x.key)}>
              {x.id ? 'remove it' : 'take it out'}
            </button>
          </p>
        </>
      )}
    </section>
  );
}
