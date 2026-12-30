# Chords by ear: recognisers, and a reader of our own

**Under way (30 December 2026).** Four more reader nets, the recognisers' word about the root raised, thirds named where they are nearly heard, a new show rule. The figures below are the listener's before (207fdba) until
the third exam's held-out songs (`DIVISION3.txt`) have been heard, once, by what this commit holds.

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
| `reader.py`, `reader-*.onnx` | four small networks (1.1 MB each) over all of that; each hears the song in three keys, and where they part is kept |
| `second.py`, `second.npz` | a second opinion, from `../listen` (branch ear-chords-a), one of the things the reader hears |
| `decide.py` | the reader and the recognisers joined, repeats helping each other, the key, one path, each chord's name |
| `sureness.py`, `sureness.npz` | how likely each chord is right, how much of the song is; may its chords be shown |
| `tidy.py`, `listen.py` | names, sections, capo as the app has them; the command |
| `teach_reader.py`, `teach_sureness.py` | teach the two; `more_songs.py`, `make_rock.py` make up songs for it |
| `divide.py`, `DIVISION.txt` | the 444 opened songs of the second exam, divided into a work and a held-out part before any work |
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
| `show`, `trust` | may the chords be shown; `sounds`, the share of the time with a chord; `sure`, over that time; `right`, how much of it is thought right; `why` not |
| `bars`, `sections`, `kinds` | each bar's start and chords; the parts of the song (`A`, `B`, …) and each kind once, bar by bar |
| `capo` | `fret`, how many of the chords are then open shapes, and the shape for each chord |

A file that can't be read, or holds less than a second of sound, gets its JSON all the same: no chords, `show` false, `why` says it. A part that can't be read or is far shorter than the
song is left out. In a list one song that goes wrong doesn't stop the next.

**Shown** is a song of 10 s and more, with chords in 60 % of it, at least two roots, and 0.80 of it thought right.

## What it is made of

| | licence | size | where |
|---|---|---|---|
| ChordMini, BTC student and 2E1D | MIT; the owner says in writing that the weights may be used, changed and sold (issues 1 and 2) | 13 + 10 MB as ONNX | github.com/ptnghia-j/ChordMini @ aa6e3a8 |
| Beat This!, small0 (ISMIR 2024) | MIT, "the code and the published model weights" | 10 MB as ONNX | github.com/CPJKU/beat_this @ b95c8ab, weights from cloud.cp.jku.at |
| `reader-*.onnx`, `sureness.npz`, `second.npz` | our own, taught on what is below | 5 MB | here |
| librosa, numpy, scipy, onnxruntime | ISC, BSD, BSD, MIT | | PyPI |

The ISMIR 2019 networks stay out: whether their licence covers the weights was asked there and not answered. `--with lvc` still loads them, but nothing here listens to them any more.

**What the reader was taught on**, 1442 songs, each with its notes known: 552 made up by `more_songs.py` (199 bands, 203 of one guitar alone, 150 loud bands), 268 made with the second exam's own
maker of plain, power chord and riff songs and 124 rock songs from `make_rock.py`; 318 written-out songs of the Lakh and BabySlakh collections (CC BY 4.0: Raffel 2016; Manilow et al. 2019),
played anew; GuitarSet's 180 recordings (CC BY 4.0: Xi, Bittner, Pauwels, Ye, Bello 2018). Sounds: GeneralUser GS (its licence allows any use), MuseScore General (MIT), single notes of
real guitars from Guitar-TECHS (CC BY 4.0: Pedroza et al. 2025). Never from the 140 clips of a real guitarist in the exam (EGDB: no licence is written down); they were only scored. Never
from a sheet or a record. ChordMini itself learnt from people's labels over records.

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
