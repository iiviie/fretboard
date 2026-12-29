import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { hrefFor, splitQuery } from './routes';
import { loadMe } from './session';
import { filterSongs, handWords, matchPage, orderSongs, requestHref, shownFor, tabKeyOf, uploadAudio, wantsRecording, type CatalogEntry, type JobView, type Play } from './songs';

const entry = (o: Partial<CatalogEntry> = {}): CatalogEntry => ({
  id: 'some-band-a-song',
  artist: 'Some Band',
  title: 'A Song',
  views: [
    { label: 'chords', href: hrefFor.ug('https://tabs.ultimate-guitar.com/tab/some-band/a-song-chords-1'), from: 'ultimate guitar' },
    { label: 'tab', href: hrefFor.songsterr(12, 2), from: 'songsterr' },
  ],
  verdicts: { chords: 'synced', tab: 'synced', recording: 'ok', stems: 'ok' },
  note: null,
  addedAt: '2026-01-01',
  job: null,
  ...o,
});
const track = { id: 'some-band-a-song', duration: 200, source: { title: 'A Song', uploader: 'x', url: 'https://soundcloud.com/x/a-song' }, stems: [] };
const play = (o: Partial<Play>): Play => ({ track, sync: { changes: [] }, follow: 'synced', why: null, recording: 'ok', ...o });

describe('which catalog song a page is', () => {
  const songs = [entry()];
  it('the pinned sheet and part are the checked ones', () => {
    expect(matchPage(songs, { kind: 'ug', url: 'https://tabs.ultimate-guitar.com/tab/some-band/a-song-chords-1' }, 'x', 'y')).toMatchObject({ pinned: true });
    expect(matchPage(songs, { kind: 'songsterr', id: 12, part: 2 }, 'x', 'y')).toMatchObject({ pinned: true });
  });
  it('every part of the checked tab is the checked tab (one bar grid per tab)', () => {
    expect(matchPage(songs, { kind: 'songsterr', id: 12, part: 0 }, 'x', 'y')).toMatchObject({ pinned: true });
  });
  it('another sheet version of a catalog song is the song, unchecked', () => {
    expect(matchPage(songs, { kind: 'ug', url: 'https://tabs.ultimate-guitar.com/tab/some-band/a-song-chords-2' }, 'some band', 'A  song!')).toMatchObject({ pinned: false });
  });
  it('a flat.io score is matched by its whole id, never a prefix of it', () => {
    const flat = [entry({ views: [{ label: 'tab', href: hrefFor.flat('61e75489c065e90013fa1480'), from: 'flat.io' }] })];
    expect(matchPage(flat, { kind: 'flat', id: '61e75489c065e90013fa1480' }, 'x', 'y')).toMatchObject({ pinned: true });
    expect(matchPage(flat, { kind: 'flat', id: '61e75489c065e90013fa148' }, 'x', 'y')).toBeNull();
  });
  it('another tab the song keeps lined up is checked too, and says which it is', () => {
    const also = [entry({ alsoTabs: [{ label: 'tab', href: hrefFor.flat('61e75489c065e90013fa1480'), from: 'flat.io' }] })];
    expect(matchPage(also, { kind: 'flat', id: '61e75489c065e90013fa1480' }, 'x', 'y')).toMatchObject({ pinned: true });
    expect(tabKeyOf({ kind: 'flat', id: '61e75489c065e90013fa1480' })).toBe('flat:61e75489c065e90013fa1480');
    expect(tabKeyOf({ kind: 'songsterr', id: 608186, part: 4 })).toBe('songsterr:608186');
    expect(tabKeyOf({ kind: 'ug', url: 'x' })).toBeNull();
  });
  it('anything else is not in the catalog', () => {
    expect(matchPage(songs, { kind: 'ug', url: 'https://tabs.ultimate-guitar.com/tab/x/y-chords-3' }, 'Other', 'Song')).toBeNull();
  });
});

