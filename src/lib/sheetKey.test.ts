import { describe, expect, it } from 'vitest';
import { detectKey, keyName, sheetKey, transposeKey } from './music';

/**
 * Real UG chord sheets (checked 2026-11): their tonality and capo fields and the chord names they
 * use (names only). `shapes` is the key the chords are written in, `sounds` the key heard.
 */
const CASES: { song: string; tonality: string; capo: number; chords: string[]; shapes: string; sounds: string; fromSource: boolean }[] = [
  // Tonality names the sounding key (most uploaders).
  { song: 'Hotel California 46190', tonality: 'Bm', capo: 2, chords: ['Am', 'E7', 'G', 'D', 'F', 'C', 'Dm', 'E7', 'Am'], shapes: 'Am', sounds: 'Bm', fromSource: true },
  { song: 'Wonderwall 27596', tonality: 'F#m', capo: 2, chords: ['Em', 'G', 'D', 'A7sus4', 'C', 'Em'], shapes: 'Em', sounds: 'F#m', fromSource: true },
  { song: 'Here Comes the Sun 566611', tonality: 'A', capo: 7, chords: ['D', 'G', 'A7', 'Dsus2', 'E7', 'Asus4', 'D'], shapes: 'D', sounds: 'A', fromSource: true },
  { song: 'Fast Car 203157', tonality: 'A', capo: 2, chords: ['Cmaj7', 'G', 'Em7', 'Dadd11', 'Em', 'C', 'D'], shapes: 'G', sounds: 'A', fromSource: true },
  { song: 'Let Her Go 1137467', tonality: 'Em', capo: 7, chords: ['F', 'C', 'G', 'Am', 'F', 'C', 'G', 'Am', 'Em'], shapes: 'Am', sounds: 'Em', fromSource: true },
  { song: 'Perfect 1956589', tonality: 'Ab', capo: 1, chords: ['G', 'Em', 'C', 'D', 'G'], shapes: 'G', sounds: 'Ab', fromSource: true },
  { song: 'Hallelujah 198052', tonality: 'Db', capo: 1, chords: ['C', 'Am', 'F', 'G', 'E7', 'C'], shapes: 'C', sounds: 'Db', fromSource: true },
  { song: 'Riptide 1237247', tonality: 'Bbm', capo: 1, chords: ['Am', 'G', 'C', 'Fmaj7', 'Am'], shapes: 'Am', sounds: 'Bbm', fromSource: true },
  { song: 'Stand By Me 1724608', tonality: 'A', capo: 2, chords: ['G', 'Em', 'C', 'D', 'G'], shapes: 'G', sounds: 'A', fromSource: true },
  // Tonality names the shapes' key (some uploaders).
  { song: 'Yellow 114080', tonality: 'G', capo: 4, chords: ['G', 'D', 'C', 'Cmaj7', 'Gsus4', 'Em7', 'G'], shapes: 'G', sounds: 'B', fromSource: true },
  { song: "Free Fallin' 513018", tonality: 'D', capo: 3, chords: ['D', 'Gsus2', 'Asus4', 'D'], shapes: 'D', sounds: 'F', fromSource: true },
  { song: 'Photograph 1495700', tonality: 'C', capo: 4, chords: ['C', 'Am', 'G', 'F', 'C'], shapes: 'C', sounds: 'E', fromSource: true },
  // Fits neither reading ("A" for Am shapes, capo 2): the chords' own key, marked as a guess.
  { song: 'Hotel California 688698', tonality: 'A', capo: 2, chords: ['Am', 'E7', 'G', 'D', 'F', 'C', 'Dm', 'E', 'Am'], shapes: 'Am', sounds: 'Bm', fromSource: false },
  // No capo: the tonality is trusted, even where the chords alone suggest another key.
  { song: 'Creep 4169', tonality: 'G', capo: 0, chords: ['G', 'B', 'C', 'Cm', 'G'], shapes: 'G', sounds: 'G', fromSource: true },
  { song: 'Wish You Were Here 44555', tonality: 'Em', capo: 0, chords: ['Em7', 'G', 'A7sus4', 'C', 'D/F#', 'Am', 'G'], shapes: 'Em', sounds: 'Em', fromSource: true },
  { song: "Knockin' on Heaven's Door 66559", tonality: 'G', capo: 0, chords: ['G', 'D', 'Am', 'C', 'G'], shapes: 'G', sounds: 'G', fromSource: true },
  { song: 'Zombie 844902', tonality: 'Em', capo: 0, chords: ['Em', 'C', 'G', 'D/F#', 'Em'], shapes: 'Em', sounds: 'Em', fromSource: true },
  // No tonality at all: the chords' key, a guess.
  { song: 'Let Her Go 1196760', tonality: '', capo: 0, chords: ['C', 'D', 'Em', 'G', 'Bm', 'Dsus4', 'Em'], shapes: 'Em', sounds: 'Em', fromSource: false },
];

describe('sheetKey (UG tonality vs capo)', () => {
  for (const c of CASES)
    it(`${c.song}: ${c.tonality || 'no tonality'}, capo ${c.capo} → ${c.shapes} shapes, sounds ${c.sounds}`, () => {
      const { key, fromSource } = sheetKey(c.tonality, c.capo, detectKey(c.chords));
      expect(keyName(key!)).toBe(c.shapes);
      expect(keyName(transposeKey(key!, c.capo))).toBe(c.sounds);
      expect(fromSource).toBe(c.fromSource);
    });

  it('reads the tonality as sounding when the chords give no key', () => {
    expect(keyName(sheetKey('Bm', 2, null).key!)).toBe('Am');
  });
});
