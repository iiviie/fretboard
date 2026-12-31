/** The tab page as markup: what its line says of a visitor's tab with a jump that isn't followed. The song is made up. */
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { scoreFromGpif } from '../lib/gpif';
import { bytes, gpif, v } from '../lib/madeUpGpif';
import type { Own } from '../lib/ownTabs';
import { ScoreView } from './ScorePage';

vi.mock('./recording', () => ({
  stopHeld() {},
  useFrames() {},
  useSongSync: () => ({ track: null, sync: null, status: 'none', state: { kind: 'off' }, shown: {}, entry: null }),
  useRecording: () => ({ playing: false, ready: false, duration: 0, rate: 1, now: () => 0, stems: { active: false } }),
}));
beforeEach(() => {
  vi.stubGlobal('matchMedia', () => ({ matches: false, addEventListener() {}, removeEventListener() {} }));
  vi.stubGlobal('innerWidth', 1280);
  vi.stubGlobal('innerHeight', 800);
  vi.stubGlobal('window', globalThis);
  // (A canvas is only asked how wide a word is.)
  vi.stubGlobal('document', { createElement: () => ({ getContext: () => null }) });
  // (React says of every layout effect that it doesn't run here.)
  const error = console.error;
  vi.spyOn(console, 'error').mockImplementation((...a) => void (/useLayoutEffect does nothing/.test(String(a[0])) || error(...a)));
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

it('says that a D.C., D.S. or coda isn’t followed, only where there is one', () => {
  const mine: Own = { id: 'a1', title: 'Tin Boats', artist: '', song: null, view: 'tab', kind: 'gp', name: 'boats.gp', addedAt: 1 };
  const page = (signs: string) => renderToStaticMarkup(<ScoreView score={scoreFromGpif('own-a1-0', bytes(gpif([{ bars: [[v('0.1')]], xml: signs }, { bars: [''] }])))} href="#/own/a1" known={null} refused={null} mine={mine} />);
  const facts = (html: string) => /<p class="facts">(.*?)<\/p>/.exec(html)?.[1].replace(/<[^>]+>/g, '');
  expect(facts(page(''))).toContain('96 bpm');
  expect(facts(page(''))).not.toContain('coda');
  expect(facts(page('<Directions><Jump>DaCapoAlFine</Jump></Directions>'))).toContain('D.C., D.S. and coda aren’t followed');
});
