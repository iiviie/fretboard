import { describe, expect, it } from 'vitest';
import { groupHits } from '../components/SearchPage';
import { learningFor, LEARNING } from '../data/library';
import { parseFlatUrl, scoreFromFlat } from './flat';
import { destinationFor, hrefFor, parseRoute } from './routes';
import { layoutScore, xOfBeat } from './scoreLayout';

/** A tiny two-bar score in flat.io's JSON shape (made up, not from a real song). */
const note = (fret: number, string: number, duration: number, extra: object = {}) => ({
  duration: String(duration),
  type: duration === 1 ? 'eighth' : duration === 2 ? 'quarter' : 'half',
  notations: { technical: { fret: String(fret), string: String(string) } },
  ...extra,
});
const FLAT = {
  'score-partwise': {
    part: [
      {
        measure: [
          {
            $number: '1',
            attributes: [{ divisions: '2', time: { beats: '4', 'beat-type': '4' } }],
            sound: [{ $tempo: '96' }],
            note: [
              note(3, 6, 2),
              note(0, 5, 2, { chord: {} }),
              note(2, 4, 1, { notations: { technical: { fret: '2', string: '4' }, slide: { $type: 'start' } } }),
              note(4, 4, 1),
              { rest: {}, duration: '4', type: 'half' },
            ],
          },
          {
            $number: '2',
            attributes: [{ divisions: '4' }],
            note: [note(4, 4, 8, { tie: { $type: 'stop' } }), note(1, 2, 8)],
          },
        ],
      },
    ],
  },
};

describe('flat.io scores', () => {
  const s = scoreFromFlat('abc', { title: 'Test tune', composer: 'Nobody', user: { printableName: 'Someone' } }, FLAT);

  it('reads tempo, metre and credits', () => {
    expect([s.title, s.artist, s.arranger, s.bpm, s.beatsPerBar]).toEqual(['Test tune', 'Nobody', 'Someone', 96, 4]);
  });

  it('times notes in beats, groups chords, and keeps measures whole', () => {
    expect(s.measures.map((m) => m.start)).toEqual([0, 4]);
    const [a, b, c, rest] = s.measures[0].events;
    expect(a.t).toBe(0);
    expect(a.notes.map((n) => [n.string, n.fret])).toEqual([
      [0, 3],
      [1, 0],
    ]);
    expect([b.t, b.dur, b.notes[0].slide]).toEqual([1, 0.5, true]);
    expect(c.t).toBe(1.5);
    expect([rest.rest, rest.t, rest.dur]).toEqual([true, 2, 2]);
    // divisions change to 4 in bar 2: a half note is still 2 beats.
    const [tied, next] = s.measures[1].events;
    expect([tied.t, tied.dur, tied.notes[0].tied]).toEqual([4, 2, true]);
    expect(next.t).toBe(6);
    expect(s.totalBeats).toBe(8);
  });

  it('lays out rows that fit and maps beats to x', () => {
    const rows = layoutScore(s, 360, 26);
    expect(rows.length).toBeGreaterThan(0);
    for (const r of rows) {
      const last = r.measures[r.measures.length - 1];
      expect(last.x + last.w).toBeLessThanOrEqual(360);
    }
    const x0 = xOfBeat(rows[0], 0)!;
    const x1 = xOfBeat(rows[0], 1)!;
    expect(x1).toBeGreaterThan(x0);
  });

  it('recognises flat.io links', () => {
    expect(parseFlatUrl('https://flat.io/score/61e75489c065e90013fa1480-some-song?sharingKey=ab12')).toEqual({ id: '61e75489c065e90013fa1480', key: 'ab12' });
    expect(parseFlatUrl('https://example.com/score/61e75489c065e90013fa1480')).toBeNull();
    expect(destinationFor('https://flat.io/score/61e75489c065e90013fa1480-x')).toBe('#/score/61e75489c065e90013fa1480');
    expect(parseRoute('#/score/61e75489c065e90013fa1480')).toEqual({ name: 'flat', id: '61e75489c065e90013fa1480', key: undefined });
  });
});

describe('learning list and search', () => {
  it('has both songs with a chords and a tab view, findable by link', () => {
    expect(LEARNING.map((s) => s.title)).toEqual(['Wicked Game', 'First Love / Late Spring']);
    for (const s of LEARNING) {
      expect(s.views.map((v) => v.label)).toEqual(['chords', 'tab']);
      for (const v of s.views) expect(learningFor(v.href)).toBe(s);
    }
    expect(learningFor(hrefFor.search('x'))).toBeUndefined();
  });

  it('groups search hits into one row per song, best version of each kind', () => {
    const hit = (id: number, type: string, rating: number, votes: number, song = 'Song') => ({ id, song, artist: 'Band', type, rating, votes, version: 1, key: '', url: `u${id}` });
    const g = groupHits([hit(1, 'Chords', 4.9, 3), hit(2, 'Chords', 4.7, 900), hit(3, 'Tabs', 4.5, 40), hit(4, 'Chords', 4.8, 10, 'Other')]);
    expect(g.map((x) => x.song)).toEqual(['Song', 'Other']);
    expect(g[0].views.map((v) => [v.label, v.hit.id, v.count])).toEqual([
      ['chords', 2, 2],
      ['tab', 3, 1],
    ]);
  });
});
