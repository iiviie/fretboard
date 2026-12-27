import { describe, expect, it } from 'vitest';
import { kindInUrl, nameInUrl } from './ugUrl';

const ug = (p: string) => `https://tabs.ultimate-guitar.com/tab/${p}`;

describe('what a link says before its page is there', () => {
  it('the song and who plays it', () => {
    expect(nameInUrl(ug('oasis/wonderwall-chords-39144'))).toEqual({ artist: 'Oasis', title: 'Wonderwall' });
    expect(nameInUrl(ug('some-band/all-about-the-bass-tabs-2?x=1'))).toEqual({ artist: 'Some Band', title: 'All About The Bass' });
    expect(nameInUrl(ug('some-band/a-song-guitar-pro-3'))).toEqual({ artist: 'Some Band', title: 'A Song' });
    expect(nameInUrl(ug('123'))).toBeNull();
  });
  it('and which kind of page it is', () => {
    expect(['a/b-chords-1', 'a/b-tabs-1', 'a/b-bass-1', 'a/b-ukulele-1', '9'].map((p) => kindInUrl(ug(p)))).toEqual(['chords', 'tabs', 'bass', 'ukulele', 'tabs']);
  });
});