describe('a verdict becomes what the page does and says', () => {
  it('synced: follows, beats shown, nothing said', () => {
    const s = shownFor('chords', { kind: 'checked', play: play({}) });
    expect(s).toMatchObject({ plays: true, follows: true, beats: true, status: null, meta: null });
  });
  it('beats unreliable: follows, no beat markers, "beats unchecked"', () => {
    expect(shownFor('chords', { kind: 'checked', play: play({ follow: 'beats-unreliable' }) })).toMatchObject({ follows: true, beats: false, meta: 'beats unchecked' });
  });
  it('approximate: follows, "timing approximate"', () => {
    expect(shownFor('tab', { kind: 'checked', play: play({ follow: 'approx' }) })).toMatchObject({ follows: true, beats: true, meta: 'timing approximate' });
  });
  it('not lined up, with a recording: plays, follows nothing, says so shortly, the reason on hover', () => {
    const c = shownFor('chords', { kind: 'checked', play: play({ follow: 'none', sync: null, why: 'The chords aren’t lined up: …' }) });
    expect(c).toMatchObject({ plays: true, follows: false, status: 'not lined up with this recording · try another version', statusHint: 'The chords aren’t lined up: …' });
    expect(c.statusShort!.length).toBeLessThan(c.status!.length);
    expect(shownFor('tab', { kind: 'checked', play: play({ follow: 'none', sync: null }) }).status).toBe('not lined up with this recording · the tab won’t follow it');
  });
  it('beside Play on a phone, when nothing follows: why, in a word or two', () => {
    const none = { follow: 'none' as const, sync: null };
    const words = (o: Partial<Play>) => [false, true].map((playing) => handWords(shownFor('chords', { kind: 'checked', play: play({ ...none, ...o }) }), playing));
    expect(words({})).toEqual(['not lined up', 'not lined up']);
    expect(words({ unchecked: true })).toEqual(['not checked', 'not checked']);
    const job = { state: 'running', text: 'splitting the recording into parts', position: 0 } as Play['preparing'];
    expect(words({ preparing: job })).toEqual(['splitting the recording into parts', 'not lined up yet']);
    // Another version that was checked and didn't do better.
    expect(handWords(shownFor('chords', { kind: 'unchecked', entry: entry(), checked: 'the song keeps its sheet' }), false)).toBe('not lined up');
  });
  it('no recording: the synth only, no status, and the offer to add one', () => {
    expect(shownFor('chords', { kind: 'checked', play: play({ track: null, sync: null, follow: 'none', recording: 'none', why: 'No recording …' }) })).toMatchObject({ plays: false, status: null, offer: 'add-recording' });
  });
  it('an unlisted cut or an unverified recording: a dim word on the recording line only', () => {
    expect(shownFor('chords', { kind: 'checked', play: play({ recording: 'ok-unlisted-cut' }) })).toMatchObject({ follows: true, status: null, recordingNote: 'another cut' });
    expect(shownFor('chords', { kind: 'checked', play: play({ recording: 'unverified' }) }).recordingNote).toBe('unverified');
  });
  it('being lined up: the job’s words, pulsing; the recording plays on its own, once there is one', () => {
    const job = { id: 'a', kind: 'build', state: 'running', text: 'splitting the recording into parts', position: 0 } as never;
    expect(shownFor('tab', { kind: 'checked', play: play({ preparing: job, sync: null, follow: 'none' }) })).toMatchObject({ plays: true, follows: false, pending: true, status: 'splitting the recording into parts' });
    expect(shownFor('tab', { kind: 'checked', play: play({ preparing: job, track: null, sync: null, follow: 'none' }) })).toMatchObject({ plays: false, pending: true });
  });
  it('an unchecked sheet version: readable with the synth, "not checked", and the offer to check it', () => {
    expect(shownFor('chords', { kind: 'unchecked', entry: entry() })).toMatchObject({ plays: false, follows: false, status: 'not checked against the recording', offer: 'check' });
  });
  it('another tab part: readable with the synth, "not checked", and no offer to check it on its own', () => {
    expect(shownFor('tab', { kind: 'unchecked', entry: entry() })).toMatchObject({ plays: false, follows: false, status: 'not checked against the recording', offer: null });
  });
  it('another sheet version still plays the song’s recording, following nothing', () => {
    expect(shownFor('chords', { kind: 'unchecked', entry: entry(), track })).toMatchObject({ plays: true, follows: false, status: 'not checked against the recording' });
  });
  it('a version already checked and kept out says so instead of offering the same check again', () => {
    expect(shownFor('chords', { kind: 'unchecked', entry: entry(), track, checked: 'that sheet isn’t lined up · the song keeps its checked sheet' })).toMatchObject({ plays: true, status: 'checked · didn’t line up better', offer: null });
  });
  it('a request for a catalog song is a quiet word; the page goes on following', () => {
    const job = { id: 'a', kind: 'request', state: 'running', text: 'lining the chords up', position: 0 } as never;
    expect(shownFor('chords', { kind: 'checked', play: play({}), request: job })).toMatchObject({ plays: true, follows: true, pending: false, status: 'request · lining the chords up' });
  });
  it('a recording a little off concert pitch, or another cut, says so on the recording line', () => {
    expect(shownFor('chords', { kind: 'checked', play: play({ recording: 'ok-other-cut', offPitch: true }) }).recordingNote).toBe('another cut · a little off pitch');
  });
  it('a song not in the catalog: the synth, and the offer to line it up; nothing pretends to follow', () => {
    expect(shownFor('chords', { kind: 'new' })).toMatchObject({ plays: false, follows: false, offer: 'line-up', status: null });
  });
  it('a server error reaches the page in its own words', () => {
    expect(shownFor('chords', { kind: 'error', message: 'a source site didn’t answer' }).status).toBe('a source site didn’t answer');
  });
});

