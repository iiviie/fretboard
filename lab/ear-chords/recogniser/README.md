# Chords by ear: recognisers, joined

Open chord recognisers hear a song's whole recording and the same without voice and drums; their answers are joined, places that go alike
are made to agree, and one path is drawn through them on the song's own beats. Then the notes themselves are asked what the recognisers can't
tell: whether a chord has a third at all, a seventh, another note in the bass. No sheet, no language model, no graphics card. The same file
gives the same answer.

    uv run --no-project --python 3.11 --with-requirements requirements-models.txt python models.py MODELS     # once: fetch and prepare the networks
    uv run --no-project --python 3.11 --with-requirements requirements.txt python listen.py SONG_FOLDER OUT.json --models MODELS

`SONG_FOLDER` holds the recording and, beside it or in `parts/`, its separated parts (vocals, drums, bass, guitar, piano, other, or a ready
`harmonic`). Without parts it hears the recording alone. `--list` hears many songs; `--keep FOLDER` keeps what was heard, so that a song can be told
again without hearing it. `--with lvc` adds the ISMIR 2019 networks, which are left out because of their licence (below). `ffmpeg` is needed.

| file | |
|---|---|
| `models.py` | fetches the networks from their makers at a fixed commit, checks them, writes them as ONNX (not committed) |
| `ears.py` | sound in, how likely each chord and beat is at each moment, how loud each note, what the bass plays |
| `pulse.py` | beats, bars and a tempo from that |
| `decide.py` | the ears joined, repeats made to agree, the key, one path, each chord's name |
| `thirds.py`, `thirds.npz` | a third, which, or none; sevenths; the bass under a chord. Weights of 8 KB |
| `second.py`, `second.npz` | a second opinion, from `../listen` (branch ear-chords-a). It has no say in the chords, only in how sure they are. 480 KB |
| `sureness.py`, `sureness.npz` | how likely each chord is right; whether the song's chords may be shown at all |
| `tidy.py` | names, sections, capo: the app's own rules |
| `listen.py` | the command |
| `teach.py` | teaches thirds.npz and sureness.npz from songs whose chords are known; `make_rock.py` makes up rock songs for it |
| `tune.py` | tries settings on songs already heard, each left out in turn |
| `test_listen.py` | tests with made-up songs, without sound or network; the capo and key names beside the app's |

## What the JSON says

| | |
|---|---|
| `key`, `keyAhead` | "Em"; how far ahead of the next best key (under 0.1 it is a close call, mostly with the relative) |
| `keys` | only if the song changes key for good: `[{t, key}]`, the first from the start |
| `centsOff` | how far the recording is from A = 440, in hundredths of a semitone |
| `bpm`, `beats`, `bar` | `bar`: beats a bar, and how well that goes with the bar beginnings heard, 0 to 1; null where bars can't be told |
| `chords` | `{t, end, chord, sure}` as they sound, no capo taken off. "N" is no chord, "C5" one without a third |
| `show`, `trust` | true or false: may the chords be shown; `trust`: `sounds`, the share of the time with a chord, `sure` over that time, and `why` not: "no chords in most of it", "too few different chords", "unsure on the whole" |
| `bars` | each bar's start and its chords |
| `sections`, `kinds` | the parts of the song (`A`, `B`, …: from which bar to which, how many times round) and each kind once, bar by bar |
| `capo` | `fret`, how many of the chords are then open shapes, and the shape for each chord. Fret 0 where the app offers none |

## How it decides

1. Every network hears the song in four keys near its own (the spectrum moved by whole semitones, the answer moved back), after the tuning is taken off.
2. Their answers, a chord template on the twelve notes, and how the bass part's notes suit each chord are added, weighed.
3. Beats whose surroundings go alike listen to each other: a verse heard badly once is helped by the other verses.
4. The recognisers always name a third: they learnt from songs where nearly every chord has one. So major and minor are shared out anew by how loud the notes
   are (`thirds.py`), before the key is chosen.
5. The key is the one whose usual chords, first and last chord fit best. It leans on the chords only a little: a borrowed chord stays. It may change
   once a stretch of 32 beats goes far better in another.
6. One path of least cost through the song: changing costs, less so on the first beat of a bar, and less where the bass plainly moves on to another note.
   Songs under 133 beats a minute are laid on half beats.
7. A part that comes three times or more goes the same way each time, unless one round is plainly different.
8. A chord in which no third is heard is told as "C5". In a song that is not made of such chords it is told with the third heard over the same root
   elsewhere, or the key's own, and that is less sure; never with a third from outside the key.
9. A 7th is told where it is likely by the notes' loudness and the recognisers together, a slash bass where the bass part plays the third or fifth and
   hardly anything else, here and where the song goes the same way.
10. How sure a chord is comes from what is known of it (how clearly each recogniser says it, whether the second opinion and a plain listener say the same, how
    plainly the third sounds) and of the whole song.

