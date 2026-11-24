import { describe, expect, it } from 'vitest';
import { canonicalJson, PIPELINE, recipeHash, validateRecipe, type Recipe, type ReferenceSource } from './recipe';
import { consensus, knownVersions, largestCluster, matchVersion, musicbrainzReference, referenceOf, tempoMapLength, youtubeReference } from './reference';
import { tempoGate } from './tempo';
import { banded, check, comparisonTable, gate, overallOf, reportTable, stageStatus, type Report, type StageReport } from './report';
import { contentPasses, finalizeRecording, tabGates } from './judge';
import { appChordsPick, findSourcePick, scoreCandidates } from './select';
import { declaredShift, headerHints, tuningOffset } from './sheetShift';

// Made-up songs only: no real lyrics or tabs anywhere in these fixtures.
const recipe = (): Recipe => ({
  pipeline: PIPELINE,
  requested: { artist: 'The Testers', title: 'Made Up Song' },
  canonical: { artist: 'The Testers', title: 'Made Up Song', id: 'the-testers-made-up-song' },
  reference: { durationSec: 200, bpm: 120, sources: [{ source: 'songsterr', what: 'songsterr 1 tempo map', durationSec: 199, bpm: 120 }] },
  recording: {
    url: 'https://soundcloud.com/testers/made-up-song',
    title: 'Made Up Song',
    uploader: 'The Testers',
    durationSec: 201,
    sha256: 'a'.repeat(64),
    chosenBecause: 'cached',
    candidatesConsidered: [{ title: 'Made Up Song', uploader: 'The Testers', url: 'https://soundcloud.com/testers/made-up-song', durationSec: 201, score: 2, chosen: true }],
  },
  chords: {
    url: 'https://tabs.ultimate-guitar.com/tab/the-testers/made-up-song-chords-1',
    version: 1,
    type: 'Chords',
    rating: 4.5,
    votes: 10,
    contentSha256: 'b'.repeat(64),
    chosenBecause: 'test',
    capo: 2,
    tuning: 'Eb Ab Db Gb Bb Eb',
    tuningOffsetSemitones: -1,
    soundingShift: 1,
    shiftSource: 'sheet',
    shiftEvidence: ['UG capo field: 2'],
  },
  tab: null,
  tools: { python: '3.11.0', librosa: '0.10.2.post1', numpy: '2.0.0', scipy: '1.0.0', demucs: '4.0.1', torch: '2.2.2', ffmpeg: '7', ytDlp: '2026.01.01', node: 'v22', demucsModel: 'htdemucs_6s', demucsDevice: 'mps', demucsShifts: 1 },
  requesterLinks: {},
  resolvedAt: '2026-01-01T00:00:00.000Z',
});

describe('recipe schema', () => {
  it('accepts a complete recipe', () => {
    expect(validateRecipe(recipe())).toEqual({ ok: true, recipe: recipe() });
  });
  it('takes other tabs, each a whole tab', () => {
    const r: any = recipe();
    r.alsoTabs = [{ source: 'flat', id: 'abc', partIndex: 0, partName: 'Classical Guitar', melody: 'voice', tempoScale: 1, alignerStems: 'htdemucs', url: 'https://flat.io/score/abc', chosenBecause: 'x' }];
    expect(validateRecipe(r).ok).toBe(true);
    r.alsoTabs[0].source = 'ug';
    expect((validateRecipe(r) as { errors: string[] }).errors.join('\n')).toContain('$.alsoTabs[0].source');
  });
  it('names what is wrong', () => {
    const r: any = recipe();
    r.chords.shiftSource = 'guess';
    r.recording.sha256 = 'xyz';
    delete r.canonical.id;
    r.extra = 1;
    const v = validateRecipe(r);
    expect(v.ok).toBe(false);
    const errors = (v as { errors: string[] }).errors.join('\n');
    expect(errors).toContain('$.chords.shiftSource');
    expect(errors).toContain('$.recording.sha256');
    expect(errors).toContain('$.canonical.id: missing');
    expect(errors).toContain('$.extra: not allowed');
  });
  it('checks that a sheet shift is capo + tuning, and the pipeline version', () => {
    const r = recipe();
    r.chords!.soundingShift = 3;
    expect(validateRecipe(r).ok).toBe(false);
    expect(validateRecipe({ ...recipe(), pipeline: PIPELINE + 1 }).ok).toBe(false);
  });
  it('allows a song with nothing found', () => {
    expect(validateRecipe({ ...recipe(), recording: null, chords: null, tab: null, reference: { durationSec: null, bpm: null, sources: [] } }).ok).toBe(true);
  });
  it('hashes the same recipe the same way, whenever it was resolved', () => {
    const a = recipe();
    const b = { ...recipe(), resolvedAt: '2030-05-05T00:00:00.000Z' };
    expect(recipeHash(a)).toBe(recipeHash(b));
    expect(recipeHash({ ...a, tab: null, chords: { ...a.chords!, capo: 3, soundingShift: 2 } })).not.toBe(recipeHash(a));
    expect(canonicalJson({ b: 1, a: [2, { d: 1, c: undefined }] })).toBe('{"a":[2,{"d":1}],"b":1}');
  });
});

