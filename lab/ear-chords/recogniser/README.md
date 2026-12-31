# Chords by ear: recognisers, and a reader of our own

**Not frozen: this listener may not show new songs.** (31 December 2026) It was mended for the fourth exam's count (branch ear-exam, `lab/ear-chords/exam4`), which asks for the chord a sheet
would write: E, but E5 where the song or the passage is built on power chords. It does that better than bfd0550, but hides more songs, is worse on real records, and would pass a fresh exam in
fewer than one try in a hundred. The figures are in "Mended for the fourth exam's count"; what stands under "bfd0550" and "The listener before" is about those older ones.

A song's recording, and what is left of it without voice and drums, are heard by two open chord recognisers, by a second opinion of our own and as plain notes. A small network,
the reader, puts all of that together and says at each moment which chord sounds, whether it has a third, what is lowest and whether the chord changes there. One path is drawn
through that on the song's own beats; last comes how likely each chord is right, and whether the song's chords may be shown. No sheet, no language model, no graphics card. The same file gives
the same answer.

    uv run --no-project --python 3.11 --with-requirements requirements-models.txt python models.py MODELS     # once: fetch and prepare the recognisers
    uv run --no-project --python 3.11 --with-requirements requirements.txt python listen.py SONG_FOLDER OUT.json --models MODELS

`SONG_FOLDER` holds the recording and, beside it or in `parts/`, its separated parts (vocals, drums, bass, guitar, piano, other, or a ready `harmonic`). Without parts it hears the
recording alone. `--list` hears many songs; `--keep FOLDER` keeps what was heard, so that a song can be told again without hearing it. `ffmpeg` is needed.

| file | |
|---|---|
| `models.py` | fetches the recognisers from their makers at a fixed commit, checks them, writes them as ONNX (not committed) |
| `ears.py`, `pulse.py` | sound in, how likely each chord and beat is, how loud each note, what the bass plays; beats, bars and a tempo from that |
| `reader.py`, `reader-*.onnx` | eight small networks (1.1 MB each) over all of that; each hears the song in three keys, and where they part is kept |
| `second.py`, `second.npz` | a second opinion, from `../listen` (branch ear-chords-a), one of the things the reader hears |
| `decide.py` | the reader and the recognisers joined, repeats helping each other, the key, one path, each chord's name |
| `sureness.py`, `sureness.npz` | how likely each chord is right, how much of the song is; may its chords be shown |
| `tidy.py`, `listen.py` | names, sections, capo as the app has them; the command |
| `teach_reader.py`, `teach_on.py`, `teach_sureness.py` | teach the two; `teach_on.py` goes on from a finished network; `more_songs.py`, `make_rock.py` make up songs for it |
| `divide.py`, `DIVISION.txt` | the 444 opened songs of the second exam, divided into a work and a held-out part before any work |
| `divide3.py`, `DIVISION3.txt` | the third exam's songs, divided the same way before this mending |
| `TRIES4.txt` | what was tried for the fourth exam's count, laid down before it was run, and what came of it |
| `test_listen.py` | tests with made-up songs, without sound or network |
| `CHECKSUMS.txt` | sha256 of every weight, the prepared recognisers' too |

## What the JSON says

