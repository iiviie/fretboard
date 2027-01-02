/** The tune of a lead sheet, made into a tab. The sheet is made up. */
import { describe, expect, it } from 'vitest';
import { hitEar } from '../../src/lib/oldHits';
import { threes, layoutScore } from '../../src/lib/scoreLayout';
import { lengthOf, tuneScore } from '../../src/lib/tune';
import { readSheet } from './anthology';
import { buildHit } from './build';
import { fingers, octaveFor, OPEN } from './fingers';
import { readTune } from './tune';

const TYPES: Record<string, number> = { half: 24, quarter: 12, eighth: 6 };
/** A note ("G4"), or a rest. `more`: a tie, a bracket of three. */
const n = (p: string, type: string, o: { tie?: string[]; three?: boolean; grace?: boolean } = {}) =>
  `<note>${o.grace ? '<grace/>' : ''}${p === 'r' ? '<rest/>' : `<pitch><step>${p[0]}</step><octave>${p[1]}</octave></pitch>`}${o.grace ? '' : `<duration>${(TYPES[type] * (o.three ? 2 : 3)) / 3}</duration>`}${(o.tie ?? []).map((t) => `<tie type="${t}"/>`).join('')}<type>${type}</type>${o.three ? '<time-modification><actual-notes>3</actual-notes><normal-notes>2</normal-notes></time-modification>' : ''}</note>`;
const C = '<harmony><root><root-step>C</root-step></root><kind>major</kind></harmony>';
const sheet = (bars: string[]) =>
  `<score-partwise><work><work-title>Song</work-title></work><part id="P1">${bars.map((b, i) => `<measure number="${i}">${i ? '' : '<attributes><divisions>12</divisions><key><fifths>0</fifths></key><time><beats>4</beats><beat-type>4</beat-type></time></attributes>'}${b}</measure>`).join('')}</part></score-partwise>`;
const made = (xml: string) => {
  const s = readSheet(xml);
  const { hit } = buildHit(s, { title: 'Song', artist: 'Traditional', year: null, from: 'sheet' });
  const tune = readTune(xml, s)!;
  return { tune, ...tuneScore(tune, hitEar(hit), { id: 'x', title: 'Song', artist: '' }) };
};
const XML = sheet([
  n('G4', 'eighth'),
  `<barline location="left"><repeat direction="forward"/></barline>${C}${n('C5', 'half')}${n('C5', 'eighth', { three: true })}${n('D5', 'eighth', { three: true })}${n('E5', 'eighth', { three: true })}${n('D5', 'quarter', { tie: ['start'] })}`,
  `${n('D5', 'quarter', { tie: ['stop'] })}${n('r', 'quarter')}${n('F5', 'eighth', { grace: true })}${n('E5', 'half')}<barline location="right"><repeat direction="backward"/></barline>`,
  `${n('C5', 'half')}${n('r', 'half')}`,
]);

describe('the tune of a lead sheet', () => {
  const { tune, score, sync } = made(XML);
  const midi = score.measures.map((m) => m.events.map((e) => (e.rest ? null : OPEN[e.notes[0].string] + e.notes[0].fret)));
  it('has every note as it is written, an octave lower, in the order it is played', () => {
    expect(tune.order).toEqual([0, 1, 2, 1, 2, 3]);
    expect(tune.by).toBe(-12);
    expect(midi).toEqual([[null, 55], [60, 60, 62, 64, 62], [62, null, 64], [60, 60, 62, 64, 62], [62, null, 64], [60, null]]);
    expect(score.measures[1].events.map((e) => [e.t, e.dur])).toEqual([[1, 2], [3, expect.closeTo(1 / 3)], [expect.closeTo(10 / 3), expect.closeTo(1 / 3)], [expect.closeTo(11 / 3), expect.closeTo(1 / 3)], [4, 1]]);
  });
  it('has its first notes end where the first bar begins', () => {
    expect(score.measures[0]).toMatchObject({ beats: 1, events: [{ rest: true, dur: 0.5 }, { t: 0.5, dur: 0.5 }] });
    expect(sync.times.slice(0, 2)).toEqual([0.313, 0.625]);
  });
  it('holds a tied note, says what it leaves out, and marks three in the time of two once', () => {
    expect(score.measures[2].events[0].notes[0].tied).toBe(true);
    expect(tune.left).toBe(1);
    expect(layoutScore(score, 2000, 26).flatMap(threes)).toHaveLength(2);
  });
  it('strikes a tied note where another one came before it', () => {
    const again = made(sheet([`<barline location="left"><repeat direction="forward"/></barline>${C}${n('C5', 'half', { tie: ['start'] })}${n('C5', 'half', { tie: ['stop', 'start'] })}`, `${n('C5', 'half', { tie: ['stop'] })}${n('E5', 'half')}<barline location="right"><repeat direction="backward"/></barline>`]));
    expect(again.score.measures.map((m) => m.events.map((e) => e.notes[0].tied))).toEqual([[false, true], [true, false], [false, true], [true, false]]);
  });
  it('is never made of two notes at once', () => {
    expect(() => readTune(sheet([`${n('C5', 'half')}<backup><duration>12</duration></backup>${n('E5', 'half')}`]), { order: [0], unit: 1 })).toThrow('two notes');
  });
});

describe('the places of a tune on the neck', () => {
  it('are in the first four frets where it fits, in the higher octave if two do', () => {
    expect([octaveFor([60, 67]), octaveFor([60, 76]), octaveFor([76, 90])]).toEqual([0, -12, -24]);
    expect(() => octaveFor([40, 90])).toThrow();
  });
  it('sound the notes, and keep the hand where it is', () => {
    const scale = [48, 50, 52, 53, 55, 57, 59, 60].map((midi, t) => ({ midi, t }));
    const at = fingers(scale);
    expect(at.map((p) => OPEN[p.string] + p.fret)).toEqual(scale.map((s) => s.midi));
    expect(Math.max(...at.map((p) => p.fret))).toBeLessThanOrEqual(4);
    // High up it goes once, and stays.
    const high = fingers([69, 71, 72, 74, 76].map((midi, t) => ({ midi, t })));
    expect(Math.max(...high.map((p) => p.fret)) - Math.min(...high.map((p) => p.fret))).toBeLessThanOrEqual(7);
  });
  it('are the same for a note that is held on', () => {
    const [a, b] = fingers([{ midi: 64, t: 0 }, { midi: 64, t: 4, tied: true }]);
    expect(a).toEqual(b);
  });
});

it('a length is read from its letters', () => {
  expect(['w', 'h...', 'q.', 'e3', 't'].map(lengthOf)).toEqual([4, 3.75, 1.5, expect.closeTo(1 / 3), 0.125]);
});