describe('sounding shift from a sheet', () => {
  it('reads tunings as offsets from standard', () => {
    expect(tuningOffset('E A D G B E')).toBe(0);
    expect(tuningOffset('Eb Ab Db Gb Bb Eb')).toBe(-1);
    expect(tuningOffset('D G C F A D')).toBe(-2);
    expect(tuningOffset('D A D G B E')).toBe(0); // drop D keeps the chord names
    expect(tuningOffset('C G C F A D')).toBe(-2); // drop C: the other five are a whole step down
    expect(tuningOffset('G D G B')).toBeNull();
    expect(tuningOffset('')).toBeNull();
  });
  it('reads capo and tuning phrases from the header only', () => {
    const sheet = (head: string) => `${head}\n\n[Verse]\n[ch]Am[/ch] la la capo 7 half step down`;
    expect(headerHints(sheet('Capo 3'))).toMatchObject({ capo: 3, tuningOffset: null });
    expect(headerHints(sheet('Capo on 2nd fret'))).toMatchObject({ capo: 2 });
    expect(headerHints(sheet('Tuning: Eb'))).toMatchObject({ capo: null, tuningOffset: -1 });
    expect(headerHints(sheet('Tune down a half step'))).toMatchObject({ tuningOffset: -1 });
    expect(headerHints(sheet('Half step down, capo 1'))).toMatchObject({ capo: 1, tuningOffset: -1 });
    expect(headerHints(sheet('Tuning: Eb Ab Db Gb Bb Eb'))).toMatchObject({ tuningOffset: -1 });
    expect(headerHints(sheet('Whole step down'))).toMatchObject({ tuningOffset: -2 });
    expect(headerHints(sheet('Drop D'))).toMatchObject({ tuningOffset: 0 });
    expect(headerHints(sheet('No capo'))).toMatchObject({ capo: 0 });
    expect(headerHints(sheet('Made up song by the testers'))).toMatchObject({ capo: null, tuningOffset: null, phrases: [] });
  });
  it('adds capo and tuning; UG fields win, a disagreement is noted', () => {
    expect(declaredShift({ capo: 3, tuning: 'E A D G B E' }, 'Intro\n[ch]Am[/ch]')).toMatchObject({ capo: 3, tuningOffset: 0, soundingShift: 3 });
    expect(declaredShift({ capo: 0, tuning: 'Eb Ab Db Gb Bb Eb' }, '')).toMatchObject({ soundingShift: -1 });
    expect(declaredShift({ capo: 0, tuning: 'E A D G B E' }, 'Tuning: half step down\nCapo 2\n[ch]G[/ch]')).toMatchObject({ capo: 2, tuningOffset: -1, soundingShift: 1 });
    const d = declaredShift({ capo: 4, tuning: 'E A D G B E' }, 'Capo 2\n[ch]G[/ch]');
    expect(d.soundingShift).toBe(4);
    expect(d.evidence.join(' ')).toMatch(/disagreement/);
    expect(declaredShift({}, '').evidence).toEqual(['no capo, standard tuning']);
  });
});