| | |
|---|---|
| `key`, `keyAhead` | "Em"; how far ahead of the next best key |
| `keys` | only if the song changes key for good: `[{t, key}]`, the first from the start |
| `centsOff` | how far the recording is from A = 440, in hundredths of a semitone |
| `bpm`, `beats`, `bar` | `bar`: beats a bar, and how well that goes with the bar beginnings heard; null where bars can't be told |
| `chords` | `{t, end, chord, sure}` as they sound, no capo taken off. "N" is no chord, "C5" one without a third |
| `show`, `trust` | may the chords be shown; `sounds`, the share of the time with a chord; `sure`, over that time; `right`, how sure it is of the song as a whole (an order, not a share: 0.76 doesn't mean that 76 % are right); `why` not |
| `bars`, `sections`, `kinds` | each bar's start and chords; the parts of the song (`A`, `B`, …) and each kind once, bar by bar |
| `capo` | `fret`, how many of the chords are then open shapes, and the shape for each chord |

A file that can't be read, or holds less than a second of sound, gets its JSON all the same: no chords, `show` false, `why` says it. A part that can't be read or is far shorter than the
song is left out. In a list one song that goes wrong doesn't stop the next.

**Shown** is a song of 10 s and more, with chords in 60 % of it, at least two roots, and `trust.right` of 0.76 and more.

## What it is made of

| | licence | size | where |
|---|---|---|---|
| ChordMini, BTC student and 2E1D | MIT; the owner says in writing that the weights may be used, changed and sold (issues 1 and 2) | 13 + 10 MB as ONNX | github.com/ptnghia-j/ChordMini @ aa6e3a8 |
| Beat This!, small0 (ISMIR 2024) | MIT, "the code and the published model weights" | 10 MB as ONNX | github.com/CPJKU/beat_this @ b95c8ab, weights from cloud.cp.jku.at |
| `reader-*.onnx`, `sureness.npz`, `second.npz` | our own, taught on what is below | 10 MB | here |
| librosa, numpy, scipy, onnxruntime | ISC, BSD, BSD, MIT | | PyPI |

The ISMIR 2019 networks stay out: whether their licence covers the weights was asked there and not answered. `--with lvc` still loads them, but nothing here listens to them any more.

**What the reader was taught on.** Networks 4 to 7 went on from 0 to 3 with opened songs of the second and third exam: 231 written-out songs (Lakh, Slakh2100; CC BY 4.0) and 183 made-up ones, the held-out part
of the third exam not among them. The sureness: 507 opened songs of both exams with known notes (295 written-out, 212 made-up), the third exam's held-out part now among them,
told by networks that never met them, and right as the fourth exam counts; GuitarSet no longer, for what was heard of it isn't kept. Never EGDB. Networks 0 to 3: 1442 songs, each with its notes known: 552 made up by `more_songs.py` (199 bands, 203 of one guitar alone, 150 loud bands), 268 made with the second exam's own
maker of plain, power chord and riff songs and 124 rock songs from `make_rock.py`; 318 written-out songs of the Lakh and BabySlakh collections (CC BY 4.0: Raffel 2016; Manilow et al. 2019),
played anew; GuitarSet's 180 recordings (CC BY 4.0: Xi, Bittner, Pauwels, Ye, Bello 2018). Sounds: GeneralUser GS (its licence allows any use), MuseScore General (MIT), single notes of
real guitars from Guitar-TECHS (CC BY 4.0: Pedroza et al. 2025). Never from the 140 clips of a real guitarist in the exam (EGDB: no licence is written down); they were only scored. Never
from a sheet or a record. ChordMini itself learnt from people's labels over records.

## Mended for the fourth exam's count

**What changed**
- **The key's third is given to a chord told bare only where power chords aren't what is played** (`with_thirds`): less than half of the chords' time is told bare in the song, and less than half within 10 s of the place. Half and
  10 s are the count's own words, not picked for a mark.
- **The sureness was taught anew**, right being what the new count says, without "how far the networks are apart" (that grows with how many of them listen).
- **The limit for showing**, 0.76, was chosen anew by the marks about shown songs. That the number is the old one is chance: the scale is another.

Nothing was taught to a network. **No unheard song was left**: every song below was open and had been scored many times. Each was told by networks, sureness and a limit that never met its group of songs (four parts by
turns), but the count, the rule and the choice of what to try came from people who knew these songs' scores. So the figures are too kind.

| right, share of the time (95 of 100 draws) | songs | new count: bfd0550 | now | difference | old count: bfd0550 | now | difference | shown, under 70 % right among them (new count): bfd0550 | now |
|---|---|---|---|---|---|---|---|---|---|
| real songs' notes, plain | 103 | 83.8 (81-87) | 82.9 (80-86) | **-0.9 (-1.8 to -0.1)** | 84.5 | 83.7 | -0.8 (-1.7 to -0.1) | 80, 5 | 59, 2 |
| real songs' notes, power chords | 100 | 72.3 (69-76) | 77.2 (74-80) | +4.9 (+2.6 to +7.3) | 87.3 | 85.3 | -2.0 (-3.7 to -0.3) | 76, 25 | 48, 11 |
| real songs' notes, riffs | 92 | 72.2 (68-76) | 75.7 (72-79) | +3.5 (+1.4 to +5.7) | 83.8 | 81.6 | -2.2 (-3.4 to -0.8) | 62, 16 | 42, 7 |
| made-up, plain | 77 | 94.8 | 94.8 | 0.0 | 95.2 | 95.2 | 0.0 | 77, 0 | 76, 0 |
| made-up, power chords | 78 | 92.9 | 95.6 | +2.7 (+1.3 to +4.1) | 97.1 | 96.5 | -0.6 (-1.5 to -0.1) | 78, 2 | 76, 1 |
| made-up, riffs | 57 | 91.8 | 95.0 | +3.1 (+2.0 to +4.5) | 95.7 | 95.6 | -0.1 (-0.2 to 0.0) | 54, 2 | 52, 0 |
| a real guitarist alone | 140 | 82.0 | 81.9 | -0.1 (-0.7 to +0.4) | 82.7 | 82.6 | -0.1 (-0.7 to +0.3) | 87, 2 | 69, 0 |
| **real records, by a person's sheet** | 19 | 72.8 (61-83) | 65.8 (51-79) | **-7.0 (-11.5 to -3.4)** | 86.2 | 86.2 | 0.0 | 15, 3 | 7, 0 |

- By the old count the power-chord and riff songs are worse, because it takes any third that fits for right over a power chord. The new one doesn't.
- The records lose all that bfd0550 had won on them by the new count (207fdba 64.9, ac8324f 66.3). Their sheets write full chords, also for songs that are heard as mostly power chords. 7 of 19 are shown instead of
  15; the least right of these is 70.3 %, a hair over the 70 asked.
- False notes over power chords in the 24 held-out real power-chord songs, old count: 0.9 % of the time (207fdba 1.3, bfd0550 3.5). By the new count, all 100 of them: 7.8 % (bfd0550 16.3); most of what is left the reader itself hears as a third.
- The power-chord song that bfd0550 spoiled (84 to 48 %) is back at 84. Of the 295 real songs' notes 68 are better by more than 5 points and 29 worse, the worst by 37.
- Wrong inputs (106): one is shown, a tune; the marks allow two of 14 tunes.
- **The marks on all songs together:** of the 34 that can be asked without wrong inputs 31 are reached. Missed: plain songs shown (65 %, 70 asked), real songs' notes right (78.7, 80 asked), real records right (65.8, 80 asked). bfd0550 misses 9.
- **The third exam's held-out half** (103 songs, no guitarist): missed are bad ones among all shown (5.7 %, 5 allowed) and among the riffs (3 of 21, 10 % allowed), one awful song, and the records.

**A fresh exam**, drawn from these songs with the third exam's numbers of each kind (1000 draws), the marks for records left aside: **all marks 0 in 100**, all but one 11, all but two 50. bfd0550: 0, 0, 0. By the old count: 0 and 76
(bfd0550: 79 and 97). With the records it is certain: `real/right` is missed. No other limit would help: with the best one, picked afterwards, the eight marks about shown songs are reached together in 5 of 100 draws. Where few enough bad songs are
shown, too few plain ones are. Last time 96 were promised and 29 came, so believe less than one in a hundred.

**What stands in the way**
- *Which songs went badly.* Of a well and a badly told real power-chord song the sureness puts the right one ahead 64 times in 100, a coin 50 (riffs 73, plain 87, the guitarist 91).
- *Third or no third.* In the real power-chord songs 6.8 % of the time a third is played and not told, and 7.8 % one is told that isn't asked. Moving the scale (`bare`) trades one for the other. Driven guitars playing whole chords are read as power chords with the same sureness as
  power chords themselves. To tell them apart a network would have to be taught, on driven whole chords and driven power chords with known notes, clearly licensed. That was not allowed in this round.
- *Other roots*: 7 to 12 % of the time in real songs, mostly a change missed or misplaced.
- *Records and songs with known notes pull apart.* Each third given over a bare chord helps the first and harms the second.

**The 10 s question is a close call.** By the measure laid down beforehand (plain, power-chord and riff songs weighing the same) it is 0.2 better than asking the whole song only, within luck (-0.3 to +0.6). It costs plain songs 0.8 and records 3.8, and gives power-chord songs 0.8 and
riffs 0.5. It stayed because the decision says "or a whole section" and nothing was better beyond luck. `near` in `decide.PARAMS`, set above 1, takes it out; the sureness would then have to be taught again.

Not checked: a song heard from its sound to the end with this code (what hears was not touched; the songs were told from what is kept of them); its cost, which should be bfd0550's; EGDB's clips are only 140 and few of them power chords; whether a sheet's writer or a player would agree.

# bfd0550

What follows was measured on 30 December 2026 and by the old count.

## What is new, and what it did

- **Four networks more**, taught on real songs' notes above all.
- **The recognisers' word about the root counts more** (`root`): on records they are right more often than the reader where the two part. On made-up songs it costs about half a point.
- **A chord told without a third gets the key's third** where the reader nearly hears it in the best moments of the stretch (`with_thirds`).
- **A new show rule**: nine numbers more about the song's moments, and the question asked sharply at 70 % instead of "how much is right". Its limit was picked at 0.72 on songs told by three networks; the eight together are 0.04 surer of
  the same songs at the same rightness (63 songs of real notes, 140 clips of the guitarist), so it stands at 0.76.

**Held out: 103 songs of the third exam and 30 wrong inputs** (`DIVISION3.txt`), heard once, on 30 December 2026, by what `eb43c5d` holds, pushed before. Nothing was changed afterwards. How 207fdba did on them was known beforehand. In brackets where 95 of 100
draws of the songs fall.

| held out | songs | right: ac8324f, 207fdba, now | better than 207fdba by | shown: 207fdba, now | under 70 % right among them |
|---|---|---|---|---|---|
| made-up | 39 | 85, 96, 96 | -0.2 (-0.7 to +0.3) | 37, 37 | 0, 0 |
| real songs' notes, plain | 18 | 84, 87, 87 | +0.7 (-1.0 to +2.6) | 14, 15 | 0, 0 |
| real songs' notes, power chords | 24 | 79, 88, 89 | +0.5 (-3.5 to +3.5) | 14, 19 | 1, 1 |
| real songs' notes, riffs | 22 | 75, 81, 82 | +1.6 (+0.4 to +3.0) | 12, 15 | 3, 2 |
| real songs' notes together | 64 | 79, 85, 86 | +0.9 (-0.7 to +2.3) | 40, 49 | 4, 3 |

- Bad songs among the shown ones of real notes: 6.1 % (3 of 49) after 10 % (4 of 40). The difference, -4 points, lies between -12 and +4: **within luck**. Clear is only that more good ones are shown (88 % after 71).
- Of the 26 marks that can be asked of these songs 25 are reached (before 23). Missed: one song of 86 shown is under 50 % right (48 %), 1.2 % where 1 is allowed. **That song is the new thirds' doing**: a power-chord song, 84 % right before.
  False thirds over power chords in real songs: 3.5 % of the time after 1.3.
- No wrong input is shown (0 of 30).
- **A fresh exam** with the third one's numbers of songs of each kind, drawn from these: all marks in 29 of 100 draws (207fdba: 7), all but one in 79 (26). With the old clips of the real guitarist put in for the kind that was missing: 48 (15) and 87 (33).
  From the work part by turns it had looked like 96 and 80; the settings were picked there.

**24 real records against a person's sheet**, 19 of them with usable times; nothing was taught by them, but their scores were looked at many times on the way:

| | right by time | with the third asked for too | third left out |
|---|---|---|---|
| ac8324f | 88.3 | 66.4 | 21.9 |
| 207fdba | 85.4 | 65.6 | 19.8 |
| now | 86.2 | 73.5 | 12.7 |
| now against ac8324f | **-2.1 (-4.1 to -0.5)** | +7.0 (+2.1 to +12.8) | |

By the exam's own count, which forgives a third left out, it is worse than ac8324f by more than luck; three songs carry that. 15 of the 19 are shown, **one of them 66 % right**, where the marks allow none under 70.

**The guitarist's 140 old clips** (never taught from; last time's settings had seen their scores): 83 % right (before 82), 87 shown, 2 of them bad.

