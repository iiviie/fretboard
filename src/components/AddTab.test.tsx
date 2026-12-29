import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { keepDraft } from '../lib/draft';
import AddTab from './AddTab';
import { Closed } from './Missing';

// The song here has no recording, and the player needs a browser.
vi.mock('./recording', () => ({
  stopHeld() {},
  useFrames() {},
  useSongSync: () => ({ track: null, state: { kind: 'off' }, shown: {} }),
  useRecording: () => ({ playing: false, duration: 0, stems: { active: false } }),
}));

const kept = new Map<string, string>();
const box = { getItem: (k: string) => kept.get(k) ?? null, setItem: (k: string, v: string) => void kept.set(k, v), removeItem: (k: string) => void kept.delete(k) };
beforeEach(() => {
  kept.clear();
  vi.stubGlobal('sessionStorage', box);
  vi.stubGlobal('localStorage', box);
  vi.stubGlobal('matchMedia', () => ({ matches: false, addEventListener() {}, removeEventListener() {} }));
});
afterEach(() => vi.unstubAllGlobals());

describe('the page that adds a tab', () => {
  it('opens with what was pasted before a reload, and with its names', () => {
    keepDraft('{}', { text: 'G D\nPaper boats', title: 'Paper Boats', artist: 'The Made Up Band' });
    const html = renderToStaticMarkup(<AddTab params={{}} />);
    expect(html).toContain('G D\nPaper boats</textarea>');
    expect(html).toContain('value="Paper Boats"');
    expect(renderToStaticMarkup(<AddTab params={{ title: 'Tin Boats' }} />)).toContain('value="Tin Boats"');
  });
});

describe('a song’s page whose tab of one’s own can’t be opened', () => {
  it('says why, and is the song’s page all the same', () => {
    const html = renderToStaticMarkup(<Closed site="songsterr" href="#/songsterr/5" label="full tab" entry={null} named={{ title: 'Paper Boats', artist: 'The Made Up Band' }} broken={{ why: '“Paper Boats” couldn’t be opened: That file is damaged.', id: 'a000000000000001' }} />);
    expect(html).toContain('“Paper Boats” couldn’t be opened: That file is damaged.');
    expect(html).toContain('href="#/add?own=a000000000000001"');
    expect(html).toContain('Songsterr doesn’t let Fretboard read its tabs.');
    expect(html).toContain('add your own');
  });
});
