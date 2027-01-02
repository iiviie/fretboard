import { describe, expect, it } from 'vitest';
import { mixStereo, roundGains, toInt16, wavBlob, wavHeader } from './mixdown';
import { firstName, parseMe } from './session';
import { mixFileName, STEMS, type Levels } from './stems';
import { trackIdOf, rememberTrack, audioUrl, multiUrl, trackTitle } from './track';

const g = (o: Partial<Levels>): Levels => ({ vocals: 0, drums: 0, bass: 0, guitar: 0, other: 0, ...o });
/** Ten channels of `frames` samples, channel c holding (c + 1) / 100 throughout. */
const chans = (frames: number) => Array.from({ length: STEMS.length * 2 }, (_, c) => new Float32Array(frames).fill((c + 1) / 100));

describe('wav header', () => {
  it('is a 44-byte PCM stereo 16-bit header with the right sizes', () => {
    const h = wavHeader(1000, 48000, 2);
    const v = new DataView(h.buffer);
    const s = (at: number, n = 4) => String.fromCharCode(...h.slice(at, at + n));
    expect(h.length).toBe(44);
    expect(s(0)).toBe('RIFF');
    expect(v.getUint32(4, true)).toBe(36 + 4000);
    expect(s(8)).toBe('WAVE');
    expect(s(12)).toBe('fmt ');
    expect(v.getUint32(16, true)).toBe(16);
    expect(v.getUint16(20, true)).toBe(1);
    expect(v.getUint16(22, true)).toBe(2);
    expect(v.getUint32(24, true)).toBe(48000);
    expect(v.getUint32(28, true)).toBe(48000 * 4);
    expect(v.getUint16(32, true)).toBe(4);
    expect(v.getUint16(34, true)).toBe(16);
    expect(s(36)).toBe('data');
    expect(v.getUint32(40, true)).toBe(4000);
  });

  it('a whole file is the header and then the samples', async () => {
    const pcm = new Int16Array([1, -1, 300, -300]);
    const b = wavBlob(pcm, 44100);
    expect(b.size).toBe(44 + 8);
    expect(b.type).toBe('audio/wav');
    const bytes = new Uint8Array(await b.arrayBuffer());
    const v = new DataView(bytes.buffer);
    expect(v.getUint32(40, true)).toBe(8);
    expect([0, 1, 2, 3].map((i) => v.getInt16(44 + 2 * i, true))).toEqual([1, -1, 300, -300]);
  });
});

describe('samples', () => {
  it('floats become 16-bit, clipped at full scale', () => {
    expect(toInt16(0)).toBe(0);
    expect(toInt16(1)).toBe(32767);
    expect(toInt16(-1)).toBe(-32768);
    expect(toInt16(2)).toBe(32767);
    expect(toInt16(-3)).toBe(-32768);
    expect(toInt16(0.5)).toBe(16384);
    expect(toInt16(-0.5)).toBe(-16384);
  });

  it('mixes each stem’s pair of channels to left and right at its gain', () => {
    const c = chans(3);
    // vocals: channels 0/1 (0.01, 0.02); guitar: 6/7 (0.07, 0.08).
    const out = mixStereo(c, g({ vocals: 1, guitar: 0.5 }));
    expect(out.length).toBe(6);
    const l = 0.01 + 0.5 * 0.07;
    const r = 0.02 + 0.5 * 0.08;
    for (let f = 0; f < 3; f++) {
      expect(out[2 * f]).toBe(toInt16(l));
      expect(out[2 * f + 1]).toBe(toInt16(r));
    }
  });

  it('everything at 1 is the sum of all the stems; all off is silence', () => {
    const c = chans(2);
    const all = mixStereo(c, g({ vocals: 1, drums: 1, bass: 1, guitar: 1, other: 1 }));
    expect(all[0]).toBe(toInt16((1 + 3 + 5 + 7 + 9) / 100));
    expect(all[1]).toBe(toInt16((2 + 4 + 6 + 8 + 10) / 100));
    expect([...mixStereo(c, g({}))]).toEqual([0, 0, 0, 0]);
  });

  it('a loud sum clips rather than wrapping round', () => {
    const c = Array.from({ length: 10 }, () => new Float32Array([0.9, -0.9]));
    const out = mixStereo(c, g({ vocals: 1, drums: 1 }));
    expect([...out]).toEqual([32767, 32767, -32768, -32768]);
  });

  it('gains are rounded to 3 decimals, and name the file as the server did', () => {
    const r = roundGains(g({ vocals: 1, drums: 1, bass: 1, guitar: 0.0004, other: 1 }));
    expect(r.guitar).toBe(0);
    expect(mixFileName('Wicked Game', r, 'wav')).toBe('Wicked Game - no guitar.wav');
  });
});

