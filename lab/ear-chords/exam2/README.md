# Chords by ear: the second exam

The first exam (`../score.py`, `../judge/`) forgave any third over a power chord, had no riffs, and its sealed songs are opened. This one asks what it left out.
Its question: may the chords of a new song, which nobody has checked, be shown to a beginner?

| file | |
|---|---|
| `MARKS2.txt`, `marks2.json` | what must be reached; written and committed before any listener had heard a song of it |
| `score2.py` | the score; its first lines say what is right, forgiven and wrong |
| `notes.py` | what the chords are, read from the notes that are played; what a song plays around a place |
| `check_notes.py` | the same, against the chords another program wrote (AAM, 1000 songs) |
| `songs.py` | made-up songs: power chords, riffs, strummed, picked; 3/4 and 6/8, dropped tunings, palm mutes, half-time parts, key changes, long beginnings without chords |
| `midi_songs.py` | real songs' notes (Lakh MIDI, BabySlakh) |
| `player.py` | a real guitarist (EGDB) |
| `odd2.py` | speech, drums, noise, a tune by itself |
| `band.py` | sampled instruments and a driven amplifier |
| `parts.py` | a recording's parts as the app takes them out of it, not the ones it was made of |
| `split2.py` | open or sealed, by the sha256 of the name; the lists for a listener and for the score |
| `smf.py` | reads MIDI files |
| `test_exam2.py` | truth, score and marks against cases worked out by hand |

A listener gets `listen.json`: recordings and their parts, songs and wrong inputs mixed, not a word of which is which. It writes one file a recording:

    {"key": "Em", "bpm": 120, "chords": [{"t": 0.0, "end": 2.1, "chord": "E5", "sure": 0.93}, …], "show": true}

`show` is the listener's own word on whether the song may be shown; without it `../judge/show.py` decides. `keys` may say where the key changes.

Recordings, names of real songs, their notes and chords stay on the machine that made them. None are here.