## What it is made of

| | licence | size | where |
|---|---|---|---|
| ChordMini, BTC student and 2E1D | MIT; the owner says in writing that the weights may be used, changed and sold (issues 1 and 2) | 36 + 28 MB, 13 + 10 as ONNX | github.com/ptnghia-j/ChordMini @ aa6e3a8 |
| Beat This!, small0 (ISMIR 2024) | MIT, "the code and the published model weights" | 8 MB, 10 as ONNX | github.com/CPJKU/beat_this @ b95c8ab, weights from cloud.cp.jku.at |
| `thirds.npz`, `sureness.npz`, `second.npz` | our own, taught on made-up songs, GuitarSet, Guitar-TECHS (both CC BY 4.0: Xi, Bittner, Pauwels, Ye, Bello 2018; Pedroza et al. 2025) and the open songs of the second exam (its SOURCES says whose) | 0.5 MB | here |
| only with `--with lvc`: Large-Vocabulary Chord Transcription, five networks (ISMIR 2019) | MIT; the weights are files of that repository; whether it was meant for them too was asked there (issue 5), not answered | 5 × 5.7 MB, 9 as ONNX | github.com/music-x-lab/ISMIR2019-Large-Vocabulary-Chord-Recognition @ 481f4ce |
| librosa, numpy, scipy, onnxruntime | ISC, BSD, BSD, MIT | | PyPI |

ChordMini learnt from people's labels over bought records, and may have heard some of our older songs. Beat This! learnt from GuitarSet too, so its beats there are no
test of it. No person's chord sheet taught any weight here. The 24 real songs were not kept out of sight, though: see below.

## How good it is

Only the table after the next is a test on songs not worked with. In this one the taught weights never met the song they are scored on (six parts by turns: `teach.py --left-out`),
and no weight was taught on a real song. But the real songs were looked at while working: faults were found on them (thirds from outside the key, false changes of key), the
price of a key change was picked with their recordings among 100, and their scores were on the table when the last weights were picked out of three sets. So they are no
proof. In brackets where 95 of 100 draws of the songs fall; "before" is this folder at commit deb608a.

| | root and major/minor right, share of the time | before | changes found within half a second | before |
|---|---|---|---|---|
| made-up songs (28, 1132 chords) | 95 (93–97) | 95 | 97 (95–99) | 97 |
| made-up rock and riff songs (48, 3729 chords) | 97 (96–98) | 94 | 97 (94–99) | 90 |
| GuitarSet (30 pieces, 180 recordings, 2160 chords) | 83 (78–87) | 78 | 89 (85–92) | 89 |
| real songs against a person's sheet, by time (19) | 88 (84–92) | 84 | 88 (82–93) | 87 |
| real songs against a person's sheet, by its order (21) | 92 (89–94) | 88 | | |

That forgives what a sheet leaves out: "C5" counts as right over C and Cm. The open part of the second exam (`exam2`, branch ear-exam) doesn't: a third told over a
power chord is wrong unless the song plays it near by, and so is "C5" where a third is played.

**73 songs of it, 2530 chords, were heard for the first time after weights and settings stood** (commit 59cffe9; nothing was changed after). They are of the same kinds and by the
same maker as the ones worked with, but none shares its tune or clip with one of those:

| not worked with | right, share of the time | chords found | of those under a second | shown | right, of what is shown | shown and under 70 % right |
|---|---|---|---|---|---|---|
| songs with power chords (13) | 86 (78–92) | 82 | 48 | 7 | 94 (91–97) | 0 |
| riffs (16) | 77 (71–84) | 66 | 53 | 6 | 82 (75–89) | 1 |
| the rest (44, of them 19 a guitar alone) | 79 (74–84) | 77 | 54 | 30 | 86 (81–90) | 3 |
| all | 80 (76–83) | 76 | 53 | 43 | 87 (83–90) | 4 |

The four are 44, 50, 57 and 68 % right: **about one shown song in eleven is badly wrong** (with so few it may be up to one in five), where the exam asks for one in twenty. Also
short of the exam's marks: 87 of what is shown (88 asked), chords found in made-up plain songs (76, 90 asked), riff changes under a second (53, 60 asked), slash basses (57 of 105 s
there, 75 asked). Kept: power chords, a third from outside the key (2 % of 25 min), 7ths (81 % of 417 s), told 0.9 and up right 93 %.

The listener before (deb608a), on the same 73 from the same hearing: 71 (66–76) right, now 9 points better (+5 to +14):

| | right before | now | better by | third from outside the key, over power chords | shown and under 70 % right |
|---|---|---|---|---|---|
| songs with power chords (13) | 63 | 86 | +23 (+12 to +35) | 29 % → 2 % | 7 of 13 → 0 of 7 |
| riffs (16) | 50 | 77 | +28 (+16 to +40) | 38 % → 2 % | 7 of 8 → 1 of 6 |
| the rest (44) | 81 | 79 | −2 (−4 to 0) | | 2 of 34 → 3 of 30 |

