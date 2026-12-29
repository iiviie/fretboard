# Chords by ear, way a

A song's chords from its recording alone: listening to notes, then a small model of music. No sheet, no net, no language model. The same recording always gives the same answer.

    python listen.py SONG-FOLDER OUT.json        # song.* (or mix.*, audio.*) and its parts: bass.*, drums.*, vocals.*, harmonic.* (or guitar/piano/other.*)

Needs ffmpeg and `scripts/requirements-audio.txt`. No graphics card.

    uv run --no-project --python 3.11 --with-requirements ../../../scripts/requirements-audio.txt python listen.py ...

## What comes out

| | |
|---|---|
| `key`, `tempo`, `beatsPerBar` | the key by its chords; beats a minute |
| `cents` | how far the recording is off concert pitch |
| `beats`, `bars` | seconds |
| `chords` | `{t, end, chord, sure}`: as they sound, spelled for the key; `N` where nothing is played; `sure` 0 to 1: of chords told with 0.8, about 80 in 100 were right on the songs it was tried on |
| `sections`, `kinds` | the song in order, `{t, end, kind, times}`, and every kind of stretch written once, bar by bar |
| `capo`, `shapes` | the capo that makes it easiest, and what to grip for each chord: the app's own rule (`capoSuggestions`, a quarter more open shapes or none) |

## How it goes

1. `sound.py`: how loud every note is, moment by moment, in the parts without drums and voice, and in the bass alone. The recording's own pitch is found first.
2. `beats.py`: one row of beats over the song, led by the drums; every beat cut in two (in four where the beat is slow).
3. `ear.py`: a small network says how much each half beat sounds like each of 60 chords (12 roots; major, minor, dim, aug, sus). The same weights look from every root.
   Beside it plain chord templates, which learnt nothing.
4. Moments that sound alike, with what is around them, are heard together.
5. `decode.py`: the best path through chord, place in the bar and key at once. A change is cheapest on a bar's first beat; the key's own chords come easier.
6. `form.py`: stretches of bars that come back are found and written once; the bars of all their rounds are heard together, and the path is taken once more.
7. Names: 7, maj7, m7, m7b5, add9 and slash basses only when plainly heard; else the plain name. A power chord is told as the major or minor the key asks for.
   A chord shorter than a beat stays only if it is plainly heard.
8. `shapes.py`: spelling, and the capo.

## How good

On the ruler's open songs (`../score.py`, `~root+mm`: share of the time with the right root and major or minor, forgiving what a sheet leaves out). In brackets the range
when the songs are drawn again.

| | this | the best plain listener | rests on |
|---|---|---|---|
| made-up songs | 92 (90–95) | 84 | 16 songs, 638 chords |
| GuitarSet | 79 (74–84) | 57 | 20 pieces by 6 players, 1476 chords; each heard by a network that never met the piece (but had met its chord progression, in another key or style, and its players) |
| real songs, by time | 84 (76–90) | 76 | 9 songs, 1044 chords; a person's sheet, not the truth |
| real songs, by the sheet's order | 91 (87–95) | 83 | 11 songs, 1287 chords; the sheet itself gets 96, the best wrong song 65 |

- `sure`: fitted on the open songs, then checked on songs left out: told 0.76, right 0.75; told 0.86, right 0.84; told 0.94, right 0.94.
- Where a 7 was told on GuitarSet, that note was really played 99 times in 100; but it tells only half of the sevenths there are.
- By time, real songs are a little flattered: those times were found with chroma and a beat tracker like the ones here.
- The few numbers in `SET` (listen.py) were chosen on these same songs; near them the scores hardly move.
- 2 to 6 seconds of processor and 0.7 GB of memory for a song of four minutes, once its parts are there.

## Weak spots

- An inversion (Dm/F) may be told as the chord on its bass (F), or the other way round.
- Loud distorted guitars: major for minor where no third is played.
- GuitarSet's funk and fast jazz: 58 to 84 in 100, by piece; rock and singer-songwriter pieces 88 to 96.
- Tunings aren't guessed: the capo rule only looks for open shapes in standard tuning.
- A recording without chords (one tune alone) still gets chords told, and with too much trust.
- A key change is followed, but only one key is told.

## What it learnt from

`ear.npz` is the mean of three small networks, 120,000 numbers in all, taught by `teach.py` with

- songs made up by `teach_songs.py` (not the ruler's: another program, other sounds and harmony): numbers 0 to 1499, and 2000 to 3499 with real guitar notes in them (`BANK`),
- GuitarSet, CC BY 4.0, the ruler's 20 open pieces only: microphone, and the strings' own pickup,
- Guitar-TECHS, CC BY 4.0: chords and single notes of two players.

No sheet, and no real song's chords or sound. How often each chord stands in a key (`decode.py`) is common knowledge about rock and pop, rounded and written down by hand.

    python teach_guitars.py guitarset FOLDER HEARD DATA/guitarset.npz        # and pickup, techs, bank: see its first lines
    BANK=DATA/bank.npz python teach_songs.py DATA/teach 2000 3500
    python teach.py DATA one.npz --steps 1500 --width 40 --second 64 --techs 0.5                          # before the pickup's recordings were there
    python teach.py DATA two.npz --steps 1500 --width 40 --second 64 --techs 3 --guitarset 6
    python teach.py DATA three.npz --steps 1500 --width 40 --second 64 --techs 3 --guitarset 6 --slot 3
    python join_ears.py ear.npz one.npz two.npz three.npz && python teach_names.py DATA ear.npz --songs 800

`teach.py` needs torch (BSD); listening doesn't. Used: numpy, scipy, scikit-learn (BSD), librosa (ISC), ffmpeg as a program of its own.

    python test_listen.py        # cases worked out by hand, a few seconds