describe('gates', () => {
  it('compares, and never passes a missing value', () => {
    expect(gate('x', 0.5, '>=', 0.3, '').ok).toBe(true);
    expect(gate('x', 0.2, '>=', 0.3, '').ok).toBe(false);
    expect(gate('x', 0.03, '<=', 0.03, '').ok).toBe(true);
    expect(gate('x', 0, '==', 0, '').ok).toBe(true);
    expect(gate('x', null, '>=', 0.3, '').ok).toBeNull();
    expect(gate('x', NaN, '>=', 0.3, '').ok).toBeNull();
    expect(gate('x', 0.12345, '<', 1, '').value).toBe(0.123);
  });
  it('fails a stage on a hard gate, warns on a soft one or a missing value', () => {
    const hard = gate('h', 1, '>=', 2, '');
    const soft = gate('s', 1, '>=', 2, '', 'soft');
    const ok = gate('o', 3, '>=', 2, '');
    const missing = gate('m', null, '>=', 2, '');
    expect(stageStatus([ok])).toBe('pass');
    expect(stageStatus([ok, soft])).toBe('warn');
    expect(stageStatus([ok, missing])).toBe('warn');
    expect(stageStatus([soft, hard])).toBe('fail');
  });
  it('claims "synced" only when the stage and the recording passed', () => {
    const st = (status: StageReport['status'], gates: StageReport['gates'] = []): StageReport => ({ status, measurements: {}, gates, message: '', seconds: 0 });
    const all = (rec: StageReport['status'], chords: StageReport, tab: StageReport) => overallOf({ reference: st('pass'), recording: st(rec), chords, tab, stems: st('pass') });
    expect(all('pass', st('pass'), st('skipped'))).toEqual({ chords: 'synced', tab: 'none', recording: 'ok', stems: 'ok', blocked: [], caveats: {} });
    // A recording with only one source to check against may still carry synced chords.
    expect(all('warn', st('pass'), st('warn', [gate('x', null, '>=', 1, '')]))).toMatchObject({ chords: 'synced', tab: 'unsynced', recording: 'unverified' });
    // A wrong recording poisons everything; stages that were fine on their own are "blocked", not failed.
    expect(all('fail', st('pass'), st('fail'))).toMatchObject({ chords: 'unsynced', tab: 'unsynced', recording: 'fail', stems: 'none', blocked: ['chords'] });
    expect(all('skipped', st('skipped'), st('skipped'))).toMatchObject({ chords: 'none', tab: 'none', recording: 'none' });
  });
  it('says "synced, beats unreliable" when only the beat grid is off', () => {
    const beats = { ...gate('tempo', 1, '>=', 2, '', 'soft'), caveat: 'beats' as const };
    const drift = { ...gate('sheet unchanged', 0, '==', 1, '', 'soft'), caveat: 'drift' as const };
    const st = (gates: StageReport['gates']): StageReport => ({ status: stageStatus(gates), measurements: {}, gates, message: '', seconds: 0 });
    const ok = gate('fit', 1, '>=', 0, '');
    const o = overallOf({ reference: st([]), recording: st([ok]), chords: st([ok, beats]), tab: st([ok, drift]), stems: st([ok]) });
    expect(o).toMatchObject({ chords: 'synced-beats-unreliable', tab: 'synced' });
    expect(o.caveats.chords).toEqual(['tempo: 1']);
    // A warning with no caveat (something unmeasured) is not good enough.
    expect(overallOf({ reference: st([]), recording: st([ok]), chords: st([ok, gate('m', null, '>=', 1, '')]), tab: st([]), stems: st([]) }).chords).toBe('unsynced');
  });
  it('passes the song\'s tempo and fails any other grid, naming a simple ratio for the repair', () => {
    expect(tempoGate(150, 152)).toMatchObject({ ok: true, nearest: '1' });
    expect(tempoGate(107.7, 159)).toMatchObject({ ok: false, severity: 'hard', nearest: '2/3' });
    expect(tempoGate(76, 152)).toMatchObject({ ok: false, severity: 'hard', nearest: '1/2' });
    expect(tempoGate(117.45, 88)).toMatchObject({ ok: false, severity: 'hard', nearest: '4/3' });
    expect(tempoGate(66, 88)).toMatchObject({ ok: false, severity: 'hard', nearest: '3/4' });
    expect(tempoGate(107.7, 150)).toMatchObject({ ok: false, severity: 'hard', nearest: null });
    expect(tempoGate(120, null)).toMatchObject({ ok: null, caveat: 'beats' });
  });
});

