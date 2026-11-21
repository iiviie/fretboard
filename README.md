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

- **The real recording plays**, and the page follows it. The server finds the song (SoundCloud through `yt-dlp`, since YouTube blocks it here), caches it in `.cache/` with a link to its page (setup's "recording ↗"), and lines the sheet up with it (`scripts/sync.py`). Slow it to 0.75× or 0.5× without changing the pitch. The synth band is still there: set play to synth in the setup.
- **Chords** (Ultimate Guitar) are aligned beat by beat: beat tracking, per-beat chroma and a Viterbi alignment that learns how long each chord lasts. The current chord, its shape, the beat and the strum arrow light up in time with the record.
- **Tabs** come from flat.io or Songsterr (full-song transcriptions with real rhythm and a part picker). Each note is placed where it is really played. A sung melody is matched against the vocal stem's pitch (Demucs + pYIN); an instrument part is locked onto the record's beat grid and snapped to the guitar stem's attacks. The song's chord names ride above the tab, taken from its chord sheet and placed where each chord really changes in the recording (at sounding pitch, so a sheet's capo is undone); click one to jump there.
- **Two layouts for each view**, so you can pick:
  - chords: **flow** (the whole sheet glides in a window) or **focus** (the line you're on, one before and three after, plus the current and next chord shapes);
  - tabs: **tape** (notes run past a fixed playhead with their real length and the singer's pitch line above them) or **page** (notation rows that turn like pages).
- **Stem mixer**: split the recording into vocals, drums, bass, guitar and other (Demucs `htdemucs_6s`; "other" is the original minus the four named parts, so piano, other and whatever Demucs missed, and all five together are exactly the original; about 30 s per song on Apple silicon's GPU, a few minutes on CPU, once). Then switch parts off or turn them down while it plays, e.g. no guitar to play it yourself, or drums only. In the setup's sound group: **split** once (it shows its progress, and keeps playing), then a **mix** of ready-made mixes (full, no guitar, no vocals, drums only, backing). The parts themselves fold away under the mix row so the setup stays on one screen: open them with the › beside "mix" (or "choose parts…" in the select, or a number key); the choice is remembered. Each part has a switch; point at its row for a level slider to drag (or Tab to it and use the arrow keys); click its name to hear only that part, again for all of them. When some parts are off, the player says so beside the speed (click it for the full mix again). **save mix ↓**, on the sound group's title line, downloads what you hear (shift-click for wav), a backing track to record over. If a browser can't play the parts file, the mixer says so and the whole recording plays as usual. The stems play from one 10-channel Opus file (`/api/audio/<id>/multi`, sample-aligned with the original, so every sync time still holds) through a Web Audio splitter, so they can never drift apart, and slowing down still keeps the pitch. Any mix downloads as m4a or wav (`/api/mix/<id>?levels=vocals:0,guitar:0.5&format=m4a`, linear gains 0–1, no boost so nothing clips).
- Loop 1, 2 or 4 bars (tabs: in the setup's view group, under layout; bars are numbered as on the tab, so a pickup is bar 0, and the player names the bar under the playhead); ← → move a bar or chord; click any chord or note to jump there. On a tab the chord sounding now stays at the left of the chord lane while the tab runs on.
- Learning list, ⌘K palette, one-row-per-song search, transpose, capo tips, simplify, left-handed, dark and light.

Shortcuts: `Space` play/pause, `←` / `→` previous / next chord or bar, `[` / `]` transpose, `Esc` back to the start (or, first, closes the adjust panel), `S` folds the setup away and back (folded, the chords page says its key and capo beside the tempo), `⌘K` search. With the stems split: `1`–`5` switch vocals, drums, bass, guitar, other on and off (and open the parts list), `0` plays them all.

Below 900 px wide the setup is behind **adjust**: it opens over the song, stops above the player and scrolls inside, so the player never moves. `Esc` or a click outside it closes it again.

## How well it lines up

Measured on the two learning songs (`scripts/sync.py` reports these with every result):

| | measure | result |
|---|---|---|
| Wicked Game chords | fit of the shown chord to the audio, vs. the best possible | 0.737 of 0.743 (97.6% of the way from evenly spread chords) |
| First Love chords | same | 0.692 of 0.701 (96%) |
| First Love tab (sung melody) | tab notes that start on a sung note of the same pitch; notes matching the sung pitch | 60%; 73% |
| Wicked Game lead guitar (Songsterr) | notes within 60 ms of a guitar attack; bar length steadiness | 80%; 2.136 s ± 0.018 |

Layouts, measured during 20 s of playback at 1280×800 (First Love): page scroll 0 in all four. Chords: flow moves the eye 96 px up and down and shows 6.5 chords ahead; focus moves it 31 px and shows 4.5, with half the controls on screen. Tabs: tape keeps the eye on one band (25 px) with about 7 notes ahead; page shows about 44 notes ahead but jumps rows (148 px).

The audio tools run in isolated `uv` environments (librosa; Demucs + PyTorch for stems), installed on first use. Stems take a minute or two per song, once. The aligner uses 4-stem `htdemucs` mp3s (`.cache/stems/htdemucs/`); the mixer has its own 6-stem lossless split (`.cache/stems/htdemucs_6s/<id>/*.flac` + `multi.v2.webm`), so the two never invalidate each other.

## Layout

```
server/ug.ts          UG search + tab fetch, flat.io scores, Songsterr parts (Vite middleware)
server/audio.ts       finds, caches and serves recordings and stems; runs the aligner; splits and renders mixes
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
src/lib/stems.ts      stem mixer logic: presets, solo, mix names, download URLs, level validation
src/lib/scoreLayout.ts  breaks a score into lines that fit the screen
src/data/library.ts   the songs being learned
src/components/       UI
src/data/demos.ts     public-domain demo songs (no copyrighted lyrics in this repo)
```

## Ideas next

Record yourself over a mix in the browser. Detect strumming from the guitar stem. Work out chords for songs with no sheet.
