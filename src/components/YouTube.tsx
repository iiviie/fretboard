import { useEffect, useRef, useState } from 'react';
import { findVideo } from '../lib/api';
import { Close } from './Icons';

declare global {
  interface Window {
    YT?: any;
    onYouTubeIframeAPIReady?: () => void;
  }
}

let apiPromise: Promise<any> | null = null;
function loadApi(): Promise<any> {
  if (window.YT?.Player) return Promise.resolve(window.YT);
  if (!apiPromise) {
    apiPromise = new Promise((resolve) => {
      window.onYouTubeIframeAPIReady = () => resolve(window.YT);
      const s = document.createElement('script');
      s.src = 'https://www.youtube.com/iframe_api';
      document.head.appendChild(s);
    });
  }
  return apiPromise;
}

const SPEEDS = [0.5, 0.75, 1];

/** The original recording, in a small floating player, with slow-down for practice. */
export default function YouTube({ query, onClose }: { query: string; onClose: () => void }) {
  const host = useRef<HTMLDivElement>(null);
  const player = useRef<any>(null);
  const [state, setState] = useState<'finding' | 'ready' | 'none' | 'error'>('finding');
  const [speed, setSpeed] = useState(1);

  useEffect(() => {
    const ctl = new AbortController();
    let disposed = false;
    findVideo(query, ctl.signal)
      .then(async ({ videoId }) => {
        if (!videoId) return setState('none');
        const YT = await loadApi();
        if (disposed || !host.current) return;
        player.current = new YT.Player(host.current, {
          videoId,
          width: '100%',
          height: '100%',
          playerVars: { autoplay: 1, playsinline: 1, rel: 0, modestbranding: 1 },
          events: { onReady: () => setState('ready') },
        });
      })
      .catch(() => !ctl.signal.aborted && setState('error'));
    return () => {
      disposed = true;
      ctl.abort();
      try {
        player.current?.destroy();
      } catch {
        /* already gone */
      }
    };
  }, [query]);

  const changeSpeed = (s: number) => {
    setSpeed(s);
    try {
      player.current?.setPlaybackRate(s);
    } catch {
      /* not ready */
    }
  };

  return (
    <div className="yt" role="region" aria-label="Original recording">
      <div className="yt-head">
        <span className="yt-title">Original track</span>
        <div className="yt-speeds">
          {SPEEDS.map((s) => (
            <button key={s} className={`chip tiny ${speed === s ? 'on' : ''}`} onClick={() => changeSpeed(s)} disabled={state !== 'ready'}>
              {s}×
            </button>
          ))}
        </div>
        <button className="icon-btn small" onClick={onClose} aria-label="Close video">
          <Close size={16} />
        </button>
      </div>
      <div className="yt-frame">
        <div ref={host} />
        {state === 'finding' && <div className="yt-msg">Finding the song…</div>}
        {state === 'none' && <div className="yt-msg">Couldn’t find a recording.</div>}
        {state === 'error' && <div className="yt-msg">Video search failed.</div>}
      </div>
    </div>
  );
}