describe('reference lengths', () => {
  it('finds the biggest agreeing group', () => {
    expect(largestCluster([100, 240, 236, 300, 238], 0.03)).toEqual([236, 238, 240]);
    expect(largestCluster([], 0.03)).toEqual([]);
  });
  it('takes the median of sources that agree, one vote each', () => {
    const c = consensus([
      { label: 'a', value: 236 },
      { label: 'b', value: 244 },
      { label: 'c', value: 235 },
    ]);
    expect(c).toMatchObject({ value: 235.5, agreement: 'agree', used: ['a', 'c'] });
    expect(c.outliers[0]).toMatchObject({ source: 'b', value: 244 });
  });
  it('is honest about one source, none, or disagreement', () => {
    expect(consensus([{ label: 'a', value: 200 }, { label: 'b', value: null }])).toMatchObject({ value: 200, agreement: 'single' });
    expect(consensus([{ label: 'a', value: null }])).toMatchObject({ value: null, agreement: 'none' });
    expect(consensus([{ label: 'a', value: 200 }, { label: 'b', value: 300 }])).toMatchObject({ value: null, agreement: 'disagree' });
  });
  it('reads a recipe\'s sources', () => {
    const r = referenceOf([
      { source: 'songsterr', what: '', durationSec: 210, bpm: 150 },
      { source: 'youtube', what: '', durationSec: 212 },
    ]);
    expect(r.duration.value).toBe(211);
    expect(r.bpm).toMatchObject({ value: 150, agreement: 'single' });
  });
  it('times a tempo map', () => {
    // 4 bars of 4/4 at 120, then 2 bars at 60: 8 s + 8 s.
    expect(tempoMapLength([4, 4, 4, 4, 4, 4], [{ measure: 0, bpm: 120 }, { measure: 4, bpm: 60 }])).toEqual({ seconds: 16, mainBpm: 60 });
    // Eighth-note tempo 120 is 60 quarter notes a minute.
    expect(tempoMapLength([4], [{ measure: 0, bpm: 120, type: 8 }]).seconds).toBe(4);
    expect(tempoMapLength([4], []).mainBpm).toBeNull();
  });
  it('picks YouTube uploads of the song itself, official ones first', () => {
    const hits = [
      { title: 'The Testers - Made Up Song (Official Video)', durationSec: 204, url: 'a' },
      { title: 'The Testers - Made Up Song (Lyrics)', durationSec: 201, url: 'b' },
      { title: 'The Testers - Made Up Song LIVE at the hall', durationSec: 260, url: 'c' },
      { title: 'Made Up Song guitar lesson', durationSec: 600, url: 'd' },
      { title: 'The Testers - Made Up Song sped up', durationSec: 170, url: 'e' },
    ];
    expect(youtubeReference(hits, 'The Testers', 'Made Up Song')).toMatchObject({ value: 204, official: true });
    expect(youtubeReference(hits.slice(1), 'The Testers', 'Made Up Song')).toMatchObject({ value: 201, official: false });
    // A word of the title itself ("Guitar") doesn't disqualify.
    expect(youtubeReference([{ title: 'The Testers - Guitar Song', durationSec: 190, url: 'x' }], 'The Testers', 'Guitar Song').value).toBe(190);
  });
  it('uses MusicBrainz lengths of official, non-live recordings', () => {
    const rec = (lengthSec: number, disambiguation = '', officialRelease = true, title = 'Made Up Song') => ({ title, artist: 'The Testers', lengthSec, disambiguation, officialRelease });
    const recs = [rec(200), rec(201), rec(260, 'live, 1999'), rec(150, '', false), rec(300, '', true, 'Other Song')];
    expect(musicbrainzReference(recs, 'The Testers', 'Made Up Song')).toMatchObject({ value: 200.5, values: [200, 201], considered: 2 });
    expect(musicbrainzReference([rec(200)], 'The Testers', 'Made Up Song').value).toBeNull(); // one recording isn't a consensus
  });
});

