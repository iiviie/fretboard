import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { choose, say, unchoose } from '../lib/videos';
import VideoPage from './VideoPage';

const here = vi.hoisted(() => ({ videos: { on: true, maxMb: 95, maxSec: 180, left: 5 as number | null, why: undefined as string | undefined } }));
vi.mock('../lib/session', async (real) => ({ ...(await real<object>()), useMe: () => here, refreshMe: async () => {} }));

const page = () => renderToStaticMarkup(<VideoPage />);
/** What is seen of the line: its words, without the lists that lie over them. */
const line = (html: string) => /class="vid-strung">(.*?)<\/div>/.exec(html)![1].replace(/<select.*?<\/select>/g, '').replace(/<label.*/, '').replace(/<[^>]+>/g, '');
const chosen = (html: string, list: string) => new RegExp(`aria-label="${list}">.*?</select>`).exec(html)![0].match(/<option[^>]*selected[^>]*>([^<]*)/)![1];

afterEach(() => {
  unchoose();
  here.videos.left = 5;
  here.videos.why = undefined;
});

describe('the line about the strings', () => {
  const file = new File(['x'], 'riff.mp4', { type: 'video/mp4' });

  it('isn’t there before a video is chosen, and says the usual when one is', () => {
    expect(page()).not.toContain('vid-strung');
    choose(file, 12);
    const html = page();
    expect(line(html)).toBe('standard tuning, no capo');
    expect([chosen(html, 'Tuning'), chosen(html, 'Capo')]).toEqual(['standard, probably', 'no capo, probably']);
    expect(html).not.toContain('said');
    expect(html).not.toContain('vid-strings');
  });
  it('says what was said, in both words', () => {
    choose(file, 12, { tuning: 'drop D', capo: 2 });
    expect(line(page())).toBe('drop D, capo 2');
    expect(chosen(page(), 'Tuning')).toBe('drop D');
    say({ tuning: 'standard', capo: 0 });
    expect(line(page())).toBe('standard tuning, no capo');
    expect([chosen(page(), 'Tuning'), chosen(page(), 'Capo')]).toEqual(['standard, for certain', 'no capo, for certain']);
    expect(page().match(/vid-word said/g)).toHaveLength(2);
  });
  it('has a field for a tuning without a name, and shows how it was understood', () => {
    choose(file, 12, { tuning: 'cgdgad' });
    expect(line(page())).toBe('C G D G A D, no capo');
    expect(page()).toMatch(/<label class="vid-strings">its six strings, the lowest first<input[^>]* value="cgdgad"/);
    say({ tuning: 'low' });
    expect(line(page())).toBe('another tuning, no capo');
    expect(chosen(page(), 'Tuning')).toBe('another…');
  });
  it('forgets for the next video', () => {
    choose(file, 12, { tuning: 'drop D', capo: 2 });
    choose(file, 12);
    expect(line(page())).toBe('standard tuning, no capo');
  });
  it('says why, when no more can be sent today', () => {
    choose(file, 12);
    expect(page()).not.toMatch(/vid-go" disabled/);
    here.videos.left = 0;
    expect(page()).toMatch(/vid-go" disabled/);
    expect(page()).toContain('that’s all for today · more tomorrow');
  });
});
