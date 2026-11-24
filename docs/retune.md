# Retune (playground)

Play in a tuning your strings can't reach. Record your guitar (laptop mic is fine, no audio interface),
pick the tuning you're in (e.g. drop C#) and the tuning you want (drop B, drop A, …), and the recording
comes back sounding as if it had been played in that tuning.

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
their own and are a later experiment, marked as such in the UI.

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
