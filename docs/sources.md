# Upstream sources: what exists and what we use

## Who lets Fretboard read, since 2026-12-29

Asked from Cloudflare on 2026-12-29:

| Site | Its answer | What Fretboard does |
|---|---|---|
| Songsterr | 403 `ERR_ACCESS_POLICY`: access declined, no scraping or mirroring, don't retry, don't go round it | asks nothing: `READ_SONGSTERR` is off |
| Ultimate Guitar | 403 and a "prove you are human" page | asks nothing: `READ_ULTIMATE_GUITAR` is off |
| flat.io | answers, a plain program too | read as before: `READ_FLAT` is on |
| LRCLIB, YouTube search, MusicBrainz | not part of this | as before |

**A no is a no.** No proxy, no other address, no relay through somebody's computer, no browser's name in the
User-Agent. Every request says `Fretboard/1.0` and the site's address (`UA`, server/sources.ts).

**Fretboard never kept those tabs.** Its database holds the songs, the recordings and the lined-up times; each
visit fetched the sheet or tab from its site. So when a site says no, its tabs are gone from Fretboard, and nothing
here can bring them back but the site's permission.

**The switch.** `server/sources.ts` is the only module that asks these sites, and it asks one only when its setting
is the word `on`: Worker vars on the site (wrangler.jsonc and wrangler.video.jsonc), the environment for the local server. The runner takes the
site's settings with every job. With permission in hand, set the site's var to `on` in both files, deploy, and the
pages, search, requests and pipeline read it again; nothing else changes. The three settings by default: off, off, on.
A site that is on and answers 401, 403 or 451 is taken at its word too (`Refused`): the visitor is told, not asked to try again.

**What a visitor sees of a site that is off.** The song's page says "Songsterr doesn’t let Fretboard read its tabs.",
links to the page there, offers "add your own", and goes on playing the recording with its parts. Search looks through the songs
here and links to a search on each site. A new song's request needs a flat.io link, and says why. A song that has chords by
ear (below) shows those at its chord sheet's address instead.

## A visitor's own tab

`#/add` takes text (chords over words, ChordPro, tab lines) or a file, and opens it like any other tab. It is read in the
page (`src/lib/ownFile.ts`) and kept in that browser's IndexedDB (`src/lib/ownTabs.ts`). None of it is sent to
Fretboard's server or anywhere else, so it isn't on the visitor's other devices either, and clearing the site's data removes it.

| Format | |
|---|---|
| pasted text, .txt | chords over words, ChordPro (`[G]`, `{title: …}`), tab lines; capo, key, tuning and tempo when the text says them |
| .musicxml, .xml, .mxl | parts that say string and fret; tuning, tempo changes, sections, ties, slides, bends, dead notes. Repeats are not played out. A part with notes but no frets is refused in words |
| Guitar Pro 3 to 8 (.gp3, .gp4, .gp5, .gpx, .gp) | every part with frets, drums left out; the same things as MusicXML, and capo. Repeats and their endings are played out, so the tab is as long as the song; D.C., D.S. and coda jumps aren't followed, and the tab's line says so where there is one. Eighths are timed as written, also where the file says swing. A first bar left short is cut to its notes only where the file marks a pickup (versions 7 and 8). Not shown: grace notes, hammer-ons and pull-offs, vibrato, palm mutes, harmonics, the whammy bar, slides from or to nowhere, chord names, words. Versions 1 and 2, and a Guitar Pro 6 score of over about 4 MB, are refused in words |
| PDF, MIDI, pictures | not read, and the page says why |

At most 10 MB, and 30 MB unpacked; 120,000 characters of text, and 256 quarter notes a bar and 4,000 bars of MusicXML or Guitar Pro
(its repeats played; more would hang the page that draws it), and 200,000 beats, notes and tempo changes in a Guitar Pro part and 256 parts. Titles and names are cut to 120 characters. .mxl and .gp need a browser with `DecompressionStream('deflate-raw')` (Safari 16.4 and later).

A text tab's strings are the ones its lines name: a bass's (G D A E), a ukulele's (A E C G), a seventh string's; "Tuning: …" above it wins.

