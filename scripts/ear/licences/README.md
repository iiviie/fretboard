What hears a song's chords, the rhythm of its tab and its words is made of other people's work. All of it may be used, changed and sold; the
notices beside this file go with it wherever it goes (they are in the image: container/songs/Dockerfile).

| | licence | from |
|---|---|---|
| ChordMini, its networks `btc` and `2e1d` and the code that describes them | MIT (ChordMini.txt) | github.com/ptnghia-j/ChordMini at aa6e3a8 |
| Beat This!, the network `small0` and its code | MIT (beat_this.txt), which its makers say holds for the weights too | github.com/CPJKU/beat_this at b95c8ab; weights from cloud.cp.jku.at |
| basic-pitch's network, which hears notes: for the rhythm of a tab | Apache-2.0 (basic-pitch.txt, with its notice), Spotify's for code and network alike | github.com/spotify/basic-pitch at fa5997a |
| Whisper `small`, a speech recogniser, as converted for faster-whisper | MIT (whisper.txt, faster-whisper.txt) | huggingface.co/Systran/faster-whisper-small at 536b066 |
| librosa, numpy, scipy, onnxruntime, CTranslate2 | ISC, BSD, BSD, MIT, MIT | PyPI, in scripts/requirements-audio.txt and scripts/requirements-ear.txt |

Left out on purpose: the chord recogniser of ISMIR 2019 (music-x-lab), which the lab listened with too. Its code is MIT,
but nothing says under what terms its weights may be used.

Also left out: PyAV, which faster-whisper names to open sound files. Its ready-made package holds x264 and x265, under the GPL, and nothing here opens a file
with it: scripts/words_hear.py puts an empty module in its place, and the image installs scripts/requirements-ear.txt as it stands, without it.
(`uv` on a Mac of one's own fetches it all the same, as faster-whisper asks; that copy goes nowhere.)

What the old hits are made of (docs/sources.md, "Old hits") is no network but data, and it comes with the site, not with the image:

| | licence | from |
|---|---|---|
| The McGill Billboard set 2.0: chords, bars, parts and times of 739 songs, written down by people | CC0, as its page says | ddmal.ca/research/The_McGill_Billboard_Project_(Chord_Analysis_Dataset) |

They ask to be cited: John Ashley Burgoyne, Jonathan Wild and Ichiro Fujinaga, "An Expert Ground Truth Set for Audio Chord Recognition and Music Analysis", in Proceedings of the 12th International Society for Music Information Retrieval Conference, ed. Anssi Klapuri and Colby Leider (Miami, FL, 2011), pp. 633–38.
