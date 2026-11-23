import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { searchHits } from '../../server/sources';
import { chooseTempo, chordSheets, GUESS_BPM, partPicks, partRole, relatedSongsterr, songsterrMatch, songsterrParts, songsterrTempo, strummingTempo, textTempo, ugViews, type SongsterrHit } from './related';
import { bestVersion, groupHits } from './ugSearch';

// Real answers captured on 2026-11-23 and trimmed to the fields read (no lyrics, no tab text).
const fixture = (name: string) => readFileSync(new URL(`./fixtures/${name}`, import.meta.url), 'utf8');
const ug = (name: string) => searchHits(JSON.parse(fixture(name)).results);
const ss = (name: string): SongsterrHit[] => JSON.parse(fixture(name)).hits;

describe('UG views of a song', () => {
  it('are the search row’s views: the best chords and tab of Hotel California', () => {
    const hits = ug('ug-search-eagles-hotel-california.json');
    const views = ugViews(hits, 'Eagles', 'Hotel California');
    expect(views.map((v) => [v.label, v.url.split('/').pop()])).toEqual([
      ['chords', 'hotel-california-chords-46190'],
      ['tab', 'hotel-california-tabs-14288'],
    ]);
    // Exactly what the search page's row links to.
    const row = groupHits(hits).find((g) => g.song === 'Hotel California')!;
    expect(row.views.map((v) => v.hit.url)).toEqual(views.map((v) => v.url));
  });
  it('are the whole studio song: an intro or solo tab, or a live one, only when nothing else is', () => {
    const hits = ug('ug-search-eagles-hotel-california.json');
    expect(hits.find((h) => h.url.endsWith('-96835'))).toMatchObject({ part: 'solo', live: false });
    expect(hits.find((h) => h.url.endsWith('-1403188'))).toMatchObject({ part: '', live: true });
    // Without the best whole tab, the next whole studio tab, not the solo with more votes (96835).
    const rest = hits.filter((h) => !h.url.endsWith('-14288'));
    expect(ugViews(rest, 'Eagles', 'Hotel California').find((v) => v.label === 'tab')?.url).toMatch(/-101548$/);
    // Only pieces and live versions: the best of those still shows.
    const pieces = hits.filter((h) => h.type === 'Tabs' && (h.part || h.live));
    expect(ugViews(pieces, 'Eagles', 'Hotel California').map((v) => v.label)).toEqual(['tab']);
    expect(bestVersion([{ rating: 5, votes: 900, part: 'intro' }, { rating: 4, votes: 20, part: 'album' }, { rating: 5, votes: 500, live: true }])).toMatchObject({ part: 'album' });
  });
  it('keep guitar first: chords, tab, then bass and ukulele', () => {
    const views = ugViews(ug('ug-search-oasis-wonderwall.json'), 'Oasis', 'Wonderwall');
    expect(views.map((v) => v.label)).toEqual(['chords', 'tab', 'bass', 'ukulele']);
  });
  it('match the song loosely, never another song by the artist', () => {
    const hits = ug('ug-search-when-chai-met-toast-firefly.json');
    expect(ugViews(hits, 'when chai met toast', 'FIREFLY').map((v) => v.label)).toEqual(['chords']);
    expect(ugViews(hits, 'When Chai Met Toast', 'Fireflies')).toEqual([]);
  });
  it('list the chord sheets most voted first', () => {
    const urls = chordSheets(ug('ug-search-when-chai-met-toast-firefly.json'), 'When Chai Met Toast', 'Firefly');
    expect(urls.map((u) => [u.url.split('/').pop(), u.votes])).toEqual([
      ['firefly-chords-2319095', 10],
      ['firefly-chords-5380299', 0],
    ]);
  });
});

