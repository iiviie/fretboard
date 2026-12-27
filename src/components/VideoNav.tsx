/**
 * "video" in the app bar. While one of yours goes up, has stopped, or has a tab you haven't opened,
 * it says so on every other page, on phones too: the upload goes on while you look at songs, and so
 * does the reading.
 */
import { useEffect } from 'react';
import { hrefFor, type Route } from '../lib/routes';
import { useMyVideos, useSending, videoNews, watchVideos } from '../lib/videos';

export default function VideoNav({ route }: { route: Route }) {
  const here = route.name === 'video';
  const open = here ? route.id : undefined;
  const sending = useSending();
  const list = useMyVideos();
  // The one that is open asks about itself; one still going up isn't there to be asked about.
  const going = sending?.progress != null ? sending.key : undefined;
  const waiting = list.filter((v) => !v.ended && v.id !== open && !(going && v.key === going));
  const key = waiting.map((v) => v.id).join();
  const every = here && !open ? 4000 : 10_000;
  useEffect(() => (key ? watchVideos(key.split(','), every) : undefined), [key, every]);
  // Its own page says it all.
  const news = here && !open ? null : videoNews(sending, list.filter((v) => v.id !== open));
  return (
    <a className={`link nav-video ${here ? 'on' : ''} ${news ? 'news' : ''}`} href={hrefFor.video(news?.id)} aria-current={here ? 'page' : undefined}>
      video{news && <span className="nav-news"> {news.word}</span>}
    </a>
  );
}
