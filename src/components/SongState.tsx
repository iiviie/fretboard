/**
 * The few words a song page says about its recording (src/lib/songs.ts shownFor): the status in
 * the facts line, and the setup's recording line with what can be done about it.
 */
import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { dropDoes } from '../lib/pasted';
import { own, whereKept } from '../lib/ownTabs';
import { useMe } from '../lib/session';
import { loadCatalog, requestHref, type Shown } from '../lib/songs';
import { isPageUrl, type Track } from '../lib/track';
import { hrefFor } from '../lib/routes';
import { Hint } from './Controls';
import { ADD_WORDS, addDropped, useFileDrop } from './fileDrop';

/** "not lined up with this recording · try another version", one line; the reason on a delayed hover. `first`: nothing stands before it. `brief`: in its short words, however long the line. */
export function StatusNote({ shown, first = false, brief = false }: { shown: Shown; first?: boolean; brief?: boolean }) {
  // The facts line never wraps: when the full words don't fit on it, the short ones are said.
  const ref = useRef<HTMLSpanElement>(null);
  const [short, setShort] = useState(false);
  useLayoutEffect(() => {
    const line = ref.current?.closest('.facts') as HTMLElement | null;
    if (!line || !shown.statusShort || brief) return setShort(brief);
    const fit = () => {
      const el = ref.current;
      if (!el) return;
      // The rest of the line, plus the full words (measured, not rendered), against its width.
      const c = document.createElement('canvas').getContext('2d');
      if (!c) return;
      c.font = getComputedStyle(el).font;
      const r = document.createRange();
      r.selectNodeContents(line);
      const others = r.getBoundingClientRect().width - el.getBoundingClientRect().width;
      setShort(others + c.measureText(shown.status ?? '').width > line.clientWidth - 2);
    };
    fit();
    const ro = new ResizeObserver(fit);
    ro.observe(line);
    // The rest of the line can grow without the line changing size (the key arrives with the sheet): measure again then.
    const mo = new MutationObserver(fit);
    mo.observe(line, { childList: true, subtree: true, characterData: true });
    return () => {
      ro.disconnect();
      mo.disconnect();
    };
  }, [shown.status, shown.statusShort, brief]);
  if (!shown.status) return null;
  const said = short && shown.statusShort ? shown.statusShort : shown.status;
  const text = (
    <span ref={ref} className={`status-note ${shown.pending ? 'pulse' : ''}`}>
      {said}
    </span>
  );
  return (
    <>
      {!first && ' · '}
      {shown.statusHint && shown.statusHint !== said ? (
        <Hint text={shown.statusHint} side="bottom">
          {text}
        </Hint>
      ) : (
        text
      )}
    </>
  );
}

/**
 * "synth · line it up": where the setup is folded away (a phone), its words for a song without a
 * recording. What plays is the synth, and this is the way to the real record; asked for, how far it is.
 */
export function SynthNote({ shown, artist, title, links, onLineUp, brief }: { shown: Shown; brief?: boolean; artist: string; title: string; links: { chordsUrl?: string; tabUrl?: string }; onLineUp: (links: { chordsUrl?: string; tabUrl?: string }) => void }) {
  if (shown.status) return <StatusNote shown={shown} first brief={brief} />;
  return (
    <span className="synth-note">
      <Hint text="There is no recording to play with this yet, so a built-in instrument plays what’s written." side="bottom">
        <span>synth</span>
      </Hint>
      {' · '}
      {shown.offer === 'line-up' ? (
        <button className="text-btn" onClick={() => onLineUp(links)} aria-label="Line it up: find the real recording and have this page follow it (about 5 minutes)">
          line it up
        </button>
      ) : (
        <a className="link" href={requestHref({ artist, title, refresh: ['recording'], focus: 'audio' })}>
          add a recording
        </a>
      )}
    </span>
  );
}

