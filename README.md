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

The look is deliberately quiet: one accent colour, small mono controls, and the song in the middle.

- **Learning list** on the home page: Wicked Game (Chris Isaak) and First Love / Late Spring (Mitski), each with a chords view and a tab view.
- **⌘K / `/`** opens a palette from anywhere: jump to a song you know, search a new one, or paste an Ultimate Guitar or flat.io link.
- **Search**: one row per song, with links to the best-rated chords, tab, bass and ukulele versions.
- **Chord pages**: chords sit on their syllables. One line of settings (transpose, capo, simplify, text size) fades out while you play. A tip appears when a capo would turn barre chords into open shapes. Chord shapes and the song's strumming pattern sit above the sheet.
- **Play-along**: Space plays the chords with a strummed guitar, plus a click or drums, from any chord you click. The current chord lights up and the page follows it.
- **Rhythm tabs from flat.io**: notes are drawn with their real rhythm (stems, beams, slides, ties). A cursor follows the music. Click any note to hear it and start there. Loop 1, 2 or 4 bars and slow down to 50% or 75%. ← → moves a bar.
- **Text tabs from Ultimate Guitar** are drawn as a staff and play with a cursor.
- **Original recording** in a small YouTube player (in the player's ⋯ menu).
- Dark and light themes. Settings are remembered per song.

Shortcuts: `Space` play/pause, `[` / `]` transpose, `←` / `→` bar (tabs), `Esc` stop, `⌘K` search.

## Layout

```
server/ug.ts          UG search + tab fetch, flat.io scores, YouTube lookup (Vite middleware)
src/lib/music.ts      chords, keys, transposition, roman numerals, capo suggestions
src/lib/voicings.ts   chord shape finder
src/lib/sheet.ts      parser for UG markup and plain chords-over-lyrics text
src/lib/tabs.ts       ASCII tab parser
src/lib/audio.ts      Karplus–Strong guitar, drums, click, look-ahead clock
src/lib/practice.ts   play-along, text-tab and score playback engines
src/lib/flat.ts       flat.io score → timed tab
src/lib/scoreLayout.ts  breaks a score into lines that fit the screen
src/data/library.ts   the songs being learned
src/components/       UI
src/data/demos.ts     public-domain demo songs (no copyrighted lyrics in this repo)
```

## Ideas next

Stem separation (mute vocals or guitar), chords, key and BPM detected from audio, strumming detected from audio, and chords synced to the original recording.
