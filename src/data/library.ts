import { hrefFor } from '../lib/routes';

export interface View {
  /** "chords" or "tab". */
  label: string;
  href: string;
  /** Where it comes from, shown small. */
  from: string;
}

export interface LibrarySong {
  title: string;
  artist: string;
  views: View[];
}

const ug = (path: string) => hrefFor.ug(`https://tabs.ultimate-guitar.com/tab/${path}`);

/** The songs being learned right now. Links only: the tabs load live from their sites. */
export const LEARNING: LibrarySong[] = [
  {
    title: 'Wicked Game',
    artist: 'Chris Isaak',
    views: [
      { label: 'chords', href: ug('chris-isaak/wicked-game-chords-11066'), from: 'ultimate guitar' },
      // Songsterr's full transcription: real rhythm for the whole song, so it can follow the record.
      { label: 'tab', href: hrefFor.songsterr(9797, 4), from: 'songsterr' },
    ],
  },
  {
    title: 'First Love / Late Spring',
    artist: 'Mitski',
    views: [
      { label: 'chords', href: ug('mitski/first-love-late-spring-chords-1752571'), from: 'ultimate guitar' },
      // Songsterr's full transcription (112 bars, intro to outro): the flat.io score stopped at 2:15, so
      // the Songsterr page (every part of it) followed nothing.
      { label: 'tab', href: hrefFor.songsterr(608186), from: 'songsterr' },
    ],
  },
];

export function learningFor(href: string): LibrarySong | undefined {
  return LEARNING.find((s) => s.views.some((v) => v.href === href));
}

const norm = (s: string) => s.toLowerCase().replace(/[^a-z0-9]/g, '');

/** The learning-list entry for a song, whichever version of it is open. */
export function learningBySong(artist: string, title: string): LibrarySong | undefined {
  return LEARNING.find((s) => norm(s.artist) === norm(artist) && norm(s.title) === norm(title));
}
