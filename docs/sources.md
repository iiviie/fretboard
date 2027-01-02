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
comes first. The page is the ordinary chords page. It says "chords by ear, may be wrong in places" (on a phone "by ear, may be wrong", so that the capo fits beside it), or that many may be, where the song was hard to hear, and on hover or tap how they were made; the links to the sheet and to "add your own" stay in the setup. A song without them has the page it had.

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
heard, tidied up by fixed rules and published, and nobody looks at it before. It is less good than the eleven, which were corrected one by one. It gets a tab made from those chords too (`#/tab/<song>`), which says that it is arranged and not what the guitarist plays;
no tab site has a part in it. The eleven have none on the site.

### From a visitor's own file

With the switch on ([deploy.md](deploy.md), "Songs from your own files") the same listener hears a visitor's sound file in their browser, without separated parts, which costs some of the chords' kinds ([song-pipeline.md](song-pipeline.md), "In the browser"). The page says that it is by ear, may be wrong in places, and that the file stays in this browser.
Such a song is the visitor's alone: in their lists and their search, marked `yours`, at `#/chords/mine-…`. It is never in the catalog, and no server has the file.

## Old hits

Three collections, 1270 songs, all in the same files and found the same way. This part is McGill's, the first; the other two are under "Old hits: two more collections".

739 songs of the American charts from 1958 to 1991 have chords and a tab with no recording, no tab site and no program that listens: people at McGill University listened to
the records and wrote down the chords, bar by bar, with the time of each line, the parts of the song and where somebody sings (the McGill Billboard set, version 2.0).

**Licence.** CC0, read on their own page on 2027-01-02: "legally under a CC0 license", with the wish that whoever uses it in public cites their paper. The page names the licence
and doesn't link to its text. The paper: John Ashley Burgoyne, Jonathan Wild and Ichiro Fujinaga, "An Expert Ground Truth Set for Audio Chord Recognition and Music Analysis", in Proceedings of the 12th International Society for Music Information Retrieval Conference, ed. Anssi Klapuri and Colby Leider (Miami, FL, 2011), pp. 633–38. The set: <https://ddmal.ca/research/The_McGill_Billboard_Project_(Chord_Analysis_Dataset)/>.
Every page of such a song links there and names the authors in its hint; the licence notes have it too (`scripts/ear/licences/README.md`).

**Where they stand.** At `#/chords/<song>` and `#/tab/<song>`, where songs by ear are. They are found by typing: on home, on the search page and in ⌘K, in any order of the words and spelt
nearly right. They are in no list until somebody has opened one (then it is among "opened lately", like any other). They need neither `ANY_SONG` nor `NEW_SONGS_BY_EAR`.

**What the page says.** "chords written down by people at McGill University", on a phone "chords by McGill University"; of the tab "arranged by a program from chords people at McGill University wrote
down" (phone: "arranged, chords by McGill"). The tab is each chord's shape struck in a plain strum of the song's metre: a way to play the song, not what the guitarist on the record plays.

**Whose page wins.** The address of a song is made from its names, the same way for all. A song that is in the catalog, under that address or under the same names, is the catalog's: the old hit isn't offered and its address
leads there. There is one exception: a song that only a program has heard doesn't take the place of one people wrote down (`onlyHeard`, src/lib/oldHits.ts). Should `ANY_SONG` be switched on and somebody ask for such a song, the old hit keeps the address and
is what lists and search show; what the program heard is not shown. The catalog's own eleven songs have a sheet somebody wrote, so they stay as they are. While a song is still being made, the old hit is shown.

**Words** come from LRCLIB at each visit, by the number of one version, only for the songs where that version is as long as the recording the chords were written down from and its lines come where a voice is marked:
315 of the 739 (2027-01-02). Of the others 66 have no version as long, 254 have one whose lines come at other times, 46 one that goes off on the way, 15 have two that differ, and for 43 the marks can’t tell. Since then, by what is likely rather than by limits, 161 of those have words with times, 246 have their words after the chords without times, and in 9 nobody sings; 8 have none. Of the Rock Corpus's 183 songs 157 have words with times and 26 without. How that is decided, and how far to trust it: [song-pipeline.md](song-pipeline.md), "Old hits".

