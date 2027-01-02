import { readdirSync, readFileSync } from 'node:fs';
import { tuneScore, type Tune } from './tune';
import { join, resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { behindCapo, earSong } from './earSheet';
import { earBars, earScore } from './earScore';
import { mod12, parseChord } from './music';
import { patternsFor } from './song';
import { entryOf, hitEar, hitWords, inCatalog, moved, notHeard, notIn, searchHits, writtenDown, type HitRow, type OldHit } from './oldHits';
import { withEar } from './songs';
import { shapeNotes, voicingsFor } from './voicings';

const DIR = resolve(import.meta.dirname, '../../public/old-hits');
const json = <T>(name: string) => JSON.parse(readFileSync(join(DIR, `${name}.json`), 'utf8')) as T;
const rows = json<HitRow[]>('index');
const STANDARD = [40, 45, 50, 55, 59, 64];

describe('what the Rock Corpus has wrong (data/rock-corrections.json)', () => {
  it('is put right in the files', () => {
    expect(['michael-jackson-billie-jean', 'the-police-every-breath-you-take', 'the-five-satins-in-the-still-of-the-nite', 'bob-dylan-blowin-in-the-wind'].map((id) => json<OldHit>(id).key)).toEqual(['F#m', 'Ab', 'F', 'D']);
    expect(json<OldHit>('metallica-enter-sandman').lines.some((l) => /B/.test(l[2]))).toBe(true);
  });
  it('says why, each time', () => {
    const table: Record<string, { why: string; by?: number; proof?: string }> = JSON.parse(readFileSync(resolve(import.meta.dirname, '../../data/rock-corrections.json'), 'utf8'));
    for (const c of Object.values(table)) {
      expect(c.why).toBeTruthy();
      if (c.by) expect(c.proof).toMatch(/https:|acousticbrainz/);
    }
  });
});

describe('looking for an old hit', () => {
  const first = (q: string) => searchHits(rows, q)[0]?.[0];
  it('finds it by its names in any order', () => {
    for (const q of ['space oddity', 'bowie space oddity', 'oddity david bowie', 'Space Oddity by David Bowie chords']) expect(first(q), q).toBe('david-bowie-space-oddity');
    expect(first('mrs robinson')).toBe('simon-garfunkel-mrs-robinson');
    expect(first('u2 with or without you')).toBe('u2-with-or-without-you');
  });
  it('finds it spelt nearly right', () => {
    expect(first('creedance bad moon risin')).toBe('creedence-clearwater-revival-bad-moon-rising');
    expect(first('comme together beatles')).toBe('the-beatles-come-together');
    expect(first('simon garfunkle mrs robinson')).toBe('simon-garfunkel-mrs-robinson');
  });
  it('puts a band before a title that only has its name in it, and a title before both', () => {
    expect(searchHits(rows, 'queen')[0][2]).toBe('Queen');
    for (const band of ['The Police', 'The Doors', 'The Who']) expect(searchHits(rows, band)[0][2]).toBe(band);
    expect(searchHits(rows, 'queen of hearts')[0][1]).toBe('Queen Of Hearts');
  });
  it('finds two words typed as one', () => {
    expect(first('wake me up before you gogo wham')).toBe('wham-wake-me-up-before-you-go-go');
    expect(first('honeyhoney')).toBe('abba-honey-honey');
  });
  it('finds nothing for what isn’t there, nor for a letter', () => {
    for (const q of ['oasis wonderwall', 'zeher', 'hotel xylophone', 'a', '']) expect(searchHits(rows, q), q).toEqual([]);
  });
  it('leaves a song of the catalog to the catalog, whatever its address', () => {
    const row = rows.find((r) => r[0] === 'david-bowie-space-oddity')!;
    const theirs = { ...entryOf(row), id: 'bowie-space-oddity', title: 'Space Oddity (2015 Remaster)', views: [{ label: 'chords', href: '#/ug?u=x', from: 'ug' }] };
    expect(inCatalog(row, [theirs])).toBe(theirs);
    expect(notIn([row], [theirs])).toEqual([]);
    expect(notIn([row], [{ ...theirs, artist: 'Somebody Else' }])).toEqual([row]);
  });
});

describe('a song that only a program heard', () => {
  const row = rows.find((r) => r[0] === 'the-eagles-hotel-california')!;
  const heard = withEar({ ...entryOf(row), views: [], ear: true, earTab: true });
  it('doesn’t take the place of what people wrote down', () => {
    expect(heard.views.map((v) => v.from)).toEqual(['ear', 'ear']);
    expect(inCatalog(row, [heard])).toBeUndefined();
    expect(notIn([row], [heard])).toEqual([row]);
    expect(writtenDown(heard, rows)).toBe(row);
    expect(writtenDown({ ...heard, id: 'eagles-hotel-california', artist: 'Eagles', title: 'Hotel California (2013 Remaster)' }, rows)).toBe(row);
    expect(notHeard([heard], [entryOf(row)])).toEqual([]);
  });
  it('stays where nobody wrote it down', () => {
    const other = { ...heard, id: 'x-y', artist: 'X', title: 'Y' };
    expect(writtenDown(other, rows)).toBeUndefined();
    expect(notHeard([other], [entryOf(row)])).toEqual([other]);
  });
  it('but one that was built with somebody’s sheet keeps its page, as the eleven do', () => {
    const built = withEar({ ...heard, views: [{ label: 'chords', href: '#/ug?u=x', from: 'ug' }] });
    expect(inCatalog(row, [built])).toBe(built);
    expect(writtenDown(built, rows)).toBeUndefined();
    expect(notHeard([built], [entryOf(row)])).toEqual([built]);
  });
});

/** Every file there is: what the page makes of it. */
describe('every old hit', () => {
  const files = readdirSync(DIR).filter((f) => f.endsWith('.json') && f !== 'index.json').map((f) => f.replace(/\.json$/, ''));
  it('is in the index once, and the other way round', () => {
    expect(rows.map((r) => r[0]).sort()).toEqual([...files].sort());
    expect(new Set(files).size).toBe(files.length);
  });
  it('has nothing in it but numbers and names, and of the free lead sheets their words', () => {
    for (const id of files) {
      const h = json<OldHit>(id);
      expect(Object.keys(h).filter((k) => !['from', 'sung', 'loose', 'played', 'tune'].includes(k)).sort(), id).toEqual(['artist', 'beats', 'bpm', 'capo', 'key', 'lines', 'metre', 'seconds', 'title', 'v', 'words', 'year']);
      const numbers = (x: unknown): boolean => typeof x === 'number' || (Array.isArray(x) && x.every(numbers));
      if (h.words) expect(Object.entries(h.words).every(([k, v]) => ['lines', 'first', 'shift', 'id', 'at'].includes(k) && numbers(v)), id).toBe(true);
      // (Words without times only where there are none with; and none of either where nobody sings.)
      if (h.loose) expect([Object.keys(h.loose).sort().join(), Object.values(h.loose).every(numbers), h.words, h.sung, h.played], id).toEqual(['id,lines', true, null, undefined, undefined]);
      if (h.played) expect([h.played, h.words, h.sung], id).toEqual([true, null, undefined]);
    }
  });
  it('has words of its own only from a lead sheet: a moment for each syllable, each chord over one, no word lost', () => {
    const wrong: string[] = [];
    let n = 0;
    for (const id of files) {
      const h = json<OldHit>(id);
      if (!h.sung) continue;
      n++;
      if (h.from !== 'sheet' || h.words) wrong.push(`${id}: words that aren’t a lead sheet’s`);
      const last = h.lines[h.lines.length - 1][1];
      h.sung.forEach(([t, end, text, at], i) => {
        if (text.split(/[· ]/).length !== at.length) wrong.push(`${id}: ${text}: ${at.length} moments`);
        if (at[0] !== t || at.some((x, k) => k && x <= at[k - 1]) || end <= at[at.length - 1] || end > last + 0.01 || (i && t < h.sung![i - 1][3].at(-1)!)) wrong.push(`${id}: ${text}: times that don’t go forward`);
        if (/[_[\]]|^[· ]|[· ]$|[· ]{2}/.test(text)) wrong.push(`${id}: ${text}`);
      });
      const words = hitWords(h)!;
      const { song } = earSong(hitEar(h), { id, title: h.title, artist: h.artist, sheet: null }, words);
      const shown = song.sections.flatMap((s) => s.lines.flatMap((l) => (l.kind === 'pair' ? [l.lyric] : l.kind === 'lyric' ? [l.text] : [])));
      const plain = (x: string) => x.replace(/\s+/g, '');
      if (plain(shown.join('')) !== plain(words.flatMap((l) => l.words.map((w) => w.text)).join(''))) wrong.push(`${id}: words lost on the page`);
    }
    expect(wrong.slice(0, 20)).toEqual([]);
    expect(n).toBeGreaterThan(300);
  }, 60_000);
  it('has bars of the right length, rising times, and chords that can be drawn and sound as they are called, on the sheet and in the tab', () => {
    const wrong: string[] = [];
    for (const id of files) {
      const h = json<OldHit>(id);
      const no = (why: string) => wrong.push(`${id}: ${why}`);
      const ear = hitEar(h);
      for (const list of [ear.beats, ear.bars]) if (list.some((t, i) => i && !(t > list[i - 1]))) no('times that don’t rise');
      if (ear.chords.some((c, i) => !(c.end > c.t) || (i && c.t < ear.chords[i - 1].end - 0.002))) no('chords over each other');
      // As many beats from bar to bar as the file says.
      const counts = h.lines.flatMap(([t, , text]) => text.split('|').map((b, i) => ({ t, i, n: Number(/^\(([\d.]+)\)/.exec(b)?.[1] ?? h.beats) })));
      const at = new Map(ear.bars.map((b, i) => [b, i]));
      for (const c of counts) {
        const bar = at.get(Math.round(c.t * 1000) / 1000);
        if (bar === undefined) { no(`no bar at ${c.t}`); continue; }
        const [from, to] = [ear.bars[bar + c.i], ear.bars[bar + c.i + 1] ?? Infinity];
        const n = ear.beats.filter((b) => b >= from && b < to).length;
        if (to < Infinity && n !== Math.max(1, Math.round(c.n))) no(`a bar of ${n}, not ${c.n}`);
      }
      const capo = h.capo?.fret ?? 0;
      const shape = behindCapo(ear, capo);
      const pcs = new Map<string, Set<number>>();
      for (const name of new Set(ear.chords.map((c) => c.chord))) {
        if (name === 'N') continue;
        const p = parseChord(name);
        const v = voicingsFor(shape(name))[0];
        if (!p || !v) { no(`no shape for ${name}`); continue; }
        const want = new Set([...p.intervals.map((i) => mod12(p.root + i)), p.bass ?? p.root]);
        pcs.set(name, want);
        const sounds = shapeNotes(v, STANDARD).map((m) => mod12(m + capo));
        if (sounds.some((s) => !want.has(s)) || !sounds.includes(p.root)) no(`${name} drawn as ${shape(name)} sounds ${sounds}`);
      }
      const s = earScore(ear, ear.tab!, { id, title: h.title, artist: h.artist });
      if (!s) { no('no tab'); continue; }
      const told = earBars(ear)!.bars;
      for (const m of s.score.measures) {
        if (Math.abs(m.events.reduce((n, e) => n + e.dur, 0) - m.beats) > 1e-6) no(`bar ${m.number} of the tab isn’t full`);
        for (const e of m.events) {
          if (!e.notes.length) continue;
          const sounds = new Set(e.notes.map((n) => mod12(STANDARD[n.string] + n.fret + capo)));
          // (Struck in the time of some chord of that bar.)
          // (The tab's own bars: one counted far too fast before the music is left out of it.)
          const [from, to] = [told[m.index] - 0.1, (told[m.index + 1] ?? ear.seconds) + 0.1];
          const near = ear.chords.filter((c) => c.chord !== 'N' && c.end > from && c.t < to);
          if (!near.some((c) => [...sounds].every((x) => pcs.get(c.chord)?.has(x)))) no(`bar ${m.number} of the tab sounds ${[...sounds]}`);
        }
      }
      const sheet = earSong(ear, { id, title: h.title, artist: h.artist, sheet: null }, null);
      if (sheet.sync.changes.some((t, i) => t !== null && i && t < (sheet.sync.changes[i - 1] ?? 0))) no('a sheet whose chords go back');
    }
    expect(wrong.slice(0, 20)).toEqual([]);
  }, 120_000);
  it('has the written tune of a lead sheet as a tab a hand can play, over its own bars, each syllable with a note', () => {
    const wrong: string[] = [];
    const tunes = readdirSync(resolve(DIR, 'tune')).map((f) => f.replace(/\.json$/, ''));
    expect(files.filter((id) => json<OldHit>(id).tune).sort()).toEqual([...tunes].sort());
    expect(tunes.length).toBe(342);
    for (const id of tunes) {
      const h = json<OldHit>(id);
      const no = (why: string) => wrong.push(`${id}: ${why}`);
      if (h.from !== 'sheet') no('a tune of no sheet');
      const tune = json<Tune>(`tune/${id}`);
      const { score, sync } = tuneScore(tune, hitEar(h), { id, title: h.title, artist: h.artist });
      // (One bar more where the song ends on a shorter one.)
      if (![0, 1].includes(score.measures.length - tune.order.length)) no('other bars than its chords have');
      const struck = score.measures.flatMap((m) => m.events).filter((e) => !e.rest);
      if (struck.length !== sync.times.length || sync.times.some((t, i) => i && t <= sync.times[i - 1])) no('times that don’t go forward');
      for (const m of score.measures) {
        let at = m.start;
        for (const e of m.events) (Math.abs(e.t - at) > 1e-6 || e.notes.length > 1) && no(`bar ${m.number}`), (at = e.t + e.dur);
        if (Math.abs(at - m.start - m.beats) > 1e-6) no(`bar ${m.number} isn’t full`);
      }
      // The hand: nothing past the twelfth fret, and two notes in a row within four frets, but for an open string.
      const held = struck.map((e) => e.notes[0]).filter((n) => n.fret);
      if (struck.some((e) => e.notes[0].fret < 0 || e.notes[0].fret > 12 || e.notes[0].string < 0 || e.notes[0].string > 5)) no('off the neck');
      if (held.some((n, i) => i && Math.abs(n.fret - held[i - 1].fret) > 3)) no('a stretch');
      const without = (h.sung ?? []).flatMap((l) => l[3]).filter((t) => !sync.times.some((x) => Math.abs(x - t) < 0.02)).length;
      // (A syllable under a rest in the sheet; and one left out of it, which data/sheet-words.json puts in.)
      if (without > (['w-c-handy-beale-street-blues', 'kern-desylva-look-for-the-silver-lining'].includes(id) ? 1 : 0)) no(`${without} syllables with no note`);
    }
    expect(wrong.slice(0, 20)).toEqual([]);
  }, 60_000);
  it('is strummed in its own metre, and its key is no guess', () => {
    const wrong: string[] = [];
    for (const id of files) {
      const h = json<OldHit>(id);
      const { song } = earSong(hitEar(h), { id, title: h.title, artist: h.artist, sheet: null }, null);
      if (!song.keyFromSource) wrong.push(`${id}: a guessed key`);
      for (const p of patternsFor(song)) {
        const beats = p.strokes.length / (p.division / 4);
        // (A common pattern goes evenly round its bar; in threes there are no halves of a beat.)
        if (beats !== h.beats) wrong.push(`${id}: ${p.name} is ${beats} beats in ${h.metre}`);
        if (/\/8$/.test(h.metre) && p.division !== 4) wrong.push(`${id}: ${p.name} halves the beats of ${h.metre}`);
      }
    }
    expect(wrong).toEqual([]);
    expect(patternsFor({ strumming: [], beatsPerBar: 4, metre: '12/8' }).map((p) => p.strokes.join(''))).toEqual(['DDDD']);
    expect(patternsFor({ strumming: [], beatsPerBar: 4 }).length).toBe(5);
  });
  it('can be moved to where a file starts', () => {
    const ear = hitEar(json<OldHit>('u2-with-or-without-you'));
    const to = moved(ear, -3, 290);
    expect([to.seconds, to.chords[5].t, to.bars[9]]).toEqual([290, expect.closeTo(ear.chords[5].t - 3, 3), expect.closeTo(ear.bars[9] - 3, 3)]);
    expect(earScore(to, to.tab!, { id: 'x', title: '', artist: '' })).not.toBeNull();
  });
});
