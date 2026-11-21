import { describe, expect, it } from 'vitest';
import { parseRoute, destinationFor, hrefFor } from './routes';
import { scoreFromSongsterr } from './songsterr';
import { beatClock, downbeatPhase, indexAt, pulseAt, strumSlot } from './track';

describe('songsterr parts', () => {
  // A made-up two-bar part with a pickup, in Songsterr's shape.
  const meta = { songId: 1, title: 'Tune', artist: 'Band', tracks: [{ name: 'A | Lead Guitar', instrument: 'Electric Guitar' }, { name: 'B | Vocals', isVocalTrack: true }] };
  const part = {
    tuning: [64, 59, 55, 50, 45, 40],
    anacrusis: true,
    automations: { tempo: [{ bpm: 112 }] },
    measures: [
      { signature: [4, 4], voices: [{ beats: [{ type: 2, duration: [1, 2], notes: [{ fret: 0, string: 1 }] }] }] },
      {
        marker: { text: 'Intro' },
        voices: [
          {
            beats: [
              { type: 4, duration: [1, 4], notes: [{ fret: 7, string: 1, tie: true }] },
              { type: 16, duration: [1, 16], graceNote: 'beforeBeat', notes: [{ fret: 5, string: 1 }] },
              { type: 8, duration: [1, 8], beamStart: true, notes: [{ fret: 2, string: 3 }] },
              { type: 8, duration: [1, 8], notes: [{ fret: 4, string: 3 }] },
              { type: 8, duration: [1, 8], beamStop: true, notes: [{ fret: 5, string: 3 }] },
              { type: 4, duration: [3, 8], dots: 1, rest: true, notes: [{ rest: true }] },
            ],
          },
        ],
      },
    ],
  };
  const s = scoreFromSongsterr(meta, part, 0);

  it('keeps the pickup short and the real tempo', () => {
    expect(s.measures.map((m) => [m.start, m.beats])).toEqual([
      [0, 2],
      [2, 4],
    ]);
    expect([s.bpm, s.tempoIsReal, s.melody]).toEqual([112, true, 'instrument']);
    expect(s.sections).toEqual([{ measure: 1, label: 'Intro' }]);
  });

  it('turns strings low-first, skips grace notes, reads ties, rests and beams', () => {
    const [tie, a, b, c, rest] = s.measures[1].events;
    expect(tie.notes[0]).toMatchObject({ string: 4, fret: 7, tied: true }); // B string
    expect([a.t, a.dur, a.notes[0].string, a.beam, b.beam, c.beam]).toEqual([3, 0.5, 2, 'begin', 'continue', 'end']);
    expect([rest.rest, rest.dur]).toEqual([true, 1.5]);
    expect(s.tracks?.map((t) => t.vocal)).toEqual([false, true]);
  });

  it('opens Songsterr links and routes', () => {
    expect(destinationFor('https://www.songsterr.com/a/wsa/chris-isaak-wicked-game-tab-s9797t4')).toBe(hrefFor.songsterr(9797, 4));
    expect(parseRoute('#/songsterr/9797?part=4')).toEqual({ name: 'songsterr', id: 9797, part: 4 });
  });
});

describe('following a recording', () => {
  it('maps beats to seconds and back through known points', () => {
    const c = beatClock([
      { beat: 0, time: 10 },
      { beat: 4, time: 12 },
      { beat: 8, time: 15 },
    ]);
    expect(c.toTime(2)).toBeCloseTo(11);
    expect(c.toTime(6)).toBeCloseTo(13.5);
    expect(c.toBeat(13.5)).toBeCloseTo(6);
    expect([c.start, c.end]).toEqual([10, 15]);
  });

  it('finds the chord, the beat in the bar and the strum slot', () => {
    expect(indexAt([1, null, 3, 5], 4)).toBe(2);
    expect(indexAt([1, null, 3, 5], 0.5)).toBe(-1);
    const beats = [0.5, 1, 1.5, 2, 2.5, 3, 3.5, 4];
    // Chords change on beats 1 and 5 (index 1 and 5): bar lines sit at phase 1.
    expect(downbeatPhase(beats, [1, 3], 4)).toBe(1);
    const p = pulseAt(beats, 1, 4, 1.8);
    expect(p.beat).toBe(1);
    expect(p.frac).toBeCloseTo(0.6);
    expect(strumSlot(p, 8, 8)).toBe(3);
  });
});
