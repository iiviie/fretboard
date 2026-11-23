import { describe, expect, it } from 'vitest';
import { loose, otherPerformer, rankCandidates, scoreCandidates, titleRejection } from '../sourcePick';
import { chooseRecording, judgeProbe, noneMessage, type RecProbe } from './recording';
import type { KnownVersion } from './reference';
import { check, gate, overallOf, skipped, stageStatus, type StageReport } from './report';
import { finalizeRecording } from './judge';

// Made-up artists, songs and uploads only.
const A = 'The Testers';
const T = 'Made Up Song';

describe('recording titles', () => {
  it('folds fancy Unicode, small capitals and accents', () => {
    expect(loose('𝙈𝙖𝙙𝙚 𝙐𝙥 (𝙨𝙥𝙚𝙚𝙙 𝙪𝙥)')).toBe('made up speed up');
    expect(loose('ꜱʟᴏᴡᴇᴅ')).toBe('slowed');
    expect(loose('Ｍａｄｅ — Úp')).toBe('made up');
  });
  it('rejects what a title adds, as whole words', () => {
    expect(titleRejection('The Testers - Made Up Song (Remix)', A, T)).toMatch(/^remix/);
    expect(titleRejection('Made Up Song (𝐬𝐥𝐨𝐰𝐞𝐝 + 𝐫𝐞𝐯𝐞𝐫𝐛)', A, T)).toMatch(/^speed/);
    expect(titleRejection('made up song [ꜱᴘᴇᴅ ᴜᴘ]', A, T)).toMatch(/^speed/);
    expect(titleRejection('Made Up Song (Some DJ Flip)', A, T)).toMatch(/^remix/);
    expect(titleRejection('Made Up Song (Someone Remodel)', A, T)).toMatch(/^remix/);
    expect(titleRejection('Made Up Song x Other Tune', A, T)).toMatch(/^mashup/);
    expect(titleRejection('Made Up Song (Drop B)', A, T)).toMatch(/^retuned/);
    expect(titleRejection('Made Up Song Vinyl', A, T)).toMatch(/^version/);
    expect(titleRejection('Made Up Song (Electric Version)', A, T)).toMatch(/^version/);
    expect(titleRejection('made up song (skip a minute)', A, T)).toMatch(/^not the song/);
    expect(titleRejection('Made Up Song (Nightcore)', A, T)).toMatch(/^speed/);
    expect(titleRejection('The Testers made up song type beat - Some Producer', A, T)).toMatch(/^not the song/);
    // Words that merely contain a rejected word are fine.
    expect(titleRejection('Made Up Song (Oliver Edition) discover', A, T)).toBeNull();
    expect(titleRejection('The Testers - Made Up Song', A, T)).toBeNull();
    // The song's own name may hold such a word.
    expect(titleRejection('The Testers - Live Remix Forever', A, 'Live Remix Forever')).toBeNull();
    expect(titleRejection('The Testers - Live Remix Forever (Live)', A, 'Live Remix Forever')).toMatch(/^live/);
  });
  it('spots another performer credited first', () => {
    expect(otherPerformer('Cover Band - Made Up Song (The Testers)', A, T)).toMatch(/another performer/);
    expect(otherPerformer('The Testers - Made Up Song', A, T)).toBeNull();
    expect(otherPerformer('Made Up Song - The Testers', A, T)).toBeNull();
    expect(otherPerformer('Testers- Made up song', A, T)).toBeNull();
    // No credit for the artist anywhere: just an odd title, left to the length and the probe.
    expect(otherPerformer('made up song - someone else', A, T)).toBeNull();
  });
});

const V = (d: number, source: KnownVersion['source'] = 'songsterr'): KnownVersion => ({ source, kind: 'v', durationSec: d, count: 1, labels: [] });

