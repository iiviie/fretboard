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

- **Search**: results grouped by song, with the best version first (rating weighted by votes) and filters for Chords, Tabs, Bass and Ukulele. You can also paste an Ultimate Guitar link into the search box.
- **Chord sheets**: each chord sits on its syllable and wraps with the words on small screens. Hover a chord for its diagram; click it to hear it.
- **Transpose and capo**: correct sharp/flat spelling for the new key. Chord diagrams are recalculated for any chord, using a voicing search plus hand-checked open shapes.
- **Simplify** (plain majors and minors), **left-handed** diagrams, text size and auto-scroll. Settings are remembered per song.
- **Play-along**: steps through the song's chords at any BPM with a count-in, a strummed guitar using the song's own strum pattern (from UG when it has one), drums and a click, plus a mixer. The current chord lights up and the page follows it.
- **Strumming panel**: the pattern with counts (1 & 2 &…), highlighted in time.
- **Theory panel**: key (from the tab, or worked out from the chords), scale, chords in the key with roman numerals, the song as numbers, and **capo suggestions** that turn barre chords into open shapes.
- **Tablature**: ASCII tabs are drawn as a real staff that re-flows to the screen width. Press Play for a moving cursor, or click a note to hear it.
- **Original track**: plays the recording from YouTube in a mini player, slowed to 0.5× or 0.75× if you want.
- Saved songs, recently played, dark and light themes.

Shortcuts: `Space` play/pause, `[` / `]` transpose, `S` auto-scroll.

## Layout

```
server/ug.ts          UG search + tab fetch, YouTube lookup (Vite middleware)
src/lib/music.ts      chords, keys, transposition, roman numerals, capo suggestions
src/lib/voicings.ts   chord shape finder
src/lib/sheet.ts      parser for UG markup and plain chords-over-lyrics text
src/lib/tabs.ts       ASCII tab parser
src/lib/audio.ts      Karplus–Strong guitar, drums, click, look-ahead clock
src/lib/practice.ts   play-along and tab playback engines
src/components/       UI
src/data/demos.ts     public-domain demo songs (no copyrighted lyrics in this repo)
```

## Ideas next

Stem separation (mute vocals or guitar), chords, key and BPM detected from audio, strumming detected from audio, and chords synced to the original recording.
