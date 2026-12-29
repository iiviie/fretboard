# Chords by ear: the second exam

The first exam (`../score.py`, `../judge/`) forgave any third over a power chord, had no riffs, and its sealed songs are opened. This one asks what it left out.
Its question: may the chords of a new song, which nobody has checked, be shown to a beginner?

| file | |
|---|---|
| `MARKS2.txt`, `marks2.json` | what must be reached; written and committed before any listener had heard a song of it |
| `SEALED.txt` | what the sealed part holds, and its fingerprint |
| `score2.py` | the score; its first lines say what is right, forgiven and wrong |
| `notes.py` | what the chords are, read from the notes that are played; what a song plays around a place |
| `check_notes.py` | the same, against the chords another program wrote (AAM, 1000 songs) |
| `songs.py` | made-up songs: power chords, riffs, strummed, picked; 3/4 and 6/8, dropped tunings, palm mutes, half-time parts, key changes, long beginnings without chords |
| `midi_songs.py` | real songs' notes (Lakh MIDI, BabySlakh) |
| `player.py`, `goes.py` | a real guitarist (EGDB); are the notes written for a clip the ones that sound? |
| `odd2.py` | speech, drums, noise, a tune by itself |
| `band.py` | sampled instruments and a driven amplifier |
| `parts.py` | a recording's parts as the app takes them out of it, not the ones it was made of |
| `split2.py` | open or sealed, by the sha256 of the name; the lists for a listener and for the score |
| `smf.py` | reads MIDI files |
| `test_exam2.py` | truth, score and marks against cases worked out by hand |

A listener gets `listen.json`: recordings and their parts, songs and wrong inputs mixed (the names tell people what is what; a listener must not look at them). It writes one file a recording:

    {"key": "Em", "bpm": 120, "chords": [{"t": 0.0, "end": 2.1, "chord": "E5", "sure": 0.93}, …], "show": true}

`show` is the listener's own word on whether the song may be shown; without it `../judge/show.py` decides. `keys` may say where the key changes.

Recordings, names of real songs, their notes and chords stay on the machine that made them. None are here.

## The first listener on it

Way b as the first judge heard it (`ear-chords-b` deb608a without the ISMIR 2019 networks), open part only, 131 songs; share of the time right, in brackets where 95 of 100
draws of the songs fall:

| | songs | right | by the first exam's measure | a third from outside, over power chords | shown by its rule, bad among them |
|---|---|---|---|---|---|
| power chords | 27 | 64 (55–72) | 89 | 31 (21–42) | 23, 12 |
| riffs | 26 | 50 (42–57) | 81 | 38 (30–46) | 13, 11 |
| plain | 78 | 81 (78–85) | 82 | 1 (0–3) | 61, 4 |

The truth handed over gets 100; always the key's chord 16 to 21; the right roots, all told as power chords, 12 on plain songs.

## What changed after the marks were written

`MARKS2.txt`, `marks2.json` and `notes.py` are as in commit 59a0d6c. `score2.py` is not. Nothing sealed had been heard, but way b's open results had been seen:

- `key~`, which only a SHOULD uses, is softer: it also accepts a key with the same notes in a modal song, and the home chord where nobody wrote a key down. Way b rose by it
  from 63 to 67 on made songs and from 53 to 71 on real songs' notes, both still under their marks.
- Chords written past the end of a recording are not asked.
- One clip on each side is left out (`goes.py`). The open one was noticed because way b got 6 % on it; the rule itself uses no listener.
