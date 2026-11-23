import { describe, expect, it } from 'vitest';
import { parseRoute, destinationFor, hrefFor } from './routes';
import { barAt, barName, barTimes, barTotal } from './scoreLayout';
import { closedNames, endCut, faceNames, partName, partNames, scoreFromSongsterr } from './songsterr';
import { beatClock, downbeatPhase, indexAt, pulseAt, strumSlot } from './track';

describe('songsterr parts', () => {
  // A made-up two-bar part with a pickup, in Songsterr's shape.
  const meta = { songId: 1, title: 'Tune', artist: 'Band', tracks: [{ name: 'A | Lead Guitar', instrument: 'Electric Guitar' }, { name: 'B | Vocals', isVocalTrack: true }] };
  const part = {
    tuning: [64, 59, 55, 50, 45, 40],
    anacrusis: true,
    automations: { tempo: [{ bpm: 112 }] },
    measures: [
      { signature: [4, 4], voices: [{ beats: [{ type: 2, duration: [1, 2], notes: [{ fret: 7, string: 1 }] }] }] },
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

  it('plays a tie with nothing to hold (after a rest, or another fret) instead of showing an empty held note', () => {
    const odd = {
      ...part,
      anacrusis: false,
      measures: [
        {
          signature: [4, 4],
          voices: [
            {
              beats: [
                { type: 4, duration: [1, 4], notes: [{ fret: 3, string: 2 }] },
                { type: 4, duration: [1, 4], notes: [{ fret: 3, string: 2, tie: true }] }, // holds the 3: a real tie
                { type: 4, duration: [1, 4], notes: [{ rest: true }] },
                { type: 4, duration: [1, 4], notes: [{ fret: 3, string: 2, tie: true }] }, // after a rest: nothing to hold
              ],
            },
          ],
        },
        { voices: [{ beats: [{ type: 1, duration: [1, 1], notes: [{ fret: 5, string: 2, tie: true }] }] }] }, // a different fret
      ],
    };
    const o = scoreFromSongsterr(meta, odd, 0);
    const ties = o.measures.flatMap((m) => m.events.filter((e) => !e.rest).map((e) => e.notes[0].tied));
    expect(ties).toEqual([false, true, false, false]);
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

import { lyricAt, lyricTimeline } from './lyrics';
import { parseSheet } from './sheet';

describe('timed words', () => {
  // Chords over words: "[C]row row [G]row your boat"
  const sections = parseSheet('[Verse]\nC       G\nrow row row your boat\nAm      F\ngently down the stream\njust a plain line');
  const ids = sections.flatMap((s) => s.lines.flatMap((l) => (l.kind === 'pair' ? l.chords.map((c) => c.id) : [])));
  const times = new Map(ids.map((id, i) => [id, 10 + i * 2]));
  const lines = lyricTimeline(sections, (id) => times.get(id) ?? null);

  it('times every word from the chords around it', () => {
    expect(lines.map((l) => l.words.map((w) => w.text).join(' '))).toEqual(['row row row your boat', 'gently down the stream', 'just a plain line']);
    expect(lines[0].start).toBe(10);
    expect(lines[0].words[2].t).toBeCloseTo(12); // "row" under G
    expect(lines[1].start).toBe(14);
    // A line with no chords sits after the one before it.
    expect(lines[2].start).toBeGreaterThan(lines[1].start);
    for (const l of lines) for (let i = 1; i < l.words.length; i++) expect(l.words[i].t).toBeGreaterThan(l.words[i - 1].t);
  });

  it('finds the line and word being sung', () => {
    expect(lyricAt(lines, 12.1)).toEqual({ line: 0, word: 2 });
    expect(lyricAt(lines, 5).line).toBe(-1);
  });
});

describe('part names', () => {
  it('keep the last part of a Songsterr name, lowercased', () => {
    expect(partName('Singer | Some Mic | Lead Vocals')).toBe('lead vocals');
    expect(partName('Drums')).toBe('drums');
  });
  it('never repeat: a second part with the same name gets its number', () => {
    expect(partNames(['A | Guitar', 'B | Guitar', 'C | Bass', 'D | Guitar'])).toEqual(['guitar', 'guitar 2', 'bass', 'guitar 3']);
  });
  // Wicked Game's parts on Songsterr, as partNames gives them.
  const wicked = ['lead vocals', 'backing vocals', 'acoustic guitar (left)', 'acoustic guitar (right)', 'lead guitar 1', 'lead guitar 2', 'fender precision bass', 'synth pad', 'drums'];
  it('show whole when they fit, cut at the end otherwise (between words when that keeps half the room)', () => {
    expect(endCut('lead guitar 1', 20)).toBe('lead guitar 1');
    expect(endCut('fender precision bass', 16)).toBe('fender precisio…');
    expect(closedNames(wicked, 30)).toEqual(wicked);
    // 20 characters: cut between words both would read "acoustic guitar…", so their shared words are shortened.
    expect(closedNames(wicked, 20).slice(2, 4)).toEqual(['ac. gtr (left)', 'ac. gtr (right)']);
    expect(endCut('acoustic guitar (left)', 20)).toBe('acoustic guitar…');
  });
  it('shorten the words two parts share when the end cut would make them alike', () => {
    const out = closedNames(wicked, 16);
    expect(out.slice(2, 4)).toEqual(['ac. gtr (left)', 'ac. gtr (right)']);
    expect(out.filter((_, i) => i !== 2 && i !== 3)).toEqual(wicked.filter((_, i) => i !== 2 && i !== 3));
    expect(closedNames(wicked, 8).slice(2, 6)).toEqual(['…(left)', '…(right)', '…1', '…2']);
  });
  // Hotel California's parts on Songsterr (447), as partNames gives them.
  const hotel = partNames([
    'Don Henley | Lead Vocals', 'Glenn Frey, Don Felder, Joe Walsh & Randy Meisner | Backing Vocals', 'Joe Walsh | Takamine TC132SC | Lead Acoustic Guitar',
    'Don Felder | Takamine F385 | 12-String Acoustic Rhythm Guitar', 'Glenn Frey | Takamine F385 | 12-String Acoustic Rhythm Guitar',
    'Don Felder | Gibson Les Paul Standard | Extra Lead Guitar', 'Don Felder | Gibson Les Paul Standard | Lead Guitar', 'Joe Walsh | Fender Telecaster Custom | Extra Lead Guitar',
    'Joe Walsh | Fender Telecaster Custom | Lead Guitar', 'Joe Walsh | Fender Telecaster Custom | Rhythm Guitar', 'Joe Walsh | Fender Telecaster Custom | Rhythm Guitar Overdub',
    'Randy Meisner | Rickenbacker 4001s Bass', 'Don Henley | Slingerland Radio King | Drums',
  ]);
  it('say a part shorter when it doesn’t fit, never cut, never alike', () => {
    expect(faceNames(hotel, 40)).toEqual(hotel);
    expect(faceNames(hotel, 25)[3]).toBe('12-string acoustic rhythm');
    expect(faceNames(hotel, 15)[3]).toBe('acoustic rhythm');
    expect(faceNames(hotel, 15)[4]).toBe('ac. rhy. 2');
    for (const names of [hotel, wicked])
      for (let fit = 12; fit <= 40; fit++) {
        const out = faceNames(names, fit);
        expect(out.some((n) => n.includes('…')), `fit ${fit}: ${out.join(' | ')}`).toBe(false);
        expect(new Set(out).size, `fit ${fit}: ${out.join(' | ')}`).toBe(names.length);
      }
    // From 17 characters (the rail at 1000 px wide has about 15), every Hotel California part fits whole.
    expect(faceNames(hotel, 17).filter((n) => n.length > 17)).toEqual([]);
  });
  it('never read the same when closed, however short the room', () => {
    const names = [...wicked, 'rhythm one guitar', 'rhythm two guitar', 'guitar', 'guitar 2'];
    for (let fit = 4; fit <= 40; fit++) {
      const seen = closedNames(names, fit).map((n) => endCut(n, fit));
      expect(new Set(seen).size, `fit ${fit}: ${seen.join(' | ')}`).toBe(names.length);
    }
  });
});

describe('bar numbers', () => {
  const meta = { songId: 1, tracks: [{ name: 'Guitar' }] };
  const bar = (n: number) => ({ voices: [{ beats: [{ type: 4, duration: [n, 4], notes: [{ fret: 0, string: 0 }] }] }] });
  it('count a pickup as bar 0, so the tab and the player name the same bar', () => {
    const s = scoreFromSongsterr(meta, { anacrusis: true, measures: [bar(1), bar(4), bar(4)] }, 0);
    expect(s.measures.map((_, i) => barName(s, i))).toEqual(['0', '1', '2']);
    expect(barTotal(s)).toBe(2);
    const t = scoreFromSongsterr(meta, { measures: [bar(4), bar(4)] }, 0);
    expect([barName(t, 0), barName(t, 1), barTotal(t)]).toEqual(['1', '2', 2]);
  });
  it('find the bar a beat is in, holding the first and last bars past either end', () => {
    const s = scoreFromSongsterr(meta, { anacrusis: true, measures: [bar(1), bar(4), bar(4)] }, 0);
    expect([-2, 0, 0.99, 1, 4.5, 5, 8.99, 9, 40].map((b) => barAt(s, b))).toEqual([0, 0, 0, 1, 1, 2, 2, 2, 2]);
  });
  it('put bar lines where the playhead map puts each bar’s first beat', () => {
    const s = scoreFromSongsterr(meta, { anacrusis: true, measures: [bar(1), bar(4), bar(4)] }, 0);
    // A note point and a bar point on the same beat disagree: the clock keeps the first, so must the tape.
    const clock = beatClock([
      { beat: 0, time: 10 },
      { beat: 1, time: 10.9 },
      { beat: 1, time: 11 },
      { beat: 9, time: 19 },
    ]);
    expect(barTimes(s, clock.toTime)).toEqual([10, 10.9, clock.toTime(5)]);
  });
});