A song of 4:57 takes 61 s of processor and 1.1 GB.

Tried and dropped: only going on teaching without joining the old networks (+0.4 on real notes, 25 songs better and 22 worse); more forgetful teaching (the same, made-up songs a point worse); the word of ac8324f's ears beside the others
(nothing on top of the root word); trees instead of a line for the show rule. Real notes gained half a point from 121 songs more to teach from: more of the same will not bring much.

Not checked: the catalogue's songs by their own rule, the five records whose times are in doubt, live recordings.

# The listener before (207fdba)

## How good it is

**The held-out part**: 147 songs set aside by a hash of their group before any work (`DIVISION.txt`), not taught from, not looked at, heard once, on 30 December 2026 from 11:02, after code, weights and
show rule had been pushed (d33dffe). Nothing was changed afterwards. In brackets where 95 of 100 draws of the songs fall. "Before" is ac8324f from the same hearing. It had been
taught on or tuned with 37 of these songs.

| held out | songs | right, share of the time | before | better by | shown | of them under 70 % right | before |
|---|---|---|---|---|---|---|---|
| made-up, plain | 13 | 97 (95–99) | 80 | +17 (9 to 25) | 13 | 0 | 1 of 10 |
| made-up, power chords | 11 | 99 (99–99) | 91 | +8 (4 to 13) | 11 | 0 | 0 of 6 |
| made-up, riffs | 14 | 97 (96–98) | 78 | +19 (13 to 25) | 14 | 0 | 0 of 4 |
| real songs' notes, plain | 24 | 87 (82–91) | 85 | +2 (0 to 4) | 22 | 1 | 0 of 19 |
| real songs' notes, power chords | 17 | 86 (81–91) | 78 | +8 (3 to 13) | 10 | 1 | 2 of 13 |
| real songs' notes, riffs | 17 | 84 (80–88) | 78 | +6 (2 to 11) | 8 | 0 | 1 of 12 |
| a real guitarist alone | 51 | 79 (73–84) | 75 | +4 (1 to 7) | 26 | 2 | 3 of 25 |
| all | 147 | 86 (84–89) | 79 | +7 (5 to 9) | 104 | 4 (1–8 %) | 7 of 89 |