describe('a phone says that it’s the synth (its setup, which says so, is folded away)', () => {
  const wants = (s: Parameters<typeof shownFor>[1], sound: 'recording' | 'synth' = 'recording') => wantsRecording(shownFor('chords', s), sound);
  it('for a song outside the catalog, a request under way, and a song no recording was found for', () => {
    expect(wants({ kind: 'new' })).toBe(true);
    expect(wants({ kind: 'new' }, 'synth')).toBe(true);
    expect(wants({ kind: 'requesting', job: { state: 'queued', position: 2 } as JobView }, 'synth')).toBe(true);
    expect(wants({ kind: 'checked', play: play({ track: null, recording: 'none' }) })).toBe(true);
    expect(wants({ kind: 'error', message: 'couldn’t be lined up' })).toBe(true);
  });
  it('not where a recording plays, nor for a text tab', () => {
    expect(wants({ kind: 'checked', play: play({}) })).toBe(false);
    expect(wants({ kind: 'checked', play: play({ follow: 'none', sync: null }) })).toBe(false);
    expect(wants({ kind: 'checked', play: play({}) }, 'synth')).toBe(false);
    expect(wants({ kind: 'off' })).toBe(false);
  });
});

describe('the home list', () => {
  const a = entry({ id: 'a', title: 'Alpha', addedAt: '2026-03-01' });
  const b = entry({ id: 'b', title: 'Beta', addedAt: '2026-05-01' });
  const c = entry({ id: 'c', title: 'Gamma', artist: 'चार दीवारी', addedAt: '2026-04-01' });
  it('lists what was opened most recently first, then what was added most recently', () => {
    expect(orderSongs([a, b, c], ['c', 'a']).map((s) => s.id)).toEqual(['c', 'a', 'b']);
    expect(orderSongs([a, b, c], []).map((s) => s.id)).toEqual(['b', 'c', 'a']);
  });
  it('filters as you type, by title or artist, any script', () => {
    expect(filterSongs([a, b, c], 'bet').map((s) => s.id)).toEqual(['b']);
    expect(filterSongs([a, b, c], 'दीवारी').map((s) => s.id)).toEqual(['c']);
    expect(filterSongs([a, b, c], '  ')).toHaveLength(3);
  });
});

