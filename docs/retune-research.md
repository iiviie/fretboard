# Retune: research brief

Goal: shift a laptop-mic guitar recording down 1 to 5 semitones (drop C# to drop B/A) by moving the
recording's own spectrum, then A/B the methods ([retune.md](retune.md)). Searched November 2026. Licences
and wheels come from the PyPI JSON API and GitHub on that date. "Exp. rank" is our expected quality for
polyphonic, transient-heavy guitar before any listening, so it is a guess to test.

## 1. Methods

| Exp. rank | Method | How it works | Known artefacts on guitar | Python (pip · licence · Apple silicon) | Browser |
|---|---|---|---|---|---|
| 1 | **Rubber Band R3 "finer", formants kept** | Multi-resolution phase vocoder with transient handling; R3 engine added in v3.0, formant option since v1.2 ([changelog](https://raw.githubusercontent.com/breakfastquay/rubberband/default/CHANGELOG)) | Uses a lot of CPU; R3 is "usually higher quality" than R2 ([why](https://breakfastquay.com/rubberband/why.html)) | `pedalboard` · GPL-3 · arm64 wheels. `time_stretch(x, sr, pitch_shift_in_semitones=-2, high_quality=True, preserve_formants=True)`. `high_quality` selects `OptionEngineFiner` ([source](https://github.com/spotify/pedalboard/blob/master/pedalboard/TimeStretch.h)). Also `pylibrb` · GPL-2 · arm64 wheels, full options ([pypi](https://pypi.org/project/pylibrb/)) | `rubberband-wasm` 3.3.0 · GPL-2 ([jsDelivr](https://www.jsdelivr.com/package/npm/rubberband-wasm), [repo](https://github.com/Daninet/rubberband-wasm)) |
| 2 | **Rubber Band R3, no formant preservation** | Same engine, envelope moves with pitch | Body and room resonances move down too (§2) | Same call with `preserve_formants=False`. **pedalboard's default is `True`** | same |
| 3 | **Signalsmith Stretch** | STFT; each output bin's phase is a weighted average of predictions from louder neighbours; frequency map is 1:1 around peaks ([design](https://signalsmith-audio.co.uk/writing/2023/stretch-design)) | No non-linear time map, so transients smear into a "juddery smudge" (same page). Levels attenuated inconsistently in a 2025 test ([Polak & Erkut](https://pub.dega-akustik.de/DAS-DAGA_2025/files/upload/paper/635.pdf)) | `python-stretch` · MIT · arm64 wheels ([pypi](https://pypi.org/project/python-stretch)). The C++ API has `setFormantFactor`/`setFormantBase` ([repo](https://github.com/Signalsmith-Audio/signalsmith-stretch)); check the binding exposes them | **Official** WASM + AudioWorklet, npm `signalsmith-stretch` · MIT ([repo](https://github.com/Signalsmith-Audio/signalsmith-stretch)) |
| 4 | **CQT / NSGT translation** (Schörkhuber, Klapuri & Sontacchi) | Log-spaced bins, so a shift is a translation by k bins plus a phase update; short windows at high frequencies keep transients ([JAES 2013](https://researchportal.tuni.fi/en/publications/audio-pitch-shifting-using-the-constant-q-transform/), [DAFx 2012](https://dafx.de/paper-archive/details/6iiTM28-9rVxc8qxLphG8g)) | Long windows in the bass blur low-string attacks; quality depends on the phase update | No ready shifter. Build on `nsgt` (invertible CQT) · Artistic-2.0 · arm64 wheel ([pypi](https://pypi.org/project/nsgt/)) | None |
| 5 | **Phase-gradient heap integration / "PV done right"** (Průša & Holighaus) | Estimates the phase derivative in both time and frequency and integrates it from the loudest bins. Needs no peak picking or transient detection ([arXiv](https://arxiv.org/abs/2202.07382), [PGHI](https://arxiv.org/pdf/1609.00291)) | Bins with little energy get random phase (noise floor); claims no typical PV artefacts | `pghipy` · MIT · sdist (numpy, numba) ([pypi](https://pypi.org/project/pghipy/)). Stretch with it, then resample | None (C `phaseret`/LTFAT would need a port) |
| 6 | **HPSS hybrid** (Driedger, Müller & Ewert) | Split into harmonic and percussive parts. Phase vocoder with long frames on the harmonic part, short-frame OLA on the percussive part, then resample ([SPL 2014](https://core.ac.uk/download/77040665.pdf)) | Ghosting where the split leaks; the pick noise ends up in both parts. Sines+transients+noise versions refine this ([noise morphing, SPL 2024](https://arxiv.org/abs/2312.14586)) | `pytsmod.hptsm` · GPL-3 · pure Python ([repo](https://github.com/KAIST-MACLab/PyTSMod)); or `librosa.effects.hpss` · ISC | None |
| 7 | **Phase-locked PV** (Laroche & Dolson) | Bins around each spectral peak are locked to the peak's phase ([1999 paper](https://www.ee.columbia.edu/~dpwe/papers/LaroD99-pvoc.pdf)) | Less phasiness, but transients still smear; weaker on dense polyphony ([Driedger & Müller review](https://www.cs.bu.edu/fac/snyder/cs583/Literature%20and%20Resources/AReviewOfTimeScaleModification.pdf)) | `pytsmod` (`phase_lock=True`) · GPL-3; `stftpitchshift` · MIT, pure Python, has cepstral formant preservation ([repo](https://github.com/jurihock/stftPitchShift)) | Easy port (C++ source, MIT) |
| 8 | **Classic phase vocoder** | Stretch by 2^(k/12) with per-bin phase advance, then resample | Phasiness and transient smearing (review above). Use it as the low anchor | `librosa.effects.pitch_shift` · ISC ([docs](https://librosa.org/doc/latest/generated/librosa.effects.pitch_shift.html)) | Trivial port |
| 9 | **Neural: shift a log-mel, re-vocode** | Warp the frequency axis of a mel/STFT magnitude by 2^(-k/12), then synthesise with a universal vocoder | The vocoder regenerates phase, noise and room, so it risks losing pick detail; no paper evaluates this on polyphonic music (speech only: [pseudo-cepstrum, 2025](https://arxiv.org/abs/2512.16519)) | BigVGAN v2 44 kHz/128-band, 112–122M params, MIT, trained on speech, environmental sound **and instruments** ([model card](https://huggingface.co/nvidia/bigvgan_v2_44khz_128band_512x)); `bigvgan` on pip. Vocos mel-24 kHz is trained on LibriTTS speech only ([card](https://huggingface.co/charactr/vocos-mel-24khz)): skip it | Not practical (more than 100M params) |
| 10 | **WSOLA / PSOLA** | Copy waveform segments at the best-matching lag (WSOLA) or at one pitch period (PSOLA) | Fail on polyphony: only one period can be aligned, so the other notes warble or double; PSOLA needs a single f0 ([review](https://www.cs.bu.edu/fac/snyder/cs583/Literature%20and%20Resources/AReviewOfTimeScaleModification.pdf), [pytsmod](https://pypi.org/project/pytsmod)) | `audiotsm` · MIT; `pytsmod` · GPL-3 | SoundTouch JS ([soundtouch-js](https://github.com/ZVK/soundtouch-js)) |

Out of scope under the one rule: DDSP and string-wise MIDI-to-guitar synthesis ([Jonason et al., DAFx 2024](https://arxiv.org/pdf/2309.07658)) resynthesise from pitch and loudness, which is a form of transcribe-and-resynth. A 2023–2026 search found no neural pitch shifter for real polyphonic guitar. The nearest are speech codecs ([PitchFlower](https://arxiv.org/abs/2510.25566)) and timbre transfer ([Polyphonia](https://arxiv.org/pdf/2605.10203)).

## 2. Guitar physics: what a perfect shift keeps fixed and what it moves

- **Keep fixed (absolute frequency).** Body and air resonances, with A0 around 100 Hz and strong modes at 100–200 Hz ([UNSW](https://newt.phys.unsw.edu.au/music/guitaracoustics/modes.html), [DAGA 2021](https://pub.dega-akustik.de/DAGA_2021/data/articles/000093.pdf)). Also the amp/cab/mic EQ, room reverb and noise floor. This argues for envelope (formant) preservation.
- **Move with pitch (harmonic-indexed).** The pluck-position and pickup-position comb filters notch harmonics by number, not by Hz ([Smith, CCRMA](https://ccrma.stanford.edu/realsimple/faust_strings/Pick_Position_Comb_Filter.html), [Mohamad, Dixon & Harte](https://webspace.eecs.qmul.ac.uk/s.e.dixon/pub/2017/MohamadDixonHarte-JASA2017.pdf)). A formant preserver that smooths too little would pin these combs in place, which is wrong. It needs a coarse envelope (low cepstral order).
- **Changes with a real detune.** Lower tension raises inharmonicity, since B ∝ 1/T ([Wikipedia](https://en.wikipedia.org/wiki/Inharmonicity), [Murray](https://dornsife.usc.edu/sergey-lototsky/wp-content/uploads/sites/211/2023/06/Musical-string-inharmonicity-Chris-Murray.pdf)). For the same string, −2 semitones gives tension ×0.79 and B ×1.26. Slack strings also glide down in pitch more after a hard pick ([Smith, tension modulation](https://ccrma.stanford.edu/~jos/pasp/Tension_Modulation.html)). No spectral shift recreates either effect; a shift only scales the existing partials.
- **Keep in time.** Pick attacks (broadband, 1–5 ms), palm-mute decay times and fret noise. Their onsets must stay where they were, with no pre-echo.

## 3. Measuring quality

| Kind | Metric | Implementation | Trust |
|---|---|---|---|
| Full-reference, sample-aligned truth | Multi-resolution STFT distance | `auraloss` · Apache-2.0 ([repo](https://github.com/csteinmetz1/auraloss)) | High for synthetic pairs |
| | Log-mel L1 (and 1/3-octave band levels to check the envelope) | librosa | High |
| | ViSQOL v3 audio mode (48 kHz, aligns internally) ([paper](https://arxiv.org/abs/2004.09584)) | Google's C++ needs Bazel. `speequal` ships only manylinux x86_64 wheels ([pypi](https://pypi.org/project/speequal/)). **`visqol-python`** is pure Python, Apache-2.0, and matches C++ in 9/10 audio-mode conformance tests ([pypi](https://pypi.org/project/visqol-python/)), so it runs on arm64 | Medium-high; works with unaligned real pairs |
| | PEAQ | GstPEAQ (LGPL, not fully BS.1387-conformant) ([DAFx-15](https://dafx.de/paper-archive/details/cHfHWwcZJB8k3KwAtdoigw)); `peaqb` GPL-2 | Low: built for small codec impairments |
| | CDPAM (`cdpam`, MIT, trained on speech) ([arXiv](https://arxiv.org/abs/2102.05109)); FAD on CLAP/MERT embeddings (`fadtk`, MIT) ([repo](https://github.com/microsoft/fadtk)) | | Low (CDPAM); FAD only corpus-level |
| Reference-free | Round trip −k then +k against the original (MR-STFT, ViSQOL) | own | Medium: rewards invertibility, not realism |
| | Pre-echo: energy 2–30 ms before each original onset, relative to the original | librosa onsets | High |
| | Shift accuracy in cents: CQT cross-correlation against the original (target −100k ± 5 cents); Basic Pitch for notes | `basic-pitch` (Spotify) | High |
| | Onset displacement (ms), loudness change (LUFS) | librosa, `pyloudnorm` | High (catches the level drift above) |

How papers evaluate: almost always blind MUSHRA-style listening. Polak & Erkut used webMUSHRA with shifts of a couple of semitones and up-then-down round trips, against Elastique and Signalsmith ([2025](https://pub.dega-akustik.de/DAS-DAGA_2025/files/upload/paper/635.pdf)). For time-scale modification, published objective measures were "poor indicators" of subjective quality (42,529 ratings, [Roberts & Paliwal 2020](https://arxiv.org/abs/2006.00848)), so the listening page settles ties.

## 4. Ground-truth data

| Dataset | What | Download · size | Licence |
|---|---|---|---|
| GuitarSet | 360 ~30 s acoustic excerpts, 6 players, U-87 mic plus hexaphonic (per-string) pickup ([site](https://guitarset.weebly.com/)) | [zenodo.org/records/3371780](https://zenodo.org/records/3371780): `audio_mono-mic.zip` 657 MB, `audio_hex-pickup_debleeded.zip` 3.6 GB, `annotation.zip` 39 MB | CC BY 4.0 |
| IDMT-SMT-Guitar v2 | Subset 2: 400 isolated notes, each on two guitars; subset 4: 64 pieces × 2 tempi × 3 guitars; 44.1 kHz ([page](https://idmt.fraunhofer.de/en/publications/datasets/guitar.html)) | [zenodo.org/records/7544110](https://zenodo.org/records/7544110): 1.33 GB | CC BY-NC-ND 4.0 (no sharing of derived mixes) |
| NSynth | 35,423 guitar notes, 4 s each, MIDI 21–108, **16 kHz only** ([page](https://magenta.tensorflow.org/datasets/nsynth)) | `http://download.magenta.tensorflow.org/datasets/nsynth/nsynth-{train,valid,test}.jsonwav.tar.gz` = 23.8 GB / 1.07 GB / 0.35 GB | CC BY 4.0 |
| Iowa MIS guitar | Anechoic notes, 44.1 kHz AIFF ([page](https://theremin.music.uiowa.edu/MISguitar.html)) | per-note files | "Without any restrictions" ([announcement](https://auditory.org/postings/2012/569.html)) |
| TSM subjective set | 42,529 ratings of time-scale modification, for calibrating metrics ([paper](https://arxiv.org/abs/2006.00848)) | IEEE DataPort ([ieee-dataport.org/1987](https://ieee-dataport.org/1987)) | not stated |

No public dataset has the same passage really played at two tunings. GAPS, Guitar-TECHS and IDMT subset 4 vary the player, gear or tempo, not the pitch ([GAPS](https://arxiv.org/html/2408.08653v2), [Guitar-TECHS](https://arxiv.org/pdf/2501.03720)). Two ways to get ground truth:

- **Synthetic, sample-aligned.** Place isolated notes (IDMT subset 2, Iowa, NSynth) at GuitarSet's annotated onsets, rendered once at pitch p and once at p−k.
- **Real "tune-up pairs".** The owner records a riff in drop C#, then again tuned up to drop D# (the strings can go up). Shifting the D# take by −2 should sound like the C# take, which captures the real tension change. These takes are not sample-aligned, so score them with ViSQOL or DTW-aligned log-mel.

## 5. Browser recording

- Pass `{echoCancellation:false, noiseSuppression:false, autoGainControl:false, channelCount:1}`. Then **read back `track.getSettings()`**: older Chrome ignored the AGC constraint unless echo cancellation was off, and the rate was fixed at 48 kHz in Chrome/Firefox and 44.1 kHz in Safari ([addpipe](https://blog.addpipe.com/audio-constraints-getusermedia/)). In Safari, `echoCancellation:false` also switches off AGC, and a ~12 kHz low-pass was reported even with all three off (fixed in 2019; the reporter said it was not fully resolved) ([WebKit bug](https://bugs.webkit.org/show_bug.cgi?id=179411)). Check the spectrum above 12 kHz. Firefox suggests `noiseSuppression:false` for musicians ([Mozilla](https://blog.mozilla.org/webrtc/fiddle-of-the-week-audio-constraints/)).
- Chrome added a `voiceIsolation` constraint ([intent to ship](https://groups.google.com/a/chromium.org/g/blink-dev/c/hPMvCu-3iPA)). Set it to `false` where supported. macOS **Mic Modes** (Voice Isolation) are chosen by the user in Control Center ([Apple](https://support.apple.com/guide/mac-help/mchle82b42f0)), and Safari and Firefox capture can trigger them ([Mozilla thread](https://connect.mozilla.org/t5/ideas/voice-isolation-on-macos/idi-p/58586)). Tell the user to pick "Standard".
- Disabling all of this lets the hardware chip's noise suppression through untouched in Chrome ([Chrome blog](https://developer.chrome.com/blog/disabling-hardware-noise-suppression/)). Check the noise floor in the UI.
- Capture **raw float PCM with an AudioWorklet** and write WAV yourself. MediaRecorder gives lossy Opus/AAC, which adds [pre-echo](https://en.wikipedia.org/wiki/Pre-echo) of its own and would contaminate the pre-echo metric. Create the `AudioContext` at the track's `sampleRate` to avoid a silent resample.

## Recommendation

Build first (all callable from Python on Apple silicon today):

1. `rb_r3_formant`: `pedalboard.time_stretch(..., high_quality=True, preserve_formants=True)` (expected winner)
2. `rb_r3`: same with `preserve_formants=False`. Pass the flag explicitly, because the default is `True`
3. `signalsmith`: `python-stretch` (MIT, and the only high-quality engine with an official MIT browser build)
4. `cqt_shift`: NSGT translation by k bins plus a Schörkhuber phase update (own code on `nsgt`)
5. `pghi`: PGHI stretch by 2^(k/12), then resample (own code on `pghipy`)
6. `hpss_hybrid`: harmonic part through a phase-locked PV, percussive part short-frame OLA, both resampled (`librosa`)
7. `pv_classic`: `librosa.effects.pitch_shift` as the low anchor

Leave BigVGAN log-mel re-vocoding for a second wave, and WSOLA/PSOLA as demonstrations of failure. In the listening page, add plain resampling (the tempo changes) as a timbre reference.

Metrics to trust:

- **Synthetic note-assembly pairs:** MR-STFT and ViSQOL (`visqol-python`, audio mode).
- **Real tune-up pairs:** ViSQOL.
- **Every clip:** shift error in cents, pre-echo energy before onsets, onset displacement and LUFS change.
- **Final say:** blind A/B ratings.

Report the round trip but don't rank on it. Ignore PEAQ and CDPAM.
