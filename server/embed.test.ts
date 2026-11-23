/** Whether a recording can be the site's: one YouTube video whose owner allows embedding. */
import { describe, expect, it } from 'vitest';
import { checkEmbeddable, embedVerdict, NO_EMBED, NOT_YOUTUBE, oembedStatus, VIDEO_GONE, youtubeVideoId } from './embed';

const W = 'https://www.youtube.com/watch?v=rj5wZqReXQE';

describe('youtubeVideoId', () => {
  it('reads one video’s id from its link forms', () => {
    expect(youtubeVideoId(W)).toBe('rj5wZqReXQE');
    expect(youtubeVideoId('https://youtu.be/rj5wZqReXQE?si=x')).toBe('rj5wZqReXQE');
    expect(youtubeVideoId('https://music.youtube.com/watch?v=rj5wZqReXQE&list=y')).toBe('rj5wZqReXQE');
  });
  it('is null for anything else', () => {
    expect(youtubeVideoId('https://soundcloud.com/jer_the_bear/chris-isaak-wicked-game')).toBeNull();
    expect(youtubeVideoId('file:wicked game.mp3')).toBeNull();
    expect(youtubeVideoId('https://www.youtube.com/playlist?list=PL1')).toBeNull();
    expect(youtubeVideoId('https://notyoutube.com/watch?v=rj5wZqReXQE')).toBeNull();
  });
});

describe('embedVerdict', () => {
  it('a YouTube video oEmbed answers for is embeddable', () => {
    expect(embedVerdict(W, { oembedStatus: 200 })).toEqual({ embeddable: true });
    expect(embedVerdict(W, { oembedStatus: 200, playableInEmbed: true })).toEqual({ embeddable: true });
  });
  it('anything that isn’t a YouTube video never is: a SoundCloud track, a dropped file', () => {
    expect(embedVerdict('https://soundcloud.com/a/b', { oembedStatus: 200 })).toEqual({ embeddable: false, why: NOT_YOUTUBE });
    expect(embedVerdict('file:song.m4a', {})).toEqual({ embeddable: false, why: NOT_YOUTUBE });
  });
  it('embedding turned off, by either signal', () => {
    expect(embedVerdict(W, { oembedStatus: 401 })).toEqual({ embeddable: false, why: NO_EMBED });
    expect(embedVerdict(W, { oembedStatus: 403 })).toEqual({ embeddable: false, why: NO_EMBED });
    expect(embedVerdict(W, { oembedStatus: 200, playableInEmbed: false })).toEqual({ embeddable: false, why: NO_EMBED });
  });
  it('a private or deleted video', () => {
    expect(embedVerdict(W, { oembedStatus: 404 })).toEqual({ embeddable: false, why: VIDEO_GONE });
  });
  it('no answer is unknown, never yes, unless the video’s own page said it plays embedded', () => {
    expect(embedVerdict(W, { oembedStatus: null })).toMatchObject({ embeddable: null });
    expect(embedVerdict(W, { oembedStatus: 503 })).toMatchObject({ embeddable: null });
    expect(embedVerdict(W, { oembedStatus: null, playableInEmbed: true })).toEqual({ embeddable: true });
    expect(embedVerdict(W, { oembedStatus: 429 })).toMatchObject({ embeddable: null });
  });
});

describe('oembedStatus and checkEmbeddable', () => {
  const answering = (...statuses: (number | Error)[]) => {
    const asked: string[] = [];
    const f = (async (url: string) => {
      asked.push(url);
      const s = statuses[Math.min(asked.length - 1, statuses.length - 1)];
      if (s instanceof Error) throw s;
      return new Response(s === 200 ? '{}' : 'Unauthorized', { status: s });
    }) as unknown as typeof fetch;
    return { f, asked };
  };
  it('asks oEmbed for the watch URL, and takes a 4xx as YouTube’s answer at once', async () => {
    const { f, asked } = answering(401);
    expect(await oembedStatus('rj5wZqReXQE', { fetch: f, backoffMs: 0 })).toBe(401);
    expect(asked).toEqual(['https://www.youtube.com/oembed?url=https%3A%2F%2Fwww.youtube.com%2Fwatch%3Fv%3Drj5wZqReXQE&format=json']);
  });
  it('tries a network failure or a 5xx again', async () => {
    const { f, asked } = answering(new Error('offline'), 502, 200);
    expect(await oembedStatus('rj5wZqReXQE', { fetch: f, backoffMs: 0 })).toBe(200);
    expect(asked).toHaveLength(3);
    expect(await oembedStatus('rj5wZqReXQE', { fetch: answering(new Error('offline')).f, backoffMs: 0 })).toBeNull();
  });
  it('asks nothing for a link that isn’t a YouTube video, or one its page already said no for', async () => {
    const { f, asked } = answering(200);
    expect(await checkEmbeddable('https://soundcloud.com/a/b', { fetch: f })).toEqual({ embeddable: false, why: NOT_YOUTUBE });
    expect(await checkEmbeddable(W, { fetch: f, playableInEmbed: false })).toEqual({ embeddable: false, why: NO_EMBED });
    expect(asked).toHaveLength(0);
    expect(await checkEmbeddable(W, { fetch: f })).toEqual({ embeddable: true });
  });
});