/** Dim words beside the tempo: "beats unchecked", "timing approximate". */
export const metaWord = (shown: Shown, following: boolean) => (following ? shown.meta : null);

/**
 * The setup's recording line: "recording ↗" (with "another cut" / "unverified" after it), or what
 * would give this page a recording that follows it.
 */
export function RecordingLine({
  track,
  shown,
  artist,
  title,
  links,
  view,
  onLineUp,
}: {
  track: Track | null;
  shown: Shown;
  artist: string;
  title: string;
  /** The exact sheet / tab on this page, sent with a request. */
  links: { chordsUrl?: string; tabUrl?: string };
  view: 'chords' | 'tab';
  onLineUp: (links: { chordsUrl?: string; tabUrl?: string }, refresh?: string[]) => void;
}) {
  const waitWords = useWait();
  // A check reuses the song's recording and parts: measured at 15 s on Wicked Game; a queue goes first.
  const queued = /^after/.test(waitWords) ? waitWords.replace(/, ~.*$/, '') : '';
  const link = shown.plays && track && isPageUrl(track.source.url) ? (
      <Hint
        text={
          <>
            The recording that plays: {track.source.title}
            {track.source.uploader && <> · {track.source.uploader}</>}.
            {shown.provenance?.kind === 'requester' && !shown.provenance.file && shown.provenance.uploader && (
              <>
                {' '}
                The recording you linked, from {shown.provenance.channel?.name ?? shown.provenance.uploader}’s
                {shown.provenance.channel?.provenance === 'artist' ? ' own channel' : shown.provenance.channel?.provenance === 'label' ? ' label channel' : ' channel'}.
              </>
            )}
            {shown.provenance?.kind === 'requester' && shown.provenance.file && <> The recording you gave as a file.</>}
            {/(^| · )(uploaded )?by /.test(shown.recordingNote ?? '') && <> Someone else’s upload: it lines up with the sheet, but nothing proves it is the original recording rather than a faithful cover. Follow the link to hear whose it is.</>}
            {shown.recordingNote?.includes('another cut') && <> Another cut of the song than the main release.</>}
            {shown.recordingNote?.includes('a little off pitch') && <> It sits a little off concert pitch.</>}
            {shown.recordingNote?.includes('unverified') && <> {shown.recordingWhy ?? 'No known length of the song was found to check it against.'}</>}
          </>
        }
        side="right"
      >
        <a className="link" href={track.source.url} target="_blank" rel="noreferrer">
          recording ↗
        </a>
      </Hint>
    ) : null;
  // Each of its notes is a word group of its own: the line may break between them, never inside one.
  const notes = link ? (shown.recordingNotes ?? (shown.recordingNote ? shown.recordingNote.split(' · ') : [])).map((n) => <span key={n} className="dim-note rec-note">{n}</span>) : null;
  const linkAndNotes = link ? (
    <>
      {link}
      {notes}
    </>
  ) : null;
  // A version that plays the song's recording can still be checked: both, side by side.
  if (link && shown.offer !== 'check') return linkAndNotes;
  if (link)
    return (
      <>
        {linkAndNotes}
        <Hint text={<>Measures this version against the song’s recording (it’s already here, so this takes under a minute{queued ? `, ${queued}` : ''}); it becomes the song’s sheet only if it lines up better than the one it has.</>} side="right">
          <button className="link text-btn" onClick={() => onLineUp(links, [view])}>
            check this one
          </button>
        </Hint>
      </>
    );
  if (shown.offer === 'line-up')
    return (
      <Hint text={<>Finds the recording (YouTube, SoundCloud), lines this {view === 'chords' ? 'sheet' : 'tab'} up with it and checks it ({waitWords}). Until then the synth plays it. You can leave the page meanwhile.</>} side="right">
        <button className="link text-btn" onClick={() => onLineUp(links)}>
          line it up <span className="dim-note">· {waitWords}</span>
        </button>
      </Hint>
    );
  if (shown.offer === 'check')
    return (
      <Hint text={<>Measures this version against the song’s recording (it’s already here, so this takes under a minute{queued ? `, ${queued}` : ''}); it becomes the song’s sheet only if it lines up better than the one it has.</>} side="right">
        <button className="link text-btn" onClick={() => onLineUp(links, [view])}>
          not checked · check this one
        </button>
      </Hint>
    );
  if (shown.offer === 'add-recording')
    return (
      <Hint text={<>No recording of this song could be used{shown.statusHint ? <>: {shown.statusHint}</> : '.'} Give one (a YouTube or SoundCloud link, or an audio file) and it is lined up and checked, or drop an audio file on this page.</>} side="right">
        <a className="link" href={requestHref({ artist, title, refresh: ['recording'], focus: 'audio' })}>
          no recording · add one
        </a>
      </Hint>
    );
  return null;
}

