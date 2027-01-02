/** What files say they are. The tags are made here, byte by byte. */
import { describe, expect, it } from 'vitest';
import { namesIn, namesOf } from './tags';

const str = (s: string) => [...s].map((c) => c.charCodeAt(0));
const utf8 = (s: string) => [...new TextEncoder().encode(s)];
const big = (n: number) => [n >>> 24, (n >> 16) & 255, (n >> 8) & 255, n & 255];
const small = (n: number) => big(n).reverse();
const safe = (n: number) => [(n >> 21) & 127, (n >> 14) & 127, (n >> 7) & 127, n & 127];
const file = (b: number[], name: string) => new File([new Uint8Array(b)], name);
const id3 = (v: number, frames: [string, number[]][]) => {
  const body = frames.flatMap(([n, t]) => [...str(n), ...(v === 2 ? big(t.length).slice(1) : v === 4 ? safe(t.length) : big(t.length)), ...(v === 2 ? [] : [0, 0]), ...t]);
  return [...str('ID3'), v, 0, 0, ...safe(body.length + 20), ...body, ...Array(20).fill(0)];
};
const utf16 = (s: string) => [1, 255, 254, ...[...s].flatMap((c) => [c.charCodeAt(0) & 255, c.charCodeAt(0) >> 8])];
const box = (n: string, b: number[]): number[] => [...big(b.length + 8), ...str(n), ...b];
const comments = (...c: string[]) => [...small(4), ...str('made'), ...small(c.length), ...c.flatMap((x) => [...small(utf8(x).length), ...utf8(x)])];

describe('the tags of a file', () => {
  const is = { title: 'Paper Lanterns', artist: 'The Hollow Pines' };
  const both = (T: string, A: string): [string, number[]][] => [[A, [3, ...utf8(is.artist)]], [T, [3, ...utf8(is.title)]]];
  it.each([
    ['mp3, 2.4', id3(4, both('TIT2', 'TPE1')), 'x.mp3'],
    ['mp3, 2.3 in two bytes a letter', id3(3, [['TALB', utf16('An album')], ['TIT2', utf16(is.title)], ['TPE1', utf16(is.artist)]]), 'x.mp3'],
    ['mp3, 2.2', id3(2, both('TT2', 'TP1')), 'x.mp3'],
    ['mp3, the old kind', [...Array(300).fill(1), ...str('TAG'), ...str(is.title.padEnd(30, '\0')), ...str(is.artist.padEnd(30, '\0')), ...Array(65).fill(0)], 'x.mp3'],
    ['m4a', [...box('ftyp', str('M4A 0000')), ...box('mdat', Array(99).fill(7)), ...box('moov', [...box('mvhd', Array(20).fill(0)), ...box('udta', box('meta', [0, 0, 0, 0, ...box('hdlr', [0]), ...box('ilst', [...box('\xa9nam', box('data', [0, 0, 0, 1, 0, 0, 0, 0, ...utf8(is.title)])), ...box('\xa9ART', box('data', [0, 0, 0, 1, 0, 0, 0, 0, ...utf8(is.artist)]))])]))])], 'x.m4a'],
    ['flac', [...str('fLaC'), 0, 0, 0, 3, 1, 2, 3, 0x84, ...big(comments('title=Paper Lanterns', 'ARTIST=The Hollow Pines').length).slice(1), ...comments('title=Paper Lanterns', 'ARTIST=The Hollow Pines')], 'x.flac'],
    ['ogg', [...str('OggS'), ...Array(40).fill(0), 3, ...str('vorbis'), ...comments('TITLE=Paper Lanterns', 'ARTIST=The Hollow Pines')], 'x.ogg'],
    ['wav', [...str('RIFF'), ...small(0), ...str('WAVE'), ...str('data'), ...small(3), 1, 2, 3, 0, ...str('LIST'), ...small(52), ...str('INFO'), ...str('INAM'), ...small(15), ...str(is.title), 0, 0, ...str('IART'), ...small(16), ...str(is.artist)], 'x.wav'],
  ])('%s', async (_, bytes, name) => expect(await namesOf(file(bytes, name))).toEqual(is));
  it('come before its name; its name before what was typed', async () => {
    expect(await namesOf(file(id3(4, [['TIT2', [3, ...str('Paper Lanterns')]]]), 'Somebody - Else.mp3'), { title: 'x', artist: 'y' })).toEqual({ title: 'Paper Lanterns', artist: 'Somebody' });
    expect(await namesOf(file([1, 2], 'The Hollow Pines - Paper Lanterns.mp3'), { title: 'x', artist: 'y' })).toEqual(is);
    expect(await namesOf(file([1, 2], 'track1.mp3'), is)).toEqual(is);
    expect(await namesOf(file([1, 2], 'track1.mp3'))).toEqual({ title: 'track1', artist: '' });
  });
  it('broken ones are as good as none', async () => {
    for (const b of [id3(4, both('TIT2', 'TPE1')).slice(0, 14), str('fLaC'), str('OggS'), [...str('RIFF'), 1, 2], [0, 0, 0, 3, ...str('ftyp'), 0, 0, 0, 2], []]) expect(await namesOf(file(b, 'A - B.mp3'))).toEqual({ artist: 'A', title: 'B' });
  });
});

describe('a file’s name', () => {
  it.each([
    ['07 - The Artist - The Song.mp3', 'The Artist', 'The Song'],
    ['03. The Song.flac', '', 'The Song'],
    ['The_Artist_-_The_Song.m4a', 'The Artist', 'The Song'],
    ['The Artist - The Song [dQw4w9WgXcQ].m4a', 'The Artist', 'The Song'],
    ['99 Problems.mp3', '', '99 Problems'],
    ['1979.mp3', '', '1979'],
    ['Alt-J.mp3', '', 'Alt-J'],
  ])('%s', (name, artist, title) => expect(namesIn(name)).toEqual({ artist, title }));
});