describe('session answers', () => {
  it('reads /api/me, defaulting to a person with no login', () => {
    expect(parseMe({})).toEqual({ human: true, user: null, admin: false, loginEnabled: false, uploads: true, videos: { on: false, maxMb: 95, maxSec: 180, left: null }, refused: [], anySong: false, hear: null, turnstileSiteKey: null });
    for (const [hear, is] of [['/nets/', '/nets/'], ['https://media.example/ear/', 'https://media.example/ear/'], ['https://media.example/ear', null], ['http://media.example/ear/', null], ['//media.example/', null], ['javascript:x/', null], [true, null]])
      expect(parseMe({ hear }).hear).toBe(is);
    expect(parseMe({ human: false, anySong: true, refused: ['ug', 'songsterr', 'elsewhere', 3], turnstileSiteKey: 'k', loginEnabled: true, admin: true, user: { name: 'Ada Lovelace', email: 'a@b.c', picture: null } })).toEqual({
      human: false,
      user: { name: 'Ada Lovelace', email: 'a@b.c', picture: null },
      admin: true,
      loginEnabled: true,
      uploads: true,
      videos: { on: false, maxMb: 95, maxSec: 180, left: null },
      refused: ['ug', 'songsterr'],
      anySong: true,
      hear: null,
      turnstileSiteKey: 'k',
    });
  });
  it('first names', () => {
    expect(firstName({ name: 'Ada Lovelace', email: '', picture: null })).toBe('Ada');
    expect(firstName({ name: '', email: 'ada@x.org', picture: null })).toBe('ada');
  });
});

describe('media from the CDN', () => {
  it('uses the play answer’s media when given, the server’s paths otherwise', () => {
    expect(audioUrl('local-song')).toBe('/api/audio/local-song');
    expect(multiUrl('local-song')).toMatch(/^\/api\/audio\/local-song\/multi\?v=\d+$/);
    rememberTrack({
      id: 'cdn-song',
      duration: 1,
      title: 'Cdn Song',
      source: { title: 'x', uploader: '', url: '' },
      stems: [],
      audioSrc: 'https://fretboard-media.iiviie.dev/audio/cdn-song.0123456789abcdef.m4a',
      multiSrc: 'https://fretboard-media.iiviie.dev/multi/cdn-song.fedcba9876543210.webm',
    });
    expect(audioUrl('cdn-song')).toBe('https://fretboard-media.iiviie.dev/audio/cdn-song.0123456789abcdef.m4a');
    expect(multiUrl('cdn-song')).toBe('https://fretboard-media.iiviie.dev/multi/cdn-song.fedcba9876543210.webm');
    expect(trackIdOf(audioUrl('cdn-song'))).toBe('cdn-song');
    expect(trackTitle('cdn-song')).toBe('Cdn Song');
    // A later answer without the stems file keeps the one already known.
    rememberTrack({ id: 'cdn-song', duration: 1, source: { title: 'x', uploader: '', url: '' }, stems: [], audioSrc: null, multiSrc: null });
    expect(multiUrl('cdn-song')).toMatch(/fedcba/);
    expect(trackIdOf('https://fretboard-media.iiviie.dev/audio/other-song.0123456789abcdef.m4a')).toBe('other-song');
    expect(trackIdOf('https://fretboard-media.iiviie.dev/multi/other-song.0123456789abcdef.webm')).toBe(null);
  });
});
