import { describe, expect, it } from 'vitest';
import { scoreFromSongsterr, songsterrTracks } from './songsterr';

// One bar, one note on Songsterr's string 0, in the shape Songsterr serves its parts.
const part = (tuning: number[]) => ({ tuning, measures: [{ signature: [4, 4], voices: [{ beats: [{ duration: [1, 4], type: 4, notes: [{ fret: 3, string: 0 }] }] }] }] });
const meta = { songId: 447, title: 'x', artist: 'y', tracks: [] };
const pitch = (s: any) => s.tuning[s.measures[0].events[0].notes[0].string] + s.measures[0].events[0].notes[0].fret;

describe('a Songsterr part’s string order', () => {
  it('reads the usual high-to-low tuning with string 0 as the top string', () => {
    const s: any = scoreFromSongsterr(meta, part([64, 59, 55, 50, 45, 40]), 0);
    expect(s.tuning).toEqual([40, 45, 50, 55, 59, 64]);
    expect(pitch(s)).toBe(67);
  });
  it('reads a low-to-high tuning (Hotel California part 10) without flipping the strings', () => {
    const s: any = scoreFromSongsterr(meta, part([40, 45, 50, 55, 59, 64]), 0);
    expect(s.tuning).toEqual([40, 45, 50, 55, 59, 64]);
    expect(pitch(s)).toBe(43);
  });
  it('falls back to instrument name when Songsterr track name is an empty string', () => {
    const tracks = songsterrTracks({
      tracks: [
        { name: 'Mitski - Vocals', instrument: 'Acoustic Grand Piano', isVocalTrack: true },
        { name: '', instrument: 'Drums' },
        { name: '   ', instrument: 'Distortion Guitar' },
      ],
    });
    expect(tracks.map((t) => t.name)).toEqual(['Mitski - Vocals', 'Drums', 'Distortion Guitar']);
  });
});
