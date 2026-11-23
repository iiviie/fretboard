import { describe, expect, it } from 'vitest';
import { prevailingSignature } from './flat';
import { scoreFromSongsterr } from './songsterr';

// Made-up bars (one quarter note each), in the shape Songsterr serves its parts.
const bar = (signature?: [number, number]) => ({ ...(signature ? { signature } : {}), voices: [{ beats: [{ duration: [1, 4], type: 4, notes: [{ fret: 0, string: 5 }] }] }] });

describe('a score’s time signature', () => {
  it('is the one most bars are in, not a short last bar', () => {
    // Hotel California on Songsterr (447): 4/4 from bar 1, a last bar of 1/4.
    const part = { measures: [bar([4, 4]), ...Array.from({ length: 118 }, () => bar()), bar([1, 4])], automations: { tempo: [{ measure: 0, bpm: 73 }] } };
    const s = scoreFromSongsterr({ songId: 447, title: 'x', artist: 'y', tracks: [] }, part, 0);
    expect([s.beatsPerBar, s.beatType]).toEqual([4, 4]);
  });
  it('carries each signature forward, and a tie goes to the first heard', () => {
    expect(prevailingSignature([[6, 8], [6, 8], [6, 8], [4, 4]])).toEqual([6, 8]);
    expect(prevailingSignature([[3, 4], [4, 4]])).toEqual([3, 4]);
    expect(prevailingSignature([])).toEqual([4, 4]);
  });
});