describe('known versions', () => {
  const sources: ReferenceSource[] = [
    { source: 'songsterr', what: 'tempo map', durationSec: 236 },
    {
      source: 'youtube',
      what: 'search',
      durationSec: 244,
      items: [
        { durationSec: 244, kind: 'official video', label: 'a' },
        { durationSec: 239, kind: 'lyric upload', label: 'b' },
        { durationSec: 245, kind: 'lyric upload', label: 'c' },
        { durationSec: 300, kind: 'upload', label: 'd' },
      ],
    },
    {
      source: 'musicbrainz',
      what: 'mb',
      durationSec: 235,
      items: [
        { durationSec: 235, kind: 'recording', label: 'Album' },
        { durationSec: 237, kind: 'recording', label: 'Single' },
        { durationSec: 371, kind: 'recording', label: 'Album (with hidden track)' },
      ],
    },
  ];
  it('keeps each cut apart instead of averaging them', () => {
    const v = knownVersions(sources, 0.02);
    expect(v.map((x) => [x.source, x.durationSec, x.count])).toEqual([
      ['songsterr', 236, 1],
      ['youtube', 244.5, 2],
      ['musicbrainz', 236, 2],
      ['musicbrainz', 371, 1],
    ]);
    // An official upload counts alone; a stray single upload (300 s) doesn't.
    expect(v.find((x) => x.source === 'youtube' && x.kind.includes('official'))).toBeTruthy();
    expect(v.some((x) => x.durationSec === 300)).toBe(false);
  });
  it('matches a recording to the nearest known cut within the tolerance', () => {
    const v = knownVersions(sources, 0.02);
    expect(matchVersion(243.6, v, 0.02)).toMatchObject({ version: { source: 'youtube' } });
    expect(matchVersion(236.5, v, 0.02)?.version.durationSec).toBe(236);
    expect(matchVersion(195, v, 0.02)).toBeNull();
    expect(matchVersion(200, [], 0.02)).toBeNull();
  });
});

describe("today's selection rules", () => {
  it('scores SoundCloud hits as findSource does', () => {
    const hits = [
      { title: 'Made Up Song (Remix)', uploader: 'The Testers', duration: 200, url: 'api/1', webpage_url: 'page/1' },
      { title: 'Made Up Song', uploader: 'Someone', duration: 200, url: 'api/2', webpage_url: 'page/2' },
      { title: 'Made Up Song', uploader: 'The Testers', duration: 201, url: 'api/3', webpage_url: 'page/3' },
      { title: 'Made Up Song', uploader: 'The Testers', duration: 30, url: 'api/4' },
    ];
    const s = scoreCandidates(hits, 'The Testers', 'Made Up Song');
    expect(s.map((c) => [c.url, c.score, c.rejected ?? ''])).toEqual([
      ['page/3', 2, ''],
      ['page/2', 1, ''],
      ['page/1', 2, 'remix: "remix"'],
      ['api/4', 2, 'short'],
    ]);
    expect(findSourcePick(s)?.url).toBe('page/3');
    expect(findSourcePick(s.filter((c) => c.score < 1))).toBeNull();
  });
  it('opens the chords row of the asked-for song, best version by rating and votes', () => {
    const hit = (id: number, song: string, type: string, rating: number, votes: number) => ({ id, song, artist: 'The Testers', type, rating, votes, version: id, url: `u${id}` });
    const hits = [hit(1, 'Big Hit', 'Chords', 4.9, 5000), hit(2, 'Made Up Song', 'Chords', 4.8, 300), hit(3, 'Made Up Song', 'Chords', 5, 3), hit(4, 'Made Up Song', 'Tabs', 5, 50)];
    expect(appChordsPick(hits, 'The Testers', 'Made Up Song')?.hit.id).toBe(2);
    // Another song by the same artist never counts.
    expect(appChordsPick(hits, 'The Testers', 'Not On UG')).toBeNull();
    expect(appChordsPick([], 'The Testers', 'x')).toBeNull();
  });
});

