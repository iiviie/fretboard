/**
 * The few words a song page says about its recording (src/lib/songs.ts shownFor): the status in
 * the facts line, and the setup's recording line with what can be done about it.
 */
import { useLayoutEffect, useRef, useState } from 'react';
import { requestHref, type Shown } from '../lib/songs';
import { isPageUrl, type Track } from '../lib/track';
import { Hint } from './Controls';

/** "not lined up with this recording · try another version", one line; the reason on a delayed hover. */
export function StatusNote({ shown }: { shown: Shown }) {
  // The facts line never wraps: when the full words don't fit on it, the short ones are said.
  const ref = useRef<HTMLSpanElement>(null);
  const [short, setShort] = useState(false);
  useLayoutEffect(() => {
    const line = ref.current?.closest('.facts') as HTMLElement | null;
    if (!line || !shown.statusShort) return setShort(false);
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
    return () => ro.disconnect();
  }, [shown.status, shown.statusShort]);
  if (!shown.status) return null;
  const text = (
    <span ref={ref} className={`status-note ${shown.pending ? 'pulse' : ''}`}>
      {short && shown.statusShort ? shown.statusShort : shown.status}
    </span>
  );
  return (
    <>
      {' · '}
      {shown.statusHint && shown.statusHint !== shown.status ? (
        <Hint text={shown.statusHint} side="bottom">
          {text}
        </Hint>
      ) : (
        text
      )}
    </>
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
  if (shown.plays && track && isPageUrl(track.source.url))
    return (
      <Hint text={<>The recording that plays: {track.source.title}{track.source.uploader && <> · {track.source.uploader}</>}{shown.recordingNote === 'another cut' && <>. No source lists this cut of the song; it was taken because the chords or the tab line up with it.</>}{shown.recordingNote === 'unverified' && <>. No known length of the song was found to check it against.</>}</>} side="right">
        <a className="link" href={track.source.url} target="_blank" rel="noreferrer">
          recording ↗{shown.recordingNote && <span className="dim-note"> · {shown.recordingNote}</span>}
        </a>
      </Hint>
    );
  if (shown.offer === 'line-up')
    return (
      <Hint text={<>Finds the recording on SoundCloud, lines this {view === 'chords' ? 'sheet' : 'tab'} up with it and checks it (3–4 minutes). Until then the synth plays it. You can leave the page meanwhile.</>} side="right">
        <button className="link text-btn" onClick={() => onLineUp(links)}>
          recording · line it up <span className="dim-note">(3–4 min)</span>
        </button>
      </Hint>
    );
  if (shown.offer === 'check')
    return (
      <Hint text={<>This {view === 'chords' ? 'version of the sheet' : 'part'} hasn’t been lined up with the recording and checked. Checking it makes it the song’s {view === 'chords' ? 'sheet' : 'tab'} (3–4 minutes).</>} side="right">
        <button className="link text-btn" onClick={() => onLineUp(links, [view])}>
          not checked · check this one
        </button>
      </Hint>
    );
  if (shown.offer === 'add-recording')
    return (
      <Hint text={<>No recording of this song could be used{shown.statusHint ? <>: {shown.statusHint}</> : '.'} Give one (a SoundCloud link or an audio file) and it is lined up and checked.</>} side="right">
        <a className="link" href={requestHref({ artist, title, refresh: ['recording'], focus: 'audio' })}>
          no recording · add one
        </a>
      </Hint>
    );
  return null;
}

/** The "another version?" offer after "not lined up": a request with another sheet. */
export function anotherSheetHref(artist: string, title: string) {
  return requestHref({ artist, title, focus: 'chords' });
}
