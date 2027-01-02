/** "have it as a file? get its chords": chooses sound files and takes them to the page that has them heard (#/hear). Nothing where that isn't offered. */
import { useRef } from 'react';
import { useMe } from '../lib/session';
import { hearFiles } from './fileDrop';

export const SOUND = 'audio/*,video/mp4,.m4a,.mp3,.wav,.flac,.ogg,.opus,.aiff';

export default function HearLink({ song, children, className = 'link text-btn' }: { /** What was looked for, for a file that doesn't say. */ song?: Record<string, string>; children: string; className?: string }) {
  const { hear } = useMe();
  const input = useRef<HTMLInputElement>(null);
  if (!hear) return null;
  return (
    <>
      <button type="button" className={className} onClick={() => input.current?.click()}>
        {children}
      </button>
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
          // (One that is no sound by its name is told so there, like any other.)
          if (files.length && !hearFiles(files, song)) hearFiles(files.map((f) => new File([f], f.name, { type: f.type || 'audio/unknown' })), song);
        }}
      />
    </>
  );
}
