# UI audit

The deployed version (`ed243b9`) beside `main` + `retune` as they stood before this branch, at 1000×820,
1440×900 and 390×844. Dark was covered on every page at 1000, and on most at 1440 and 390; light on fewer
(see "Not covered"). Idle and playing, with the page's own `__grade()`, element measurements and full-size
crops. Line numbers are the files **before** the fixes (`git show 064a9c0~1:<file>`).

"New" = only after `ed243b9`. "Both" = the deployed version has it too.

Nothing scrolled the page, no chord diagram was cut and the player stayed inside the window, on every page
and size measured, in both versions.

## Defects

### Home and search

1. **Row lines curl and stick out 10 px past the title.** New, all sizes. Rounded corners and negative
   margins on the rows (`fb7e4bb`, `src/styles.css:3395`). Fixed: plain full-width lines (`064a9c0`).
2. **The note column wanders.** New. A `max-content` views column made each row size itself, so "not lined
   up" sat elsewhere on Iss Tarah (chords only), and "chords" started at a different place
   (`src/styles.css:3395`, `:3408`). Fixed: fixed columns, views from the left (`f124704`, `9bf110c`).
3. **390: "chords tab" floats mid-row.** Both. The grid child is the hover-hint wrapper, not `.row-note`,
   so the phone rule missed it (`src/styles.css:3418`). Fixed: under the song, from its left edge (`f124704`).
4. **The list's fade dims the last visible song.** Both, 1000. The 24 px mask is taller than the row's empty
   foot. Fixed at 1000 (12 px, `9bf110c`). **Open at 390**: rows are two lines there and the last can still
   be half faded.

### Header, shared by song pages

5. **The views drop to their own line and push the song down about 50 px.** New, chords page at 1000. Four
   views no longer fit beside the title in a wrapping flex row (`src/styles.css:583`). Fixed: a grid; the
   views always end the artist's line, as deployed (`d5280ac`).
6. **"more" sits 2–3 px below the other views.** New. It lacks their bottom padding and border
   (`src/styles.css:648`). Fixed (`d5280ac`).
7. **"keys ?" crowds the top bar.** New (`src/App.tsx:89`). Removed; `?` still opens the list (`299509f`).
8. **An amber box appears round a word you clicked earlier.** Both. A clicked control kept the focus, and
   the next key press turned the ring on; Space then pressed that control again instead of playing. Fixed in
   `src/App.tsx`: a pointer-made focus is let go at the next key; Tab focus keeps its ring (`289e1ca`).

### Chords page

9. **Boxed now/next card, boxed active chord, boxed strum stroke; glow on the brand dot, play, timeline and
   beats; a line over the player; capitals in the setup.** New (`fb7e4bb`; e.g. `src/styles.css:149`,
   `:536`). Fixed: deployed look (`064a9c0`).
10. **Settings barely fade while playing.** New (`src/styles.css:721`). Fixed (`064a9c0`).
11. **390: chord diagrams overlap.** Both. `flex: none` is on the shape, but its hint wrapper is what shrinks
    (`src/styles.css:1708`). Fixed (`f7faf4f`).

### Mixer

12. **Numbered stems, a solo pill, over-dimmed muted rows, a shorter slider.** New
    (`src/components/Mixer.tsx:163`, `src/styles.css:2605`); `__grade()` counted 5 wrapped labels, 0 deployed.
    Fixed (`064a9c0`). Clicking a name still solos it and 1–5 still work.

### Tab page

13. **The playhead strikes through the fret being played**, the sung word and the chord name. Both. It is
    drawn after, so over, the notes (`src/components/ScorePage.tsx:1570`, `:1730`). Fixed: drawn first, behind
    them (`0bf857b`, `cebaf4f`).
14. **"wordsorld": words run into the lane's name.** Both. The 30 px mask ends before the label does
    (`src/styles.css:1816`). Fixed: 40 px mask, pinned chord moved from 37 to 42 px (`0bf857b`).
15. **Page layout: the last chord name in a row is cut** ("Bm" shown as "B"). Both.
    `src/components/ScorePage.tsx:1639` never limits a name to the row. Fixed: kept inside the row, and a
    chord less than ¼ beat before the row's end starts the next row (`b5cbc51`).
16. **The part is said three times** (setup, facts line, pill). New (`src/components/ScorePage.tsx:839`,
    `src/styles.css:698`). Fixed: once; the facts line names it only when the setup is folded (`b5cbc51`).
17. **The facts line ends in "0:…"**, cut by 45 px at 1000 and 95 px at 390. New at 1000. Fixed by 16, and it
    wraps on a phone (`cebaf4f`).
18. **lead / bass sit under the views and lift them a line.** New (`src/components/ScorePage.tsx:1070`,
    `src/styles.css:627`). Fixed: at the end of the facts line (`d5280ac`).
19. **390: lyric lines lose their ends.** Both. They were indented to the playhead (`src/styles.css:1881`).
    Fixed: the page's left edge, 14 px (`cebaf4f`, `1a5b76e`). The longest lines can still end in "…".

20. **Tab page: the words run about 6 s late on Wicked Game**, against its own chords page. New
    (`ba22e59`). LRCLIB's exact lookup returned a 303 s version for a 290 s recording, and up to 14 s of
    difference was accepted (`server/sources.ts`, `lrclibLyrics`). Fixed: the version closest in length is
    used, then moved by the chord sheet's timing as before. The first three lines now start at 35.2, 43.2
    and 51.5 s; the voice in the vocals stem comes in at about 35.0, 43.3 and 51.8 s. Not checked by stem on
    other songs; Hallelujah still gets a 415 s version for a 430 s recording, the closest found.