/** Where a page's source link stands, on a tab the visitor added: the way to its name and its end. */
export function YoursLink({ id }: { id: string }) {
  return (
    <Hint text={`You added this one. ${whereKept(own.kept(id))}`} side="right">
      <a className="link" href={hrefFor.add({ own: id })}>
        yours · rename or remove
      </a>
    </Hint>
  );
}

/** The same on a song heard in this browser from a file of theirs. */
export function MyFileLink({ id }: { id: string }) {
  return (
    <Hint text="Heard in this browser from a file you gave. The file and the chords are here and nowhere else." side="right">
      <a className="link" href={hrefFor.add({ own: id })}>
        your file · rename or remove
      </a>
    </Hint>
  );
}

/** The "another version?" offer after "not lined up": a request with another sheet. */
export function anotherSheetHref(artist: string, title: string) {
  return requestHref({ artist, title, focus: 'chords' });
}

/** How long a request will take from now: "about 5 min" (a new song, measured), or with a queue "after 6 others, ~35 min". */
export function waitFor(ahead: number): string {
  return ahead > 0 ? `after ${ahead} other${ahead > 1 ? 's' : ''}, ~${(ahead + 1) * 5} min` : 'about 5 min';
}

/** The queue as it is now (requests running or waiting), in words for a time promise. */
export function useWait(): string {
  const [ahead, setAhead] = useState(0);
  useEffect(() => {
    let stop = false;
    loadCatalog().then((c) => !stop && setAhead(c.jobs.filter((j) => j.state === 'queued' || j.state === 'running').length), () => {});
    return () => {
      stop = true;
    };
  }, []);
  return waitFor(ahead);
}

/**
 * A file dragged over a song's page: what dropping it does, in words, while one is held there (the page
 * says it in its status slot); null when none is. Sound becomes a catalog song's recording (`onRecording`);
 * anything else is a tab, and goes to the page that reads it in this browser. On a tab the visitor added
 * (`mine`) nothing is ever sent.
 */
export function useSongDrop(mine: { song: string | null } | undefined, entry: { id: string; title: string; artist: string } | null, onRecording: (f: File) => void, here?: (f: File) => void): string | null {
  const { uploads } = useMe();
  // Where the site takes no recordings, none is sent to it in vain.
  // (`here`: a song whose sound is played from the visitor's own file, which goes nowhere.)
  const page = { own: !!mine, catalog: !!entry && (uploads || !!here) };
  const over = useFileDrop(true, (f) => (dropDoes(f, page) === 'recording' ? (here ?? onRecording)(f) : addDropped(f, entry ? { ...(here ? {} : { song: entry.id }), title: entry.title, artist: entry.artist } : {})));
  return !over ? null : here ? 'drop the song to play along with it' : page.catalog && !page.own ? DROP_WORDS : ADD_WORDS;
}

/** What the status slot says while a file is dragged over a catalog song's page. */
const DROP_WORDS = 'drop to use this as the song’s recording';