describe('report tables', () => {
  const report = (id: string, fit: number): Report => {
    const st = (gates: StageReport['gates']): StageReport => ({ status: stageStatus(gates), measurements: {}, gates, message: '', seconds: 1 });
    const stages = {
      reference: st([check('reference length', 200, true, 'agree', '', 'soft')]),
      recording: st([gate('duration vs reference', 0.01, '<=', 0.03, '')]),
      chords: st([gate('fit − evenlySpread', fit, '>=', 0.12, '')]),
      tab: { status: 'skipped', measurements: {}, gates: [], message: 'No tab.', seconds: 0 } as StageReport,
      stems: st([gate('lag (samples)', 0, '==', 0, '')]),
    };
    return { pipeline: 1, id, artist: 'The Testers', title: id, builtAt: '', recipeHash: '', stages, overall: overallOf(stages), tools: { recipe: {}, actual: {}, mismatches: [], nondeterminism: [] } };
  };
  it('prints one song, a row per gate', () => {
    const t = reportTable(report('song-a', 0.2));
    expect(t).toContain('fit − evenlySpread');
    expect(t).toMatch(/chords\s+\[pass\]/);
    expect(t).toContain('overall: chords synced, tab none, recording ok, stems ok');
  });
  it('compares songs, a column each', () => {
    const t = comparisonTable([report('song-a', 0.2), report('song-b', 0.05)]);
    const row = t.split('\n').find((l) => l.startsWith('chords.fit'))!;
    expect(row).toMatch(/0\.2 ok\s+0\.05 FAIL/);
    expect(t.split('\n').find((l) => l.startsWith('overall.chords'))).toMatch(/synced\s+unsynced/);
    expect(t.split('\n')[0]).toMatch(/gate\s+threshold\s+song-a\s+song-b/);
  });
});

describe('two-level gates', () => {
  it('passes, warns in the band, fails beyond it', () => {
    expect(banded('margin', 0.036, true, 0.03, 0.02, '')).toMatchObject({ ok: true, severity: 'soft' });
    expect(banded('margin', 0.025, true, 0.03, 0.02, '')).toMatchObject({ ok: false, severity: 'soft', caveat: 'weak' });
    expect(banded('margin', 0.011, true, 0.03, 0.02, '')).toMatchObject({ ok: false, severity: 'hard' });
    expect(banded('residual', -25, false, -15, -8, '')).toMatchObject({ ok: true });
    expect(banded('residual', -14.8, false, -15, -8, '')).toMatchObject({ ok: false, severity: 'soft' });
    expect(banded('residual', -6, false, -15, -8, '')).toMatchObject({ ok: false, severity: 'hard' });
    expect(banded('residual', null, false, -15, -8, '').ok).toBeNull();
  });
});

