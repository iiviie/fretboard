/** The chords page as markup: what it says of chords by ear, and what the stylesheet needs to lay their bars out. The song is made up. */
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { earFrom } from '../lib/ear';
import { heardOf } from '../lib/earMade';
import { earSong, tuningTo } from '../lib/earSheet';
import type { Play } from '../lib/songs';
import Sheet from './Sheet';
import { SongView } from './SongPage';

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
  // (React says of every layout effect that it doesn't run here.)
  const error = console.error;
  vi.spyOn(console, 'error').mockImplementation((...a) => void (/useLayoutEffect does nothing/.test(String(a[0])) || error(...a)));
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

const { song, sync } = earSong(earFrom(heardOf('A | Bbmaj7 | A | D', [], { A: 'G', D: 'C' }), 'audio/a-b.0123456789abcdef.m4a', 'made up 1'), { id: 'a-b', title: 'Paper Lanterns', artist: 'The Hollow Pines', sheet: null }, null);

it('the keyboard reaches “chords by ear”, for what is said behind it', () => {
  const html = renderToStaticMarkup(<SongView song={song} href="#/tab?url=x" ear={{ song: 'a-b', play: { sync } as Play, again() {} }} />);
  expect(html).toMatch(/<span[^>]*tabindex="0"[^>]*>chords by ear, may be wrong in places</);
});

it('a recording that isn’t in normal tuning says what to do about it, and one without a guitar that it has hardly any', () => {
  const html = (heard: object) => renderToStaticMarkup(<SongView song={song} href="#/tab?url=x" ear={{ song: 'a-b', play: { sync } as Play, again() {}, heard }} />);
  expect(html({ cents: 49 })).toContain('tune up a quarter tone to match the recording');
  expect(html({ cents: -20, noGuitar: true })).toMatch(/tune down 20 cents to match.*almost no guitar on the recording/);
  expect(html({})).not.toMatch(/tune (up|down)|almost no guitar|many may be wrong/);
  expect(html({ unsure: true })).toContain('so many may be wrong');
  expect([tuningTo(49).brief, tuningTo(-20).brief]).toEqual(['tune up ¼ tone', 'tune down 20 cents']);
  expect(tuningTo(49).why).toContain('A = 453 Hz');
});

it('a song told as power chords says so after what is needed to play along', () => {
  const html = renderToStaticMarkup(<SongView song={song} href="#/tab?url=x" ear={{ song: 'a-b', play: { sync } as Play, again() {}, heard: { fifths: true, cents: 33 } }} />);
  expect(html).toMatch(/tune up 33 cents to match.*\d bpm.*told as power chords/);
  expect(html).not.toContain('neither major nor minor');
});

it('a line of bars says how long its longest name is, as it is shown (styles.css gives the bars their room)', () => {
  const room = (display: (c: string) => string) =>
    /--name:(\d+)/.exec(renderToStaticMarkup(<Sheet sections={song.sections} display={display} shapeFor={() => undefined} activeId={null} live={false} onChord={() => {}} tuning={song.tuning} lefty={false} tabBpm={90} playingTab={null} onTabPlay={() => {}} onTabEnd={() => {}} />))?.[1];
  expect(song.sections[0].lines[0]).toMatchObject({ kind: 'chords', chords: [{ chord: 'G' }, { chord: 'Abmaj7' }, { chord: 'G' }, { chord: 'C' }] });
  expect(room((c) => c)).toBe('6');
  expect(room((c) => c[0])).toBe('1');
});
