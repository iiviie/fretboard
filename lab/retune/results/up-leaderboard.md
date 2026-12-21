# Retune leaderboard: shifting up

Side corpus v1 (`corpus.build_up`): 56 items (A: 18, B: 10, D: 28), k = [-2, -1] (k < 0: the ground truth is the same passage really played |k| semitones higher). Generated 2026-11-24 17:54 by `python -m retune_lab.run --up`. Lower penalty is better.

Penalty = mean over items of fixed-scale components (pitch 20 ¢, per-note pitch 20 ¢, log-mel 3 dB, envelope 3 dB, onset 10 ms + misses, 1 − onset corr per 0.2, pre-echo 6 dB, loudness 2 LU, each capped at 10; +10 for an output of the wrong length). \* round-trip (−k then +k vs the input, no-GT items) is reported, never ranked: identity round-trips perfectly.

## k = -1: items with ground truth (A, B and their laptop-mic copies)

| # | method | kind | penalty ↓ | pitch vs GT ¢ | shift err ¢ | note ¢ | log-mel dB | MR-STFT dB | envelope dB | onset corr | onset ms | pre-echo dB | LUFS Δ | RTF | len | n |
|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|
| 1 | `ground_truth` | ceiling | 0.00 | +0 | +0 | 0 | 0.00 | 0.00 | 0.00 | 1.000 | 0.0 | +0.0 | +0.0 | 0.000 | ok | 28 |
| 2 | `signalsmith_hybrid` | candidate | 4.54 | +1 | +1 | 2 | 3.95 | 4.78 | 4.74 | 0.933 | 1.2 | +0.2 | -0.1 | 0.060 | ok | 28 |
| 3 | `rb_r3_hybrid_tx` | candidate | 5.08 | -0 | -0 | 4 | 3.96 | 4.80 | 5.57 | 0.932 | 1.1 | -0.0 | -0.0 | 0.122 | ok | 28 |
| 4 | `rb_r3_hybrid` | candidate | 5.08 | -0 | -0 | 4 | 3.96 | 4.80 | 5.56 | 0.932 | 1.2 | -0.1 | -0.0 | 0.077 | ok | 28 |
| 5 | `librosa_pv` | candidate | 11.40 | -0 | -0 | 4 | 5.14 | 5.57 | 6.02 | 0.704 | 12.9 | +12.0 | -2.9 | 0.009 | ok | 28 |
| 6 | `identity` | control | 13.48 | -100 | -100 | 100 | 6.17 | 6.74 | 5.77 | 0.938 | 1.2 | +0.5 | -0.0 | 0.000 | ok | 28 |

## k = -2: items with ground truth (A, B and their laptop-mic copies)

| # | method | kind | penalty ↓ | pitch vs GT ¢ | shift err ¢ | note ¢ | log-mel dB | MR-STFT dB | envelope dB | onset corr | onset ms | pre-echo dB | LUFS Δ | RTF | len | n |
|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|
| 1 | `ground_truth` | ceiling | 0.00 | -0 | +0 | 0 | 0.00 | 0.00 | 0.00 | 1.000 | 0.0 | +0.0 | +0.0 | 0.000 | ok | 28 |
| 2 | `rb_r3_hybrid_tx` | candidate | 4.51 | -0 | -0 | 4 | 4.56 | 5.21 | 4.58 | 0.937 | 1.3 | +0.3 | +0.0 | 0.127 | ok | 28 |
| 3 | `rb_r3_hybrid` | candidate | 4.60 | -0 | -0 | 4 | 4.56 | 5.22 | 4.59 | 0.937 | 1.1 | +0.2 | +0.0 | 0.085 | ok | 28 |
| 4 | `signalsmith_hybrid` | candidate | 4.64 | +1 | +1 | 3 | 4.55 | 5.20 | 4.78 | 0.936 | 0.8 | +0.5 | -0.2 | 0.069 | ok | 28 |
| 5 | `librosa_pv` | candidate | 10.79 | -0 | -0 | 6 | 5.57 | 5.92 | 5.39 | 0.724 | 12.6 | +12.9 | -2.9 | 0.006 | ok | 28 |
| 6 | `identity` | control | 20.99 | -200 | -200 | 200 | 7.67 | 6.97 | 4.42 | 0.946 | 0.7 | +0.9 | +0.1 | 0.000 | ok | 28 |

