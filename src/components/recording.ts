import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { findTrack, syncRequest, type Track } from '../lib/track';

export type SyncStatus = 'finding' | 'syncing' | 'ready' | 'none';

/** Find a song's recording, then ask the server to line `request` up with it. */
export function useSyncedTrack<T>(artist: string, title: string, request: object | null, enabled = true) {
  const [track, setTrack] = useState<Track | null>(null);
  const [sync, setSync] = useState<T | null>(null);
  const [status, setStatus] = useState<SyncStatus>(enabled ? 'finding' : 'none');
  const [error, setError] = useState<string | null>(null);
  const key = JSON.stringify(request);

  useEffect(() => {
    if (!enabled || !request) {
      setStatus('none');
      return;
    }
    const ctl = new AbortController();
    setStatus('finding');
    findTrack(artist, title, ctl.signal)
      .then((t) => {
        setTrack(t);
        setStatus('syncing');
        return syncRequest<T>({ track: t.id, ...request }, ctl.signal);
      })
      .then((s) => {
        setSync(s);
        setStatus('ready');
      })
      .catch((e) => {
        if (ctl.signal.aborted) return;
        setError(e.message);
        setStatus('none');
      });
    return () => ctl.abort();
  }, [artist, title, key, enabled]); // eslint-disable-line react-hooks/exhaustive-deps

  return { track, sync, status, error };
}

/** One <audio> element: play, pause, seek, and slow down without changing pitch. */
export function useRecording(src: string | null) {
  const el = useMemo(() => {
    if (!src) return null;
    const a = new Audio(src);
    a.preload = 'auto';
    a.preservesPitch = true;
    // For checking playback from the browser console while developing.
    if (import.meta.env.DEV) (window as unknown as { __rec?: HTMLAudioElement }).__rec = a;
    return a;
  }, [src]);
  const [playing, setPlaying] = useState(false);
  const [duration, setDuration] = useState(0);
  const [rate, setRateState] = useState(1);
  const elRef = useRef(el);
  elRef.current = el;

  useEffect(() => {
    if (!el) return;
    const on = () => setPlaying(!el.paused);
    const meta = () => setDuration(el.duration || 0);
    el.addEventListener('play', on);
    el.addEventListener('pause', on);
    el.addEventListener('ended', on);
    el.addEventListener('loadedmetadata', meta);
    return () => {
      el.pause();
      el.removeEventListener('play', on);
      el.removeEventListener('pause', on);
      el.removeEventListener('ended', on);
      el.removeEventListener('loadedmetadata', meta);
      el.src = '';
    };
  }, [el]);

  const play = useCallback(() => void elRef.current?.play().catch(() => setPlaying(false)), []);
  const pause = useCallback(() => elRef.current?.pause(), []);
  const seek = useCallback((t: number) => {
    const a = elRef.current;
    if (a) a.currentTime = Math.max(0, t);
  }, []);
  const setRate = useCallback((r: number) => {
    const a = elRef.current;
    if (a) a.playbackRate = r;
    setRateState(r);
  }, []);
  const now = useCallback(() => elRef.current?.currentTime ?? 0, []);

  return { ready: !!el, playing, duration, rate, play, pause, seek, setRate, now };
}

/** Calls `frame` every animation frame while `on` is true. */
export function useFrames(on: boolean, frame: () => void) {
  const f = useRef(frame);
  f.current = frame;
  useEffect(() => {
    if (!on) return;
    let raf = 0;
    const loop = () => {
      f.current();
      raf = requestAnimationFrame(loop);
    };
    raf = requestAnimationFrame(loop);
    return () => cancelAnimationFrame(raf);
  }, [on]);
}
