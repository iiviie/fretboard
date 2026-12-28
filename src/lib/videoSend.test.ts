import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { choose, chooseAgain, idOfKey, myVideos, say, send, setAlone, unchoose, type VideoJob } from './videos';

/** An upload the test drives by hand. */
class FakeUpload {
  static all: FakeUpload[] = [];
  upload: { onprogress?: (e: object) => void; onload?: () => void } = {};
  onload?: () => void;
  onerror?: () => void;
  onabort?: () => void;
  headers: Record<string, string> = {};
  url = '';
  status = 0;
  responseText = '';
  sent = false;
  constructor() {
    FakeUpload.all.push(this);
  }
  open(_: string, url: string) {
    this.url = url;
  }
  setRequestHeader(k: string, v: string) {
    this.headers[k] = v;
  }
  send() {
    this.sent = true;
  }
  abort() {
    if (this.sent) this.onabort?.();
  }
  /** Its last byte has left. */
  gone() {
    this.upload.onprogress?.({ lengthComputable: true, loaded: 1, total: 1 });
    this.upload.onload?.();
  }
  answer(status: number, body: unknown) {
    this.status = status;
    this.responseText = JSON.stringify(body);
    this.onload?.();
  }
  get key() {
    return this.headers['X-Video-Key'];
  }
}

const file = new File(['x'], 'riff.mp4', { type: 'video/mp4' });
/** What the server has: ids of videos in the line. */
let there: Set<string>;
let asked: string[];
let online: boolean;

beforeEach(() => {
  const kept = new Map<string, string>();
  there = new Set();
  asked = [];
  online = true;
  FakeUpload.all = [];
  vi.stubGlobal('localStorage', { getItem: (k: string) => kept.get(k) ?? null, setItem: (k: string, v: string) => void kept.set(k, v), removeItem: (k: string) => void kept.delete(k) });
  vi.stubGlobal('XMLHttpRequest', FakeUpload);
  vi.stubGlobal('addEventListener', () => {});
  vi.stubGlobal('removeEventListener', () => {});
  vi.stubGlobal('fetch', async (url: string, init?: RequestInit) => {
    const id = url.split('/').pop()!;
    if (url === '/api/me') return new Response('{}');
    asked.push(`${init?.method ?? 'GET'} ${id}`);
    if (!online) throw new TypeError('Failed to fetch');
    const had = there.has(id);
    if (init?.method === 'DELETE') {
      if (had && (await idOfKey(new Headers(init.headers).get('x-video-key')!)) !== id) return new Response('{"error":"not yours"}', { status: 403 });
      there.delete(id);
    }
    return had ? new Response(JSON.stringify({ id, state: 'queued' })) : new Response('{"error":"none"}', { status: 404 });
  });
});
afterEach(async () => {
  unchoose();
  // What was stopped has something left to tell the server.
  await new Promise((r) => setTimeout(r, 20));
  vi.unstubAllGlobals();
});

/** Chosen and on its way, up to where the file is being sent. */
async function start(n = 1) {
  const sending = send();
  await vi.waitFor(() => expect(FakeUpload.all[n - 1]?.sent).toBe(true));
  const x = FakeUpload.all[n - 1];
  return { sending, x, id: (await idOfKey(x.key))! };
}

