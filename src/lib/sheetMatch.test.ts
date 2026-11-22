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
  it('nothing matching (or nothing to match) is null', () => {
    expect(matchSong(groups, 'Someone Else', 'Low Tide')).toBeNull();
    expect(matchSong([], 'Moss & Stone', 'Low Tide')).toBeNull();
    expect(matchSong(groups, '', '')).toBeNull();
    expect(normSong('Song - Live at the Hall')).toBe('song');
  });
});