By the second exam's marks: **27 of 28 reached, before 16**. The one missed: of plain songs shown 3 of 58 are under 70 % right, 5.2 % where 5 is asked. (On the 110 songs that ac8324f had not been taught on
either: 26, before 16.) Found, before → now: riff changes under a second 54 → 81 %; changes within half a second 75 → 85; right, of what is shown 87 → 93; thirds left out where one is played
3.4 → 1.7 %; false thirds over power chords 2.4 → 0.7 %. 57 songs are better by more than 8 points, 6 worse; one that was 80 % right no longer is 70 (85 → 63, hidden).

The made-up songs are by the maker whose songs it was taught on: their 97 says that this maker's writing is known by heart, no more. Judge it by the other rows.

**How likely is it that a fresh exam is passed?** About one in two. Songs drawn again from these, as many and of the same kinds as in the last exam, reach all 28 marks 44 times in 100, 27 or more 75 times;
drawn from the work part 42 and 80 times. What is missed then: bad ones among the plain songs shown, chords found in real songs' notes (79–80 % where 80 is asked).

**The work part**, 297 songs, each told by networks and sureness that had not met its group (four parts by turns; one network fewer than now). All settings were picked here, so it is too kind:

| work part | right | before | shown | of them under 70 % right |
|---|---|---|---|---|
| made-up (98) | 97 | 85 | 97 | 0 |
| real songs' notes (110) | 82 | 79 | 73 | 5 |
| a real guitarist alone (89) | 84 | 79 | 60 | 1 |
| all (297) | 88 (86–89) | 81 | 230 | 6 |

