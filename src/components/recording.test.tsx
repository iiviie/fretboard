/** What a page of chords by ear says of requests for its song, from their beginning to their end. The song is made up. */
import { bareRoot } from './bareRoot';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { loadCatalog, type JobView, type Play } from '../lib/songs';
import { useSongSync, type EarView } from './recording';

const id = 'the-hollow-pines-paper-lanterns';
const entry = { id, artist: 'The Hollow Pines', title: 'Paper Lanterns', views: [], verdicts: {}, note: null, addedAt: '', job: null, ear: true };
const st = { state: 'done', line: '' };
const job = (n: number, state: JobView['state'], text = 'finding a recording') =>
  ({ id: String(n).repeat(16), kind: 'request', songId: id, artist: entry.artist, title: entry.title, state, createdAt: n, stages: { reference: st, recording: st, stems: st, chords: st, tab: st }, text, position: 0, song: id }) as unknown as JobView;
const play = (v: string) => ({ track: { id, duration: 30 }, sync: { changes: [1], v }, follow: 'synced', why: null, recording: 'ok' }) as unknown as Play;

let jobs: JobView[];
let page: Awaited<ReturnType<typeof bareRoot>>;
let now: ReturnType<typeof useSongSync<{ v: string }>>;
const again = vi.fn();
function Page({ ear }: { ear: EarView }) {
  now = useSongSync<{ v: string }>({ kind: 'ear', song: id }, 'chords', entry.artist, entry.title, undefined, true, undefined, ear);
  return null;
}

beforeEach(async () => {
  vi.useFakeTimers();
  again.mockClear();
  vi.stubGlobal('fetch', async (url: string, init?: RequestInit) => {
    if (init?.method === 'POST') jobs = [job(2, 'running', 'reading the song')];
    const one = /jobs\/(\w+)$/.exec(url)?.[1];
    return Response.json(init?.method === 'POST' ? { job: jobs[0] } : one ? jobs.find((j) => j.id === one) : { songs: [entry], jobs });
  });
  page = await bareRoot();
});
afterEach(async () => {
  await page.close();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

it.each(['done', 'failed'] as const)('says a request while it runs and not after it is %s; the next one is said again', async (end) => {
  jobs = [job(1, 'running')];
  await loadCatalog(true);
  await page.show(<Page ear={{ play: play('first'), again }} />);
  expect(now.shown).toMatchObject({ status: 'request · finding a recording', follows: true });
  jobs = [job(1, end)];
  await page.wait(2000);
  expect(now.shown).toMatchObject({ status: end === 'failed' ? 'couldn’t use it · the request failed' : null, follows: true });
  // (What it came to is said for a while; then nothing is.)
  await page.wait(15_000);
  expect(now.shown.status).toBeNull();
  // It may have brought another recording: the page looks for its chords again, once.
  expect(again).toHaveBeenCalledTimes(1);

  await page.press(() => now.lineUp({}));
  expect(now.shown.status).toBe('request · reading the song');
  jobs = [job(2, end)];
  await page.wait(2000);
  expect(String(now.shown.status)).not.toMatch(/^request/);
  expect(again).toHaveBeenCalledTimes(2);
});

it('follows by the times that came with the chords on the page, at once', async () => {
  jobs = [];
  await loadCatalog(true);
  await page.show(<Page ear={{ play: play('first'), again }} />);
  expect(now.sync?.v).toBe('first');
  await page.show(<Page ear={{ play: play('second'), again }} />);
  expect(now.sync?.v).toBe('second');
});

it('has the visitor’s own sheet of a song made by ear alone beside the song’s recording', async () => {
  jobs = [];
  const asked: string[] = [];
  const answer = globalThis.fetch;
  vi.stubGlobal('fetch', async (url: string, init?: RequestInit) => (/\/play\?/.test(url) ? (asked.push(url), /view=ear/.test(url) ? Response.json(play('ear')) : Response.json({ error: 'no' }, { status: 404 })) : answer(url, init)));
  await loadCatalog(true);
  let own!: ReturnType<typeof useSongSync<{ v: string }>>;
  const Mine = () => ((own = useSongSync<{ v: string }>({ kind: 'own', song: id }, 'chords', entry.artist, entry.title)), null);
  await page.show(<Mine />);
  await page.wait(0);
  expect(asked).toHaveLength(1);
  expect(own.track?.id).toBe(id);
});