describe('the Songsterr transcription', () => {
  it('is the plain one, not a live, acoustic or cover version', () => {
    const m = songsterrMatch(ss('songsterr-search-eagles-hotel-california.json'), 'Eagles', 'Hotel California')!;
    expect(m.hit.songId).toBe(447);
    expect(m.others.map((h) => h.songId)).toEqual(expect.arrayContaining([18, 442, 438329]));
    // A solo, another artist's mix: not the same song.
    expect(m.others.map((h) => h.songId)).not.toContain(438376);
    expect(m.others.map((h) => h.songId)).not.toContain(36490);
  });
  it('is none for a song Songsterr hasn’t got', () => {
    expect(songsterrMatch(ss('songsterr-search-when-chai-met-toast-firefly.json'), 'When Chai Met Toast', 'Firefly')).toBeNull();
  });
  it('matches titles written differently and shared credits', () => {
    const hit = (artist: string, title: string, songId = 1): SongsterrHit => ({ songId, artist, title });
    expect(songsterrMatch([hit('Prateek Kuhad', 'Coldmess')], 'Prateek Kuhad', 'Cold - Mess')?.hit.songId).toBe(1);
    expect(songsterrMatch([hit('Prateek Kuhad', '🎺 Cold')], 'Prateek Kuhad', 'Cold - Mess')).toBeNull();
    expect(songsterrMatch([hit('Arijit Singh, Alka Yagnik', 'Agar Tum Saath')], 'Arijit Singh', 'Agar Tum Saath')?.hit.songId).toBe(1);
    expect(songsterrMatch([hit('The Lumineers', 'Ho Hey')], 'Lumineers', 'Ho Hey')?.hit.songId).toBe(1);
    // Only variants: none of them is the song as recorded.
    expect(songsterrMatch([hit('Oasis', 'Wonderwall (Easy)'), hit('Oasis', 'Wonderwall (Live)', 2)], 'Oasis', 'Wonderwall')).toBeNull();
    // A note that isn't a variant is fine.
    expect(songsterrMatch([hit('Oasis', 'Wonderwall (Remastered)')], 'Oasis', 'Wonderwall')?.hit.songId).toBe(1);
    // A part without a player can't be shown.
    expect(songsterrMatch([{ ...hit('Oasis', 'Wonderwall'), hasPlayer: false }], 'Oasis', 'Wonderwall')).toBeNull();
  });
});