28 of 28 marks, before 14. 12 songs are worse by more than 8 points, 106 better. Three that were 80 % right are now under 70: 87 → 9 (E told as "E5" all through: hidden), 91 → 65 (hidden), 94 → 68 (**shown**).

**24 real recordings against a person's sheet** (the first exam's; nothing was picked by them this time): by time 85 % (79–91), before 88 (84–92); by the sheet's order 90, before 92. **A little worse**:
three songs lost 9 to 17 points, mostly E told as "A/E", "C#m" or "E5" and C told as "C5"; all three are hidden. 14 of the 24 are shown (before 17), none under 70 % right; three hidden ones are 87 to 90 % right.

**Wrong inputs** (speech, drums, noise, a tune alone; 80, all of the work part): one is shown, a tune alone (told 0.91 right); the exam lets two of twenty tunes pass, and none of the other sixty.

Clips of 0.05, 0.4, 1.5, 2.9 and 7 s, an empty file, a text, half a file, one that isn't there, a broken and a short part, all in one list: each got its answer, none of the short or broken recordings is shown.

A song of 4:21 takes 41 s of processor, 25 s of waiting (M1 Pro) and 1.4 GB of memory.

## What each fault cost

The work part's 203 songs not taught from by ac8324f, 80.7 % right: what they would come to if only this were perfect.

