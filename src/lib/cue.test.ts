import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { chordPlayFrom, cueAgain, cueChord, cueTime, inLoopTurn, LOOP_LEAD, loopWraps, lyricTime, pausedTabCue, recPlayStart, Scrub, handChords } from './cue';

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

describe('the same song written down otherwise while it is open', () => {
  // In bars: each bar says its chord, held or not. Over words: only the changes, and one is skipped.
  const [bars, words] = [[1, 3, 5, 7, 9, 11], [1, null, 5, 9]];
  it('the chord cued is the same one, or the moment inside the one that is held', () => {
    expect(cueAgain(cueChord(2), bars, words)).toEqual({ idx: 2, time: null });
    expect(cueAgain(cueChord(3), bars, words)).toEqual({ idx: 2, time: 7 });
    expect(cueAgain(cueChord(5), bars, words)).toEqual({ idx: 3, time: 11 });
    expect(cueAgain(cueChord(3), words, bars)).toEqual({ idx: 4, time: null });
  });
  it('a moment stays that moment, before the first chord too', () => {
    expect(cueAgain({ idx: 3, time: 8.2 }, bars, words)).toEqual({ idx: 2, time: 8.2 });
    expect(cueAgain({ idx: 0, time: 0 }, bars, words)).toEqual({ idx: 0, time: 0 });
  });
  it('one that had no time, or isn’t there, is the beginning', () => {
    expect(cueAgain(cueChord(1), words, bars)).toEqual(cueChord(0));
    expect(cueAgain(cueChord(40), bars, words)).toEqual(cueChord(0));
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

  it('Play starts a second before a chosen note, else where the clock is; at the end, from the cue', () => {
    expect(recPlayStart(49.1, 49.1, 280, 1)).toBeCloseTo(48.1);
    // A moment chosen outside the tab: from there, not from the cue.
    expect(recPlayStart(49.1, 20, 280, 1)).toBe(19);
    // The recording ended (or is within 0.1 s of it): from the cue, not the last second.
    expect(recPlayStart(49.1, 280, 280, 1)).toBeCloseTo(48.1);
    expect(recPlayStart(49.1, 279.95, 280, 1)).toBeCloseTo(48.1);
    expect(recPlayStart(0.4, 0.4, 280, 1)).toBe(0);
    // Nothing chosen (a pause, the timeline, a fresh page): exactly where the clock is.
    expect(recPlayStart(49.1, 20, 280, 0)).toBe(20);
    expect(recPlayStart(49.1, 280, 280, 0)).toBe(49.1);
    // Duration still unknown: never "at the end".
    expect(recPlayStart(10, 0, 0, 1)).toBe(0);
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

describe('loop wrap', () => {
  /** Frames of playback at `rate`, `dt` s of wall time apart, from t0; returns the time it wrapped at (or null). */
  const play = (t0: number, rate: number, dt: number, end: number, frames: number, stallAt?: [number, number]) => {
    let prev: { t: number; seeks: number } | null = null;
    let t = t0;
    for (let i = 0; i < frames; i++) {
      const stalled = stallAt && i >= stallAt[0] && i < stallAt[1];
      if (loopWraps(prev, t, 0, end)) return { wrappedAt: t, prevT: prev!.t };
      prev = { t, seeks: 0 };
      if (!stalled) t += dt * rate;
    }
    return null;
  };

  it('wraps at the loop end at 1x, 0.75x and 0.5x, never early', () => {
    for (const rate of [1, 0.75, 0.5]) {
      const r = play(10, rate, 1 / 60, 12, 2000);
      expect(r).not.toBeNull();
      expect(r!.prevT).toBeLessThan(12);
      expect(r!.wrappedAt).toBeGreaterThanOrEqual(12);
      expect(r!.wrappedAt - 12).toBeLessThan(rate / 60 + 1e-9);
    }
  });

  it('still wraps after a buffering stall, or frames 2 s apart (a background window)', () => {
    const stall = play(11.9, 1, 1 / 60, 12, 2000, [3, 200]);
    expect(stall?.wrappedAt).toBeGreaterThanOrEqual(12);
    const slow = play(10.5, 1, 2, 12, 5);
    expect(slow).toEqual({ wrappedAt: 12.5, prevT: 10.5 });
    const halfSlow = play(10.5, 0.5, 2, 12, 5);
    expect(halfSlow?.wrappedAt).toBe(12.5);
  });

  it('a seek past the end plays on there; a seek inside the loop wraps again at its end', () => {
    // A jump from 11 to 30 with a seek in between: no wrap, then playback from 30 never wraps.
    expect(loopWraps({ t: 11, seeks: 3 }, 30, 4, 12)).toBe(false);
    expect(loopWraps({ t: 30, seeks: 4 }, 30.02, 4, 12)).toBe(false);
    // Back inside, then running over the end: wraps.
    expect(loopWraps({ t: 11.99, seeks: 5 }, 12.01, 5, 12)).toBe(true);
    // Paused and resumed (no seek): the first frame after has no previous one.
    expect(loopWraps(null, 12.2, 5, 12)).toBe(false);
  });
});

describe('a loop turning back', () => {
  it('the hair before its first note is the loop already; a second before it (Play leading in) is not', () => {
    const from = 4.34;
    expect(inLoopTurn(from - LOOP_LEAD, from)).toBe(true);
    expect(inLoopTurn(from - LOOP_LEAD - 0.03, from)).toBe(true);
    expect(inLoopTurn(from, from)).toBe(false);
    expect(inLoopTurn(from - 0.4, from)).toBe(false);
  });
});

describe('handChords: the shape to hold and the one to move to', () => {
  const names = ['C', 'C', 'Em', 'F', 'F'];
  it('passes over a chord struck again', () => {
    expect(handChords(names, 0)).toEqual({ ready: 'C', soon: 'Em' });
    expect(handChords(names, 2)).toEqual({ ready: 'Em', soon: 'F' });
  });
  it('has nothing to move to at the end, and nothing at all when no chord is left', () => {
    expect(handChords(names, 3)).toEqual({ ready: 'F', soon: null });
    expect(handChords(names, -1)).toEqual({ ready: null, soon: null });
  });
  it('where no chord is told, the next one that is', () => {
    const gaps = ['C', null, 'C', 'Em', null];
    expect(handChords(gaps, 1)).toEqual({ ready: 'C', soon: 'Em' });
    expect(handChords(gaps, 0)).toEqual({ ready: 'C', soon: 'Em' });
    expect(handChords(gaps, 4)).toEqual({ ready: null, soon: null });
  });
  it('and nothing for a page without chords', () => {
    expect(handChords([], 0)).toEqual({ ready: null, soon: null });
  });
});
