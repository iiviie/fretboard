/**
 * One song of the McGill Billboard set (CC0; docs/sources.md, "Old hits"), as people wrote it down in salami_chords.txt: a line a phrase, with the
 * moment it begins, the part of the song, its bars with their chords, and who leads. Read here as it stands; ./build.ts makes a song of it.
 */

export interface Bar {
  /** How many of the song's beats it lasts: 3/8 among quarter notes is 1.5. Null for a pause, which is as long as it is. */
  beats: number | null;
  /** One chord for the whole bar, or the chords at equal steps of it: Harte's names, "N" for none, "*" where nobody wrote any down. */
  chords: string[];
}
export interface Phrase {
  t: number;
  end: number;
  /** A letter, where a part of the song begins; parts with the same letter are alike. */
  kind: string | null;
  /** What that part is called: "verse". */
  name: string | null;
  /** None where it is no music: silence, noise, applause. */
  bars: Bar[];
  /** Whether somebody sings: null where the song marks no voice. */
  voice: boolean | null;
}
export interface Annotation {
  title: string;
  artist: string;
  /** As long as the recording they had. */
  seconds: number;
  /** The metre most of the song is in, as it is written, and the beats the app counts in it. */
  metre: string;
  beats: number;
  /** The note the song is home on: for how long each was. */
  tonics: [note: string, seconds: number][];
  phrases: Phrase[];
  /** Every bar's time was written down, not only the lines': nothing about them is guessed from the tempo. */
  barred?: true;
}

/** The beats counted in a bar: three eighths are one where the metre is counted so. */
const BEATS: Record<string, number> = { '12/8': 4, '9/8': 3, '6/8': 2 };
const inThrees = (metre: string) => metre in BEATS;
/** A bar of this metre, in the beats of the song around it. */
export function beatsOf(metre: string, around: string): number {
  const [n, d] = metre.split('/').map(Number);
  if (!(n > 0) || !(d > 0)) throw new Error(`no metre: ${metre}`);
  // (A bar of 2/4 or 4/4 inside a song counted in threes has that many of its beats.)
  return d === 8 ? (inThrees(around) ? n / 3 : n / 2) : (n * 4) / d;
}

const NAMES: [RegExp, string][] = [
  [/^pre-?\s?chorus/, 'pre-chorus'],
  [/^(trans|transition|key change|modulation)$/, 'transition'],
  [/^fade ?in$/, 'intro'],
  [/^fade ?out$/, 'outro'],
  [/^(ending|coda)$/, 'outro'],
  [/^intro/, 'intro'],
  [/^verse/, 'verse'],
  [/^chorus/, 'chorus'],
  [/^(instrumental break|instrumental)$/, 'instrumental'],
  [/^(\(?secondary\)? theme|main theme|theme)$/, 'theme'],
  [/^(vocal|spoken)$/, 'verse'],
  [/^spoken verse$/, 'verse'],
];
function called(words: string[]): string | null {
  for (const w of words) {
    const known = NAMES.find(([re]) => re.test(w));
    if (known) return known[1];
    if (/^(pre-intro|pre-verse|bridge|solo|interlude|outro|refrain)$/.test(w)) return w;
  }
  return null;
}

/** `| A:min | G:maj . . D:7 | (2/4) C:maj |` → its bars. */
function barsIn(text: string, metre: string): Bar[] {
  return text.split('|').map((b) => b.trim()).filter(Boolean).map((b) => {
    const words = b.split(/\s+/);
    if (words[0] === '&pause') return { beats: null, chords: ['N'] };
    const own = /^\((\d+\/\d+)\)$/.exec(words[0])?.[1];
    if (own) words.shift();
    let before = 'N';
    const chords = words.map((w) => (w === '.' ? before : (before = w)));
    return { beats: beatsOf(own ?? metre, metre), chords: chords.length ? chords : ['N'] };
  });
}

export function readAnnotation(text: string): Annotation {
  const head = (k: string) => new RegExp(`^# ${k}: *(.*)$`, 'm').exec(text)?.[1].trim() ?? '';
  let metre = '4/4';
  let tonic = '';
  let singing = false;
  const marked = /\(voice|voice\)/.test(text);
  const phrases: (Phrase & { metre: string; tonic: string })[] = [];
  for (const line of text.split(/\r?\n/)) {
    const change = /^# (metre|tonic): *(\S+)/.exec(line);
    if (change) change[1] === 'metre' ? (metre = change[2]) : (tonic = change[2]);
    if (line.startsWith('#') || !line.trim()) continue;
    const [at, ...rest] = line.split('\t');
    const t = Number(at);
    const said = rest.join('\t');
    if (!Number.isFinite(t) || !rest.length) throw new Error(`no line of an annotation: ${line.slice(0, 60)}`);
    if (phrases.length) phrases[phrases.length - 1].end = t;
    if (said.trim() === 'end') break;
    const body = /\|(.*)\|/.exec(said);
    const before = (body ? said.slice(0, body.index) : said).split(',').map((x) => x.trim()).filter(Boolean);
    const after = body ? said.slice(body.index + body[0].length) : '';
    const begins = /\((voice|rap|spoken)\b/.test(after);
    const ends = /\b(voice|rap|spoken)\)/.test(after);
    const kind = before.find((x) => /^[A-Z]'*$/.test(x))?.[0] ?? null;
    const times = Number(/(?:^|,|\s)x(\d+)/.exec(after)?.[1] ?? 1);
    const bars = body && kind !== 'Z' ? barsIn(body[1], metre) : [];
    phrases.push({
      t,
      end: t,
      kind,
      name: kind || before.length ? called(before.map((x) => x.toLowerCase())) : null,
      bars: Array.from({ length: times }, () => bars).flat(),
      voice: marked ? singing || begins : null,
      metre,
      tonic,
    });
    singing = (singing || begins) && !ends;
  }
  const weigh = (of: (p: (typeof phrases)[number]) => string) => {
    const sum = new Map<string, number>();
    for (const p of phrases) if (p.bars.length && of(p)) sum.set(of(p), (sum.get(of(p)) ?? 0) + p.end - p.t);
    return [...sum].sort((a, b) => b[1] - a[1]);
  };
  const most = weigh((p) => p.metre)[0]?.[0] ?? '4/4';
  return {
    title: head('title'),
    artist: head('artist'),
    seconds: phrases[phrases.length - 1]?.end ?? 0,
    metre: most,
    beats: beatsOf(most, most),
    tonics: weigh((p) => (p.tonic === '?' ? '' : p.tonic)),
    phrases: phrases.map(({ metre: _, tonic: __, ...p }) => p),
  };
}