| | right |
|---|---|
| roots (mostly a change missed or misplaced, the chord beside it told) | 94.4 |
| which third, where the root is right | 85.3 |
| "C5" told where a third is played | 83.9 |
| the places of the changes alone | 83.2 |
| chords told where none is played, or the other way round | 81.6 |
| false thirds over power chords | 81.4 |

Knowing perfectly which songs to show, with chords as they were, would have reached 19 of 28 marks. So the chords came first.

## What was tried and made no difference

- How dear a change is, how much bars, repeats and the bass count, moving a change half a beat: a point either way. More weight on repeats loses riff changes.
- The recognisers' own word beside the reader's: 0.4 of it helps the real guitarist's clips; as much as the reader's own loses made-up songs.
- A push away from "C5": 0.6 taken; more trades false thirds for missing ones, one for one.
- More made-up songs with rich harmony (548 → 960 to teach from): the guitarist +2, the written-out songs nothing. Three networks joined for one: under a point in the chords, more songs shown at the same share of bad ones. 150 loud bands more, for "C5" where a driven guitar plays whole chords: no gain that shows;
  the song that called for them (87 → 9) stays as it was.
- Other judges of which songs were heard badly (trees, forests, asking "bad or not" instead of "how much", chords' sureness alone): all within what chance does. What did help was counting right as the exam
  does (the same notes under another name): with three quarters of the plain songs shown 5 bad ones are among them instead of 9.

## What it still does wrong

- **Four in a hundred songs shown are under 70 % right**, and it thinks 0.84 to 0.88 of them right: nothing it knows tells them from good ones.
- Loud guitars that play whole chords can be told as "E5" all through.
- Two chords that share two notes (E and C#m, Am and F/A), and a chord over another's bass.
- A bass and drums song whose chords are only in the bass; a riff faster than half beats.
- Jazz chords on a guitar alone: often under 60 % right. Mostly it knows.
- It hides a third of the riffs and power chord songs it hears well.

Not checked: records of the last years with heavy processing, live recordings, songs without parts (only that it runs), other machines than the one Mac.
