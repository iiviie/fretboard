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
| `chords` | `{t, end, chord, sure}`: as they sound, spelled for the key; `N` where nothing is played; `sure` 0 to 1: of chords told with 0.8, about 80 in 100 are right |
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
7. Names: 7, maj7, m7, sus and slash basses only when plainly heard; else the plain name.

## What it learnt from

`teach.py` makes `ear.npz`. It learns whole rows of chords, the way they are used, from

- songs made up by `teach_songs.py` (not the ruler's: another program, other sounds and harmony),
- GuitarSet (CC BY 4.0), the ruler's 20 open pieces only,
- Guitar-TECHS (CC BY 4.0), chords and single notes of two players.

No sheet, and no real song's chords. The usual chords of a key in `decode.py` are common knowledge about rock and pop, written down by hand.