A file dropped on a page goes to `#/add` and is read there. Only sound dropped on the page of a catalog song (its site's own sheet or
tab, never a visitor's) is sent to the server, and only while uploads are on.

Added on a song of the catalog, it stands at the song's own address in place of the refused one, beside the recording.

**When it follows the recording.** The song's play answer holds the times its sheet was lined up at, one for each of that sheet's chords,
and not which chords. So a visitor's chord sheet follows only when both hold (`src/lib/fits.ts`, `src/lib/ownFit.ts`):

1. It has exactly as many chords as there are times.
2. Its chords are heard in the recording at those times, all through the song: the browser takes the recording it plays, reads which
   notes sound at each time, and asks whether the sheet's chords go with them far better than in any other order, in every stretch of
   twelve, and that no four in a row go better one or two places on (a chord more here, one less there). In shapes for a capo the text doesn't mention it still fits, and the page says which capo matches.

The answer is kept with the tab, and nothing is sent or published. Until it is known the page says "yours · listening for its chords".
Anything else, and every tab and MusicXML file, is read by hand: "yours · scroll along by hand". The limits were set on made-up recordings
(`src/lib/fits.test.ts` has one), from clean to much louder drums and singing than guitar, and are on the strict side: a sheet that is right
may be left to the hand, one that is wrong shouldn't follow. Out of step for four chords only, about one made-up sheet in twenty still followed. They haven't been measured on real recordings with real sheets.

## Chords by ear

For the songs of the catalog the chords are worked out from the song's own recording; no sheet goes in. A program listens first, and the same
recording gives it the same chords (`lab/ear-chords`; the listener is on the branch `ear-chords-b`, run `--without lvc`: ChordMini and Beat This! only,
because nobody has answered yet whether the weights of the ISMIR 2019 networks may be used). Since 2027-01-01 each song was then corrected by Claude, a
language model, part by part: it measured the separated parts, made the rounds of a part agree, and used what it knows of harmony and of these songs.
That step isn't deterministic, its "sure" numbers are judgements, and nobody has played along with the result.

**Where they stand.** At the song's normal address, only while the site of its sheet is off, and after a visitor's own sheet, which
comes first. The page is the ordinary chords page. It says "chords by ear, may be wrong in places" (on a phone "by ear, may be wrong", so that the capo fits beside it), and on hover or tap how they were made; the links to the sheet and to "add your own" stay in the setup. A song without them has the page it had.

**What is shown.** A chord the listener is less than half sure of is a gap, a dash, never a guess (`EAR_SURE`, src/lib/ear.ts). The capo is
the listener's too: the fret that leaves the most open shapes.

**Their words** come from the app's own lyrics route (LRCLIB) at each visit, like a tab's; none are kept. LRCLIB's times are often those of
another version of the song, and then every chord would stand over the wrong word. So before the chords are published, each line is placed where it
is heard in the voice part of the split ([song-pipeline.md](song-pipeline.md), "Words by ear"). What is kept is numbers: which of LRCLIB's versions it is, how many lines it
has, when the first began, and where each is sung. When it isn't clear, or LRCLIB answers with other lines later, the chords stand in
bars, four to a line (two on a phone where a chord's name needs the room), a round that comes back at once written once with "×3".

**Which songs have them.** All eleven of the catalog. Seven were let through by the exam (`lab/ear-chords/judge`) as the program heard them; American Wedding,
Hallelujah, Aerials and Iss Tarah never passed it, and are shown because the owner decided on 2027-01-01 that every song shows its chords with its words,
as good as can be made and said to be by ear. The corrected files haven't been through the exam, none of the eleven. A chord the listener is less than 0.6 sure of is fainter on the page, one under 0.5 is a dash. Where the recording is 15 cents or more off
normal tuning (Hallelujah, 49 above), the page says how far to tune the strings; where it has hardly any guitar (Iss Tarah), it says that too.

**New songs get none, until it is switched on.** `NEW_SONGS_BY_EAR` (server/cloud/ear.ts, a variable of that name) is off, and the command takes only the songs in `CHECKED`. No listener has reached every mark
that was written down beforehand, on songs nobody had opened until then. The pipeline has the step since 2027-01-01 ([song-pipeline.md](song-pipeline.md), "A song by ear alone"): on, a song asked for by its names alone is
heard, tidied up by fixed rules and published, and nobody looks at it before. It is less good than the eleven, which were corrected one by one.

# The research of 2026-11-23

What follows is what the sites offered then. The Songsterr and Ultimate Guitar parts hold only with `READ_SONGSTERR` or `READ_ULTIMATE_GUITAR` on.

Research from 2026-11-23, after a tester found the views and tempo inconsistent (Hotel California: search offered "chords · tab", the page offered "chords · ukulele", and the tab page said 90 bpm). Every candidate was fetched with plain curl and a browser UA, with no cookies, login or bot-check workarounds.

Test songs: Hotel California (Eagles, true tempo ~74, Bm), Wonderwall (Oasis, ~87, F#m), Iss Tarah (Chaar Diwaari).

## Ranked

| # | Source | What it adds | Plain fetch / Worker | Effort |
|---|---|---|---|---|
| 1 | Songsterr API, used more deeply | per-bar timestamps for the official YouTube recording (`video-points`); tempo, time and key signature, chords, section markers, lyric syllables in the part JSON we already load; parts by instrument and role; live, acoustic and solo variants as separate songs | yes (already proxied by worker/proxy.ts); HTML pages are behind reCAPTCHA, so never scrape them | S–M |
| 2 | LRCLIB `lrclib.net/api` | line-synced lyrics (all 3 test songs, Iss Tarah in Devanagari); open, no key, CORS `*` | yes | S |
| 3 | UG `js-store`, fields we ignore | `tab.part` (intro/solo/album), `recording.performance` (live), `song_image` (a YouTube id), search `filters` with counts per type | yes (already used) | S |
| 4 | ReccoBeats `api.reccobeats.com/v1` | Spotify-style tempo/key/ISRC, no key; tempo often double-time, key often the relative major | probably | S |
| 5 | Deezer `api.deezer.com/track/isrc:{ISRC}` | `bpm` (0 = unknown); text search looked geo-filtered | yes | S |
| 6 | ChordU (`__NEXT_DATA__`) | machine-detected chords per beat for a YouTube video, bpm, key | probably | M |
| 7 | MusicBrainz `ws/2` | picking the right recording (length, live, ISRC); 1 req/s | yes | S |

Not usable from a plain fetch:
- Cifra Club pages (Akamai 403; only its search `solr.sscdn.co/cc/c7/?q=` answers)
- e-chords (Cloudflare block)
- Chordify, Tunebat, getsongbpm (Cloudflare challenge, or a key needed)

Not worth integrating:
- songbpm.com (old, wrong versions)
- AcousticBrainz (frozen since 2022)
- chordie and azchords (mirrors; weak search)
- guitartabs.cc and 911tabs (UG-owned, link back to UG)
- UG Official/Pro/Guitar Pro (paywalled)

## Tempo and key compared

| Source | Hotel California | Wonderwall |
|---|---|---|
| Songsterr `automations.tempo` | 73, Bm | 88 |
| Songsterr video-points (bar spacing) | ≈ 74.3 | ≈ 87.5 |
| UG strummings / tonality | 73, Bm | 88, F#m |
| ReccoBeats | 147.1, "D major" | 174.4, "D major" |
| ChordU | 153.05, D | |

Rules:
- Halve a value above ~140 when Songsterr or UG has one near half of it.
- Never take a Spotify-derived key over a sheet's tonality: it confuses relative major and minor.

## Songsterr details

- **Search:** `GET /api/songs?pattern={q}&size=10` → `[{songId, artist, title, hasChords, hasPlayer, isJunk, tracks[{instrumentId, instrument, name, tuning, difficulty, views}], popularTrackGuitar, popularTrackBass, …}]`.
- **Instruments:** `instrumentId` is the General MIDI program: 24 nylon, 25 steel acoustic, 26–31 electric (27 clean, 29 overdriven, 30 distortion), 32–39 bass, 1024 drums. The role (lead / rhythm / 12-string) is only in the free-text `name`.
- **Meta:** `GET /api/meta/{songId}` → `revisionId`, `image`, `tracks[]`, `videos[{videoId, feature}]`. The newest revisions may be under moderation, so use the meta's `revisionId`.
- **Part:** `https://dqsljvtekg760.cloudfront.net/{songId}/{revisionId}/{image}/{part}.json`, gzipped. It holds:
  - `capo`, `tuning`, `automations.tempo[{measure, position, bpm}]`;
  - `measures[].signature`, `keySignature`, `marker.text` (sections), `voices[].beats[]` (`duration [n,d]`, `chord.text`, `notes`);
  - chord names are shapes relative to the capo.
- **Timing:** `GET /api/video-points/{songId}/{revisionId}/list` → `[{videoId, feature, status, points[]}]`.
  - The entry with `feature === null && status === 'done'` is the official recording.
  - `points[i]` is the second bar i starts at (Hotel California: 121 points for 121 bars).
  - Unchecked: songs with repeats. Skip if `points.length` < the bar count.
- **Caveat:** robots.txt has `Disallow: /api/`, and since 2026-12-29 the API declines us outright (above).

## LRCLIB

- `GET /api/search?track_name=&artist_name=`, or `/api/get?track_name=&artist_name=&album_name=&duration=`.
- Pick the hit whose `duration` is within 2 s of our audio.
- Lines look like `[mm:ss.xx] text`.
- Send an app-identifying User-Agent (`UA`, server/sources.ts).
- Lyrics are fetched live, never stored in the repo.

## UG fields

- **Tab page:** `tab_view.strummings[{part, bpm, denuminator, is_triplet, measures[{measure}]}]`. Codes seen: 1 down, 101 up, 202 rest, 3 muted down, 103 muted up.
- **Recording and coverage:** `tab.recording{is_acoustic, performance{name, type}}` marks a live version; `tab.part` marks a tab that covers only the intro or solo.
- **Search filter codes:** 200 Tab, 300 Chords, 500 Guitar Pro, 800 Ukulele, 900 Official.
