import { describe, expect, it } from 'vitest';
import { destinationFor, samePage } from './routes';

const ug = (p: string) => `#/tab?url=${encodeURIComponent(`https://tabs.ultimate-guitar.com/tab/${p}`)}`;

describe('two addresses of one page', () => {
  it('a transcription’s parts are one song', () => {
    expect(samePage('#/songsterr/9797?part=2', '#/songsterr/9797?part=4')).toBe(true);
    expect(samePage('#/songsterr/9797?part=2', '#/songsterr/9798?part=2')).toBe(false);
  });
  it('a sheet is itself, not another version', () => {
    expect(samePage(ug('a/b-chords-1'), ug('a/b-chords-1'))).toBe(true);
    expect(samePage(ug('a/b-chords-1'), ug('a/b-chords-2'))).toBe(false);
  });
  it('home and search are no song', () => {
    expect(samePage('#/', '#/')).toBe(false);
    expect(samePage('#/songsterr/9797', '#/')).toBe(false);
  });
});

describe('a pasted Songsterr link, while its tabs can’t be read', () => {
  const link = 'https://www.songsterr.com/a/wsa/the-hollow-pines-paper-lanterns-tab-s123t1';
  const song = (href: string) => [{ id: 'the-hollow-pines-paper-lanterns', views: [{ href }] }];
  it('opens the chords of a song that has only those, by ear', () => {
    expect(destinationFor(link, song('#/chords/the-hollow-pines-paper-lanterns'))).toBe('#/chords/the-hollow-pines-paper-lanterns');
  });
  it('and is the tab’s page for any other', () => {
    expect(destinationFor(link, song(ug('a/b-chords-1')))).toBe('#/songsterr/123?part=1');
    expect(destinationFor(link.replace('lanterns', 'boats'), song('#/chords/the-hollow-pines-paper-lanterns'))).toBe('#/songsterr/123?part=1');
    expect(destinationFor(link)).toBe('#/songsterr/123?part=1');
  });
});