## Old hits: two more collections

Looked for on 2027-01-02: chords of more songs that need no recording, under a licence that is plainly open.

**The Rock Corpus**, 183 songs: most of the first 200 of Rolling Stone's "500 greatest songs" of 2004 (Hotel California, Stairway to Heaven, Smells Like Teen Spirit, Hey Jude, Fast Car). Trevor de Clercq and David Temperley each wrote down the harmony of every song by ear, "without
consulting each other or any printed sources", and timed every bar on the CD. CC BY 4.0, read on their page: <http://rockcorpus.midside.com/>, licence <https://creativecommons.org/licenses/by/4.0/>. So their names and the licence stand on every such page, linked, and the hint says what was changed.
Of the 200, 16 are McGill's too and stay McGill's; one has no harmony (Bring the Noise) and one has more timed bars than written ones (Sabotage). The version taken is Temperley's: his parts have names. Of five songs it is de Clercq's, which fits the record better.
How far to trust them: on the 16 songs both McGill and he wrote down, heard at the same moments, they name the same root 92% of the time; the two authors of the corpus agree on 95% of it over all songs, least on Enter Sandman (58%), Good Vibrations, 1999, Satisfaction and My Generation.
Every song's key was looked up elsewhere (2027-01-02, [rock-keys.md](rock-keys.md)): for 158 a measurement of the record or its Wikipedia article or both, for 19 only memory, for 6 nobody. Two were wrong by a half step and are put right, Billie Jean (F# minor) and Every Breath You Take (Ab); In the Still of the Nite was written down from a fast copy and is moved to where most copies are nearer, F.
All corrections, with the reason for each, are in `data/rock-corrections.json`. Light My Fire stands in G# minor as the LP sounds, which ran slow; the single is in A minor.