describe('ranking before download', () => {
  const hits = [
    { title: 'Made Up Song', uploader: 'fan1', duration: 190, url: 'api/1', webpage_url: 'p/1' },
    { title: 'The Testers - Made Up Song', uploader: 'fan2', duration: 201, url: 'api/2', webpage_url: 'p/2' },
    { title: 'Made Up Song (Remix)', uploader: 'The Testers', duration: 200, url: 'api/3', webpage_url: 'p/3' },
    { title: 'Made Up Song', uploader: 'The Testers', duration: 230, url: 'api/4', webpage_url: 'p/4' },
    { title: 'Another Song', uploader: 'fan3', duration: 200, url: 'api/5', webpage_url: 'p/5' },
  ];
  it('puts a length that matches a known version first, the rest to the back, not out', () => {
    const r = rankCandidates(scoreCandidates(hits, A, T), [V(200)]);
    expect(r.map((h) => [h.url, h.rank])).toEqual([
      ['p/2', 1],
      ['p/1', 2],
      ['p/3', null],
      ['p/5', null],
      ['p/4', null],
    ]);
    // 230 s is 15% from the only known version: neither the song nor an unlisted cut, not downloaded.
    expect(r.find((h) => h.url === 'p/4')?.skipped).toMatch(/\+15%/);
    expect(r[0].versionMatch).toMatchObject({ durationSec: 200, off: 0.005 });
  });
  it('falls back to the score with no known versions, and tries any length', () => {
    const r = rankCandidates(scoreCandidates(hits, A, T), []);
    expect(r[0].url).toBe('p/4');
  });
});

const probe = (durationSec: number, tuning = 0.02): RecProbe => ({ durationSec, tuningOffsetSemitones: tuning, rmsDb: -12, peak: 0.9, clipFraction: 0, silentFraction: 0, longestInnerSilenceSec: 0 });

describe('judging a downloaded candidate', () => {
  it('passes a known length, and nothing else outright', () => {
    expect(judgeProbe(probe(201), 'x', [V(200)]).passes).toBe(true);
    // Off concert pitch with a matching length: the recording's own pitch, not a doctored copy.
    const off = judgeProbe(probe(201, 0.19), 'x', [V(200)]);
    expect(off).toMatchObject({ passes: true, inTune: false });
    expect(off.why).toMatch(/off concert pitch/);
    // Off pitch with no length match still marks a sped-up copy (it can't be an unlisted cut).
    expect(judgeProbe(probe(193, 0.19), 'x', [V(200)])).toMatchObject({ passes: false, couldBeUnlistedCut: false });
    const cut = judgeProbe(probe(193), 'x', [V(200)]);
    expect(cut).toMatchObject({ passes: false, couldBeUnlistedCut: true, nearestOff: -0.035 });
    expect(judgeProbe(probe(150), 'x', [V(200)]).couldBeUnlistedCut).toBe(false);
  });
  it('takes a sane, in-tune file when no version is known (the build calls it unverified)', () => {
    expect(judgeProbe(probe(150), 'x', []).passes).toBe(true);
  });
});

