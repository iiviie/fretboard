# Retune (playground)

Play in a tuning your strings can't reach. Record your guitar (laptop mic is fine, no audio interface),
pick the tuning you're in (e.g. drop C#) and the tuning you want (drop B, drop A, …), and the recording
comes back sounding as if it had been played in that tuning.

It opens from "retune" in the top bar or the ⌘K palette. On a fresh checkout the lab's Python environment is
built the first time the page asks for its methods; until then the page offers the ffmpeg stand-in and says
so. The public site can't shift recordings (the Worker answers 501): there the page only records and plays.

Local playground first, on the `retune` branch (never `main`); deploy later once processing can run in a
container.

## The one rule

The recording itself is shifted. It is never transcribed into notes and re-synthesised: what changes is
the audio's spectrum, moved down in pitch, with the playing's timing, dynamics, noise, pick attack and room
left as they were. Transcribe-and-resynth loses the human touch and is out of scope.

## Tunings

Drop tunings are the same intervals moved together, so drop C# → drop B is every string −2 semitones, a
uniform shift of the whole recording. Pairs whose intervals differ (drop C# → C standard: only the low
string moves differently) can't be done by one uniform shift; they need each string's notes handled on
their own: per-string shifts, an experiment (see below).

## Per-string shifts (experimental)

Each string moves by its own number of semitones (standard → drop D is `-2,0,0,0,0,0`). From one mono mic
recording, the partials of each string are told apart by soft masks (pitch tracking and fretboard-feasible
string assignment decide which partials belong to which string), each group of strings is shifted by its
offset with the best uniform shifter, and the parts are added back. The audio is still the recording; the
pitch tracking only builds the masks. Methods live in `lab/retune/retune_lab/strings/<name>.py` and export
`NAME`, `LABEL` and `shift_strings(x, sr, open_midi, offsets, **params)`. The app calls

    python -m retune_lab.shift --list-strings
    python -m retune_lab.shift --strings=-2,0,0,0,0,0 --open=E2,A2,D3,G3,B3,E4 [--method M] in.wav out.wav

(`--open` is the tuning the take was played in, low string first; equal offsets take the uniform path).
Scores: `lab/retune/results/strings-leaderboard.md`.

What the A/B found (116 items: string model, real IDMT notes on known strings, GuitarSet hexaphonic and mic
takes, laptop-mic copies; seven cases from drop D to mixed custom tunings):

- Default `bp_boost`: basic-pitch's note model (ONNX, run on a bass-lifted copy so a laptop mic's missing low end
  doesn't hide the low string), strings by a Viterbi over the fretting hand's position, harmonic masks, each
  string group shifted with the uniform hybrid, attack handling once on the sum. Penalty 4.68 overall, tied with
  `bp_comb` and `bp_ss` (same pipeline without the lift / with Signalsmith inside); doing nothing scores 9.30,
  the hand-built salience tracker 7.64. True notes in the same masks (oracle) score 3.27, true per-string stems
  2.38: the masks and recombination are not the bottleneck, string assignment is.
- Notes on unmoved strings stay right 91% of the time; notes on moved strings land on their new pitch 67%
  (oracle 93%). Drop D: other strings 99% right, the low string's notes 54% moved, and only ~38% on laptop-mic
  copies (the fundamental is gone and short palm-muted notes are missed). Clean takes do better (GuitarSet
  hex/mic 100% moved in drop D, but the note model was trained on GuitarSet).
- Tried and rejected: pitch-range assignment (every note on the lowest string that can play it, `bp_low`),
  an octave check for notes heard without their fundamental, a lower threshold for low-string-only pitches
  (more chugs found, more still notes broken), measured inharmonicity as a string cue (no usable trend with fret
  on real guitars), sharing the residual out to the strings, per-part attack handling.
- Distorted chords keep their original intermodulation (a mask can't move it), and the same pitch played on two
  strings is ambiguous from pitch alone; the assignment priors are guesses about how guitarists play.

On the page the real state is the tuning you're in ("from", a dropdown) plus each string's move in
semitones (low to high, whole numbers within ±12). The "to" dropdown fills the moves from a preset, and
shows the preset the moves land on, or "custom"; each string has its own ‹ › and "all" moves every string
together (standard +2 on all strings, say). Moves all alike go to `POST /api/retune?semitones=N`; uneven
ones to `POST /api/retune?strings=-2,0,0,0,0,0&open=E2,A2,D3,G3,B3,E4`, run by the lab's per-string
methods (`shift --list-strings`, `--strings=… --open=…`), and the page says it's unavailable until the
lab has one. `FRETBOARD_RETUNE_LAB=<dir>` points the dev server at another copy of the lab.

## How methods are compared

Several pitch-shift methods are built and A/B tested on the same corpus, with numbers, before one becomes
the default. Everything lives in `lab/retune/` (a `uv` project):

- **Method contract**: `lab/retune/retune_lab/methods/<name>.py` exports
  `NAME: str` and `shift(x: np.ndarray, sr: int, semitones: float, **params) -> np.ndarray`
  (mono float32 in, same length and sample rate out).
- **Corpus** (downloaded/generated into `.cache/retune/`, never committed):
  ground-truth pairs (the same passage really played/recorded at pitch p and p−k), real guitar recordings
  without ground truth, and laptop-mic-like degraded copies.
- **Metrics**: with ground truth (spectral distance, pitch error in cents, transient/pre-echo, spectral
  envelope, onset timing); without it (shift accuracy, onsets kept in place, pre-echo, round-trip
  −k then +k against the original).
- **Ears**: a blind A/B listening page the owner can rate, because numbers alone don't settle "sounds human".

`npm run retune:eval` (or `uv run --project lab/retune python -m retune_lab.run`) prints the leaderboard and
writes `lab/retune/results/`.

## Branches

`retune` is the integration branch. Each experiment works on its own `retune-<topic>` branch (git can't hold `retune` and `retune/x` together) (own
worktree) and is merged into `retune` when it holds up. `retune` goes back to `main` when the owner says so.
