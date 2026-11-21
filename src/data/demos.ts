/**
 * Public-domain songs bundled with the app, so it works offline and the repo
 * holds no copyrighted lyrics. Real songs are loaded live from Ultimate Guitar.
 */
import { parseChord } from '../lib/music';
import { patternFromString, songFromDemo, type DemoInput, type Song } from '../lib/song';

/** Turn ChordPro-style "[G]word" into UG's "[ch]G[/ch]word" (headers stay as they are). */
function chordPro(text: string): string {
  return text.replace(/\[([^\]\n]+)\]/g, (all, inner: string) => (parseChord(inner) ? `[ch]${inner}[/ch]` : all));
}

const STRINGS = ['E', 'A', 'D', 'G', 'B', 'e'];

/**
 * Build ASCII tab from a tiny note language:
 *   "A3+e0:4" = A string fret 3 and high e open together, lasting 4 dashes
 *   "|" = bar line. Default duration is 4 dashes (a quarter note).
 */
export function buildTab(score: string, perLine = 4): string {
  const bars = score.trim().split('|').map((b) => b.trim()).filter(Boolean);
  const lines: string[] = [];
  for (let start = 0; start < bars.length; start += perLine) {
    const rows = STRINGS.map(() => '-');
    for (const bar of bars.slice(start, start + perLine)) {
      for (const tok of bar.split(/\s+/)) {
        const [notes, dur] = tok.split(':');
        const d = Number(dur ?? 4);
        const placed = new Map<number, string>();
        for (const n of notes.split('+')) {
          const m = /^([EADGBe])(\d+)$/.exec(n);
          if (!m) throw new Error('Bad note ' + n);
          placed.set(STRINGS.indexOf(m[1]), m[2]);
        }
        const w = Math.max(d, ...[...placed.values()].map((v) => v.length + 1));
        for (let s = 0; s < 6; s++) rows[s] += (placed.get(s) ?? '').padEnd(w, '-');
      }
      for (let s = 0; s < 6; s++) rows[s] += '|';
    }
    lines.push(...STRINGS.map((_, i) => STRINGS[5 - i] + '|' + rows[5 - i]), '');
  }
  return lines.join('\n');
}

const demos: DemoInput[] = [
  {
    id: 'demo-amazing-grace',
    title: 'Amazing Grace',
    artist: 'John Newton (trad.)',
    type: 'Chords',
    key: 'G',
    bpm: 84,
    beatsPerBar: 3,
    difficulty: 'beginner',
    strumming: [patternFromString('Waltz (D DU DU)', 'D-DUDU', 8, 84)],
    text: chordPro(`[Intro]
[G]  [C]  [G]  [D]

[Verse 1]
A-[G]mazing [G7]grace, how [C]sweet the [G]sound
That saved a wretch like [D]me
I [G]once was [G7]lost, but [C]now am [G]found
Was [Em]blind, but [D]now I [G]see

[Verse 2]
'Twas [G]grace that [G7]taught my [C]heart to [G]fear
And grace my fears re-[D]lieved
How [G]precious [G7]did that [C]grace ap-[G]pear
The [Em]hour I [D]first be-[G]lieved

[Verse 3]
Through [G]many [G7]dangers, [C]toils and [G]snares
I have already [D]come
'Tis [G]grace hath [G7]brought me [C]safe thus [G]far
And [Em]grace will [D]lead me [G]home`),
  },
  {
    id: 'demo-auld-lang-syne',
    title: 'Auld Lang Syne',
    artist: 'Robert Burns (trad.)',
    type: 'Chords',
    key: 'D',
    bpm: 92,
    difficulty: 'beginner',
    strumming: [patternFromString('Folk (D DU UDU)', 'D-DU-UDU', 8, 92)],
    text: chordPro(`[Intro]
[D]  [A7]  [G]  [D]  x2

[Verse]
Should [D]auld acquaintance [A7]be forgot
And [D]never brought to [G]mind?
Should [D]auld acquaintance [A7]be forgot
And [G]days of [A7]auld lang [D]syne?

[Chorus]
For [D]auld [A7]lang syne, my dear
For [D]auld lang [G]syne
We'll [D]tak a cup o' [A7]kindness yet
For [G]days of [A7]auld lang [D]syne`),
  },
  {
    id: 'demo-red-river-valley',
    title: 'Red River Valley',
    artist: 'Traditional',
    type: 'Chords',
    key: 'C',
    bpm: 100,
    difficulty: 'beginner',
    strumming: [patternFromString('Country (D D DU D)', 'D-D-DUD-', 8, 100)],
    text: chordPro(`[Verse]
From this [C]valley they say you are [G]going
We will [G7]miss your bright eyes and sweet [C]smile
For they say you are taking the [C7]sunshine
That has [F]brightened our [C]pathway a [G7]while [C]

[Chorus]
Come and [C]sit by my side if you [G]love me
Do not [G7]hasten to bid me a-[C]dieu
But re-[C]member the Red River [F]Valley
And the [C]one that has [G7]loved you so [C]true`),
  },
  {
    id: 'demo-ode-to-joy',
    title: 'Ode to Joy',
    artist: 'Ludwig van Beethoven',
    type: 'Tab',
    key: 'C',
    bpm: 100,
    difficulty: 'beginner',
    text: `[Melody with bass]
${buildTab(`
A3+e0 e0 e1 e3 | E3+e3 e1 e0 B3 | A3+B1 B1 B3 e0 | E3+e0:6 B3:2 B3:8 |
A3+e0 e0 e1 e3 | E3+e3 e1 e0 B3 | A3+B1 B1 B3 e0 | E3+B3:6 B1:2 A3+B1:8 |
E3+B3 B3 e0 B1 | E3+B3 e0:2 e1:2 e0 B1 | E3+B3 e0:2 e1:2 e0 B3 | A3+B1 B3 E3+G0:8 |
A3+e0 e0 e1 e3 | E3+e3 e1 e0 B3 | A3+B1 B1 B3 e0 | E3+B3:6 B1:2 A3+B1:8
`)}`,
  },
  {
    id: 'demo-greensleeves',
    title: 'Greensleeves',
    artist: 'Traditional',
    type: 'Tab',
    key: 'Am',
    bpm: 96,
    beatsPerBar: 3,
    difficulty: 'intermediate',
    text: `[Theme]
${buildTab(`
e5 |
A0+e8:8 e10 | A0+e12:6 e13:2 e12 | E3+e10:8 e7 | E0+B8:6 e5:2 e7 |
A0+e8:8 e5 | A0+e5:6 B9:2 e5 | E0+e7:8 B9 | E0+B5:8 e5 |
A0+e8:8 e10 | A0+e12:6 e13:2 e12 | E3+e10:8 e7 | E0+B8:6 e5:2 e7 |
A0+e8:6 e7:2 e5 | E0+B9:6 B7:2 B9 | A0+e5:12 | A0+e5:12
`)}`,
  },
];

export const DEMO_SONGS: Song[] = demos.map(songFromDemo);

export function demoById(id: string): Song | undefined {
  return DEMO_SONGS.find((s) => s.id === id);
}
