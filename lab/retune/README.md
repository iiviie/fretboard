# Retune lab

Scores pitch-shift methods for Retune (see `docs/retune.md`): a guitarist's recording shifted down k semitones,
keeping timing, dynamics, pick attack and room. The harness decides which method wins, so it is built to be hard
to flatter: negative controls must rank below a plausible shift on every run, and the run exits non-zero if they
don't.

```sh
npm run retune:eval                                    # = uv run --project lab/retune python -m retune_lab.run
uv run python -m retune_lab.run --methods librosa_pv,my_method --tiers A,B --k 2 --jobs 4 [--no-visqol]
uv run python -m retune_lab.listen serve --open        # blind A/B page (npm run retune:listen)
uv run python -m retune_lab.run --report-only          # fold listening ratings into the leaderboard
uv run python -m retune_lab.shift --list               # methods the app may offer (no controls), JSON
uv run python -m retune_lab.shift --method librosa_pv --semitones -2 in.wav out.wav
uv run python -m retune_lab.shift --list-strings       # per-string methods (retune_lab/strings), JSON
uv run python -m retune_lab.shift --strings=-2,0,0,0,0,0 --open=E2,A2,D3,G3,B3,E4 in.wav out.wav
uv run pytest                                          # metric unit tests
```

The corpus builds itself on first run (`python -m retune_lab.corpus`, ~45 MB download, ~30 s CPU). Everything
generated lives in the main checkout's `.cache/retune/` (shared by all worktrees, never committed):
`sources/` (downloads), `corpus/`, `out/<method>/` (cached outputs), `report/index.html`, `listen/`.
`RETUNE_CACHE` and `RETUNE_MAIN_REPO` override the locations (used on the second machine).

Committed results: `results/leaderboard.md` and `results/results.json`.

## Adding a method

One file, `retune_lab/methods/<name>.py`:

```python
NAME = "my_method"
DESCRIPTION = "one line for the leaderboard and the app"   # optional; LABEL overrides it for the app
VERSION = "1"                                               # bump to invalidate cached outputs
PARAMS = {}                                                 # optional defaults, part of the cache key
def shift(x: np.ndarray, sr: int, semitones: float, **params) -> np.ndarray: ...
```

Mono float32 in, same length and sample rate out; `semitones` is negative for down. `CONTROL = True` marks a
negative control (scored, never offered to the app). The runner and `shift --list` discover files automatically.

### Neural methods (optional, GPU)