describe('choosing the recording', () => {
  const ranked = rankCandidates(
    scoreCandidates(
      [
        { title: 'Made Up Song', uploader: 'fan1', duration: 201, url: 'u1' },
        { title: 'Made Up Song', uploader: 'fan2', duration: 200, url: 'u2' },
        { title: 'Made Up Song', uploader: 'fan3', duration: 199, url: 'u3' },
        { title: 'Made Up Song', uploader: 'fan4', duration: 202, url: 'u4' },
        { title: 'Made Up Song', uploader: 'fan5', duration: 200, url: 'u5' },
        { title: 'Made Up Song (Remix)', uploader: 'fan6', duration: 200, url: 'u6' },
      ],
      A,
      T,
    ),
    [V(200)],
  );
  const deps = (measured: Record<string, RecProbe>, content?: Record<string, string[]>) => {
    const fetched: string[] = [];
    return {
      fetched,
      deps: {
        fetch: async (h: { url: string }) => (fetched.push(h.url), { file: `/f/${h.url}`, sha256: h.url }),
        probe: async (_f: string, sha: string) => measured[sha],
        ...(content ? { content: async (h: { url: string }) => content[h.url] ?? [] } : {}),
      },
    };
  };
  it('ranks equal scores by closeness to a known version', () => {
    expect(ranked.map((h) => h.url)).toEqual(['u2', 'u5', 'u1', 'u3', 'u4', 'u6']);
  });
  it('takes the first that passes, in rank order, and records why for every candidate', async () => {
    const { fetched, deps: d } = deps({ u2: probe(190, 0.2), u5: probe(200), u1: probe(199) });
    const c = await chooseRecording(ranked, [V(200)], d);
    expect(c.chosen?.hit.url).toBe('u5');
    expect(fetched).toEqual(['u2', 'u5']);
    const by = Object.fromEntries(c.candidates.map((x) => [x.url, x.decision]));
    expect(by.u2).toMatch(/^probe failed: out of tune/);
    expect(by.u5).toMatch(/^chosen/);
    expect(by.u1).toMatch(/^not tried: rank 2 was taken/);
    expect(by.u6).toMatch(/^not tried: remix/);
  });
  it('downloads at most 4', async () => {
    const bad = probe(150);
    const { fetched, deps: d } = deps({ u2: bad, u5: bad, u1: bad, u3: bad, u4: probe(200) });
    const c = await chooseRecording(ranked, [V(200)], d);
    expect(fetched.length).toBe(4);
    expect(c.chosen).toBeNull();
    expect(c.candidates.find((x) => x.url === 'u4')?.decision).toMatch(/only the first 4/);
    expect(c.message).toMatch(/No recording of this song matching its known length \(3:20\)/);
    expect(c.message).toMatch(/--audio/);
  });
  it("takes the artist's own unlisted cut only when its content passes, the best evidence first", async () => {
    const m = { u2: probe(193), u5: probe(207), u1: probe(150), u3: probe(150) };
    // Third-party uploads (fan accounts) are never unlisted cuts, whatever their content.
    const fans = await chooseRecording(ranked, [V(200)], deps(m, { u2: ['chords pass', 'tab passes'], u5: ['tab passes'] }).deps);
    expect(fans.chosen).toBeNull();
    expect(fans.candidates.find((x) => x.url === 'u2')?.decision).toMatch(/not eligible as an unlisted cut: a third-party upload/);
    const own = ranked.map((h) => ({ ...h, provenance: 'artist' as const }));
    const none = await chooseRecording(own, [V(200)], deps(m, {}).deps);
    expect(none.chosen).toBeNull();
    const one = await chooseRecording(own, [V(200)], deps(m, { u5: ['tab passes every gate'] }).deps);
    expect(one.chosen?.hit.url).toBe('u5');
    const two = await chooseRecording(own, [V(200)], deps(m, { u2: ['chords pass', 'tab passes'], u5: ['tab passes'] }).deps);
    expect(two.chosen?.hit.url).toBe('u2');
    expect(two.candidates.find((x) => x.url === 'u5')?.decision).toMatch(/also an unlisted cut/);
    // Without a content check (the app's findSource), no unlisted cut is taken.
    expect((await chooseRecording(own, [V(200)], deps(m).deps)).chosen).toBeNull();
  });
  it('says plainly what was found when nothing qualifies', () => {
    const msg = noneMessage([{ title: 'Made Up Song (Flip)', uploader: 'x', url: 'u', durationSec: 120, score: 1, chosen: false, rejected: 'remix: "flip"' }], [V(324, 'youtube'), V(323, 'musicbrainz')]);
    expect(msg).toMatch(/5:23, 5:24/);
    expect(msg).toMatch(/1 of them is not the original \(remix\)/);
    // It names where the results came from, and what the site needs (no claim that YouTube is blocked).
    expect(msg).toMatch(/SoundCloud had 1 result;/);
    expect(msg).toMatch(/The site plays a recording only from a YouTube video that can be embedded/);
    expect(msg).not.toMatch(/blocked/);
  });
});

describe('verdicts without a recording, or with the requester\'s', () => {
  const st = (gates: StageReport['gates'], m: Record<string, unknown> = {}): StageReport => ({ status: stageStatus(gates), measurements: m, gates, message: '', seconds: 0 });
  it('leaves chords and tab unsynced (playable with the synth), not none', () => {
    const o = overallOf({ reference: st([]), recording: skipped('none'), chords: skipped('x', true), tab: skipped('no tab'), stems: skipped('x') });
    expect([o.recording, o.chords, o.tab, o.stems]).toEqual(['none', 'unsynced', 'none', 'none']);
  });
  it("labels a failing requester recording unverified, never fail, keeping its gates", () => {
    const rec = () => st([check('matches a known version', '150 s', false, 'within 2%', ''), gate('tuning offset |semitones|', 0.3, '<', 0.12, '')], { nearestVersion: { off: -0.25 } });
    const a = rec();
    expect(finalizeRecording(a, undefined, undefined)).toBe('fail');
    const b = rec();
    expect(finalizeRecording(b, undefined, undefined, undefined, true)).toBe('unverified');
    expect(b.gates.every((g) => g.ok === false && g.severity === 'soft' && g.caveat === 'requester')).toBe(true);
    expect(b.message).toMatch(/requester supplied/);
    // With the sheet's key not fitting either: most likely another song, said so.
    const c2 = rec();
    const wrongKey = st([check('scan best = sounding shift', '+5 vs 0', false, '', '')]);
    finalizeRecording(c2, wrongKey, undefined, undefined, true);
    expect(c2.message).toMatch(/looks like a different song than the chord sheet and tab/);
    const chords = st([check('scan best', 0, true, '', '')]);
    expect(overallOf({ reference: st([]), recording: b, chords, tab: skipped('x'), stems: skipped('x') }).chords).toBe('synced');
  });
});

