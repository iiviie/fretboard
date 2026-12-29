# Chords by ear: the ruler

How right are the chords a program hears in a recording? `score.py` says, for any program that writes them down, before anybody builds one.

| file | |
|---|---|
| `score.py` | the score, a few seconds a listener; its first lines say what is counted |
| `split.py` | which songs are open and which are sealed, by the sha256 of their names |
| `prepare.py` | lays out the recordings and their truth: GuitarSet's comping, and the app's own kept songs (a person's sheet, for scoring only) |
| `make_songs.py` | made-up songs whose chords are known exactly |
| `baselines.py`, `heard.ts` | plain listeners: librosa's chroma, and what the page already has (`src/lib/fits.ts`) |
| `chords.py`, `sheets.ts` | chord names; a kept sheet read with the app's parser |
| `test_score.py` | the score against cases worked out by hand |
| `exam2/` | the second exam: power chords, riffs, wrong inputs, songs nobody has opened; its marks and its score |
| `judge/` | the pass marks, the show-or-not rule, wrong inputs, and how the two listeners did on the sealed songs |

A listener gets a recording (and its separated parts) and nothing else. It writes one file a song:

    {"key": "Ebm", "chords": [{"t": 0.0, "end": 2.1, "chord": "Ebm7/Gb"}, …]}

Nothing of a real song is in this folder: no recording, no sheet, no chords. They stay on the machine that has them.