**The Public Domain Song Anthology**, 348 songs: old popular songs, folk songs, carols, hymns and spirituals (Amazing Grace, Silent Night, Happy Birthday, When the Saints Go Marching In, St. James Infirmary). David Berger and Chuck Israels wrote the lead sheets, each with the usual chords and with modern
ones over them; the usual ones are taken. CC0 1.0, in the licence field of its record: <https://doi.org/10.18130/V3/C4RD06>. They chose the songs as being in the public domain in the United States; elsewhere a few may not be. Chords, words and, since 2027-01-02, the tunes are in the site's files.
These are the only lyrics in this repository: they stand in the sheets themselves, under the same CC0, each syllable at its note. 307 songs have them, 26 sheets have none, and from 15 they are left out: where they demean a people (My Old Kentucky Home, Old Folks at Home, Carry Me Back to Old Virginia, In the Evening by the Moonlight, Dear Old Southland, Oh, Dem Golden Slippers!, I've Got Rings on My Fingers) or are broken or missing in the file (the three foreign ones, Twelve Days of Christmas), or may not be free: I Hear a Rhapsody is of 1940, the verse of Macnamara's Band names makers of the 1940s, and nobody was found who says when Buddy Bolden's Blues or Just a Closer Walk with Thee was first printed. The anthology calls all its songs free, but these four have no proof of it here. The dates of the others were gone through by eye and from memory, not looked up one by one. `data/sheet-words.json` has the reasons and the slips put right. A lead sheet has no times, so these pages play once through at a plain tempo of Fretboard's own and say so; they take no sound file to play along with. "Danny Boy" finds the Londonderry Air.

**Their tunes.** 342 of the 348 open with the written tune as their tab, every note of the sheet at its time; the strum made from the chords is beside it ("strum"). The page says that the tune is the sheet's and the frets are a program's. A tune is kept out more strictly than chords are: six have only the strum
(`tune` in `data/sheet-words.json`). I Hear a Rhapsody is of 1940; for Buddy Bolden's Blues and Just a Closer Walk with Thee no early printing was found when their words were looked at; Second Line (known from about 1950) and Tico Tico (written about 1917, perhaps printed later) were picked out from memory, going through the titles, and not looked up. Scarborough Fair's tune, the one known today, was taken down from a singer in 1947 and printed later, as Wikipedia has it. Not looked up were the dates of the other 342, which the anthology calls free.

**What a search gets** (the first song offered is the one meant): of the census's 60 songs 1 before, 10 now; of 60 well-known rock songs 4 before, 39 now; of 30 old songs 1 before, 26 now; of 10 pop songs since 2000 and 10 Indian ones none, before and now. The lists of well-known songs were written down before anything was counted, by hand, so they lean to what guitarists know.

**Not taken, and why**

| | what | why not |
|---|---|---|
| Isophonics (Beatles, Queen, Carole King) | about 300 annotations, 180 of them Beatles songs, with times | its pages name no licence for the annotations, and say printed transcriptions were used to check them (isophonics.net/content/reference-annotations) |
| USPop 2002 and RWC chords (NYU) | 195 pop songs and 100 made for research | no licence in the repository (github.com/tmc323/Chord-Annotations) |
| Robbie Williams set (Milan) | 61 songs | asks to be cited, names no licence |
| ChoCo | 20,000 pieces of 18 collections, CC BY 4.0 as a whole | its label can't free what it gathers: Wikifonia, iReal Pro, Band-in-a-Box files and the Real Book are users' or publishers' sheets of songs under copyright; the clean parts are the two taken here and McGill's |
| Chordonomicon | 666,000 songs, recent ones too; labelled MIT | scraped from Ultimate Guitar |
| CoCoPops; Chordify's CASD; JAAH | McGill's and the Rock Corpus again, with tunes; 50 songs; 113 jazz records | not for commercial use (CC BY-NC, CC BY-NC-SA) |
| iRealPro corpus (Zenodo 3546040), Jazz Harmony Treebank | 1,186 jazz standards, labelled CC BY 4.0 | made from the sheets of the app's users, who were not asked |
| OpenEWLD | lead sheets said to be in the public domain | from Wikifonia's users; whether each is free was worked out by program, and its names are CC BY-NC |
| POP909 | 909 Chinese pop songs, CC BY 4.0 | its chords are a program's, its arrangements of songs under copyright; names nobody here types |
| Weimar Jazz Database | chords under 456 solos, ODbL | clean, but solos by jazz players: none of the songs looked for, and share-alike for the data. The next one if jazz is wanted |
| Schubert's Winterreise set | 24 songs, CC BY 3.0 | not read further: hardly anyone looks for them on a guitar |
| The Session | folk tunes, ODbL with its own additions | its licence forbids any use with language models, so it was not opened; tunes, mostly without chords |
| Open Hymnal | hymns in four parts, public domain | no chord names; they would have to be guessed from the parts |
| Nottingham tunes | about 1,000 folk dances | the copy looked at is labelled GPL by a company that cleaned it, not by who typed it in; dance tunes |
| Hindi and Punjabi songs | the one set found (a repository of 200 songs) | labelled MIT, but says nothing of where its chords are from |

Nothing clean was found for songs since 2000, nor for Indian songs. Those need a recording, a licence that is paid for, or people who write them down.

# The census of 2027-01-01: what a song asked for by name gets

60 songs (`scripts/census.songs.json`): 20 released since July 2026 (from Apple's open charts for India, the US and Britain), 20 old rock and pop songs, 10 Hindi and Punjabi classics, 10 awkward ones
(bare common titles, misspelt, without words, in other scripts). `scripts/census.ts` runs the app's own code for each, one request at a time. The numbers are from one evening and a home connection;
a data centre gets less, above all from YouTube. Nothing was listened to: whose recording it is was judged by titles, accounts and lengths.

| | recent (20) | old (20) | Hindi, Punjabi (10) | awkward (10) | all (60) |
|---|---|---|---|---|---|
| the song meant comes first for the words typed | 19 | 15 | 6 | 4 | **44** |
| it is offered, but not first | 0 | 2 | 1 | 0 | 3 |
| timed words at LRCLIB, as the page asks for them | 20 | 20 | 9 | 7 | **56** |
| a recording is chosen, YouTube's among them | 20 | 19 | 9 | 9 | **57** |
| a recording is chosen from SoundCloud alone, as where YouTube refuses | 3 | 10 | 5 | 6 | **24** |
| … put up by the artist | 0 | 0 | 1 | 1 | 2 |
| a tab the app finds by itself | 0 | 0 | 0 | 0 | **0** |
| flat.io has a tab with frets of some of the song, by somebody who names the artist | 0 | 15 | 0 | 4 | 19 |
| … for a guitar with six strings and about the whole song | 0 | 7 | 0 | 3 | **10** |

Most recent songs were typed with their artist. By the title alone, rightly spelt, 13 of 19 came first. "zehar" doesn't find "Zeher" (Praagya): LRCLIB has real songs called "Zehar", and those are offered. "zeher" does.

**How they were counted.** The choice of a recording is the pipeline's, with every candidate asked for and not fetched; a song may still fail when it is. flat.io has no search for programs; the song's names were looked for in the lists of
its public scores that it puts out for programs (`flat.io/sitemaps/scores.xml`, 616,794 of them), and at most 8 scores a song were asked about and 4 read, so a tab may have been missed. "About the whole song" is 0.7 to 1.4 of its length,
with notes in half of the bars; nobody has compared those tabs with the records.

**Twelve were then fetched for real**, of all four kinds, Zeher among them (the artist's own upload, 187 s, as released): all twelve came at the first try and were as long as said, ten from YouTube, which
refused none of them that evening from this connection, and two from SoundCloud. One is another recording than the famous one: Группа крови, as long as the version on the album Последний герой, 0.41 semitone off concert pitch.

## Why the others have none

| What is missing | Songs | Why |
|---|---|---|
| the right song first (16) | 9 | covers crowd it out: LRCLIB answers with 20 rows in no order of fame, and the guess takes what most of them are (Nothing Else Matters, Smells Like Teen Spirit, Back in Black, Lag Ja Gale, Pehla Nasha, Chura Liya Hai Tumne; lower down: Sweet Child O' Mine, Californication, Yeh Dosti) |
| | 2 | a bare common title (Hello, Perfect) |
| | 3 | another spelling (zehar, sweet home albama, despasito): LRCLIB forgives none |
| | 2 | another script than LRCLIB has it in (केसरिया; 아일릿, which is ILLIT there) |
| timed words (4) | 2 | there are none to sing (Jessica, Cliffs of Dover) |
| | 2 | LRCLIB has them under fuller or other names (Chura Liya Hai Tumne *Jo Dil Ko*, *ILLIT*) |
| a recording, with YouTube (3) | 3 | uploads are there, but no two sources gave its length, so nobody else's is trusted: Californication (asked for as by "RHCP", a name the guess had offered), Yeh Dosti (MusicBrainz was busy), Kesariya (one source only) |
| a recording, SoundCloud alone (36) | 23 | the artist's own upload is there as 30 seconds only, and no other is surely the song |
| | 13 | only remixes, covers, other lengths or nothing |
| a whole guitar tab at flat.io (50) | 18 | no score has the song's name: 11 recent, 6 Hindi or Punjabi, 1 Korean |
| | 11 | some do, and none of those asked about names the artist (another song of that name, or nobody said) |
| | 12 | there are scores of the song, for other instruments, as notes without frets, or a few bars |
| | 9 | there are frets, for a part of the song, or a bass or ukulele |

**Chosen wrongly.** Dilhaara (OutStation) gets "Dil Ke Apne Paas", another song of theirs: an upload on the artist's own account passes whatever its title, when it is as long as some version of the song.
Lag Ja Gale got the right 4:08 upload on one run and a 6:57 one by somebody else on the next, when YouTube's answers differed. At least four of SoundCloud's 24 aren't the record: Wish You Were Here (a tribute band), Jessica (somebody's own),
Chura Liya Hai Tumne (a medley), 체포하겠어 (a guitar cover, which it says in Korean). Others are another cut or mix than the one people know: Sweet Child O' Mine and Creep (the shorter video's), Smells Like Teen Spirit and Stairway to Heaven (other mixes),
Challa, Sweet Home Alabama, Группа крови.

**MusicBrainz was busy**: three of four requests were answered 503, and the pipeline's six tries weren't always enough. Without its length fewer recordings are trusted.

## What would help most

1. **Ask iTunes' search which song is meant**, beside LRCLIB. The same words typed there (India's shop) gave the right song first for 58 of 60, twice as another take of it (Creep, acoustic; Jessica, live), and a 59th under its English name; "zehar", "hello", "despasito" and "केसरिया" are among them.
   (The recent songs were taken from Apple's charts, which favours it; for the other 40 that isn't so. MusicBrainz' search did badly: 5 of the 32 it was asked.)
   It needs no key and takes about 20 requests a minute; its terms are to be read first. It also says how long the released song is, which helps with the next one.
2. **Take the song's length from there or from LRCLIB**, which has it already. Uploads of just that length were found for Kesariya (268 s), Yeh Dosti (321) and Californication (330), and refused; and Lag Ja Gale (258) wouldn't get the 417 s one.
3. **A title has to say the song's name**, also on the artist's own account (Dilhaara).
4. **Look for a tab in flat.io's own list**: a whole guitar tab for about 10 of 60, all of them well-known songs in English, and something for 9 more. None for a recent or a Hindi song: those need a tab made here.
   The scores are their writers' (249 of the 266 asked about say "copyright"), so they can be read live as now, not kept. flat.io's developer pages allow 1,800 requests an hour without a key, while `api.flat.io/robots.txt` shuts out crawlers and its terms ask programs to go no faster than a person: a few per song, never the whole list.
5. **The recording stays the weakest link on a server**: 24 of 60 at best without YouTube, 20 or fewer that are the record. A visitor's own file is what always works.

## Which song is meant, since 2027-01-02

The first three of these were done without iTunes: its terms let a program ask only to sell what is found there, beside the store's badge. ListenBrainz knows how often a song is played and forgives a wrong letter, but wants to be told whom to write to. Both are the owner's to decide.

- **A list of 12,790 well-known songs** comes with the Worker (`scripts/known_songs.py`, from Wikidata, CC0, 246 KB packed): title, artists and how many languages write about it. Nobody is asked, and it is looked through by sound, so a name may be misspelt.
  It knows few recent and few Indian songs. (Wikidata's query service is made for programs; its robots.txt shuts crawlers out of it. It was asked about 50 questions for the whole list, and is never asked by the site.)
- **Another spelling** is asked of LRCLIB when nothing typed is a song for certain: zehar, zeher; aaye, aye; Devanagari in Latin letters. Somebody's song is one song, whoever else its versions name.
- **Counted again** with the same 60: **55 come first** (44 before), four are offered lower down, one isn't (아일릿). These were looked at while the rules were made, so they flatter. Of 40 others, written down before, 32 came first at the first try and 36 after one more rule, which answers with a song's own spelling instead of the typed one.
  By the title alone, a recent song still comes first for 15 of 21 only.
  "zehar" offers Zeher (Praagya) second, after a real song called Zehar.

**Its recording**, searched again for all 60 with the rules on titles and LRCLIB's lengths: 57 with YouTube as before, and now the right ones for Dilhaara, Californication and Kesariya; Lag Ja Gale gets none instead of a wrong one, Yeh Dosti none still, and
체포하겠어 none this time, because YouTube's answers differed. **From SoundCloud alone 22** (24 before, one of them a guitar cover): no rule finds what isn't there. MusicBrainz was busy for most of it. Nothing was fetched or listened to.

**Zeher, from end to end** (one machine, `wrangler dev`, the real runner): "zehar" typed on a phone-sized page, Zeher pressed, the search made to fail as it does where YouTube refuses, then the song given to the browser's microphone as a computed room with a laptop's
speaker would sound. 6 minutes later it had chords, a tab and all 22 lines of its words in their places. Its chords had the same root as those heard in the file for 64% of the song. Afterwards the file it was made from was in no store, only in that browser; two that had been sent and never used waited for the daily sweep.

## Counted a third time, and ten songs walked whole (2027-01-02)

With both teams' code joined, the same 60, before and after: the right song first for 44, now **55**; timed words for 56, now 56; a recording with YouTube for 57, now **58**, and seven are other uploads than before (Dilhaara is now Dilhaara, and the plain
record of Stairway to Heaven and the video of Smells Like Teen Spirit come instead of other mixes of them; Chura Liya Hai Tumne is lost, Yeh Dosti still has none); **from SoundCloud alone 24, now 23**. A tab: none before, and now every song that gets a recording and isn't refused by the listener has an arranged one.
Later that day the two of those 23 that plainly weren't the record (a tribute band's Wish You Were Here, somebody's own Jessica in GarageBand) were refused by rule: **22 now**, and Wish You Were Here came from another upload instead.

**So on a server, where YouTube refuses, a name alone is enough for 22 of 60**: 3 of 20 recent songs, 11 of 20 old ones, 4 of 10 Hindi and Punjabi, 4 of 10 awkward. 20 of them have their words by the census' count, all a tab. **38 need the visitor's own sound.** At home it is 58 of 60. (Counted, not made, but for eight of them below; what SoundCloud answers to Cloudflare nobody knows.)

Ten songs chosen beforehand were typed into the search box, pressed, and made by the real runner on one machine: Zeher, Housewife, Tum Se Tum Tak, Hotel California, Smells Like Teen Spirit, Wish You Were Here, Billie Jean, Lag Ja Gale, Someone Like You, One More Time. All ten have
chords, their words and an arranged tab, in 4 to 6 minutes each on an M1 Pro. **Nine of the ten recordings came from YouTube**, which answered this home connection that night and refuses servers. Of the eight that are also in the census, SoundCloud alone would have given two, one of them by a tribute band.
So on a server most of them begin with the visitor's own sound. What the walk mended: Billie Jean was refused at first, Wish You Were Here came as a live take, and where bars can't be told or a piano plays sixteenths the tab was a wall of strikes ([song-pipeline.md](song-pipeline.md)).

Two inspectors then measured those songs against their records and tried to break the site. Mended after them and made again by the same runner: rare chords behind a capo had the wrong frets (five of eleven songs), Hotel California ran at double speed for 27 s and had no bars (now it has, and 118 of its 119 chord changes fall on the first beat),
One More Time had triplets, four lines stood twice that are sung once, and the rhythms were harder to play than plain eighths and no nearer. What is still wrong: [song-pipeline.md](song-pipeline.md), "How near they are to the record".

## Ways to a recording

What was looked at besides the search, on 2027-01-02. "Right" is how long the root was right, against the eleven corrected songs of the catalogue.

- **The visitor's own file** works for every song they have: 94% right. **The song played in their room**, to the page's microphone, works for every song they can play aloud, and the room decides how well: 82% from a small speaker in a furnished room,
  75% from a laptop's own speaker, 32% from a phone in a noisy kitchen. These rooms were computed, not stood in. Which of them it was can't be told from the sound, so the page says what makes it good, and the song says it was heard in a room.
- **Not used:** preview clips (Apple, Deezer and Spotify each forbid it in their terms), a browser tab's own sound (no phone can, and streaming sites forbid it), paid services (they want the recording too).
- **Open:** SoundCloud's terms allow a copy only where the uploader allows downloads, YouTube's allow none, and the pipeline's search asks both. That is the owner's to decide before the switch is turned on.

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