describe('tab placement', () => {
  const bars = (first: number, n: number, barSec: number) => Array.from({ length: n }, (_, i) => first + i * barSec);
  it('catches a part shifted off the end of the recording (Wicked Game bass, Songsterr part 6)', () => {
    // Numbers measured on that part (no tab content): bars from 34.1 s, 135 bars of 4 beats at
    // 0.5341 s a beat, ending at 319.5 s on a 290.3 s recording; the tab's own length 292.5 s.
    const r = tabGates({
      melody: 'instrument',
      quality: { beatGrid: { offsetBeats: 64 }, onsetWithin60ms: 0.434 },
      bars: bars(34.11, 135, 4 * 0.5341),
      lastBarBeats: 4,
      secondsPerBeat: 0.5341,
      durationSec: 290.3,
      ownLengthSec: 292.5,
    });
    const g = Object.fromEntries(r.gates.map((x) => [x.name, x]));
    expect(g['tab inside the recording'].ok).toBe(false);
    expect(g['onsetWithin60ms'].ok).toBe(false);
    expect(g['beat grid locked'].ok).toBe(true);
    // Its length is right, only its place is wrong: the span gate alone would not catch it.
    expect(g["span vs tab's own length"].ok).toBe(true);
    expect(stageStatus(r.gates)).toBe('fail');
  });
  it('passes a part that sits inside the recording', () => {
    const r = tabGates({ melody: 'instrument', quality: { beatGrid: { offsetBeats: 0 }, onsetWithin60ms: 0.8 }, bars: bars(0.1, 133, 2.136), lastBarBeats: 4, secondsPerBeat: 0.534, durationSec: 290.3, ownLengthSec: 292.5 });
    expect(stageStatus(r.gates)).toBe('pass');
  });
  it('expects a different span on another cut of the song, and lets placement decide', () => {
    const m = { melody: 'instrument' as const, quality: { beatGrid: { offsetBeats: 0 }, onsetWithin60ms: 0.8 }, bars: [10, 200], lastBarBeats: 4, secondsPerBeat: 0.5, durationSec: 244, ownLengthSec: 150 };
    const same = tabGates(m).gates.find((g) => g.name.startsWith('span'))!;
    expect([same.ok, same.caveat]).toEqual([false, undefined]);
    const cut = tabGates({ ...m, otherCut: true }).gates.find((g) => g.name.startsWith('span'))!;
    expect([cut.ok, cut.severity, cut.caveat]).toEqual([false, 'soft', 'cut']);
  });
  it('judges a sung part by its pitch', () => {
    const r = tabGates({ melody: 'voice', quality: { sungPitchMatch: 0.73 }, bars: bars(49, 29, 3), lastBarBeats: 4, secondsPerBeat: 0.75, durationSec: 280, ownLengthSec: null });
    expect(r.gates.map((x) => x.name)).toEqual(['sungPitchMatch', 'tab inside the recording']);
    expect(stageStatus(r.gates)).toBe('pass');
  });
});

describe('the recording verdict', () => {
  const recStage = (lengthOk: boolean, tuning: number, nearestOff: number, extra: StageReport['gates'] = []): StageReport => {
    const gates = [check('matches a known version', 'x', lengthOk, '', ''), gate('tuning offset |semitones|', tuning, '<', 0.12, ''), ...extra];
    return { status: stageStatus(gates), measurements: { nearestVersion: { off: nearestOff } }, gates, message: '', seconds: 0 };
  };
  const content = (ok: boolean): StageReport => {
    const gates = [gate('fit − evenlySpread', ok ? 0.2 : 0.05, '>=', 0.12, ''), { ...gate('tempo vs reference', 0, '>=', 1, '', 'soft'), caveat: 'beats' as const }];
    return { status: stageStatus(gates), measurements: {}, gates, message: '', seconds: 0 };
  };
  it('is ok when it matches a known version and is in tune', () => {
    const r = recStage(true, 0.06, 0.002);
    expect(finalizeRecording(r, content(false), undefined)).toBe('ok');
  });
  it("takes the artist's own unlisted cut when it is in tune, close, and the content confirms it", () => {
    const r = recStage(false, 0.1, -0.032);
    r.measurements.provenance = 'artist';
    expect(finalizeRecording(r, content(true), content(true))).toBe('ok-unlisted-cut');
    expect(r.status).toBe('warn');
    expect(r.measurements.clearedBy).toEqual(['chords pass every gate at the declared shift', 'tab passes every gate']);
    expect(overallOf({ reference: content(true), recording: r, chords: content(true), tab: content(true), stems: content(true) }).recording).toBe('ok-unlisted-cut');
  });
  it("never clears a third-party upload's length by its content (Nirvana: a tribute band's cover passed every content gate)", () => {
    for (const provenance of ['third-party', undefined]) {
      const r = recStage(false, 0.1, -0.032);
      r.measurements.provenance = provenance;
      expect(finalizeRecording(r, content(true), content(true))).toBe('fail');
      expect(r.measurements.unlistedCutRefused).toMatch(/third-party/);
    }
  });
  it('fails without content evidence, out of tune, or too far off', () => {
    expect(finalizeRecording(recStage(false, 0.1, -0.032), content(false), undefined)).toBe('fail'); // in tune and close is not enough
    expect(finalizeRecording(recStage(false, 0.19, -0.056), content(true), undefined)).toBe('fail'); // Never Too Late: out of tune
    expect(finalizeRecording(recStage(false, 0.01, -0.373), content(true), undefined)).toBe('fail'); // Iss Tarah: a remix
    expect(finalizeRecording(recStage(false, 0.05, -0.03, [gate('loudness (dBFS RMS)', -50, '>=', -35, '')]), content(true), undefined)).toBe('fail');
  });
  it('is unverified with nothing to check against', () => {
    const gates = [check('matches a known version', null, null, '', '', 'soft'), gate('tuning offset |semitones|', 0.01, '<', 0.12, '')];
    expect(finalizeRecording({ status: stageStatus(gates), measurements: {}, gates, message: '', seconds: 0 }, undefined, undefined)).toBe('unverified');
  });
  it('counts content evidence only from measured, passing hard gates', () => {
    expect(contentPasses(content(true))).toBe(true);
    expect(contentPasses(content(false))).toBe(false);
    expect(contentPasses({ status: 'skipped', measurements: {}, gates: [], message: '', seconds: 0 })).toBe(false);
  });
});