describe('the primary version and the key check', () => {
  it('ranks a match to the version most sources agree on above a secondary one', async () => {
    const { primaryVersions } = await import('./reference');
    const versions = [V(420, 'songsterr'), V(414.5, 'youtube'), V(413.3, 'musicbrainz'), V(255.7, 'musicbrainz'), V(560, 'musicbrainz')];
    expect(primaryVersions(versions).map((v) => v.durationSec).sort()).toEqual([413.3, 414.5, 420]);
    const r = rankCandidates(scoreCandidates([{ title: 'Made Up Song', uploader: 'fan1', duration: 257.7, url: 'edit' }, { title: 'Made Up Song', uploader: 'fan2', duration: 412.3, url: 'album' }], A, T), versions);
    expect(r.map((h) => [h.url, h.versionMatch?.primary])).toEqual([['album', true], ['edit', false]]);
    expect(judgeProbe(probe(257.7), 'x', versions).why).toMatch(/secondary version/);
  });
  const ranked = rankCandidates(scoreCandidates([{ title: 'Made Up Song', uploader: 'fan1', duration: 200, url: 'u1' }, { title: 'Made Up Song', uploader: 'fan2', duration: 201, url: 'u2' }, { title: 'Made Up Song', uploader: 'fan3', duration: 199, url: 'u3' }], A, T), [V(200)]);
  const deps = (keys: Record<string, number>, vouch?: number) => ({
    fetch: async (h: { url: string }) => ({ file: h.url, sha256: h.url }),
    probe: async () => probe(200),
    keyCheck: async (h: { url: string }) => ({ sheetShift: 6, scanShift: keys[h.url], margin: 0.1 }),
    sheetVouch: async (shift: number) => (shift === vouch ? 'another version' : null),
  });
  it('passes over a recording in another key than the sheet, for one in the sheet\'s key', async () => {
    const c = await chooseRecording(ranked, [V(200)], deps({ u1: 2, u2: 6, u3: 6 }));
    expect(c.chosen?.hit.url).toBe('u2');
    expect(c.candidates.find((x) => x.url === 'u1')?.decision).toMatch(/probably another performance/);
  });
  it("keeps the primary-length upload when another version of the sheet sounds in its key (the requested sheet is in other shapes)", async () => {
    // u1 matches the primary length and fits -4 against a sheet declaring 0; another version vouches.
    const versions = [V(181.5, 'musicbrainz'), V(181, 'youtube'), V(170.8, 'musicbrainz')];
    const r = rankCandidates(scoreCandidates([{ title: 'Made Up Song', uploader: 'fan1', duration: 179.7, url: 'right' }, { title: 'Made Up Song', uploader: 'fan2', duration: 172.1, url: 'edit' }], A, T), versions);
    const d = (vouch: number | null) => ({
      fetch: async (h: { url: string }) => ({ file: h.url, sha256: h.url }),
      probe: async (f: string) => probe(f === 'right' ? 179.7 : 172.1),
      keyCheck: async (h: { url: string }) => (h.url === 'right' ? { sheetShift: 0, scanShift: -4, margin: 0.062 } : { sheetShift: 0, scanShift: -3, margin: 0.033 }),
      sheetVouch: async (shift: number) => (shift === vouch ? 'v2 sounds in this key' : null),
    });
    const kept = await chooseRecording(r, versions, d(8));
    expect(kept.chosen?.hit.url).toBe('right');
    expect(kept.chosen?.keyCheck?.vouchedBy).toMatch(/requested sheet is written in other shapes/);
    // Not vouched: the right one is passed over on its key, and the edit, whose key is only
    // inconclusive (margin under 0.05), doesn't win by default.
    const none = await chooseRecording(r, versions, d(null));
    expect(none.chosen).toBeNull();
    expect(none.candidates.find((x) => x.url === 'edit')?.decision).toMatch(/^not taken: its key is inconclusive/);
    // With no primary-length upload passed over, an inconclusive key is taken, and said to be inconclusive.
    const alone = await chooseRecording(r.filter((h) => h.url === 'edit'), versions, d(null));
    expect(alone.chosen?.hit.url).toBe('edit');
    expect(alone.candidates[0].decision).toMatch(/its key is inconclusive/);
  });
  it('takes another key only when something independent vouches for it, else none', async () => {
    const none = await chooseRecording(ranked.slice(0, 1), [V(200)], deps({ u1: 2 }));
    expect(none.chosen).toBeNull();
    expect(none.message).toMatch(/different key from the song's chord sheet/);
    const two = await chooseRecording(ranked, [V(200)], deps({ u1: 2, u2: 2, u3: 9 }));
    expect(two.chosen?.keyCheck?.vouchedBy).toMatch(/2 different uploads/);
    const sheet = await chooseRecording(ranked.slice(0, 1), [V(200)], deps({ u1: 2 }, 2));
    expect(sheet.chosen?.keyCheck?.vouchedBy).toMatch(/another version of the sheet/);
  });
});

describe('protected uploads', () => {
  it("don't use up the downloads and are named in the message", async () => {
    const ranked = rankCandidates(scoreCandidates([1, 2, 3, 4, 5].map((i) => ({ title: 'Made Up Song', uploader: 'The Testers', duration: 200, url: `u${i}` })), A, T), [V(200)]);
    const fetched: string[] = [];
    const c = await chooseRecording(ranked, [V(200)], {
      fetch: async (h) => {
        fetched.push(h.url);
        if (h.url !== 'u5') throw new Error('yt-dlp failed: ERROR: [soundcloud] 1: This video is DRM protected');
        return { file: h.url, sha256: h.url };
      },
      probe: async () => probe(150),
    });
    expect(fetched).toEqual(['u1', 'u2', 'u3', 'u4', 'u5']);
    expect(c.message).toMatch(/the artist's own uploads are protected \(DRM\)/);
    expect(c.message).not.toMatch(/none was close enough/);
  });
});

describe('what an upload says about itself', () => {
  it('reads description, genre, tags and slugs with the title vocabulary', async () => {
    const { metadataRejection, provenanceOf } = await import('../sourcePick');
    const base = { title: 'Made Up Song', uploader: 'Someone', duration: 200, url: 'api/1', webpage_url: 'https://soundcloud.com/someone/made-up-song' };
    expect(metadataRejection({ ...base, description: "Here's my cover of a favourite" }, A, T)).toMatch(/^cover \(description\)/);
    expect(metadataRejection({ ...base, genre: 'Cover' }, A, T)).toMatch(/^cover \(genre\)/);
    expect(metadataRejection({ ...base, tags: ['Indie', 'Testers Covers'] }, A, T)).toMatch(/^cover \(tags\)/);
    expect(metadataRejection({ ...base, uploader_url: 'https://soundcloud.com/acoustic-covers-daily' }, A, T)).toMatch(/^cover \(account\)/);
    expect(metadataRejection({ ...base, webpage_url: 'https://soundcloud.com/x/made-up-song-nightcore' }, A, T)).toMatch(/^speed \(permalink\)/);
    // Words merely containing a rejected word, and the song's own words, are fine.
    expect(metadataRejection({ ...base, description: 'Discover the new album', genre: 'Rock', tags: ['Covered Bridge Records'.replace('Covered', 'Coverage')] }, A, T)).toBeNull();
    expect(provenanceOf({ uploader: 'The Testers', uploader_url: 'https://soundcloud.com/x' }, A).provenance).toBe('artist');
    expect(provenanceOf({ uploader: 'Some Label', uploader_url: 'https://soundcloud.com/thetestersofficial' }, A).provenance).toBe('artist');
    expect(provenanceOf({ uploader: 'Some Label', uploader_url: 'https://soundcloud.com/some-label' }, A)).toEqual({ provenance: 'third-party', uploaderSlug: 'some-label' });
    expect(provenanceOf({ uploader: 'Theory Band', uploader_url: 'https://soundcloud.com/theoryband' }, 'Theory').provenance).toBe('artist');
  });
  it('treats "Song (Artist)" by someone else as another performer', () => {
    const s = scoreCandidates(
      [
        { title: 'Made Up Song (The Testers)', uploader: 'A Fan', duration: 200, url: 'a' },
        { title: 'Made Up Song (The Testers)', uploader: 'The Testers', duration: 200, url: 'b' },
      ],
      A,
      T,
    );
    expect(s.find((x) => x.url === 'a')?.rejected).toMatch(/another performer/);
    expect(s.find((x) => x.url === 'b')?.rejected).toBeUndefined();
  });
});

describe('known versions', () => {
  it('weighs releases, not sources: a tab length alone never outvotes many releases', async () => {
    const { primaryVersions } = await import('./reference');
    const v = [V(175.2, 'songsterr'), { ...V(175, 'musicbrainz'), count: 1 }, { ...V(181.5, 'musicbrainz'), count: 10 }, { ...V(181, 'youtube'), count: 2 }];
    expect(primaryVersions(v).map((x) => x.durationSec).sort()).toEqual([181, 181.5]);
  });
  it('leaves out DJ-mix and remix-compilation lengths, and a lone requester link', async () => {
    const { knownVersions } = await import('./reference');
    const v = knownVersions([
      {
        source: 'musicbrainz',
        what: '',
        durationSec: 200,
        items: [
          { durationSec: 200, kind: 'recording', label: 'Album' },
          { durationSec: 201, kind: 'recording', label: 'Best Of' },
          { durationSec: 72, kind: 'recording (part of “Hits” DJ‐mix)', label: 'Hits' },
          { durationSec: 242, kind: 'recording', label: 'Afro House Pop, Vol.25' },
        ],
      },
      { source: 'youtube', what: '', durationSec: 300, items: [{ durationSec: 300, kind: 'requester link', label: 'x' }] },
    ]);
    expect(v.map((x) => x.durationSec)).toEqual([200.5]);
  });
});

describe('YouTube', () => {
  it("says whose channel it is: Topic, VEVO, or the artist's own name; anything else is third-party", async () => {
    const { youtubeChannelProvenance } = await import('../sourcePick');
    expect(youtubeChannelProvenance('The Testers - Topic', 'The Testers')).toEqual({ provenance: 'artist', kind: 'topic' });
    expect(youtubeChannelProvenance('Testers - Topic', 'The Testers')).toEqual({ provenance: 'artist', kind: 'topic' });
    expect(youtubeChannelProvenance('TheTestersVEVO', 'The Testers')).toEqual({ provenance: 'artist', kind: 'vevo' });
    expect(youtubeChannelProvenance('testersVEVO', 'The Testers')).toEqual({ provenance: 'artist', kind: 'vevo' });
    expect(youtubeChannelProvenance('The Testers', 'The Testers', true)).toEqual({ provenance: 'artist', kind: 'channel' });
    expect(youtubeChannelProvenance('The Testers Official', 'The Testers', true)).toEqual({ provenance: 'artist', kind: 'channel' });
    // A name form without YouTube's verified mark: anyone could have taken that name.
    expect(youtubeChannelProvenance('The Testers', 'The Testers')).toEqual({ provenance: 'third-party', kind: null });
    expect(youtubeChannelProvenance('The Testers Music', 'The Testers', false)).toEqual({ provenance: 'third-party', kind: null });
    expect(youtubeChannelProvenance('Other Band - Topic', 'The Testers')).toEqual({ provenance: 'third-party', kind: null });
    expect(youtubeChannelProvenance('Testers Fan Covers', 'The Testers')).toEqual({ provenance: 'third-party', kind: null });
    expect(youtubeChannelProvenance('OtherVEVO', 'The Testers')).toEqual({ provenance: 'third-party', kind: null });
    expect(youtubeChannelProvenance('Made Up Label', 'The Testers')).toEqual({ provenance: 'third-party', kind: null });
  });
  it("tells YouTube refusing the network from a video that's gone", async () => {
    const { isYouTubeRefusal, isYouTube } = await import('../audio');
    expect(isYouTubeRefusal("ERROR: [youtube] abc: Sign in to confirm you’re not a bot. Use --cookies-from-browser")).toBe(true);
    expect(isYouTubeRefusal("ERROR: [youtube] abc: Sign in to confirm you're not a bot")).toBe(true);
    expect(isYouTubeRefusal('ERROR: [youtube] abc: Video unavailable. This video has been removed by the uploader')).toBe(false);
    expect(isYouTubeRefusal('ERROR: [youtube] abc: Private video')).toBe(false);
    for (const u of ['https://www.youtube.com/watch?v=abc', 'https://youtu.be/abc', 'https://music.youtube.com/watch?v=abc']) expect(isYouTube(u)).toBe(true);
    expect(isYouTube('https://soundcloud.com/a/b')).toBe(false);
  });
});

describe('YouTube as a searched source', () => {
  const yt = (url: string, uploader: string, title: string, duration: number, description = '') => ({ source: 'youtube' as const, url, webpage_url: url, uploader, title, duration, description, channel_id: `c-${uploader}`, channel_is_verified: true });
  const sc = (url: string, uploader: string, title: string, duration: number) => ({ url, uploader, title, duration });
  const versions = [V(200, 'musicbrainz'), V(201, 'youtube'), V(230, 'musicbrainz')];
  it("ranks the artist's release audio, own audio and official video before anyone else's upload", () => {
    const hits = [
      sc('sc-fan', 'fan', 'Made Up Song', 200),
      yt('yt-fan', 'Some Fan', 'The Testers - Made Up Song (lyrics)', 200),
      yt('yt-video', 'The Testers', 'The Testers - Made Up Song (Official Music Video)', 230),
      yt('yt-audio', 'TheTestersVEVO', 'The Testers - Made Up Song (Official Audio)', 200),
      yt('yt-topic', 'The Testers - Topic', 'Made Up Song', 200, 'Provided to YouTube by Made Up Records Made Up Song · The Testers'),
    ];
    const r = rankCandidates(scoreCandidates(hits, A, T), versions);
    expect(r.slice(0, 3).map((h) => h.url)).toEqual(['yt-topic', 'yt-audio', 'yt-video']);
    // Third parties on either site rank together (here by score: the YouTube title names the artist).
    expect(r.slice(3).map((h) => h.url).sort()).toEqual(['sc-fan', 'yt-fan']);
    expect(r.map((h) => h.sourceTier)).toEqual([0, 1, 2, 3, 3]);
    expect(r.find((h) => h.url === 'yt-video')?.versionMatch?.primary).toBe(false); // the video's own cut
  });
  it("screens a third party's YouTube upload by its description too, the artist's own by its title only", () => {
    const s = scoreCandidates([yt('a', 'The Testers', 'Made Up Song', 200, 'Also listen to the remix and our live cover of another song'), yt('b', 'Some Fan', 'Made Up Song', 200, 'my acoustic cover')], A, T);
    expect(s.find((h) => h.url === 'a')?.rejected).toBeUndefined();
    expect(s.find((h) => h.url === 'b')?.rejected).toMatch(/cover/);
    expect(scoreCandidates([yt('c', 'The Testers', 'Made Up Song (Live)', 200)], A, T)[0].rejected).toMatch(/live/);
  });
  it("falls back to SoundCloud when YouTube refuses the network, without using up the downloads", async () => {
    const { YouTubeRefused } = await import('../audio');
    const r = rankCandidates(scoreCandidates([yt('yt1', 'The Testers - Topic', 'Made Up Song', 200, 'Provided to YouTube by X'), yt('yt2', 'TheTestersVEVO', 'Made Up Song (Official Audio)', 200), sc('sc1', 'fan', 'Made Up Song', 200)], A, T), versions);
    const fetched: string[] = [];
    const c = await chooseRecording(r, versions, {
      fetch: async (h) => {
        fetched.push(h.url);
        if (h.url.startsWith('yt')) throw new YouTubeRefused('Sign in to confirm you’re not a bot');
        return { file: h.url, sha256: h.url };
      },
      probe: async () => probe(200),
    }, 1);
    expect(fetched).toEqual(['yt1', 'sc1']);
    expect(c.chosen?.hit.url).toBe('sc1');
    expect(c.candidates.find((x) => x.url === 'yt1')?.decision).toMatch(/YouTube is refusing downloads from this network/);
    expect(c.candidates.find((x) => x.url === 'yt2')?.decision).toMatch(/YouTube is refusing/);
  });
});

describe('only a YouTube video that can be embedded', () => {
  const yt = (url: string, uploader: string, title: string, duration: number, description = '') => ({ source: 'youtube' as const, url, webpage_url: url, uploader, title, duration, description, channel_id: `c-${uploader}`, channel_is_verified: true });
  const sc = (url: string, uploader: string, title: string, duration: number) => ({ url, uploader, title, duration });
  const versions = [V(200, 'musicbrainz'), V(201, 'youtube')];
  const W = (id: string) => `https://www.youtube.com/watch?v=${id.padEnd(11, '0')}`;

  it('skips a SoundCloud upload and a video its owner won’t let be embedded, without using up the downloads', async () => {
    const { embedVerdict } = await import('../embed');
    const r = rankCandidates(
      scoreCandidates([yt(W('topic'), 'The Testers - Topic', 'Made Up Song', 200, 'Provided to YouTube by X'), sc('https://soundcloud.com/thetesters/made-up-song', 'The Testers', 'Made Up Song', 200), yt(W('fan'), 'Some Fan', 'The Testers - Made Up Song', 200)], A, T),
      versions,
    );
    const status: Record<string, number> = { [W('topic')]: 401, [W('fan')]: 200 };
    const fetched: string[] = [];
    const c = await chooseRecording(r, versions, {
      embeddable: async (h) => embedVerdict(h.url, { oembedStatus: status[h.url] ?? 200 }),
      fetch: async (h) => (fetched.push(h.url), { file: h.url, sha256: h.url }),
      probe: async () => probe(200),
    }, 1);
    expect(fetched).toEqual([W('fan')]);
    expect(c.chosen?.hit.url).toBe(W('fan'));
    expect(c.candidates.find((x) => x.url === W('topic'))?.decision).toMatch(/^not tried: the video’s owner doesn’t allow it to be played on other sites/);
    expect(c.candidates.find((x) => /soundcloud/.test(x.url))?.decision).toMatch(/^not tried: it isn’t a YouTube video/);
  });

  it('a video yt-dlp says can’t play embedded is not tried either', async () => {
    const { NotEmbeddable } = await import('./recording');
    const r = rankCandidates(scoreCandidates([yt(W('a'), 'The Testers - Topic', 'Made Up Song', 200, 'Provided to YouTube by X'), yt(W('b'), 'TheTestersVEVO', 'Made Up Song (Official Audio)', 200)], A, T), versions);
    const c = await chooseRecording(r, versions, {
      embeddable: async () => ({ embeddable: true }),
      fetch: async (h) => {
        if (h.url === W('a')) throw new NotEmbeddable();
        return { file: h.url, sha256: h.url };
      },
      probe: async () => probe(200),
    }, 1);
    expect(c.chosen?.hit.url).toBe(W('b'));
    expect(c.candidates[0].decision).toMatch(/^not tried: the video’s owner doesn’t allow/);
  });

  it('none that can be embedded: no recording, and the message says the site needs one', async () => {
    const r = rankCandidates(scoreCandidates([yt(W('a'), 'The Testers - Topic', 'Made Up Song', 200, 'Provided to YouTube by X'), sc('https://soundcloud.com/x/made-up-song', 'fan', 'Made Up Song', 200)], A, T), versions);
    const c = await chooseRecording(r, versions, {
      embeddable: async (h) => (/youtube/.test(h.url) ? { embeddable: false, why: 'the video’s owner doesn’t allow it to be played on other sites (embedding is off)' } : { embeddable: false, why: 'it isn’t a YouTube video, and the site plays a recording only from its YouTube video, embedded in the page' }),
      fetch: async () => {
        throw new Error('nothing should be downloaded');
      },
      probe: async () => probe(200),
    });
    expect(c.chosen).toBeNull();
    expect(c.message).toMatch(/YouTube had 1 and SoundCloud had 1 results/);
    expect(c.message).toMatch(/2 can’t be played on the site/);
    expect(c.message).toMatch(/only from a YouTube video that can be embedded; without one the chords and tab play with the synth/);
    expect(c.message).not.toMatch(/none was close enough/);
  });
});

describe('official videos', () => {
  it('are told by their title in other languages too, or a description that opens by saying so', async () => {
    const { sourceTierOf } = await import('../sourcePick');
    const y = (title: string, description = '') => sourceTierOf({ source: 'youtube', title, description, uploader: 'The Testers' }, 'artist');
    expect(y('The Testers | Made Up Song [1983] [Offizielles HD Musikvideo]')).toBe(2);
    expect(y('The Testers - Made Up Song', 'REMASTERED IN HD! Official Music Video for Made Up Song')).toBe(2);
    expect(y('The Testers - Made Up Song (Official Audio)', 'Listen now. Watch the official music video: https://…')).toBe(1);
    expect(y('Made Up Song', 'Provided to YouTube by Made Up Records')).toBe(0);
  });
});