### Request

21. **390: "up to 60 MB" and the "optional" hints are cut.** Both (`src/components/RequestPage.tsx:27`, `:297`,
    `src/styles.css:3618`). Fixed: shorter hints, and the help line wraps (`6d8ef91`).

### Shortcuts and palette

22. **The shortcuts window is a different design, and lists keys that don't work on the page you're on;
    `S` is missing.** New (`src/App.tsx:119`, `:131`). Fixed: the palette's look, per page (`299509f`).
23. **Retune can't be found from the palette.** New. Fixed (`299509f`, `7520070`).

### Retune

24. **First use on a fresh checkout hangs, and tests time out at 5 s.** Every request, the ffmpeg stand-in's
    included, waited for `uv run … --list` (`server/retune.ts:125`, `:142`, `:366`), and uv first had to build
    the lab's Python environment. Reproduced with a copy of the lab without `.venv`: 4 of 11 tests timed out
    at 5 s and a fifth took 4.8 s. Fixed: a listing is waited for 3.5 s, then the stand-in is offered with
    `settingUp` and the page asks again; a request for the stand-in never asks the lab; the tests point at no
    lab (`492fbf0`).
25. **On the public site every take would end in an endless "couldn't retune · try again".** The Worker has no
    retune, and the page invented an ffmpeg method when the list failed (`src/components/RetunePage.tsx:166`).
    Fixed: the Worker answers 501 and the page says once that this site can't shift recordings yet; recording
    and playing the original still work (`dfdb816`, `b17116a`).

## Changes after the deployed version: keep, restyle, revert

| Change | Decision | Why |
| --- | --- | --- |
| `675fbae` playback resume, swipe and scrub sync, track names | keep | real fixes |
| `581669c`, `ba22e59` lyrics matched to the vocals | keep, fixed | behaviour; picked the wrong version for some songs (20) |
| `19e83d7`, `50cdf5f`, `64f92a2` several lined-up tabs per song | keep | behaviour |
| `7998bcb` tuning order; `494bfb0` time signature; `28d265b` part names | keep | correctness |
| `70efb21` capo and key; `efeeb14` ukulele and bass | keep | correctness |
| `332549c`, `0bb3e7c`, `afb3970`, `93d5f38` tempo, whole-song tabs, related views | keep | behaviour |
| `60e4c00`, `7794f59`, `bbf8dbf`, `de10d57` alignment, separator, repeats, stale builds | keep | not visual |
| `7e33106`, `a9d12b7` same views everywhere, "more", parts by name | restyle | kept, on the artist's line and the facts line |
| `f778a0d` synth guitar toggle, role and lyric status | restyle | toggle kept; pills are now plain words |
| `fb7e4bb` hierarchy, mixer, cards, transport, shortcuts | revert | the look that wasn't liked. Kept: the `?` list, restyled, and row views that never wrap |

## Stage 2: an independent grader's findings

Several of these were side effects of the stage 1 fixes above; where the two differ, this section is current.

| # | Finding | Fix | Commit |
| --- | --- | --- | --- |
| 1 | Retune at 390: messages printed over the record row | their own line, its room kept | `483d2d2` |
| 2 | Page layout: string lines cut the playhead into dashes (from the fix of 13) | strings, bars and loop are drawn under the playhead, numbers and words over it | `a5193e3` |
| 3 | Retune: the record note covered the waveform | notes close on press; this one stays away while recording | `f3b0067` |
| 4 | 390 header taller than deployed and uneven | parts sit in the summary line; facts keep to one line and slide when longer | `d08c381` |
| 5 | "forget" invisible on touch | shown where there is no hover, on its take's line | `483d2d2`, `fc79129` |
| 6 | Home: a long title touched its note | wider gap; a request named by its link drops "https://www." | `f1e43a3`, `30cf7fd` |
| 7 | 390: the line being sung was cut | set smaller, down to 12 px, then moves sideways with the words | `69c32e2` |
| 8 | 1024x600: words drawn over the player | whole lines only, as many as fit; at 768x600 a flat.io tab has room for none and keeps the tape's words lane | `ab35702` |
| 9 | Long strum pattern clipped, "from the tab" stacked | strokes shrink; sixteen to a line, two bars take two | `aad0c13`, `30cf7fd` |
| 10 | Text tabs opened part-way down | open at the top | `aad0c13` |
| 11 | Tape: bar number behind the top string's note | number moved up 4 px | `a5193e3` |
| 12 | Recording credit cut mid-letter | wraps | `aad0c13` |
| 13 | Score error page: no way home, "Upstream returned 404" | "← home", and plain words in the server and the Worker | `f1e43a3` |
| – | Retune's per-string arrows hard to hit | wider targets | `d08c381` |

Still open: at 390 the facts of a few songs are longer than the line (Never Too Late by 184 px) and must be
slid to read the end; a sung line too long even at 12 px shows its end only as it is sung.

## Not covered

- Light: at 1000 only seven pages before the fixes; at 1440 and 390 only after them, and at 1440 not search,
  request, retune or a flat.io tab.
- Real phones and Safari: everything ran in headless Chrome, 390 px wide.
- Recording from a real microphone in Retune (a file and a made-up microphone signal were used), and the Worker's answer on the real site.