## k = all: items with ground truth (A, B and their laptop-mic copies)

| # | method | kind | penalty ↓ | pitch vs GT ¢ | shift err ¢ | note ¢ | log-mel dB | MR-STFT dB | envelope dB | onset corr | onset ms | pre-echo dB | LUFS Δ | RTF | len | n |
|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|
| 1 | `ground_truth` | ceiling | 0.00 | +0 | +0 | 0 | 0.00 | 0.00 | 0.00 | 1.000 | 0.0 | +0.0 | +0.0 | 0.000 | ok | 56 |
| 2 | `signalsmith_hybrid` | candidate | 4.59 | +1 | +1 | 3 | 4.25 | 4.99 | 4.76 | 0.934 | 1.0 | +0.4 | -0.1 | 0.065 | ok | 56 |
| 3 | `rb_r3_hybrid_tx` | candidate | 4.79 | -0 | -0 | 4 | 4.26 | 5.00 | 5.08 | 0.935 | 1.2 | +0.1 | +0.0 | 0.124 | ok | 56 |
| 4 | `rb_r3_hybrid` | candidate | 4.84 | -0 | -0 | 4 | 4.26 | 5.01 | 5.08 | 0.935 | 1.2 | +0.1 | +0.0 | 0.081 | ok | 56 |
| 5 | `librosa_pv` | candidate | 11.09 | -0 | -0 | 5 | 5.35 | 5.74 | 5.70 | 0.714 | 12.8 | +12.4 | -2.9 | 0.007 | ok | 56 |
| 6 | `identity` | control | 17.24 | -150 | -150 | 150 | 6.92 | 6.86 | 5.09 | 0.942 | 1.0 | +0.7 | +0.0 | 0.000 | ok | 56 |

## Penalty by tier (k = all)

| method | A | B | D |
|---|---|---|---|
| `ground_truth` | 0.00 | 0.00 | 0.00 |
| `signalsmith_hybrid` | 5.74 | 2.55 | 4.58 |
| `rb_r3_hybrid_tx` | 6.44 | 2.56 | 4.53 |
| `rb_r3_hybrid` | 6.51 | 2.55 | 4.59 |
| `librosa_pv` | 14.46 | 9.94 | 9.34 |
| `identity` | 20.39 | 13.82 | 16.43 |

## Uncertainty: 95% cluster-bootstrap intervals (k = 2 and 4 pooled)

Resampling unit: a passage, with its k=2 and k=4 items and its laptop-mic copy (they are not independent). The same draws are used for every method, so differences are paired. A method is *tied with the best* when the 95% interval of its paired difference to the best reaches 0; ‡ marks it. Candidates only (no controls); – means not among that column's best eight.

| method | all items (n=56, 14 passages) | with GT (n=56, 14 passages) | A (n=18, 9 passages) | B (n=10, 5 passages) | D (n=28, 14 passages) |
|---|---|---|---|---|---|
| `signalsmith_hybrid` | 4.59 [3.98, 5.22] **best** | 4.59 [3.93, 5.22] **best** | 5.74 [5.22, 6.26] **best** | 2.55 [2.04, 3.29] ‡ | 4.58 [4.10, 5.15] ‡ |
| `rb_r3_hybrid_tx` | 4.79 [3.97, 5.60] ‡ | 4.79 [3.94, 5.60] ‡ | 6.44 [5.55, 7.30] | 2.56 [1.79, 3.68] | 4.53 [3.93, 5.13] **best** |
| `rb_r3_hybrid` | 4.84 [4.05, 5.60] ‡ | 4.84 [4.04, 5.61] | 6.51 [5.64, 7.34] | 2.55 [1.79, 3.66] **best** | 4.59 [4.00, 5.20] ‡ |
| `librosa_pv` | 11.09 [9.61, 12.68] | 11.09 [9.60, 12.63] | 14.46 [12.08, 17.13] | 9.94 [7.00, 13.32] | 9.34 [8.49, 10.19] |

