import { existsSync, readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { decodeEntities } from './entities';
import { caseTypos, chordSequence, isChordDefinition, parseSheet } from './sheet';

// Made-up sheets only: no real lyrics anywhere in these fixtures.
const seq = (text: string) => chordSequence(parseSheet(text)).map((c) => c.chord);

describe('sheet cleaning', () => {
  it('decodes HTML entities', () => {
    expect(decodeEntities('we&rsquo;re &amp; &#039;ok&#39; &#x41;&quot;')).toBe('we’re & \'ok\' A"');
    expect(decodeEntities('&bogus; &#0;')).toBe('&bogus; &#0;');
    const s = parseSheet('[ch]G[/ch]\nla la &rsquo;la');
    expect(s[0].lines[0]).toMatchObject({ kind: 'pair', lyric: 'la la ’la' });
  });
  it('knows a chord definition from a played chord', () => {
    expect(isChordDefinition('     x4666x')).toBe(true);
    expect(isChordDefinition('  = 1x1211')).toBe(true);
    expect(isChordDefinition(': x 0 2 2 1 0')).toBe(true);
    expect(isChordDefinition('  x-4-6-6-6-x')).toBe(true);
    expect(isChordDefinition('  hello there')).toBe(false);
    expect(isChordDefinition('   x2')).toBe(false);
    expect(isChordDefinition('')).toBe(false);
  });
  it('leaves chord definitions out of the played chords', () => {
    const text = ['[ch]C#[/ch]   x4666x', '[ch]F(b5)[/ch] = 1x1211', '', '[Verse]', '[ch]F[/ch]      [ch]Dm[/ch]', 'words and more words', '[ch]A[/ch]'].join('\n');
    expect(seq(text)).toEqual(['F', 'Dm', 'A']);
  });
  it('leaves chords named in a note before the song out', () => {
    const text = ['[tab]      [ch]G7[/ch]          [ch]G[/ch]', '** you can play _____ instead of the _ in the verse **[/tab]', '', '[Intro]', '[ch]C[/ch] [ch]G[/ch]', '[Verse]', '[ch]C[/ch]    [ch]G[/ch]', 'some sung words here'].join('\n');
    expect(seq(text)).toEqual(['C', 'G', 'C', 'G']);
    // The same shape inside the song is played.
    const inSong = ['[Verse]', '[ch]C[/ch]    [ch]G[/ch]', '(some sung words here)'].join('\n');
    expect(seq(inSong)).toEqual(['C', 'G']);
  });
  it('fixes a chord written in a case that can only be a typo', () => {
    const typos = caseTypos([...Array(41).fill('Am'), 'AM', ...Array(9).fill('C')]);
    expect(typos.get('AM')).toBe('Am');
    // Too few of the common form, or the odd one used too often: left alone.
    expect(caseTypos(['Am', 'Am', 'AM']).size).toBe(0);
    expect(caseTypos([...Array(20).fill('Am'), 'AM', 'AM', 'AM']).size).toBe(0);
    const text = ['[Verse]', ...Array(10).fill('[ch]Am[/ch] [ch]C[/ch]'), '[ch]AM[/ch]'].join('\n');
    expect(seq(text).slice(-1)).toEqual(['Am']);
  });
});

/**
 * The two polished songs' chord sequences must not change with any cleaning rule. Their sheets
 * are not in the repo (song text is never committed): a build caches them in .cache/pipeline/<id>/
 * sheet.json, and these checks run when that cache is there. Only counts and chord names here.
 */
const POLISHED: Record<string, { count: number; first: string[]; last: string[] }> = {
  'chris-isaak-wicked-game': { count: 100, first: ['Bm', 'A', 'E', 'Bm', 'A'], last: ['A', 'E', 'Bm', 'A', 'E'] },
  'mitski-first-love-late-spring': { count: 119, first: ['C', 'C', 'C', 'C', 'C'], last: ['F', 'C', 'C', 'E', 'F'] },
};
describe('the polished songs keep their chords', () => {
  for (const [id, want] of Object.entries(POLISHED)) {
    const f = `.cache/pipeline/${id}/sheet.json`;
    it.skipIf(!existsSync(f))(id, () => {
      const s = seq(JSON.parse(readFileSync(f, 'utf8')).content);
      expect(s.length).toBe(want.count);
      expect(s.slice(0, 5)).toEqual(want.first);
      expect(s.slice(-5)).toEqual(want.last);
    });
  }
});
