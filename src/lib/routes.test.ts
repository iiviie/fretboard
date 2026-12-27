import { describe, expect, it } from 'vitest';
import { samePage } from './routes';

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
