/**
 * Add a tab of your own (#/add): paste chords or a tab, or give a file (chosen, or dropped anywhere on the
 * page). It is read here, kept in this browser and sent nowhere. Below, the ones added: open, rename, remove; and the
 * songs heard in this browser from files of one's own (src/lib/hear), which a sound file given here becomes.
 *
 * `params.song`: the catalog song it is added to (its page then shows it, beside its recording); without
 * one, a song of the same names is. `params.own`: the one to rename or remove, when a page links here.
 */
import { useCallback, useEffect, useRef, useState, type FormEvent } from 'react';
import { ACCEPT, FILES, readOwn, type Read } from '../lib/ownFile';
import { draftFor, keepDraft } from '../lib/draft';
import { onHanded, takeHanded } from '../lib/pasted';
import { own, ownPlace, ownWord, unnamed, useOwn, whereKept, type Own } from '../lib/ownTabs';
import { nameOf } from '../lib/recent';
import { useRefused } from '../lib/session';
import { heardRow, useHeard, useUndone } from '../lib/heard';
import { hrefFor } from '../lib/routes';
import { onTouch } from '../lib/touch';
import { hearFiles, useFileDrop } from './fileDrop';
import HearLink from './HearLink';
import { useSongs } from './useSongs';

export default function AddTab({ params }: { params: Record<string, string> }) {
  const songs = useSongs();
  const all = useOwn();
  const refused = useRefused();
  // What was here before a reload, if anything.
  const page = JSON.stringify(params);
  const [draft] = useState(() => draftFor(page));
  const [text, setText] = useState(draft?.text ?? '');
  const [file, setFile] = useState<{ name: string; read: Read } | null>(null);
  const [title, setTitle] = useState(draft?.title ?? params.title ?? '');
  const [artist, setArtist] = useState(draft?.artist ?? params.artist ?? '');
  useEffect(() => keepDraft(page, { text, title, artist }), [page, text, title, artist]);
  const [problem, setProblem] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  /** Added, but this browser wouldn't keep it. */
  const [unkept, setUnkept] = useState<Own | null>(null);
  const picker = useRef<HTMLInputElement>(null);
  const field = useRef<HTMLTextAreaElement>(null);
  const names = useRef({ title, artist });
  names.current = { title, artist };

  /** What it says of itself names it, where nobody has yet. */
  const named = useCallback((r: Read) => {
    if (!names.current.title.trim() && r.title) setTitle(r.title);
    if (!names.current.artist.trim() && r.artist) setArtist(r.artist);
  }, []);
  const take = useCallback(
    async (f: File) => {
      setProblem(null);
      setUnkept(null);
      try {
        const read = await readOwn({ name: f.name, bytes: new Uint8Array(await f.arrayBuffer()) });
        // A text file is as good as pasted: it can be seen, and mended.
        if (read.kind === 'text') {
          setFile(null);
          setText(read.data as string);
        } else setFile({ name: f.name, read });
        named(read);
      } catch (e) {
        setProblem((e as Error).message);
      }
    },
    [named],
  );
  const over = useFileDrop(true, (f, files) => void (hearFiles(files, names.current) || take(f)));
  const heard = useHeard();
  const undone = useUndone().length;

  // Pasted into a search field, or dropped on another page (src/lib/pasted.ts): it is here already.
  useEffect(() => {
    const get = () => {
      const t = takeHanded();
      if (t === null) return;
      if (typeof t !== 'string') return void take(t);
      setFile(null);
      setProblem(null);
      setText(t);
      readOwn(t).then(named, (e: Error) => setProblem(e.message));
    };
    get();
    return onHanded(get);
  }, [named, take]);
  useEffect(() => {
    if (!onTouch() && !params.own) field.current?.focus({ preventScroll: true });
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  const add = async (e: FormEvent) => {
    e.preventDefault();
    if (busy) return;
    setBusy(true);
    setProblem(null);
    setUnkept(null);
    try {
      const r = file?.read ?? (await readOwn(text));
      const it = { title: title.trim() || r.title || unnamed(own.list() ?? []), artist: artist.trim() || r.artist };
      const list = songs ?? [];
      const song = list.find((s) => s.id === params.song) ?? list.find((s) => nameOf(s) === nameOf(it)) ?? null;
      const added = await own.add({ ...it, song: song?.id ?? null, view: r.view, kind: r.kind, name: file?.name ?? '' }, r.data);
      if (!own.kept(added.id)) return setUnkept(added);
      keepDraft(page, null);
      location.hash = ownPlace(own.list(), list, added, refused);
    } catch (err) {
      setProblem((err as Error).message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="page request add">
      <h1 className="label">add your own tab</h1>
      <form className="req-form" onSubmit={add} noValidate>
        <input
          ref={picker}
          type="file"
          accept={ACCEPT}
          hidden
          onChange={(e) => {
            const f = e.target.files?.[0];
            if (f) void take(f);
            e.target.value = '';
          }}
        />
        <div className={`add-text ${problem ? 'bad' : ''} ${over ? 'drop' : ''}`}>
          {file ? (
            <span className="req-file">
              {file.name}
              <button type="button" className="text-btn" onClick={() => setFile(null)} aria-label="Remove the file">
                ×
              </button>
            </span>
          ) : (
            <textarea
              ref={field}
              value={text}
              onChange={(e) => {
                setText(e.target.value);
                setProblem(null);
              }}
              placeholder={over ? 'drop it here' : 'paste chords or a tab here'}
              aria-label="Chords or a tab, as text"
              aria-invalid={!!problem}
              aria-describedby={problem ? 'add-problem add-help' : 'add-help'}
              spellCheck={false}
              autoCapitalize="none"
              autoCorrect="off"
              autoComplete="off"
              wrap="off"
            />
          )}
          {problem && (
            <span className="req-err" id="add-problem" role="alert">
              {problem}
            </span>
          )}
          <span className="req-err" id="add-help">
            <span className="req-help">
              or{' '}
              <button type="button" className="text-btn req-choose" onClick={() => picker.current?.click()}>
                choose a file
              </button>
              <span className="by-key">, or drop one here</span> · {FILES}
            </span>
          </span>
        </div>
        <label className="req-row">
          <span className="req-label">title</span>
          <input value={title} onChange={(e) => setTitle(e.target.value)} maxLength={120} spellCheck={false} autoComplete="off" />
        </label>
        <label className="req-row">
          <span className="req-label">artist</span>
          <input value={artist} onChange={(e) => setArtist(e.target.value)} maxLength={120} spellCheck={false} autoComplete="off" />
        </label>
        <div className="req-actions">
          <button className="text-btn req-go" type="submit" disabled={busy || (!file && !text.trim())}>
            open
          </button>
          <span className="req-hint">{unkept ? 'sent nowhere' : 'kept in this browser, and sent nowhere'}</span>
        </div>
        {unkept && (
          <p className="req-note" role="alert">
            {whereKept(false)}{' '}
            <a className="link accent" href={ownPlace(all, songs ?? [], unkept, refused)}>
              open it
            </a>
          </p>
        )}
      </form>

      <p className="hear-way">
        <HearLink song={{ ...(title ? { title } : {}), ...(artist ? { artist } : {}) }}>have the song as a sound file? get its chords</HearLink>
      </p>

      {undone > 0 && (
        <p className="hear-way">
          <a className="link" href={hrefFor.hear()}>
            {undone > 1 ? `${undone} files of yours aren’t heard yet` : 'a file of yours isn’t heard yet'}
          </a>
        </p>
      )}
      {(!!all?.length || heard.length > 0) && (
        <section className="list yours">
          <h2 className="label">yours</h2>
          {(all ?? []).map((o) => {
            const song = songs?.find((s) => s.id === o.song);
            const href = ownPlace(all, songs ?? [], o, refused);
            return <Yours key={o.id} o={o} views={[{ label: ownWord(o), href }]} of={song && nameOf(song) !== nameOf(o) ? song.title : null} chosen={params.own === o.id} rename={own.rename} remove={own.remove} />;
          })}
          {heard.map((h) => (
            <Yours key={h.id} o={h} views={heardRow(h).views} of={null} chosen={params.own === h.id} rename={(...to) => shelf().then((s) => s.rename(...to))} remove={(id) => shelf().then((s) => s.remove(id))} />
          ))}
          <p className="add-foot">Clearing this site’s data in the browser removes them. Keep the files too.{heard.some((h) => h.passing) && ` The browser wouldn’t keep ${heard.filter((h) => h.passing).map((h) => h.title).join(', ')}: that is gone when you close or reload the page.`}</p>
        </section>
      )}
    </div>
  );
}

/** Where the songs heard from one's own files are kept: fetched when one of them is changed. */
const shelf = () => import('../lib/hear/shelf').then((m) => m.shelf);

interface Mine {
  id: string;
  title: string;
  artist: string;
}
/** One of them: the ways to it, its name to change, and its end, asked for twice as on home. `of`: the song it was added to, where that is called something else; `chosen`: a page's "rename or remove" led here. */
function Yours({ o, views, of, chosen, rename, remove: takeOut }: { o: Mine; views: { label: string; href: string }[]; of: string | null; chosen: boolean; rename: (id: string, title: string, artist: string) => Promise<void>; remove: (id: string) => Promise<void> }) {
  const [editing, setEditing] = useState(false);
  const [asking, setAsking] = useState(false);
  const [failed, setFailed] = useState(false);
  const [title, setTitle] = useState(o.title);
  const [artist, setArtist] = useState(o.artist);
  const row = useRef<HTMLFormElement & HTMLDivElement>(null);
  useEffect(() => {
    if (chosen) row.current?.scrollIntoView({ block: 'center' });
  }, [chosen]);
  useEffect(() => {
    if (!asking) return;
    const t = setTimeout(() => setAsking(false), 8000);
    return () => clearTimeout(t);
  }, [asking]);
  const wrong = () => setFailed(true);
  const save = (e: FormEvent) => {
    e.preventDefault();
    rename(o.id, title, artist).then(() => setEditing(false), wrong);
  };
  const remove = () => (asking ? void takeOut(o.id).catch(wrong) : setAsking(true));
  if (editing)
    return (
      <form className="row own-row editing" ref={row} onSubmit={save} onKeyDown={(e) => e.key === 'Escape' && setEditing(false)}>
        <span className="row-main">
          <input value={title} onChange={(e) => setTitle(e.target.value)} aria-label="Title" maxLength={120} spellCheck={false} autoFocus />
          <input value={artist} onChange={(e) => setArtist(e.target.value)} aria-label="Artist" placeholder="artist" maxLength={120} spellCheck={false} />
        </span>
        <span className="row-views">
          <button className="text-btn" type="submit" disabled={!title.trim()}>
            save
          </button>
          <button className="text-btn" type="button" onClick={() => setEditing(false)}>
            cancel
          </button>
        </span>
      </form>
    );
  return (
    <div className={`row own-row ${chosen ? 'chosen' : ''}`} ref={row}>
      <a className="row-main" href={views[0].href}>
        <span className="row-title">{o.title}</span>
        <span className="row-sub">
          {o.artist}
          {of && ` · for ${of}`}
        </span>
      </a>
      <span className="row-views">
        {failed ? (
          <span className="row-meta">this browser wouldn’t change it</span>
        ) : (
          views.map((v) => (
            <a key={v.href} href={v.href}>
              {v.label}
            </a>
          ))
        )}
        <button
          className="text-btn"
          type="button"
          onClick={() => {
            setTitle(o.title);
            setArtist(o.artist);
            setEditing(true);
          }}
          aria-label={`Rename ${o.title}`}
        >
          rename
        </button>
        <button className={`text-btn own-remove ${asking ? 'asking' : ''}`} type="button" onClick={remove} onBlur={() => setAsking(false)} aria-label={asking ? `Sure: remove ${o.title}` : `Remove ${o.title}`}>
          {asking ? 'sure?' : 'remove'}
        </button>
      </span>
    </div>
  );
}