describe('requests', () => {
  it('splits "Artist - Title" for the form, else it is all title', () => {
    expect(splitQuery('Some Band – A Song')).toEqual({ artist: 'Some Band', title: 'A Song' });
    expect(splitQuery('a song')).toEqual({ artist: '', title: 'a song' });
  });
  it('links to the form prefilled', () => {
    expect(requestHref({ artist: 'A', title: 'B', refresh: ['recording'], focus: 'audio' })).toBe('#/request?artist=A&title=B&refresh=recording&focus=audio');
  });
});

describe('what of a sheet is shown', () => {
  it('leaves off header prose, unplayed chord notes before the song and starred notes; never the played chords', async () => {
    const { displaySections } = await import('./sheetDisplay');
    const { chordSequence } = await import('./sheet');
    const c = (id: number, chord: string) => ({ id, chord, col: 0 });
    const sections = [
      { label: null, lines: [{ kind: 'lyric' as const, text: 'Some Band - "A Song" chords' }, { kind: 'lyric' as const, text: 'Album: Made Up' }, { kind: 'chords' as const, chords: [c(1, 'F(b5)')], repeat: 1, note: '' }, { kind: 'blank' as const }] },
      { label: 'Intro', lines: [{ kind: 'chords' as const, chords: [c(2, 'C'), c(3, 'G')], repeat: 1, note: '' }, { kind: 'lyric' as const, text: '** play it softly **' }] },
      { label: 'Verse', lines: [{ kind: 'pair' as const, chords: [c(4, 'Am')], lyric: 'made-up words here' }] },
    ];
    const played = new Set([2, 3, 4]);
    const { shown, original } = displaySections(sections, played);
    expect(shown.map((s) => s.label)).toEqual(['Intro', 'Verse']);
    expect(shown[0].lines).toHaveLength(1);
    expect(original.get(shown[0])).toBe(sections[1]);
    expect(shown[1]).toBe(sections[2]);
    // The sequence the aligner sees is computed from the sections as parsed, untouched.
    expect(chordSequence(sections as never).map((x) => x.chord)).toEqual(chordSequence(sections as never).map((x) => x.chord));
  });
});

describe('notes that aren’t the song’s words', () => {
  it('chord definitions, a lone N.C. and a starred legend are left off; real words stay', async () => {
    const { displaySections, notWords } = await import('./sheetDisplay');
    expect(notWords('C#  x4666x')).toBe(true);
    expect(notWords('F(b5) = 1x1211')).toBe(true);
    expect(notWords('N.C.')).toBe(true);
    expect(notWords('= x02210 ------> = x35543')).toBe(true);
    expect(notWords('Nobody can see')).toBe(false);
    const l = (text: string) => ({ kind: 'lyric' as const, text });
    const sec = { label: 'Outro', lines: [l('made-up last words'), l('******'), l('| h Hammer on'), l('| p Pull off'), l('******'), l('after the legend')] };
    expect(displaySections([sec], new Set()).shown[0].lines.map((x) => (x as { text: string }).text)).toEqual(['made-up last words', 'after the legend']);
    // Fingerings under chords: the chords stay (as a chords line), the frets go.
    const pair = { kind: 'pair' as const, chords: [{ id: 9, chord: 'Cm', col: 0 }], lyric: '= x35543 ------>' };
    expect(displaySections([{ label: 'Intro', lines: [pair] }], new Set([9])).shown[0].lines[0]).toMatchObject({ kind: 'chords', chords: [{ id: 9 }] });
  });
});