describe('a transcription’s parts', () => {
  it('say what each part is to a guitarist', () => {
    expect(partRole({ instrument: 'Overdriven Guitar', name: 'Don Felder | Gibson Les Paul Standard | Lead Guitar' })).toEqual({ role: 'lead', acoustic: false });
    expect(partRole({ instrument: 'Acoustic Guitar (steel)', name: 'Don Felder | Takamine F385 | 12-String Acoustic Rhythm Guitar' })).toEqual({ role: 'rhythm', acoustic: true });
    expect(partRole({ instrument: 'Electric Bass (finger)', name: 'Randy Meisner | Rickenbacker 4001s Bass' }).role).toBe('bass');
    expect(partRole({ instrument: 'Tenor Sax', name: 'Don Henley | Lead Vocals', isVocalTrack: true }).role).toBe('vocals');
    expect(partRole({ instrument: 'Drums', name: 'Alan White | Shaker' }).role).toBe('drums');
    expect(partRole({ instrument: 'Acoustic Grand Piano', name: 'Noel Gallagher | Steinway | Piano' }).role).toBe('keys');
  });
  it('lead, rhythm and acoustic in a song played on both kinds of guitar (Hotel California)', () => {
    const t = relatedSongsterr(ss('songsterr-search-eagles-hotel-california.json'), 'Eagles', 'Hotel California')!;
    expect(t.defaultPart).toBe(3);
    const name = (i: number) => t.parts[i].name;
    expect(t.picks.map((p) => [p.label, name(p.index)])).toEqual([
      ['lead', 'Joe Walsh | Fender Telecaster Custom | Extra Lead Guitar'],
      ['rhythm', 'Joe Walsh | Fender Telecaster Custom | Rhythm Guitar'],
      ['acoustic', 'Don Felder | Takamine F385 | 12-String Acoustic Rhythm Guitar'],
      ['bass', 'Randy Meisner | Rickenbacker 4001s Bass'],
    ]);
  });
  it('just lead and rhythm in an acoustic song (Wonderwall)', () => {
    const hit = songsterrMatch(ss('songsterr-search-oasis-wonderwall.json'), 'Oasis', 'Wonderwall')!.hit;
    const parts = songsterrParts(hit);
    expect(partPicks(parts).map((p) => [p.label, parts[p.index].name])).toEqual([
      ['lead', 'Noel Gallagher | Takamine FP460SC | Lead Guitar'],
      ['rhythm', 'Noel Gallagher | Takamine FP460SC | Rhythm Guitar'],
      ['bass', 'Noel Gallagher | Bass '],
    ]);
  });
  it('leaves out a machine transcription few guitarists open, and says so when it offers one', () => {
    const machine = (views: number): SongsterrHit => ({ songId: 9, artist: 'Prateek Kuhad', title: 'Coldmess', tracks: [{ instrument: 'Electric Guitar (jazz)', name: 'Electric Guitar (jazz) (regenerated)', views }, { instrument: 'Drums', name: 'Drums (regenerated)', views: 4 }] });
    // Cold - Mess on 2026-11-23: its guitar part had 67 views.
    expect(relatedSongsterr([machine(67)], 'Prateek Kuhad', 'Cold - Mess')).toBeNull();
    expect(relatedSongsterr([machine(4000)], 'Prateek Kuhad', 'Cold - Mess')).toMatchObject({ id: 9, machine: true });
    // Songsterr's meta can say so too, with ordinary part names.
    const hc = ss('songsterr-search-eagles-hotel-california.json');
    expect(relatedSongsterr(hc, 'Eagles', 'Hotel California')?.machine).toBe(false);
    expect(relatedSongsterr(hc, 'Eagles', 'Hotel California', true)?.machine).toBe(true);
    const fewViews = hc.map((h) => ({ ...h, tracks: h.tracks?.map((t) => ({ ...t, views: 10 })) }));
    expect(relatedSongsterr(fewViews, 'Eagles', 'Hotel California', true)).toBeNull();
  });
  it('is none when nothing in it is for guitar or bass', () => {
    // When Chai Met Toast's "When We Feel Young" on Songsterr: one drums part.
    const drums: SongsterrHit = { songId: 810949, artist: 'When Chai Met Toast', title: 'When We Feel Young', tracks: [{ instrument: 'Drums', name: 'Drums |', views: 42 }] };
    expect(relatedSongsterr([drums], 'When Chai Met Toast', 'When We Feel Young')).toBeNull();
  });
  it('"guitar" when no part says lead or rhythm', () => {
    const parts = songsterrParts({ songId: 1, artist: 'a', title: 'b', tracks: [{ instrument: 'Electric Guitar (jazz)', name: 'Electric Guitar (jazz)', views: 5 }, { instrument: 'Drums', name: 'Drums' }] });
    expect(partPicks(parts)).toEqual([{ label: 'guitar', index: 0 }]);
  });
});

