What hears a song's chords, the rhythm of its tab and its words is made of other people's work. All of it may be used, changed and sold; the
notices beside this file go with it wherever it goes (they are in the image: container/songs/Dockerfile).

| | licence | from |
|---|---|---|
| ChordMini, its networks `btc` and `2e1d` and the code that describes them | MIT (ChordMini.txt) | github.com/ptnghia-j/ChordMini at aa6e3a8 |
| Beat This!, the network `small0` and its code | MIT (beat_this.txt), which its makers say holds for the weights too | github.com/CPJKU/beat_this at b95c8ab; weights from cloud.cp.jku.at |
| basic-pitch's network, which hears notes: for the rhythm of a tab | Apache-2.0 (basic-pitch.txt, with its notice), Spotify's for code and network alike | github.com/spotify/basic-pitch at fa5997a |
| Whisper `small`, a speech recogniser, as converted for faster-whisper | MIT (whisper.txt, faster-whisper.txt) | huggingface.co/Systran/faster-whisper-small at 536b066 |
| onnxruntime-web, which runs the same networks in a browser (src/lib/hear) | MIT; its npm package, and the packages it names, BSD, Apache-2.0, ISC and MIT | npm, in package.json |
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
| The Rock Corpus 2.1 (Trevor de Clercq and David Temperley): harmony and the time of each bar of 183 songs; of its tunes only when a note is sung, to place words | CC BY 4.0 (creativecommons.org/licenses/by/4.0), as its page says | rockcorpus.midside.com |
| The Public Domain Song Anthology (David Berger and Chuck Israels, Aperio Press): bars and chords of 348 lead sheets, and the words of 307 | CC0 1.0, in the record's own licence field | doi.org/10.18130/V3/C4RD06 |

The Rock Corpus is changed here, as its licence asks to be said: Roman numerals are chord names, each beat has one chord, parts have plainer names, lines are cut at four bars, and three songs are moved down a half step, to where the record sounds (data/rock-corrections.json). Its paper: Trevor de Clercq and David Temperley, "A corpus analysis of rock harmony", Popular Music 30/1 (2011), pp. 47–70.

They ask to be cited: John Ashley Burgoyne, Jonathan Wild and Ichiro Fujinaga, "An Expert Ground Truth Set for Audio Chord Recognition and Music Analysis", in Proceedings of the 12th International Society for Music Information Retrieval Conference, ed. Anssi Klapuri and Colby Leider (Miami, FL, 2011), pp. 633–38.
