import { describe, expect, it } from 'vitest';
import { scoreFromSongsterr } from './songsterr';
import { mainBpm, notesSyncRequest } from './track';

// A made-up four-bar part: one quarter note per beat, a tempo change at bar 3.
const part = (tempo: any[]) => ({
  measures: Array.from({ length: 4 }, () => ({ signature: [4, 4], voices: [{ beats: Array.from({ length: 4 }, () => ({ duration: [1, 4], type: 4, notes: [{ fret: 3, string: 0 }] })) }] })),
  automations: { tempo },
  tuning: [64, 59, 55, 50, 45, 40],
});
const meta = { songId: 1, title: 'Made Up', artist: 'Nobody', tracks: [{ name: 'Guitar', instrument: 'Distortion Guitar' }] };

describe('tempo maps', () => {
  it('reads every tempo change, in quarter-note bpm, at its bar', () => {
    const s = scoreFromSongsterr(meta, part([{ measure: 0, bpm: 120, type: 4 }, { measure: 2, bpm: 180, type: 8 }]), 0);
    expect(s.tempoMap).toEqual([{ beat: 0, bpm: 120 }, { beat: 8, bpm: 90 }]);
    expect(s.instrument).toBe('Distortion Guitar');
  });
  it('takes the tempo the song spends the most time at, close tempos counted together', () => {
    // 16 beats at 74, then 600 beats around 160.
    const map = [{ beat: 0, bpm: 74 }, { beat: 16, bpm: 162 }, { beat: 80, bpm: 159 }, { beat: 300, bpm: 160 }];
    expect(mainBpm(map, 616)).toBeGreaterThan(159);
    expect(mainBpm(map, 616)).toBeLessThan(161);
    expect(mainBpm([{ beat: 0, bpm: 100 }], 40)).toBe(100);
  });
  it('sends the main tempo and the changes, both scaled', () => {
    const s = scoreFromSongsterr(meta, part([{ measure: 0, bpm: 60, type: 4 }, { measure: 1, bpm: 120, type: 4 }]), 0);
    const r = notesSyncRequest(s);
    expect(r.bpm).toBe(120);
    expect(r.tempoMap).toEqual([{ beat: 0, bpm: 60 }, { beat: 4, bpm: 120 }]);
    const half = notesSyncRequest(s, 0.5);
    expect(half.bpm).toBe(60);
    expect(half.tempoMap?.[1].bpm).toBe(60);
    // One tempo: no map, the marker itself.
    expect(notesSyncRequest(scoreFromSongsterr(meta, part([{ measure: 0, bpm: 96, type: 4 }]), 0))).toMatchObject({ bpm: 96 });
    expect('tempoMap' in notesSyncRequest(scoreFromSongsterr(meta, part([{ measure: 0, bpm: 96, type: 4 }]), 0))).toBe(false);
  });
});