describe('tempo', () => {
  it('reads Songsterr’s tempo marker from the end of a part', () => {
    expect(songsterrTempo(fixture('songsterr-part-447-3.json'))).toBe(73);
    expect(songsterrTempo('{"measures":[],"automations":{"tempo":[{"measure":0,"bpm":120,"type":4},{"measure":9,"bpm":90}]}}')).toBe(120);
    expect(songsterrTempo('{"measures":[]}')).toBeNull();
    expect(songsterrTempo('{"automations":{"tempo":[]}}')).toBeNull();
    expect(songsterrTempo('{"automations":{"tempo":[{"bpm":7}]}}')).toBeNull();
  });
  it('reads a chord sheet’s strumming tempo', () => {
    expect(strummingTempo(JSON.parse(fixture('ug-strummings-hotel-california-chords-46190.json')).strummings)).toBe(73);
    expect(strummingTempo([{ bpm: 0 }, { bpm: '96' }])).toBe(96);
    expect(strummingTempo([])).toBeNull();
    expect(strummingTempo(undefined)).toBeNull();
  });
  it('finds a tempo written in a sheet', () => {
    expect(textTempo('Tuning: standard\nTempo: 73\n')).toBe(73);
    expect(textTempo('[Intro] (tempo ~ 120 bpm)')).toBe(120);
    expect(textTempo('played at about 96bpm')).toBe(96);
    expect(textTempo('BPM = 140')).toBe(140);
    expect(textTempo('♩ = 84')).toBe(84);
    expect(textTempo('Tempo: moderate\nCapo 2\n|-3-5-7-|')).toBeNull();
    expect(textTempo('Tempo 1000')).toBeNull();
    expect(textTempo(undefined)).toBeNull();
  });
  it('trusts Songsterr, then a voted sheet’s strumming, then a written tempo', () => {
    const ss = { bpm: 73, url: 's' };
    expect(chooseTempo({ songsterr: ss, strumming: [{ bpm: 80, url: 'u', votes: 900 }] })).toEqual({ bpm: 73, from: 'songsterr', guess: false, url: 's' });
    // The most voted sheet with a strumming, when 10 or more people voted on it.
    expect(chooseTempo({ strumming: [{ bpm: 96, url: 'few', votes: 3 }, { bpm: 88, url: 'many', votes: 2525 }] })).toMatchObject({ bpm: 88, from: 'strumming', guess: false, url: 'many', votes: 2525 });
    // A written tempo before a sheet few voted on.
    expect(chooseTempo({ strumming: [{ bpm: 96, url: 'few', votes: 3 }], text: [{ bpm: 76, url: 't' }] })).toMatchObject({ bpm: 76, from: 'text', guess: false });
  });
  it('shows a sheet few voted on as a guess, and nothing as ~90', () => {
    // Firefly: the only strumming is on a sheet nobody voted on.
    expect(chooseTempo({ strumming: [{ bpm: 140, url: 'f', votes: 0 }] })).toEqual({ bpm: 140, from: 'strumming', guess: true, url: 'f', votes: 0 });
    expect(chooseTempo({})).toEqual({ bpm: GUESS_BPM, from: 'guess', guess: true });
  });
  it('halves a double-time tempo when another source has the half', () => {
    expect(chooseTempo({ strumming: [{ bpm: 146, url: 'a', votes: 50 }], text: [{ bpm: 73, url: 't' }] })).toMatchObject({ bpm: 73, from: 'strumming', halved: true });
    expect(chooseTempo({ strumming: [{ bpm: 174, url: 'a', votes: 50 }, { bpm: 88, url: 'b', votes: 4 }] })).toMatchObject({ bpm: 87, halved: true });
    // Fast songs stay fast when nothing says half.
    expect(chooseTempo({ strumming: [{ bpm: 170, url: 'a', votes: 50 }], text: [{ bpm: 120, url: 't' }] })).toMatchObject({ bpm: 170 });
    // A tempo too unsure to show can still say so (Cold - Mess: a 123-vote sheet's 150, its machine transcription's 74).
    expect(chooseTempo({ strumming: [{ bpm: 150, url: 'a', votes: 123 }], witnesses: [74] })).toMatchObject({ bpm: 75, halved: true, guess: false });
    // Songsterr's own tempo is never halved.
    expect(chooseTempo({ songsterr: { bpm: 150, url: 's' }, strumming: [{ bpm: 75, url: 'a', votes: 50 }] })).toMatchObject({ bpm: 150, from: 'songsterr' });
  });
});