**The rest pays a little for it.** Of the 44 five are better by more than two points and ten are worse; four songs that were 80 % right and more no longer are, one of them far from it
(a guitar alone, 89 → 44: its roots are right, its thirds are not told).

The first 59 songs, which were worked with (40 of them also taught from, each scored by weights that never met it):

| | right, share of the time | chords found | of those under a second | shown | right, of what is shown |
|---|---|---|---|---|---|
| songs with power chords (14) | 85 (78–92) | 85 | 78 | 9 | 91 (86–96) |
| riffs (10) | 79 (70–86) | 68 | 57 | 3 | 87 (78–92) |
| the rest (35, of them 19 a guitar alone) | 78 (70–84) | 75 | 38 | 23 | 85 (81–89) |
| all | 79 (74–84) | 76 | 53 | 35 | 87 (83–90) |

Before it had been taught on any of them, the same songs came to 76 (70–81) and 81 (77–85) of what was shown; 9 of the 49 shown were under 70 % right, now 1 of 35. Too kind, as the 73 show.
The 19 of a guitar alone (EGDB, which has no licence written) were scored and never taught from: 78 (67–85).

Taught on 49 more of those songs the chords stayed as they were and more bad songs were shown (10 of 90, before 5 of 78, all 132 songs): not taken.

- **Power chords.** Over 1931 s of them in the made-up rock songs 91 % are told as such, a third from outside the key 0.2 % of the time (before 25 %). In the second
  exam's songs 63 % are told as such, 22 % with a third the song plays near by, 3 % with another. Where a third is played none is told 2 to 4 % of the time.
- On the real songs 25 % of the time a sheet writes a third none is told, nearly all of it in songs played with power chords, whose sheets write "C" for "C5"; the other
  third is told 0.6 % of the time (before 5.6).
- **7ths** told are there 80 to 85 % of the time (1650 s); **slash basses** 99 % on made-up songs (54 s), a little over half of the time in the second exam's (158 s). They are told seldom.
- **The key** is right, or its relative, for 22 of 24 real songs, 96 % of made-up ones, 85 % of the rock songs. Moved up by one or two semitones half-way 150 of 164 songs were
  noticed; of 100 left as they are 3 got a change of key, one of them perhaps rightly.
- **How sure.** Told 0.9 and up: right 92 to 98 % of the time, on the real songs 94; 0.8 to 0.9: 88 to 95; 0.7 to 0.8: 81 to 95; under 0.7 some six in ten.
- **What is shown.** Of 21 GuitarSet recordings heard mostly wrong 19 are kept back, and 17 of 132 heard well. Of 65 recordings that have no chords (speech, drums, noise, silence, a
  voice or a tune alone) none is shown. Of the 24 real songs 18 are; those of them that could be scored
  are 80 % right and more by their sheet. Of the six kept back four could be scored: 68 to 78 %. It is close: three of the six stand at 0.73 and 0.74 where 0.75 is asked.

A song of four minutes takes 28 s of processor, 18 s of waiting (M1 Pro, two threads, no graphics card) and 1.0 to 1.1 GB of memory.

## What was tried and made no difference

- The second opinion with a say of its own in the chords: GuitarSet +0.5 to 1.5, made-up songs 0, real songs −0.2. On how sure a chord is it helps clearly.
- A dearer third from outside the key where a song has many power chords; "C5" filled in more or less readily, by the root instead of the song; the mean of eight
  networks for one.
- Telling Am/C from C by the notes (59 s of it in the made-up songs: 13 s won), sus4 and sus2 from a power chord (70 s in all: too few to learn from).
- How dear a change is, how much repeats count, how much the bass's line says: a point either way.
- Moving a change half a beat where beats are cut in two: riffs lose six points of their changes.
- Correcting the tuning (recordings up to a third of a semitone off: one point at most), librosa's beats against Beat This!, the key leaning harder on the chords
  (fewer borrowed chords right).

## What it still does wrong

- Riffs: nearly half of the chords under a second are missed. A riff that is a tune is told by its notes' roots, as short power chords: there is no "riff" in what it says.
- It hides most riff songs, half of the well heard ones among them.
- A whole song can be told as power chords though it has thirds (one of the 73: "C5" for every C and Cm of it), and it is shown.
- A minor chord from outside the key played through an amplifier (the C minor of a song in G) is told as "C5" about every second time.
- A bass that walks can split one chord in two (E and C#m for an E over a moving bass).
- A guitar alone with jazz chords, and quick funk: often under 60 % right. Mostly it knows.
- Now and then twice or half the tempo (4 of 180 GuitarSet recordings, 1 of 48 rock songs, 11 % of the 73).
- A song of hardly any thirds: major or minor is a guess.
