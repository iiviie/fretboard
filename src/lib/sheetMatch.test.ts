import { describe, expect, it } from 'vitest';
import { matchSong, normSong } from './sheetMatch';

const groups = [
  { artist: 'The Paper Lanterns', song: 'Lonely Morning', url: 'a' },
  { artist: 'The Paper Lanterns', song: 'Glass Harbour (Live at the Hall)', url: 'b' },
  { artist: 'Paper Lanterns', song: "Don't Wait, Marigold!", url: 'c' },
  { artist: 'Moss & Stone', song: 'Low Tide', url: 'd' },
];

describe('which chord sheet is the tab\'s song', () => {
  it('another song by the same artist never counts', () => {
    expect(matchSong(groups, 'The Paper Lanterns', 'Night Bus')).toBeNull();
  });
  it('a parenthetical or a trailing kind on either side is forgiven', () => {
    expect(matchSong(groups, 'The Paper Lanterns', 'Glass Harbour')?.url).toBe('b');
    expect(matchSong(groups, 'The Paper Lanterns', 'Lonely Morning (MTV Unplugged) tab')?.url).toBe('a');
    expect(matchSong(groups, 'The Paper Lanterns', 'Lonely Morning Tabs')?.url).toBe('a');
  });
  it('punctuation, case, "the" and "&" don\'t matter', () => {
    expect(matchSong(groups, 'paper lanterns', 'dont wait marigold')?.url).toBe('c');
    expect(matchSong(groups, 'Moss and Stone', 'LOW TIDE')?.url).toBe('d');
  });
  it('a catch-all "Misc …" sheet counts when a dash-separated part of its title is this song', () => {
    const film = [
      { artist: 'Misc Soundtrack', song: 'Silver Monsoon - Rooftop Lights', url: 'm' },
      { artist: 'Misc Television', song: 'Harbor Days – Theme', url: 't' },
    ];
    expect(matchSong(film, 'Any Singer', 'Rooftop Lights')?.url).toBe('m');
    expect(matchSong(film, 'Any Singer', 'Theme')?.url).toBe('t');
    // The work's name alone, another song from it, or a part of a title is not this song.
    expect(matchSong(film, 'Any Singer', 'Silver Monsoon Rooftop')).toBeNull();
    expect(matchSong(film, 'Any Singer', 'Rooftop')).toBeNull();
    expect(matchSong(film, 'Any Singer', 'Evening Rain')).toBeNull();
    // A named artist's own sheet of the song comes first.
    expect(matchSong([...film, { artist: 'Any Singer', song: 'Rooftop Lights', url: 'own' }], 'Any Singer', 'Rooftop Lights')?.url).toBe('own');
    // A named artist (not a catch-all) with the work in the title is still another artist.
    expect(matchSong([{ artist: 'Miscellany Band', song: 'Silver Monsoon - Rooftop Lights', url: 'x' }], 'Any Singer', 'Rooftop Lights')).toBeNull();
  });
  it('nothing matching (or nothing to match) is null', () => {
    expect(matchSong(groups, 'Someone Else', 'Low Tide')).toBeNull();
    expect(matchSong([], 'Moss & Stone', 'Low Tide')).toBeNull();
    expect(matchSong(groups, '', '')).toBeNull();
    expect(normSong('Song - Live at the Hall')).toBe('song');
  });
});
