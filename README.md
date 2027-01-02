# Fretboard

An ad-free, beginner-friendly guitar tab and chord viewer. Open a song, or paste a chord sheet or tab of your own. Then you can transpose it, see every chord shape, learn the strumming and play along with a backing band synthesized in your browser.

Ultimate Guitar and Songsterr don't let programs read their tabs, so Fretboard asks them nothing: see [docs/sources.md](docs/sources.md). What this file says of reading them holds only where their setting is on.

## Run it

```bash
npm install
npm run dev
```

Open http://localhost:5173. The dev server also serves a small API (`server/ug.ts`) that reads the catalog and flat.io scores on your machine. Ultimate Guitar and Songsterr are off (`READ_ULTIMATE_GUITAR`, `READ_SONGSTERR`), as on the site.

```bash
npm test        # unit tests: parsers, transposition, voicings, theory
npm run build   # typecheck + production build
npm run preview # serve the build (the API works here too)
```

## What works

Everything fits on one screen and the music moves inside it. Nothing to scroll.

- **Your songs, checked.** Home lists the catalog (`data/songs`, built by the song pipeline: six songs today; a separate evaluation set of requested songs lives in `data/eval/`, see [docs/song-pipeline.md](docs/song-pipeline.md)): each song's chords and tab, and a few dim words when something doesn't follow its recording ("tab not lined up", "no recording"). Typing filters it; Enter searches the web. Opened most recently first, then newest.
- **The real recording plays**, and the page follows it only when that was checked. A catalog song's page plays its pinned recording and follows it with exactly the alignment its build measured and judged (`/api/songs/<id>/play`: the build's own request, from the aligner's cache, compared with the report's times on every call). If the gates said the sheet or tab doesn't line up, the recording still plays but nothing pretends to follow it: the page says "not lined up with this recording", and ← → / clicks / swipes (and, in focus, a vertical scroll) move only the page's cursor; the synth plays it in time. "beats unchecked" or "timing approximate" beside the tempo when the verdict carries that caveat. Beside "recording ↗" (which opens the recording's own page, YouTube or SoundCloud), whose upload it is: "uploaded by <name>" for someone else's (no gate can prove a third-party upload is the original rather than a faithful cover, so the page says whose it is and links to it), "your file" or "your link · <channel>" for yours, nothing for the artist's, an official channel's or a label's own; and "another cut", "a little off pitch" or "unverified" when that applies. A sheet written in other shapes than the recording's key is shown moved to it ("transposed to match the recording"). Every part of a checked tab follows as the tab does: the parts share one bar grid, the one the checked part was lined up on (`server/pipeline/grid.ts`), so a part is never aligned on its own. Another chord-sheet version than the checked one plays the song's recording with nothing following it and says "not checked against the recording" ("check this one" measures it against the recording in under a minute, and makes it the song's sheet only if it lines up better). A song with no recording plays the synth and says "no recording · add one", with the reason in its hint (Nirvana's: the recordings found look like other performances). To give a song a recording, drop an audio file (your own copy) anywhere on its page: the page says "drop to use this as the song's recording" while the file is over it, then lines the song up with it (about 5 minutes; the status line says where it is) and follows it by itself, or says why it couldn't. A song not in the catalog opens at once with the synth, and "line it up · about 5 min" requests it. Slow the recording to 0.75× or 0.5× without changing the pitch. The synth band is always there: set play to synth in the setup.
- **Old hits**: 1270 songs found by typing their names, with chords people wrote down and gave away, and a tab arranged from them: 739 of the charts from 1958 to 1991 (McGill University's Billboard set, CC0), 183 more of the best-known rock songs (the Rock Corpus of Trevor de Clercq and David Temperley, CC BY 4.0) and 348 old songs, carols and hymns (the Public Domain Song Anthology of David Berger and Chuck Israels, CC0, most with their words). [docs/sources.md](docs/sources.md), "Old hits". No recording: the page's guitar plays, or a sound file of your own, which stays in your browser.
- **Your own tab** (`#/add`, home's "add your own tab", ⌘K, or "add your own" on a page whose site refuses): paste chords or a tab, or give a .txt, .musicxml, .mxl or Guitar Pro file (.gp3 to .gp). It opens like any other, with every playing feature, and is kept in that browser only: nothing is sent anywhere. Added on a song of the catalog it stands beside its recording: a chord sheet follows it when it is the one the recording was lined up with, and anything else you scroll along by hand. A file can be dropped on any song's page, on home or on a search. Rename or remove it on the same page.
- **Your own sound file** (`#/hear`; off unless switched on, [docs/deploy.md](docs/deploy.md)): a song that isn't here, from a file you have. Your browser listens to it and works out chords and a tab, which may be wrong in places; the ordinary pages then play your file in step. File and song stay in that browser, are found again there by searching, and are renamed or removed on `#/add`.
- **Request a song** (`#/request`, home's "not here? request a song", ⌘K's last row, the search page's last line, or "line it up" on a song's page): artist, title, and if you have them a chord sheet (Ultimate Guitar), a tab (Songsterr / flat.io), a recording (one YouTube video or one SoundCloud track, or an audio file dropped anywhere on the page or chosen with "choose a file", 20 s – 20 min, ≤ 60 MB). The server runs the pipeline (`requestSong`: resolve → repair → build) in a background worker, one song at a time; the page shows the five stages as they happen. About 5 minutes for a new song (more with a queue; the page says how long); leave and come back (`#/request?job=<id>`). A request ends one of three ways:
  - **it lines up**: "open chords · open tab", and the song is in your list, following its recording;
  - **added, but not all of it lines up** (or no recording could be used: synth only): it's in your list with a few dim words ("tab not lined up", "no recording"), and the request page says what would fix it (another sheet or tab link, a YouTube or SoundCloud link, or an audio file), with the form there to give it;
  - **refused**: a bad link (every bad field is marked at once), or no chord sheet and no tab could be found ("couldn't be finished" on home, with retry): nothing is added.

  A request runs in a scratch space (`server/pipeline/scratch.ts`, its own cache folder): your song's recording, parts and alignments aren't touched while it runs, and the page goes on following them. Only a result that is kept replaces them, in one move during which the page briefly says it's being updated. A request never makes one of your songs worse: a link given for a song already in your list is tried in its place and kept only if it lines up better, and the song's checked sheet or tab part is never swapped for another one by a request.
- **Remove a song** from your songs: point at its row on home, "remove", then "sure?". Its recipe and report go, with everything kept for it in `.cache/`. A song being requested or rebuilt can't be removed meanwhile.
- **Words beside the tab** need lined-up chords: the words panel follows the recording through the chord sheet's checked alignment, so it's there even when the tab itself isn't lined up (the tape's chord and word lanes need the tab lined up too).
- **Chords** (Ultimate Guitar) are aligned beat by beat: beat tracking, per-beat chroma and a Viterbi alignment that learns how long each chord lasts. The current chord, its shape, the beat and the strum arrow light up in time with the record.
- **Tabs** come from flat.io or Songsterr (full-song transcriptions with real rhythm and a part picker). Each note is placed where it is really played. A sung melody is matched against the vocal stem's pitch (Demucs + pYIN); an instrument part is locked onto the record's beat grid and snapped to the guitar stem's attacks. The song's chord names ride above the tab, taken from its chord sheet and placed where each chord really changes in the recording (at sounding pitch, so a sheet's capo is undone); click one to jump there.
- **Two layouts for each view**, so you can pick:
  - chords: **flow** (the whole sheet glides in a window) or **focus** (the line you're on, one before and three after, plus the current and next chord shapes);
  - tabs: **tape** (notes run past a fixed playhead with their real length and the singer's pitch line above them) or **page** (notation rows that turn like pages).
- **Stem mixer**: split the recording into vocals, drums, bass, guitar and other (Demucs `htdemucs_6s`; "other" is the original minus the four named parts, so piano, other and whatever Demucs missed, and all five together are exactly the original; about 30 s per song on Apple silicon's GPU, a few minutes on CPU, once). Then switch parts off or turn them down while it plays, e.g. no guitar to play it yourself, or drums only. In the setup's sound group: **split** once (it shows its progress, and keeps playing), then **mix** ‹ full › steps through ready-made mixes (full, no guitar, no vocals, drums only, backing; click the name for full again), and the five parts sit under it, each with a switch; point at a part's row for a level slider to drag (or Tab to it and use the arrow keys); click its name to hear only that part, again for all of them. When some parts are off, the player says so beside the speed (click it for the full mix again). **save mix ↓**, on the sound group's title line, downloads what you hear (shift-click for wav), a backing track to record over. With everything on, the plain recording plays (a tenth of the size, and every browser can); the parts file is fetched only when somebody changes the mix, and takes over at the same moment of the song. Safari says it can play that file and then never does, so a tiny one is tried first: where it can't, the mixer says "parts · not on this browser" and the whole recording plays as usual. The stems play from one 10-channel Opus file (`/api/audio/<id>/multi`, sample-aligned with the original, so every sync time still holds) through a Web Audio splitter, so they can never drift apart, and slowing down still keeps the pitch. Any mix downloads as m4a or wav (`/api/mix/<id>?levels=vocals:0,guitar:0.5&format=m4a`, linear gains 0–1, no boost so nothing clips).
- Loop 1, 2 or 4 bars (tabs: in the setup's view group, under layout; bars are numbered as on the tab, so a pickup is bar 0, and the player names the bar under the playhead; the loop is the amber stretch of the timeline and the player says `loop 2 bars`, a click on it stops the loop; a tab that isn't lined up with its recording loops with the synth only); ← → move a bar or chord; click any chord or note to jump there. On a tab the chord sounding now stays at the left of the chord lane while the tab runs on.
- **Go anywhere by the words.** On the chords page (flow or focus) click a word to go to the chord it's sung over (words before a line's first chord take the chord before it; a line with no chords is placed between the chords around it), or a section's heading (`verse 1`, `chorus`) for its first chord. Pointing at a line brightens it and underlines the word under the pointer. Playing, it plays on from there; paused, play starts there (a line already in view stays put under the pointer, so the next click lands where you aim). Dragging to select text never moves anything.
- **Swipe through the song.** A sideways swipe over the song or the player (a finger, two on a trackpad, shift + scroll, a mouse's side wheel) moves the playhead like dragging the tape: swiping right-to-left (scrolling right) goes later. Under a finger the tape itself moves with it, silent while it's held, and glides on after a flick; a finger that starts at the screen's side edge is the browser's own (back). Setup's view group, **swipe**: `notes` steps a chord (chords page) or a note (tab page; a bar where a part has no notes), `seconds` scrubs, further the faster you swipe, `off`. The timeline shows the dot and its readout while you swipe. Inside a tab's loop, swipes stay inside the loop. Vertical scrolling is untouched, and a swipe never pages the browser back.
- **A song keeps its place.** Its place, loop, speed and mix survive switching views, going home and back, and a reload in the same tab (phones drop pages they haven't shown for a while): it is found again paused where it was. The visit's places are kept in `sessionStorage` (`src/lib/visit.ts`).
- **Lyrics beside the tab** (tab page, view group, **lyrics**): the section you're in, the line being sung now, the one before and the next ones, moving a line at a time with the recording, so you know where you are while reading the notation. Click a line, or a word in the tape's words lane, to go there. On the tape it sits under the words lane (which keeps word-by-word timing; this gives the line around it); on the page layout it sits above the rows. Both speak one highlight language: words sung amber, the word being sung bright, words to come dim, lines gone by fainter (a line stays put but looks past through a solo). The tape runs the whole recording, so before and after the tab its chords and words go on over an empty staff, with a note saying where the tab starts (click it to go there). The player names the section, and the stretch of the timeline for the section you're in is a shade brighter. With the recording, the time, bar, section, timeline and words always describe the same moment: a tab's page opens (and `Esc` returns) at the tab's first bar in the recording, and outside the tab's part of the recording the bar reads `–`.
- ⌘K palette, one-row-per-song search, transpose, capo tips, simplify, left-handed, dark and light.

Play starts where the clock says: a fresh chords page plays the intro from 0:00 (a chord, or a note of a tab, that you chose is led in to). One thing sounds at a time, Pause stops whatever does, and place, speed, loop and mix stay as they were between a song's views, and home and back. If nothing is heard yet, the player says why beside the button.

Shortcuts: `Space` play/pause (with the synth it starts at once, from the cursor; setup's sound group has a **count-in** switch, off by default, for four clicks first), `←` / `→` previous / next chord or bar, `[` / `]` transpose, `Esc` back to the start (the tab's first bar on a tab page; or, first, closes the adjust panel), `S` folds the setup away and back (folded, the chords page says its key and capo beside the tempo), `⌘K` search, `?` lists the keys of the page you're on. With the stems split: `1`–`5` switch vocals, drums, bass, guitar, other on and off, `0` plays them all. The line above the player moves through the song: click or drag it (with the synth playing, it goes quiet while you drag and plays on from where you let go, without a count-in); pointing at it says what's there (time, section, chord or bar); Tab to it and ← → move 5 s (a chord or bar with the synth), Home / End go to the ends. A sideways swipe over the song or the player moves a chord / note at a time, or by seconds (setup: swipe). Click the words or a heading to go there. Section headings are tab stops (Enter goes there); lyric lines are for the pointer, since the chord the song is on is a tab stop and ← → move through the chords. A control reached with Tab keeps its keys: Space presses a button or switch, the arrows go through a choice; everywhere else Space plays.

The swipe's feel lives in `src/lib/swipe.ts` (`TUNING`): `stepPx` (sideways pixels per note on a slow drag: larger is slower), `slowPx` / `fastPx` / `flickGain` (how much a quick swipe counts for more: a fast flick travels 4–6 notes; lower `flickGain` for fewer), `minStepMs` (fastest step rate: larger means a flick moves fewer notes), `secondsPerPx` (how far `seconds` scrubs), and how much the trackpad's momentum after a fling counts (`momentumNotes`, `momentumSeconds`).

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

## Checking a song (pipeline)

`npm run song -- resolve "Artist" "Title"` pins everything a song needs (recording, chord sheet, tab, reference lengths, tool versions) in `data/songs/<id>.recipe.json`; `npm run song -- build <id>` measures what those choices produce and judges each stage (recording, chords, tab, stems) against gates, into `data/songs/<id>.report.json`; `npm run song -- report` compares songs. Repairs run as part of resolve (`npm run song -- repair <id>` alone). See [docs/song-pipeline.md](docs/song-pipeline.md).

The app uses the pipeline through `/api/songs` (`server/songs/`): `GET /api/songs` (the catalog), `GET /api/songs/<id>` (verdicts, the reasons in plain words, what was chosen and why, the tab's parts), `GET /api/songs/<id>/play?view=chords|tab[&part=n]` (what a page plays and follows; when the cache lacks the checked alignment it answers at once and queues a build-only job, which writes nothing and reports a different verdict instead of accepting it), `POST /api/songs` (a request; a song already in the catalog with nothing new returns at once), `GET /api/songs/jobs/<id>` (a request's progress; `DELETE` dismisses a finished one), `POST /api/songs/uploads` (an audio file, checked with ffprobe). Jobs live in `.cache/jobs/` (each with its log, `<id>.log`: every stage line, stamped, and any error with its stack), uploads in `.cache/uploads/`, both swept after 14 days; at most 8 wait.

## Layout

```
server/ug.ts          the local API (Vite middleware)
server/sources.ts     the only module that asks UG, Songsterr and flat.io, and the switch for each
server/songs/         the catalog API, request jobs (worker.ts runs one in its own process), uploads, input checks
server/audio.ts       finds, caches and serves recordings and stems; runs the aligner; splits and renders mixes
scripts/sync.py       lines chords and tab notes up with a recording
scripts/probe.py      the pipeline's measurements: recording sanity, 12-key chord scan + spot checks, stems
scripts/song.ts       the pipeline's command line (npm run song)
server/pipeline/      song recipes, builds, gates and reports (thresholds.ts holds every number)
data/songs/           each song's recipe and report
src/lib/music.ts      chords, keys, transposition, roman numerals, capo suggestions
src/lib/voicings.ts   chord shape finder
src/lib/sheet.ts      parser for UG markup and plain chords-over-lyrics text
src/lib/tabs.ts       ASCII tab parser
src/lib/audio.ts      Karplus–Strong guitar, drums, click, look-ahead clock
src/lib/practice.ts   play-along, text-tab and score playback engines
src/lib/flat.ts       flat.io score → timed tab
src/lib/songsterr.ts  Songsterr part → timed tab
src/lib/oldHits.ts    songs whose chords people wrote down (public/old-hits, made by scripts/old-hits.ts from server/oldHits/)
src/lib/findStart.ts  where such a song starts in a visitor's own sound file
src/lib/ownFile.ts    a visitor's own text or file → sheet or timed tab (chordPro.ts, musicxml.ts, zip.ts; Guitar Pro: gp5.ts, gpif.ts, gpx.ts, repeats.ts)
src/lib/ownTabs.ts    where those are kept: this browser's IndexedDB
src/lib/fits.ts       does a visitor's chord sheet go with the recording? (ownFit.ts: found out once, in the browser)
src/lib/track.ts      the recording API and timing helpers (beat ⇄ second, current chord, strum slot)
src/lib/stems.ts      stem mixer logic: presets, solo, mix names, download URLs, level validation
src/lib/scoreLayout.ts  breaks a score into lines that fit the screen
src/lib/swipe.ts      sideways wheel gestures and fingers → note steps or seconds (thresholds, rate limit, momentum, glide)
src/lib/visit.ts      what a visit keeps through a reload (each song's place, the tab's loop)
src/lib/recPlayer.ts  the one player of recordings: plain file or parts, places, speed, stalls and failures
src/lib/floor.ts      one thing sounds at a time; the screen stays awake for it; the iPhone's audio session
src/lib/lyricSeek.ts  where a click on a sheet's words or headings goes
src/lib/lyrics.ts     a sheet's words timed on the recording; the line being sung
src/lib/songs.ts      the catalog in the app: which song a page is, verdict → what the page does and says
src/data/library.ts   the first two songs' hand-picked links (the pipeline's resolve still reads them; home falls back to them offline)
src/components/       UI
src/data/demos.ts     public-domain demo songs (no copyrighted lyrics in this repo)
```

## Ideas next

Record yourself over a mix in the browser. Detect strumming from the guitar stem. Work out chords for songs with no sheet.
