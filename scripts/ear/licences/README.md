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