describe('header phrases stay on their line', () => {
  it("doesn't read 'standard tuning' followed by a D chord line as D tuning", () => {
    // Made-up header: the tuning line, blank lines, then a chord line starting with D.
    const text = 'Standard tuning\r\n\r\nD    A    G\r\nla la';
    expect(headerHints(text).tuningOffset).toBe(0);
    expect(headerHints('Tuning: D\nwords').tuningOffset).toBe(-2);
    expect(headerHints('capo\n3rd fret words').capo).toBeNull();
    expect(headerHints('half\nstep down').tuningOffset).toBeNull();
  });
});

describe('another cut than the tab', () => {
  it('is another cut only when the recording is not at the tab\'s own length', async () => {
    const { isOtherCut } = await import('./judge');
    expect(isOtherCut(232, 232.6)).toBe(false);
    expect(isOtherCut(244, 236)).toBe(true);
    expect(isOtherCut(null, 200)).toBe(false);
    expect(isOtherCut(200, null)).toBe(false);
  });
});

describe('a recipe from an older pipeline version', () => {
  it('is migrated when its shape still validates, and refused clearly when not', async () => {
    const { migrateRecipe } = await import('./song');
    const { writeFileSync, rmSync } = await import('node:fs');
    const id = 'zz-test-made-up-older';
    const f = `data/songs/${id}.recipe.json`;
    try {
      const r = { ...recipe(), canonical: { ...recipe().canonical, id }, pipeline: PIPELINE - 1 };
      writeFileSync(f, JSON.stringify(r));
      expect(migrateRecipe(id)).toMatchObject({ from: PIPELINE - 1, recipe: { pipeline: PIPELINE } });
      writeFileSync(f, JSON.stringify({ ...r, recording: { url: 'x' } }));
      expect(migrateRecipe(id)).toBeNull();
    } finally {
      rmSync(f, { force: true });
    }
  });
});

describe('the transpose a page shows', () => {
  it('is 0 when the sheet explains the key, else the signed move to the recording', async () => {
    const { displayTranspose } = await import('./build');
    expect(displayTranspose(3, 3)).toBe(0);
    expect(displayTranspose(-4, 0)).toBe(-4);
    expect(displayTranspose(5, 6)).toBe(-1);
    expect(displayTranspose(11, 0)).toBe(-1);
    expect(displayTranspose(6, 0)).toBe(6);
  });
});

describe('a recording-only request keeps the chord sheet', () => {
  it('lets the repairs try other sheet versions only when the chords are chosen again', async () => {
    const { keepsSheet } = await import('./song');
    const old = recipe();
    if (!old.chords) return; // the fixture always has a sheet
    const same = recipe();
    expect(keepsSheet(old, ['recording'], same)).toBe(true);
    expect(keepsSheet(old, ['recording', 'chords'], same)).toBe(false);
    expect(keepsSheet(null, ['recording'], same)).toBe(false);
    // A new link for the sheet is a new choice.
    const linked = { ...same, chords: { ...same.chords!, url: 'https://tabs.ultimate-guitar.com/tab/x/y-chords-2' } };
    expect(keepsSheet(old, ['recording'], linked)).toBe(false);
  });
});
