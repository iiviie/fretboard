import { describe, expect, it } from 'vitest';
import { guessesFrom, plainQuery, readGuesses, splits, tidyNames } from './guess';

const row = (artistName: string, trackName: string, duration = 259, syncedLyrics: string | null = '[00:01.00] …') => ({ artistName, trackName, duration, syncedLyrics });

describe('a song’s names', () => {
  it('lose what uploads and releases add, and keep what makes it another recording', () => {
    const t = (artist: string, title: string) => Object.values(tidyNames({ artist, title })).join(' | ');
    expect(t('Oasis - Topic', 'Oasis - Wonderwall (Official Video)')).toBe('Oasis | Wonderwall');
    expect(t('Oasis', 'Oasis-Wonderwall')).toBe('Oasis | Wonderwall');
    expect(t('Oasis', 'Oasis')).toBe('Oasis | Oasis');
    expect(t('Oasis (CD Single)', 'Wonderwall - Remastered 2014')).toBe('Oasis | Wonderwall');
    expect(t('Arijit Singh', 'Tum Hi Ho (From "Aashiqui 2")')).toBe('Arijit Singh | Tum Hi Ho');
    expect(t('Shashwat Singh feat. A & B', 'Tum hi ho (feat. Rahul Shah)')).toBe('Shashwat Singh | Tum hi ho');
    expect(t('Nirvana', 'The Man Who Sold The World - Live')).toBe('Nirvana | The Man Who Sold The World - Live');
    expect(t('Nirvana', 'Lithium (Live Video)')).toBe('Nirvana | Lithium (Live Video)');
    // A name that is such a word is a name.
    expect(t('Lyrics', '(Official Video)')).toBe('Lyrics | (Official Video)');
    expect(t('Bad Company', 'Bad Company')).toBe('Bad Company | Bad Company');
    expect(t('  Chaar   Diwaari ', ' इस  तरह ')).toBe('Chaar Diwaari | इस तरह');
    expect(t('Ray Charles', 'Georgia on My Mind')).toBe('Ray Charles | Georgia on My Mind');
    expect(t('The Buggles', 'Video Killed the Radio Star')).toBe('The Buggles | Video Killed the Radio Star');
  });
  it('are not taken for noise because of one such word in them', () => {
    const t = (artist: string, title: string) => Object.values(tidyNames({ artist, title })).join(' | ');
    expect(t('The Buggles', 'Buggles - Video Killed the Radio Star')).toBe('The Buggles | Video Killed the Radio Star');
    expect(t('Lana', 'Lana Del Rey - Video Games')).toBe('Lana | Lana Del Rey - Video Games');
    expect(t('10 Ft. Ganja Plant', 'Rhythm')).toBe('10 Ft. Ganja Plant | Rhythm');
    expect(t('Oasis', 'Oasis - Wonderwall - 2014 Remaster - Official HD Video')).toBe('Oasis | Wonderwall');
  });
  it('are read at once, however many spaces somebody wrote', () => {
    const wide = ' '.repeat(50_000);
    const began = performance.now();
    expect(tidyNames({ artist: `a${wide}b`, title: `c${wide}` })).toEqual({ artist: 'a b', title: 'c' });
    guessesFrom([row(`a${wide}b`, `c${wide}`), row('('.repeat(50_000), 'c')], 'c');
    expect(performance.now() - began).toBeLessThan(1000);
  });
});

describe('what was typed', () => {
  it('is the song most answers are versions of, its names told apart', () => {
    const rows = [row('Sponsors', 'Wonderwall (OASIS)'), row('Oasis', 'Oasis-Wonderwall'), row('Oasis', 'Wonderwall', 258), row('Oasis', 'Wonderwall - Remastered', 259), row('oasis', 'Wonderwall', 392), row('Oasis', 'Oasis - Wonderwall (Official Video)', 280)];
    const [first, ...others] = guessesFrom(rows, 'oasis wonderwall');
    expect(first).toEqual({ artist: 'Oasis', title: 'Wonderwall', seconds: 259, words: true });
    expect(others).toEqual([]);
    expect(guessesFrom(rows, 'Wonderwall by Oasis chords')[0]).toEqual(first);
  });
  it('is never a name with a broken letter, nor "Artist Song" by "Artist Song"; a name one letter off stands beside the other spelling', () => {
    expect(guessesFrom([row('Oasis', 'Wonderwal\ufffd'), row('Oasis', 'Wonderwal')], 'wonderwal oasis').map((g) => g.title)).toEqual(['Wonderwal']);
    expect(guessesFrom([row('radiohead  creep', 'radiohead  creep'), row('radiohead creep', 'radiohead creep'), row('Radiohead', 'Creep')], 'creep').map((g) => `${g.title} by ${g.artist}`)).toEqual(['Creep by Radiohead']);
    expect(guessesFrom([row('Bad Company', 'Bad Company')], 'bad company')).toHaveLength(1);
    expect(guessesFrom([row('The Buggles', 'Radio Star'), row('The Buggles', 'Radio Star'), row('Buggles', 'Radio Star')], 'buggles radio star').map((g) => g.artist)).toEqual(['The Buggles']);
    const many = Array.from({ length: 10 }, () => row('Queen', 'Bohemian Rapsody'));
    expect(guessesFrom([...many, row('Queen', 'Bohemian Rhapsody'), row('Queen', 'Killer Queen')], 'bohemian rapsody').map((g) => g.title)).toEqual(['Bohemian Rapsody', 'Bohemian Rhapsody']);
  });
  it('says when its words aren’t known, and never offers a song without the words typed', () => {
    expect(guessesFrom([row('A', 'Song', 100, null)], 'song')).toEqual([{ artist: 'A', title: 'Song', seconds: 100, words: false }]);
    expect(guessesFrom([row('A', 'Song')], 'song other')).toEqual([]);
    for (const bad of [null, {}, [null, 3, { artistName: 'A' }, row('', 'x'), row('A', '…')]]) expect(guessesFrom(bad, 'a')).toEqual([]);
  });
  it('knows a name in another script, and one with accents or an apostrophe left out', () => {
    expect(guessesFrom([row('अरिजीत सिंह', 'तुम ही हो')], 'तुम ही हो')).toHaveLength(1);
    expect(guessesFrom([row('अरिजीत सिंह', 'तुम ही हो')], 'तम हा')).toEqual([]);
    expect(guessesFrom([row('Sigur Rós', 'Don’t Stop')], 'sigur ros dont stop')).toHaveLength(1);
  });
  it('is asked for again without the words that name no song', () => {
    expect(plainQuery('Wonderwall by Oasis chords')).toBe('wonderwall oasis');
  });
  it('is split as it is written when nobody knows it', () => {
    expect(splits('oasis wonderwall')).toEqual([{ artist: 'oasis', title: 'wonderwall' }, { artist: 'wonderwall', title: 'oasis' }]);
    expect(splits('Some Band – A Song')[0]).toEqual({ artist: 'Some Band', title: 'A Song' });
    expect(splits('a song by some band')).toEqual([{ artist: 'some band', title: 'a song' }]);
    expect(splits('three bare words')).toEqual([]);
    expect(splits('')).toEqual([]);
  });
  it('comes to the page as names and numbers, whatever was sent', () => {
    expect(readGuesses({ songs: [{ artist: 'A', title: 'B', words: 1, extra: 'x' }, { artist: 'A' }, null] })).toEqual([{ artist: 'A', title: 'B', seconds: null, words: false }]);
    expect(readGuesses(null)).toEqual([]);
  });
});
