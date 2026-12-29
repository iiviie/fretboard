# Chords by ear: recognisers, joined

Open chord recognisers hear a song's whole recording and the same without voice and drums; their answers are joined, places that go alike
are made to agree, and one path is drawn through them on the song's own beats. No sheet, no language model, no graphics card. The same file
gives the same answer.

    uv run --no-project --python 3.11 --with-requirements requirements-models.txt python models.py MODELS     # once: fetch and prepare the networks
    uv run --no-project --python 3.11 --with-requirements requirements.txt python listen.py SONG_FOLDER OUT.json --models MODELS

`SONG_FOLDER` holds the recording and, beside it or in `parts/`, its separated parts (vocals, drums, bass, guitar, piano, other, or a ready
`harmonic`). Without parts it hears the recording alone. `--without lvc` leaves the ISMIR 2019 networks out (see the licences). `--list`
hears many songs; `--keep FOLDER` keeps what was heard, so that a song can be told again without hearing it. `ffmpeg` is needed.

| file | |
|---|---|
| `models.py` | fetches the networks from their makers at a fixed commit, checks them, writes them as ONNX (not committed) |
| `ears.py` | sound in, how likely each chord, bass note and beat is at each moment |
| `pulse.py` | beats, bars and a tempo from that |
| `decide.py` | the ears joined, repeats made to agree, the key, one path, what is added to a triad, how sure it is |
| `tidy.py` | names, sections, capo: the app's own rules |
| `listen.py` | the command |
| `tune.py` | what was tried, on open songs only |
| `test_listen.py` | tests with made-up songs, without sound or network; the capo and key names beside the app's |

## What the JSON says

| | |
|---|---|
| `key`, `keyAhead` | "Em"; how far ahead of the next best key (under 0.1 it is a close call, mostly with the relative) |
| `centsOff` | how far the recording is from A = 440, in hundredths of a semitone |
| `bpm`, `beats`, `bar` | `bar`: beats a bar, and how well that goes with the bar beginnings heard, 0 to 1; null where bars can't be told |
| `chords` | `{t, end, chord, sure}` as they sound, no capo taken off. "N" is no chord. `sure` 0.9 and up is right 92 to 97 % of the time |
| `bars` | each bar's start and its chords |
| `sections`, `kinds` | the parts of the song (`A`, `B`, …: from which bar to which, how many times round) and each kind once, bar by bar |
| `capo` | `fret`, how many of the chords are then open shapes, and the shape for each chord |

## How it decides

1. Every network hears the song in four keys near its own (the spectrum moved by whole semitones, the answer moved back), after the tuning is taken off.
2. Their answers, a chord-template on the twelve notes, and how the bass part's note suits each chord are added, weighed.
3. Beats whose surroundings go alike listen to each other: a verse heard badly once is helped by the other verses.
4. The key is the one whose usual chords, first and last chord fit best. It leans on the chords only a little: a borrowed chord stays.
5. One path of least cost through the song: changing costs, less so on the first beat of a bar. A change may fall half a beat early or late when that is plainly heard.
6. A part that comes three times or more goes the same way each time, unless one round is plainly different.
7. A 7th, sus or slash bass is written only when every maker's networks go for it (and the bass part plays it); else the plain name.

## What it is made of

| | licence | size | where |
|---|---|---|---|
| ChordMini, BTC student and 2E1D | MIT; the owner says in writing that the weights may be used, changed and sold (issues 1 and 2) | 36 + 28 MB, 13 + 10 as ONNX | github.com/ptnghia-j/ChordMini @ aa6e3a8 |
| Large-Vocabulary Chord Transcription, five networks (ISMIR 2019) | MIT; the weights are files of that repository; whether it was meant for them too was asked there (issue 5), not answered | 5 × 5.7 MB, 9 as ONNX | github.com/music-x-lab/ISMIR2019-Large-Vocabulary-Chord-Recognition @ 481f4ce |
| Beat This!, small0 (ISMIR 2024) | MIT, "the code and the published model weights" | 8 MB, 10 as ONNX | github.com/CPJKU/beat_this @ b95c8ab, weights from cloud.cp.jku.at |
| librosa, numpy, scipy, onnxruntime | ISC, BSD, BSD, MIT | | PyPI |

All of them learnt from people's labels over bought records, and may have heard some of our older songs. Beat This! learnt from GuitarSet too, so
its beats there are no test of it.

## How good it is

The ruler's open songs (`../score.py`), share of the time with root and major/minor right, forgiving what a sheet leaves out; in brackets where 95
of 100 draws of the songs fall. Settings were chosen on these songs; choosing them with each song left out in turn gives the same within half a point.

| | all | ChordMini alone | the best plain listener |
|---|---|---|---|
| made-up songs (16, 638 chords) | 95 (91–98) | 95 (91–98) | 84 |
| GuitarSet (20 pieces, 120 recordings, 1476 chords) | 79 (73–84) | 76 (71–82) | 57 |
| real songs by time (9, 1044 chords) | 86 (80–92) | 86 (80–91) | 76 |
| real songs by the sheet's order (11, 1287 chords; a wrong song gets 66, the sheet itself 96) | 91 (88–95) | 91 (87–95) | 83 |

Twelve more made-up songs, made and heard only after everything was settled (494 chords, six of them in three): 95 (94–97), beats a bar right in all
twelve, tempo within 3 %, tuning within 3 hundredths of a semitone.

The networks may know the older real songs from their training. On the four from 2011 and later it is as far ahead of the plain listener as on the seven older ones.

A song of four minutes takes 43 to 51 s of processor (M1 Pro, no graphics card) and 1.1 to 1.3 GB of memory.

## What was tried and made no difference

Correcting the tuning (recordings up to a third of a semitone off: one point at most, on made-up songs), librosa's beats against Beat This! on real songs' chords
(but the bars come from it, and made-up songs and GuitarSet gain one to two points), a stronger say for the bass part (nothing: the
networks hear the bass already), the key leaning harder on the chords (fewer borrowed chords right).
