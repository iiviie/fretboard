import { describe, expect, it } from 'vitest';
import { onlySung } from './onlySung';

const of = { title: 'Made Up', artist: 'The Nobodies' };
const song = ['one line of it', 'and two lines of it', 'then three lines of it', 'four lines', 'five lines', 'six lines'];
/** What is left of a line in the middle of a song. */
const mid = (l: string) => onlySung([...song, l, ...song], of)[6];

describe('of words written down, only what is sung', () => {
  it('is shown: no part’s name, no stage direction, no advert', () => {
    for (const l of ['Verse 1:', 'Chorus', '(1st Verse)', 'PRE-CHORUS', '[Bridge]', 'Coda [repeat to fade]:', 'Rap:', '(Lead)', 'Instrumental break.', '*Long instrumental*', '(Sax solo, instrumental)', '(Repeat to fade)', '...& fade', '{ Short pause } { drum cue }', ': Fade in:', '(backing heard a lot throughout song)', 'Lyrics courtesy of somebody', 'www.example.com', '♪', '…', '(x2)'])
      expect(mid(l), l).toBe('');
  });
  it('loses what is written beside it', () => {
    expect(mid('We go on (repeat till fade')).toBe('We go on');
    expect(mid('We go on {x2}')).toBe('We go on');
    expect(mid('We go on [4X]')).toBe('We go on');
    expect(mid('Chorus: We go on')).toBe('We go on');
    expect(mid('He’s a [Spoken] guy')).toBe('He’s a guy');
  });
  it('keeps what may well be sung', () => {
    for (const l of ['Break it down', '(Work, work)', 'Not fade away', '(fade away)', 'I repeat', 'Written by a poet long ago', 'Going solo', 'Under the bridge', 'Across the bridge', '(Hook me up)', 'So I say:', 'بسم', '1999', 'Money', 'The music plays', 'Repeat after me', 'The end'])
      expect(mid(l), l).toBe(l);
  });
  it('has no credits at its ends, and no heading', () => {
    expect(onlySung(['Made Up', 'The Nobodies', 'Written by A. Body', '', ...song, 'From: somebody'], of)).toEqual(['', '', '', '', ...song, '']);
    expect(onlySung(['MADE UP Nobodies', ...song, 'END'], of)).toEqual(['', ...song, '']);
    expect(onlySung(['(Body/Some/Other)', ...song], of)[0]).toBe('');
  });
  it('may begin with its title', () => {
    expect(onlySung(['Made up', '', ...song], of)[0]).toBe('Made up');
    expect(onlySung(['Written by A. Body', 'Made up', 'Made up', ...song], of).slice(0, 3)).toEqual(['', 'Made up', 'Made up']);
  });
});
