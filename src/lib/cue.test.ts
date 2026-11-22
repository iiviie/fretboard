import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { chordPlayFrom, cueChord, cueTime, lyricTime, pausedTabCue, recPlayStart, Scrub } from './cue';

describe('chords page cue', () => {
  it('a chord jump clears a time cue; a time seek keeps the moment', () => {
    const c = cueTime(cueChord(4), 12.3, 6);
    expect(c).toEqual({ idx: 6, time: 12.3 });
    expect(cueChord(2)).toEqual({ idx: 2, time: null });
  });

  it('a seek into the intro (no chord there) keeps the moment, and Play starts from it', () => {
    const before = cueChord(5);
    const c = cueTime(before, 3.2, -1);
    expect(c.time).toBe(3.2);
    // Not back to the chord cued before (the bug: play jumped to chord 5's time).
    expect(chordPlayFrom(c, 40, 3.2, -1, 0.5)).toBe(3.2);
  });

  it('a chordless lyric placed between chords plays from its own moment', () => {
    const c = cueTime(cueChord(0), 61.5, 9);
    expect(chordPlayFrom(c, 58, 61.5, 9, 0.5)).toBe(61.5);
  });

  it('a cued chord plays from a beat before it, unless the audio already sits on it', () => {
    expect(chordPlayFrom(cueChord(3), 20, 0, -1, 0.5)).toBe(19.5);
    expect(chordPlayFrom(cueChord(3), 20, 20.005, 3, 0.5)).toBeNull();
    // Shown chord differs from the cued one: go to the cued one.
    expect(chordPlayFrom(cueChord(3), 20, 20.005, 2, 0.5)).toBe(19.5);
    // Never before 0:00, and a chord the recording skips leaves the audio where it is.
    expect(chordPlayFrom(cueChord(0), 0.2, 9, -1, 0.5)).toBe(0);
    expect(chordPlayFrom(cueChord(7), null, 9, -1, 0.5)).toBeNull();
  });
});

describe('tab page cue', () => {
  it('quick Space taps never walk the cue back (pause in the lead-in keeps it)', () => {
    let cue = 16; // bar 5 starts at beat 16, cue mid-bar at 17.5 in the second case
    for (let i = 0; i < 5; i++) {
      // Play starts a second (about 1.5 beats) before the cue; pause after half a second.
      const pos = cue - 0.8;
      cue = pausedTabCue({ cue, from: cue, pos, barStart: 12 });
    }
    expect(cue).toBe(16);
    const mid = pausedTabCue({ cue: 17.5, from: 17.5, pos: 17.0, barStart: 16 });
    expect(mid).toBe(17.5);
  });

  it('past the cue, pausing snaps to the start of the bar being played', () => {
    expect(pausedTabCue({ cue: 17.5, from: 17.5, pos: 21.2, barStart: 20 })).toBe(20);
    expect(pausedTabCue({ cue: 17.5, from: 17.5, pos: 17.6, barStart: 16 })).toBe(16);
  });

  it('outside the tab (or during a count-in) the cue stays', () => {
    expect(pausedTabCue({ cue: 8, from: 8, pos: null, barStart: null })).toBe(8);
  });

  it('Play starts a second before where it is; at the end, a second before the cue', () => {
    expect(recPlayStart(49.1, 49.1, 280)).toBeCloseTo(48.1);
    // A moment chosen outside the tab: from there, not from the cue.
    expect(recPlayStart(49.1, 20, 280)).toBe(19);
    // The recording ended (or is within 0.1 s of it): from the cue, not the last second.
    expect(recPlayStart(49.1, 280, 280)).toBeCloseTo(48.1);
    expect(recPlayStart(49.1, 279.95, 280)).toBeCloseTo(48.1);
    expect(recPlayStart(0.4, 0.4, 280)).toBe(0);
    // Duration still unknown: never "at the end".
    expect(recPlayStart(10, 0, 0)).toBe(0);
  });

  it('during the lead-in the words hold the cued moment', () => {
    expect(lyricTime(48.3, 49.1)).toBe(49.1);
    expect(lyricTime(49.2, 49.1)).toBe(49.2);
    expect(lyricTime(30, null)).toBe(30);
  });
});

describe('scrubbing a playing synth', () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  it('a 2 s drag restarts once, on release, from where it ended', () => {
    const starts: number[] = [];
    const s = new Scrub<number>((b) => starts.push(b));
    for (let i = 0; i < 120; i++) {
      s.move(i, false);
      vi.advanceTimersByTime(16);
    }
    expect(starts).toEqual([]);
    expect(s.active).toBe(true);
    s.settle();
    expect(starts).toEqual([119]);
    s.settle();
    expect(starts).toEqual([119]);
  });

  it('a swipe settles by itself 150 ms after its last step', () => {
    const starts: number[] = [];
    const s = new Scrub<number>((b) => starts.push(b));
    s.move(1, true);
    vi.advanceTimersByTime(100);
    s.move(2, true);
    vi.advanceTimersByTime(100);
    expect(starts).toEqual([]);
    vi.advanceTimersByTime(60);
    expect(starts).toEqual([2]);
  });

  it('stopping cancels a pending restart (no invisible synth later)', () => {
    const starts: number[] = [];
    const s = new Scrub<number>((b) => starts.push(b));
    s.move(5, true);
    s.cancel();
    vi.advanceTimersByTime(1000);
    expect(starts).toEqual([]);
    expect(s.active).toBe(false);
  });
});
