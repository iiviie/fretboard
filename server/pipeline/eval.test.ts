import { describe, expect, it } from 'vitest';
import { checkExpectation, type Outcome } from './eval';

// Made-up outcomes only.
const out = (rec: Record<string, unknown> | null, extra: Partial<Outcome> = {}): Outcome =>
  ({
    recipe: { recording: rec, recordingNone: rec ? undefined : { message: "the artist's own uploads are protected (DRM)", candidatesConsidered: [] } } as never,
    report: { overall: { chords: 'synced' }, stages: { recording: { measurements: { provenance: rec?.provenance } }, chords: { measurements: { displayTranspose: -4 } } } } as never,
    ...extra,
  }) as Outcome;

describe('evaluation expectations', () => {
  it('checks the recording chosen', () => {
    expect(checkExpectation({ kind: 'recording-uploader-not', uploaders: ['A Coverer'] }, out({ uploader: 'A Coverer', durationSec: 200, url: 'https://soundcloud.com/x/y' })).ok).toBe(false);
    expect(checkExpectation({ kind: 'recording-uploader-not', uploaders: ['A Coverer'] }, out(null)).ok).toBe(true);
    expect(checkExpectation({ kind: 'recording-none-or-provenance', provenance: 'artist' }, out({ uploader: 'X', provenance: 'third-party', durationSec: 1, url: '' })).ok).toBe(false);
    expect(checkExpectation({ kind: 'recording-length', sec: 413, tol: 0.02 }, out({ uploader: 'X', durationSec: 257.7, url: '' })).ok).toBe(false);
    expect(checkExpectation({ kind: 'recording-length', sec: 413, tol: 0.02, allowNone: true }, out(null)).ok).toBe(true);
    expect(checkExpectation({ kind: 'recording-uploader-slug-not', slugs: ['some-cover-band'] }, out({ uploader: 'X', durationSec: 1, url: 'https://soundcloud.com/some-cover-band/song' })).ok).toBe(false);
    expect(checkExpectation({ kind: 'recording-none-message', pattern: 'protected' }, out(null)).ok).toBe(true);
    expect(checkExpectation({ kind: 'recording-verdict-not', verdicts: ['ok'] }, out(null)).ok).toBe(true);
    const plainOk = out({ uploader: 'Some Label', durationSec: 1, url: '' });
    (plainOk.report as unknown as { overall: Record<string, string> }).overall.recording = 'ok';
    expect(checkExpectation({ kind: 'recording-verdict-not', verdicts: ['ok'] }, plainOk).ok).toBe(false);
    expect(checkExpectation({ kind: 'recording-not-ok-unless-artist' }, plainOk).ok).toBe(false);
    const artistOk = out({ uploader: 'The Testers', provenance: 'artist', durationSec: 1, url: '' });
    (artistOk.report as unknown as { overall: Record<string, string> }).overall.recording = 'ok';
    expect(checkExpectation({ kind: 'recording-not-ok-unless-artist' }, artistOk).ok).toBe(true);
    // The primary take, or the artist's own other cut labelled as one.
    const otherCut = out({ uploader: 'The Testers', provenance: 'artist', durationSec: 430, url: '' });
    (otherCut.report as unknown as { overall: Record<string, string> }).overall.recording = 'ok-other-cut';
    expect(checkExpectation({ kind: 'recording-length-or-artist-other-cut', sec: 413, tol: 0.02 }, otherCut).ok).toBe(true);
    (otherCut.report as unknown as { overall: Record<string, string> }).overall.recording = 'ok';
    expect(checkExpectation({ kind: 'recording-length-or-artist-other-cut', sec: 413, tol: 0.02 }, otherCut).ok).toBe(false);
    expect(checkExpectation({ kind: 'recording-length-or-artist-other-cut', sec: 413, tol: 0.02 }, out({ uploader: 'Fan', provenance: 'third-party', durationSec: 412.3, url: '' })).ok).toBe(true);
  });
  it('checks the transpose a page shows, the controls and a refused request', () => {
    expect(checkExpectation({ kind: 'chords-when-synced', displayTranspose: -4 }, out(null)).ok).toBe(true);
    expect(checkExpectation({ kind: 'chords-when-synced', displayTranspose: 0 }, out(null)).ok).toBe(false);
    // synced at the right transpose; synced at another; unsynced with a named gate, or with none.
    expect(checkExpectation({ kind: 'chords-transpose', displayTranspose: -4 }, out(null)).ok).toBe(true);
    expect(checkExpectation({ kind: 'chords-transpose', displayTranspose: 0 }, out(null)).ok).toBe(false);
    const unsynced = (gates: unknown[]) => ({ report: { overall: { chords: 'unsynced' }, stages: { recording: { measurements: {} }, chords: { measurements: { displayTranspose: -4 }, gates } } } }) as unknown as Outcome;
    expect(checkExpectation({ kind: 'chords-transpose', displayTranspose: -4 }, unsynced([{ name: 'fit − evenlySpread', ok: false }])).ok).toBe(true);
    expect(checkExpectation({ kind: 'chords-transpose', displayTranspose: -4 }, unsynced([])).ok).toBe(false);
    expect(checkExpectation({ kind: 'tab-controls-refused', controls: ['x1.02', 'cross-song'] }, out(null, { controls: { 'x1.02': { confirmed: false, detail: '' }, 'cross-song': { confirmed: true, detail: 'all ok' } } })).ok).toBe(false);
    expect(checkExpectation({ kind: 'request-refused', pattern: 'not "The Testers' }, { error: 'The chord sheet linked is "X – Y", not "The Testers – Made Up"' }).ok).toBe(true);
    expect(checkExpectation({ kind: 'request-refused', pattern: 'not' }, out(null)).ok).toBe(false);
  });
});
