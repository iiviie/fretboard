# Chords by ear: recognisers, joined

Open chord recognisers hear a song's whole recording and the same without voice and drums; their answers are joined, places that go alike
are made to agree, and one path is drawn through them on the song's own beats. No sheet, no language model, no graphics card.

| file | |
|---|---|
| `models.py` | fetches the networks from their makers at a fixed commit, checks them, writes them as ONNX (not committed) |
| `ears.py` | sound in, how likely each chord, bass note and beat is at each moment |
| `decide.py` | the ears joined, repeats made to agree, the key, one path, what is added to a triad |
| `tidy.py` | names, bars, sections, capo: the app's own rules |
| `tune.py` | what was tried, on open songs only |

## What it is made of

| | licence | size | where |
|---|---|---|---|
| ChordMini, BTC student and 2E1D | MIT; the owner says in writing that the weights may be used, changed and sold (issues 1 and 2) | 36 + 28 MB, 13 + 10 as ONNX | github.com/ptnghia-j/ChordMini @ aa6e3a8 |
| Large-Vocabulary Chord Transcription, five networks (ISMIR 2019) | MIT; the weights are files of that repository; whether it was meant for them too was asked there (issue 5), not answered | 5 × 5.7 MB, 9 as ONNX | github.com/music-x-lab/ISMIR2019-Large-Vocabulary-Chord-Recognition @ 481f4ce |
| Beat This!, small0 (ISMIR 2024) | MIT, "the code and the published model weights" | 8 MB, 10 as ONNX | github.com/CPJKU/beat_this @ b95c8ab, weights from cloud.cp.jku.at |
| librosa, numpy, scipy, onnxruntime | ISC, BSD, BSD, MIT | | PyPI |

All of them learnt from people's labels over bought records. Beat This! learnt from GuitarSet too, so its beats there are no test.
