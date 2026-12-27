import { describe, expect, it } from 'vitest';
import { searchHits } from '../../server/sources';
import { decodeEntities } from './entities';

describe('names from a page', () => {
  it('reads accented letters, capital and small apart', () => {
    expect(decodeEntities('Beyonc&eacute;')).toBe('Beyoncé');
    expect(decodeEntities('&Eacute;tienne &amp; Mot&ouml;rhead')).toBe('Étienne & Motörhead');
    expect(decodeEntities('Sigur R&oacute;s &#8211; &yuml;')).toBe('Sigur Rós – ÿ');
  });

  it('keeps what it doesn’t know, and text that only looks like a name', () => {
    expect(decodeEntities('AT&T; R&B &nosuch; Simon & Garfunkel')).toBe('AT&T; R&B &nosuch; Simon & Garfunkel');
  });

  it('decodes a search result’s song and artist', () => {
    const [h] = searchHits([{ id: 1, song_name: 'D&eacute;j&agrave; Vu', artist_name: 'Beyonc&eacute;', type: 'Chords', tab_url: 'https://tabs.ultimate-guitar.com/tab/x' }]);
    expect([h.song, h.artist]).toEqual(['Déjà Vu', 'Beyoncé']);
  });
});