- **all items**: best `signalsmith_hybrid`; statistically tied: `rb_r3_hybrid_tx` (+0.20, Δ CI [-0.06, +0.47]), `rb_r3_hybrid` (+0.25, Δ CI [-0.00, +0.49]); really worse: `librosa_pv` (+6.50)
- **with GT**: best `signalsmith_hybrid`; statistically tied: `rb_r3_hybrid_tx` (+0.20, Δ CI [-0.06, +0.47]); really worse: `rb_r3_hybrid` (+0.25), `librosa_pv` (+6.50)
- **A**: best `signalsmith_hybrid`; really worse: `rb_r3_hybrid_tx` (+0.70), `rb_r3_hybrid` (+0.77), `librosa_pv` (+8.73)
- **B**: best `rb_r3_hybrid`; statistically tied: `signalsmith_hybrid` (+0.00, Δ CI [-0.37, +0.26]); really worse: `rb_r3_hybrid_tx` (+0.01), `librosa_pv` (+7.39)
- **D**: best `rb_r3_hybrid_tx`; statistically tied: `signalsmith_hybrid` (+0.05, Δ CI [-0.20, +0.33]), `rb_r3_hybrid` (+0.06, Δ CI [-0.12, +0.29]); really worse: `librosa_pv` (+4.81)

## Compute (forward shift only; as measured when each output was produced)

| method | kind | total s | items | mean RTF | worst RTF |
|---|---|---|---|---|---|
| `identity` | control | 0.0 | 56 | 0.000 | 0.000 |
| `librosa_pv` | candidate | 2.4 | 56 | 0.007 | 0.054 |
| `signalsmith_hybrid` | candidate | 21.3 | 56 | 0.065 | 0.138 |
| `rb_r3_hybrid` | candidate | 26.4 | 56 | 0.081 | 0.165 |
| `rb_r3_hybrid_tx` | candidate | 41.1 | 56 | 0.124 | 0.317 |

## Negative controls

18/18 checks pass.

- PASS: k=-2: ground truth beats librosa_pv (0.00 < 10.79)
- PASS: k=-2: librosa_pv beats identity (10.79 < 20.99)
- PASS: k=-2: ground truth beats rb_r3_hybrid (0.00 < 4.60)
- PASS: k=-2: rb_r3_hybrid beats identity (4.60 < 20.99)
- PASS: k=-2: ground truth beats rb_r3_hybrid_tx (0.00 < 4.51)
- PASS: k=-2: rb_r3_hybrid_tx beats identity (4.51 < 20.99)
- PASS: k=-2: ground truth beats signalsmith_hybrid (0.00 < 4.64)
- PASS: k=-2: signalsmith_hybrid beats identity (4.64 < 20.99)
- PASS: k=-2: identity pitch vs GT reads -200 ¢ (-200 ¢)
- PASS: k=-1: ground truth beats librosa_pv (0.00 < 11.40)
- PASS: k=-1: librosa_pv beats identity (11.40 < 13.48)
- PASS: k=-1: ground truth beats rb_r3_hybrid (0.00 < 5.08)
- PASS: k=-1: rb_r3_hybrid beats identity (5.08 < 13.48)
- PASS: k=-1: ground truth beats rb_r3_hybrid_tx (0.00 < 5.08)
- PASS: k=-1: rb_r3_hybrid_tx beats identity (5.08 < 13.48)
- PASS: k=-1: ground truth beats signalsmith_hybrid (0.00 < 4.54)
- PASS: k=-1: signalsmith_hybrid beats identity (4.54 < 13.48)
- PASS: k=-1: identity pitch vs GT reads -100 ¢ (-100 ¢)