`bigvgan_mel`, `discoder_mel` (shift the vocoder's log-mel k semitones in Hz and re-vocode), `bigvgan_hybrid`,
`discoder_hybrid` (re-vocode rb_r3_formant's output) and the `*_identity` controls (vocoder ceiling) need torch,
kept out of the base lab: `uv sync --group neural`. Without it they fail with a message saying so. Weights and
fetched model code go under the retune cache (`neural/`, `hf/`). Shared plumbing is in `retune_lab/neural/`;
`python -m retune_lab.neural.check --vocoder bigvgan|discoder` measures delay and ceiling, and
`python -m retune_lab.neural.bench prerender` fills the runner's output cache from one GPU process so that
`run --methods ...` can then score them with CPU workers (`CUDA_VISIBLE_DEVICES=`) without each loading a model.

## Corpus

Each item is one passage at one shift k ∈ {2, 4} (drop C# → drop B / drop A), 44.1 kHz mono float32.

| tier | what | ground truth | items |
|---|---|---|---|
| A | Real notes of one real guitar (IDMT-SMT-Guitar dataset 2: three electric guitars, each string played fret 0-20; dataset 1: strummed barre chords at positions 1-7) assembled into a single-note riff, power chords (root/fifth/octave from three strings), a phrase with a real player's timing and pitches (GuitarSet solo note onsets) and barre-chord changes. | the same passage from the same guitar k frets lower | 11 passages, 22 items |
| B | Modal string model (stiff string: f_n = n f0 √(1+Bn²), B rising as tension drops; pick/pickup position combs; velocity-dependent brightness; frequency-dependent decay; palm mute; bends, slides, vibrato; pick noise that does not change with tuning) through a fixed amp/cab or acoustic body: palm-muted chugs, ringing power chords with a silent gap, a clean single-note riff with slide and bend, strummed open chords, an overdriven lead line. | the same performance rendered in drop B / drop A (same seed, same body) | 5 passages, 10 items |
| C | GuitarSet mic recordings (acoustic, note annotations) and three local htdemucs guitar stems (local only). | none: shift accuracy, onset timing, pre-echo, per-note pitch against the input moved by k, round trip | 7 passages, 14 items |
| D | Laptop-mic copies of A, B and the GuitarSet items: small room (RT60 0.45 s, early reflections), laptop mic response (HPF 180 Hz, presence bump, top roll-off), hiss at −52 dBFS and mains hum, gain to the ceiling and soft/hard clipping. Ground truth gets the identical chain (same noise) after the fact. | as the source item | 20 passages, 40 items |

### Sources and licences

- **IDMT-SMT-Guitar** v2, Kehling, Abeßer, Dittmar, Schuller (Fraunhofer IDMT), Zenodo record 7544110,
  <https://zenodo.org/records/7544110>, file `https://zenodo.org/api/records/7544110/files/IDMT-SMT-GUITAR_V2.zip/content`.
  **CC BY-NC-ND 4.0**: used for local evaluation only; nothing derived from it is committed or published.
  Only these members are fetched (HTTP range requests, ~35 MB of the 1.3 GB zip): `dataset2/{audio,annotation}/{AR,FS,LP}_{E,A,D}_fret_0-20.*`
  and `dataset1/{Ibanez Power Strat Clean Bridge HU,Fender Strat Clean Neck SC} Chords/{audio,annotation}/{1-E1-Major,2-E1-Minor,3-A2-Major,4-A2-Minor} {01,03,05,07}.*`.
  44.1 kHz mono. Palm-muted notes exist only at one fret, so palm-mute ground truth comes from tier B.
- **GuitarSet**, Xi, Bittner, Pauwels, Ye, Bello (ISMIR 2018), Zenodo record 3371780, <https://zenodo.org/records/3371780>.
  **CC BY 4.0**. Fetched: `audio_mono-mic.zip` members `04_Rock1-90-C#_solo_mic.wav`, `03_Rock1-90-C#_comp_mic.wav`,
  `00_SS3-84-Bb_comp_mic.wav`, `02_Funk3-98-A_solo_mic.wav` and the matching `.jams` from `annotation.zip` (~9 MB).
- **NSynth** was considered and not used: 16 kHz only.
- **htdemucs guitar stems** from `.cache/stems/htdemucs_6s/` (songs the owner imported): local only, never committed.

## Metrics

With ground truth (output vs the real lower take): multi-resolution STFT and log-mel distances (mean |dB| over
active bins), cepstrally smoothed envelope distance (body/cab formants), global pitch offset (frame-wise
cross-correlation of log-frequency peak spectra; fixed filters, room comb and stationary noise are removed so they
can't pull it to 0), per-note pitch (pYIN, monophonic items), onset-envelope correlation, onset timing, pre-echo
(5–40 ms before true onsets vs 0–35 ms after, above 1 kHz, in excess of the reference), LUFS change, ViSQOL v3
audio mode (`visqol-python`, a pure-Python port; reported, not in the penalty, since it barely notices timing).

Without ground truth (tier C and its D copies): measured shift vs requested, onset timing and miss rate against the
input, pre-echo vs the input, per-note pitch vs the input moved by k, LUFS change, and a round trip (−k then +k
vs the input), reported but never ranked: identity round-trips perfectly.

The **penalty** that orders the leaderboard is a sum of fixed-scale components, each capped at 10 units (pitch
20 ¢, per-note pitch 20 ¢, log-mel 3 dB, envelope 3 dB, onset 10 ms + 10 × miss rate, (1 − onset corr)/0.2,
pre-echo 6 dB, loudness 2 LU) plus 10 for an output of the wrong length. The scales are fixed in code, not
fitted to results, so adding a method never moves another's score. Real ground truth (tier A) has a floor that no
method reaches (a different fret is a slightly different note); that floor is the same for every method.

Negative controls run every time: `identity` (no shift), `resample` (varispeed: right pitch, wrong length and
tempo), `wrong_less` / `wrong_more` (the baseline by k∓1), and `ground_truth` (the ceiling).

## Uncertainty

The leaderboard gives 95% bootstrap intervals for the best eight candidates over all items, items with and without
ground truth, and each tier. The resampling unit is a passage together with its k=2 and k=4 items and its laptop-mic
copy (they are not independent), drawn identically for every method so that differences are paired. A method whose
paired difference to the best has an interval reaching 0 is marked tied with it: the corpus cannot separate them.

## Listening

`listen.LISTEN_ITEMS` (8 items, mostly laptop-mic and real recordings, k=2 and 4) x `listen.LISTEN_METHODS`
(the contenders and librosa_pv as the low anchor) plus the ground truth as a hidden reference where it exists:
about ten minutes. `python -m retune_lab.listen build --methods a,b --items x,y` makes another set.

## Shifting up

`python -m retune_lab.run --up --methods signalsmith_hybrid,rb_r3_hybrid_tx,rb_r3_hybrid,librosa_pv,identity,ground_truth`
scores upward shifts (k = −1, −2: the ground truth is the passage really played higher) on a side corpus built by
`corpus.build_up()` into `<cache>/corpus_up/` (tiers A and B and their laptop copies, same code with the shift
reversed), so the main corpus and its cached outputs are untouched. Writes `results/up-leaderboard.md`.

## Per-string shifts

Each string moved by its own number of semitones (`docs/retune.md`, "Per-string shifts"). Methods live in
`retune_lab/strings/<name>.py` (`NAME`, `LABEL`, `shift_strings(x, sr, open_midi, offsets, **params)`; `CONTROL`,
`ORACLE`, `NEEDS` ("notes" / "stems": the harness passes the annotation or true per-string stems), `REQUIRES`
(packages, e.g. onnxruntime from `uv sync --group pitch`)). The shared pipeline: note tracks (a salience
tracker in `_track.py`, or basic-pitch's ONNX model in `_basicpitch.py`), a string per note (greedy by fret or a
Viterbi over the fretting hand's position), harmonic Wiener masks (`_mask.py`), each group of strings with the
same offset shifted by a uniform hybrid shifter, the residual left unshifted, attacks restored once on the sum
(`_common.render`). The audio is always the recording, split and shifted; the notes only build the masks.

```sh
uv run python -m retune_lab.corpus_strings              # build <cache>/corpus_strings (downloads ~120 MB once)
uv run --group pitch python -m retune_lab.run --strings [--cases dropD,dadgad] [--methods bp_comb,none] --no-visqol
```

The per-string corpus (`corpus_strings.py`): tier B (string model rendered with each string's open pitch moved:
exact ground truth, with per-string stems), I (IDMT single notes on all six strings assembled into barre chords,
a low-string riff and arpeggios; ground truth = each moved string's notes from the same string k frets away),
G (GuitarSet hexaphonic pickup, channels summed; reference = each channel shifted by its own offset), M
(GuitarSet microphone takes, no ground truth) and D (laptop-mic copies of B, I, G). Cases: drop D, DADGAD, open G,
a mixed custom tuning with one string up, drop C# → C standard, drop D → standard (up) and an all-equal sanity
case. The extra metric is per-string pitch (`metrics.string_pitch`): does each annotated note's harmonic
salience favour its own string's target over where another string's offset (or no shift) would have put it.
Controls: `none`, `uniform_mean`, `uniform_low`, `wrong_string`; oracles: `oracle_notes` (true notes into the
same masks), `oracle_stems` (true per-string stems, each shifted). Results: `results/strings-leaderboard.md`.

On the second machine, `scripts/remote_strings_run.sh` (via `scripts/remote_env.sh`, which keeps a numba cache
per lab copy: the shared one crashed pYIN outright).

## Running on the second machine

The owner's Mac stays light; full runs go to the Linux box (`scripts/remote_full_run.sh` warms the numba cache
in one process, prerenders the neural methods on the GPU, then runs every method with single-threaded workers):

```sh
rsync -az --exclude .venv --exclude build lab/retune/ iiviie@192.168.29.170:fretboard-retune/retune-eval/
ssh iiviie@192.168.29.170 'cd ~/fretboard-retune/retune-eval && uv sync --group neural && \
  (nohup bash scripts/remote_full_run.sh > full_run.log 2>&1 &)'      # JOBS=4 by default
rsync -az iiviie@192.168.29.170:fretboard-retune/retune-eval/results/ lab/retune/results/
rsync -az iiviie@192.168.29.170:fretboard-retune/cache/report iiviie@192.168.29.170:fretboard-retune/cache/listen <main repo>/.cache/retune/
```

For a quick partial run: `UV_CACHE_DIR=~/fretboard-retune/uv-cache RETUNE_CACHE=~/fretboard-retune/cache
RETUNE_MAIN_REPO=~/fretboard-retune/cache uv run python -m retune_lab.run --methods ... --jobs 4`.
