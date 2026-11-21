# Fretboard

An ad-free, beginner-friendly guitar tab and chord viewer. Search any song, and it opens the tab from Ultimate Guitar without the ads, paywalls or clutter. Then you can transpose it, see every chord shape, learn the strumming and play along with a backing band synthesized in your browser.

## Run it

```bash
npm install
npm run dev
```

Open http://localhost:5173. The dev server also serves a small API (`server/ug.ts`) that fetches Ultimate Guitar search results and tab pages on your machine. The browser never loads UG's ads or trackers.

```bash
npm test        # unit tests: parsers, transposition, voicings, theory
npm run build   # typecheck + production build
npm run preview # serve the build (the API works here too)
```

## What works

Everything fits on one screen and the music moves inside it. Nothing to scroll.

- **The real recording plays**, and the page follows it. The server finds the song (SoundCloud through `yt-dlp`, since YouTube blocks it here), caches it in `.cache/`, and lines the sheet up with it (`scripts/sync.py`). Slow it to 0.75× or 0.5× without changing the pitch. The synth band is still there under ⋯.
- **Chords** (Ultimate Guitar) are aligned beat by beat: beat tracking, per-beat chroma and a Viterbi alignment that learns how long each chord lasts. The current chord, its shape, the beat and the strum arrow light up in time with the record.
- **Tabs** come from flat.io or Songsterr (full-song transcriptions with real rhythm and a part picker). Each note is placed where it is really played. A sung melody is matched against the vocal stem's pitch (Demucs + pYIN); an instrument part is locked onto the record's beat grid and snapped to the guitar stem's attacks.
- **Two layouts for each view**, so you can pick:
  - chords: **flow** (the whole sheet glides in a window) or **focus** (the line you're on, one before and three after, plus the current and next chord shapes);
  - tabs: **tape** (notes run past a fixed playhead with their real length and the singer's pitch line above them) or **page** (notation rows that turn like pages).
- Loop 1, 2 or 4 bars; ← → move a bar or chord; click any chord or note to jump there.
- Learning list, ⌘K palette, one-row-per-song search, transpose, capo tips, simplify, left-handed, dark and light.

Shortcuts: `Space` play/pause, `←` / `→` previous / next chord or bar, `[` / `]` transpose, `Esc` back to the start, `⌘K` search.

## How well it lines up

Measured on the two learning songs (`scripts/sync.py` reports these with every result):

| | measure | result |
|---|---|---|
| Wicked Game chords | fit of the shown chord to the audio, vs. the best possible | 0.737 of 0.743 (97.6% of the way from evenly spread chords) |
| First Love chords | same | 0.692 of 0.701 (96%) |
| First Love tab (sung melody) | tab notes that start on a sung note of the same pitch; notes matching the sung pitch | 60%; 73% |
| Wicked Game lead guitar (Songsterr) | notes within 60 ms of a guitar attack; bar length steadiness | 80%; 2.136 s ± 0.018 |

Layouts, measured during 20 s of playback at 1280×800 (First Love): page scroll 0 in all four. Chords: flow moves the eye 96 px up and down and shows 6.5 chords ahead; focus moves it 31 px and shows 4.5, with half the controls on screen. Tabs: tape keeps the eye on one band (25 px) with about 7 notes ahead; page shows about 44 notes ahead but jumps rows (148 px).

The audio tools run in isolated `uv` environments (librosa; Demucs + PyTorch for stems), installed on first use. Stems take a minute or two per song, once.

## Layout

```
server/ug.ts          UG search + tab fetch, flat.io scores, Songsterr parts (Vite middleware)
server/audio.ts       finds, caches and serves recordings and stems; runs the aligner
scripts/sync.py       lines chords and tab notes up with a recording
src/lib/music.ts      chords, keys, transposition, roman numerals, capo suggestions
src/lib/voicings.ts   chord shape finder
src/lib/sheet.ts      parser for UG markup and plain chords-over-lyrics text
src/lib/tabs.ts       ASCII tab parser
src/lib/audio.ts      Karplus–Strong guitar, drums, click, look-ahead clock
src/lib/practice.ts   play-along, text-tab and score playback engines
src/lib/flat.ts       flat.io score → timed tab
src/lib/songsterr.ts  Songsterr part → timed tab
src/lib/track.ts      the recording API and timing helpers (beat ⇄ second, current chord, strum slot)
src/lib/scoreLayout.ts  breaks a score into lines that fit the screen
src/data/library.ts   the songs being learned
src/components/       UI
src/data/demos.ts     public-domain demo songs (no copyrighted lyrics in this repo)
```

## Ideas next

Use the stems that are already split: mute the vocals or the guitar while you play along. Detect strumming from the guitar stem. Work out chords for songs with no sheet.