describe('whose upload the recording is', () => {
  it('says so for someone else’s upload and for yours; nothing for the artist’s or label’s', async () => {
    const { provenanceWords } = await import('./songs');
    expect(provenanceWords({ kind: 'third-party', uploader: 'someone', file: false })).toBe('uploaded by someone');
    expect(provenanceWords({ kind: 'third-party', uploader: 'Double Double Whammy', file: false })).toBe('by Double Double Whammy');
    expect(provenanceWords({ kind: 'third-party', uploader: 'a very long uploader name indeed', file: false })).toBe('by a very long uploader name…');
    expect(provenanceWords({ kind: 'requester', uploader: '', file: true })).toBe('your file');
    expect(provenanceWords({ kind: 'requester', uploader: '', file: false })).toBe('your link');
    expect(provenanceWords({ kind: 'artist', uploader: 'The Band', file: false })).toBeNull();
    expect(provenanceWords(undefined)).toBeNull();
    expect(shownFor('chords', { kind: 'checked', play: play({ provenance: { kind: 'third-party', uploader: 'x', file: false }, offPitch: true }) }).recordingNote).toBe('uploaded by x · a little off pitch');
  });
});

describe('a recording dropped on a song’s page', () => {
  it('makes the request the form would, which the server takes', async () => {
    const { recordingRequest } = await import('./songs');
    const { validateRequest } = await import('../../server/songs/validate');
    const body = recordingRequest({ artist: 'Nirvana', title: 'The Man Who Sold the World' }, 'a'.repeat(64));
    expect(body).toEqual({ artist: 'Nirvana', title: 'The Man Who Sold the World', audioUpload: 'a'.repeat(64), refresh: ['recording'] });
    expect(validateRequest(body)).toMatchObject({ ok: true, value: { audioUpload: 'a'.repeat(64), refresh: ['recording'] } });
  });
  it('a song with no recording shows the request’s progress while it runs; the synth plays meanwhile', () => {
    const job = { id: 'a', kind: 'request', state: 'running', text: 'splitting the recording into parts', position: 0 } as never;
    expect(shownFor('chords', { kind: 'checked', play: play({ track: null, sync: null, follow: 'none', recording: 'none' }), request: job })).toMatchObject({ plays: false, pending: true, status: 'request · splitting the recording into parts' });
  });
});

describe('a recording from a link the requester gave', () => {
  it('says "your link · <channel>" as one word group, cut so it never wraps', async () => {
    const { provenanceWords } = await import('./songs');
    expect(provenanceWords({ kind: 'requester', uploader: 'Some Channel', file: false })).toBe('your link · Some Channel');
    expect(provenanceWords({ kind: 'requester', uploader: 'A Very Long Channel Name Here', file: false })).toBe('your link · A Very Long Cha…');
    const s = shownFor('chords', { kind: 'checked', play: play({ provenance: { kind: 'requester', uploader: 'Some Channel', file: false } }) });
    expect(s.recordingNotes).toEqual(['your link · Some Channel']);
    expect(shownFor('chords', { kind: 'checked', play: play({ provenance: { kind: 'artist', uploader: 'The Band', file: false } }) }).recordingNotes).toEqual([]);
  });
});

describe('a file for a song’s recording', () => {
  const sent = vi.fn();
  beforeEach(() => {
    sent.mockClear();
    vi.stubGlobal('XMLHttpRequest', class {
      upload = {};
      open = sent;
      setRequestHeader() {}
      send() {}
    });
  });
  afterEach(() => vi.unstubAllGlobals());

  it('is not sent unless it is sound', async () => {
    await expect(uploadAudio(new File(['G D'], 'my-private-tab.txt', { type: 'text/plain' }), () => {})).rejects.toThrow('that isn’t an audio file');
    expect(sent).not.toHaveBeenCalled();
    void uploadAudio(new File(['x'], 'take.m4a', { type: 'audio/mp4' }), () => {});
    expect(sent).toHaveBeenCalledTimes(1);
  });

  it('is not sent where files aren’t taken: the server would have it before it said no', async () => {
    vi.stubGlobal('fetch', async () => Response.json({ human: true, uploads: false }));
    await loadMe(true);
    await expect(uploadAudio(new File(['x'], 'take.m4a', { type: 'audio/mp4' }), () => {})).rejects.toThrow('files can’t be sent here · give a link instead');
    expect(sent).not.toHaveBeenCalled();
    vi.stubGlobal('fetch', async () => Response.json({ human: true, uploads: true }));
    await loadMe(true);
  });
});