describe('sending a video', () => {
  it('goes with a key of its own, which stays beside its id', async () => {
    choose(file, 12);
    const { sending, x, id } = await start();
    expect(x.url).toBe('/api/videos?name=riff.mp4&seconds=12.00&alone=0');
    x.gone();
    x.answer(202, { id, state: 'queued' });
    expect((await sending)?.id).toBe(id);
    expect(myVideos()).toMatchObject([{ id, name: 'riff.mp4', seconds: 12, key: x.key }]);
  });

  it('goes with what was said of its strings, and only with that', async () => {
    choose(file, 12);
    say({ tuning: 'drop D' });
    say({ capo: 0 });
    expect((await start()).x.url).toBe('/api/videos?name=riff.mp4&seconds=12.00&alone=0&tuning=drop+D&capo=0');
    unchoose();
    // Taken back, or a field left empty: nothing was said.
    choose(file, 12);
    say({ tuning: ' ', capo: 3 });
    say({ capo: undefined });
    expect((await start(2)).x.url).toBe('/api/videos?name=riff.mp4&seconds=12.00&alone=0');
    unchoose();
    choose(file, 12);
    expect((await start(3)).x.url).toBe('/api/videos?name=riff.mp4&seconds=12.00&alone=0');
  });

  it('goes once more as it went the first time, from the copy kept here, under a new key', async () => {
    const job: VideoJob = { id: 'ab12'.repeat(8), state: 'done', name: 'riff.mp4', seconds: 12, alone: true, tuning: 'drop D', capo: 2, position: 0, progress: 1, text: '', tab: null };
    chooseAgain(new Blob(['x'], { type: 'video/mp4' }), job, true);
    say({ tuning: 'open D' });
    const { x } = await start();
    expect(x.url).toBe('/api/videos?name=riff.mp4&seconds=12.00&alone=1&tuning=open+D&capo=2');
    expect(x.headers['Content-Type']).toBe('video/mp4');
    expect(await idOfKey(x.key)).not.toBe(job.id);
  });

  it('stopped at its very end, it is taken back from the server, and isn’t in the list', async () => {
    choose(file, 12);
    const { sending, x, id } = await start();
    x.gone();
    there.add(id);
    unchoose();
    expect(await sending).toBeNull();
    await vi.waitFor(() => expect(there.size).toBe(0));
    expect(asked).toEqual([`DELETE ${id}`]);
    expect(myVideos()).toEqual([]);
  });

  it('stopped when the server can’t be told: it’s in the list, to be removed from there', async () => {
    choose(file, 12);
    const { x, id } = await start();
    x.gone();
    online = false;
    unchoose();
    await vi.waitFor(() => expect(myVideos().map((v) => [v.id, v.key])).toEqual([[id, x.key]]));
  });

  it('cut off after its last byte, it has arrived all the same', async () => {
    choose(file, 12);
    const { sending, x, id } = await start();
    x.gone();
    there.add(id);
    x.onerror!();
    expect((await sending)?.id).toBe(id);
    expect(FakeUpload.all.length).toBe(1);
  });

  it('cut off on its way, the next try has the same key, and asks first whether it is there', async () => {
    choose(file, 12);
    const first = await start();
    first.x.onerror!();
    expect(await first.sending).toBeNull();
    // (Said once more as it was, nothing has changed.)
    setAlone(false);
    const second = await start(2);
    expect(second.x.key).toBe(first.x.key);
    expect(asked).toEqual([`GET ${first.id}`]);
    second.x.onerror!();
    await second.sending;
    // This time it had landed: nothing is sent again.
    there.add(first.id);
    expect((await send())?.id).toBe(first.id);
    expect(FakeUpload.all[2].sent).toBe(false);
  });

  it('cut off, then said otherwise: the one that may have arrived is taken back, and it goes as a new video with what is said now', async () => {
    choose(file, 12);
    const first = await start();
    first.x.gone();
    online = false;
    first.x.onerror!();
    expect(await first.sending).toBeNull();
    online = true;
    there.add(first.id);
    say({ tuning: 'drop D' });
    say({ capo: 2 });
    await vi.waitFor(() => expect(there.size).toBe(0));
    const second = await start(2);
    expect(second.x.url).toBe('/api/videos?name=riff.mp4&seconds=12.00&alone=0&tuning=drop+D&capo=2');
    expect(second.x.key).not.toBe(first.x.key);
    expect(asked).toEqual([`GET ${first.id}`, `DELETE ${first.id}`]);
    second.x.gone();
    second.x.answer(202, { id: second.id, state: 'queued', tuning: 'drop D', capo: 2 });
    expect((await second.sending)?.id).toBe(second.id);
    expect(myVideos().map((v) => v.id)).toEqual([second.id]);
  });

  it('refused, it is nowhere, and the next try is a new video', async () => {
    choose(file, 12);
    const { sending, x } = await start();
    x.gone();
    expect(myVideos().length).toBe(1);
    x.answer(400, { error: 'that file isn’t a video this can read' });
    expect(await sending).toBeNull();
    expect(myVideos()).toEqual([]);
    const again = await start(2);
    expect(again.x.key).not.toBe(x.key);
  });
});
