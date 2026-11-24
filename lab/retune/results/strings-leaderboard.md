# Retune per-string leaderboard

Per-string corpus v1: 116 items (B: 21, D: 52, G: 12, I: 19, M: 12), cases ['cstd', 'dadgad', 'dropD', 'mixed', 'openG', 'uniform', 'up']. Generated 2026-11-24 18:00 by `python -m retune_lab.run --strings`. Lower penalty is better. Each string moves by its own offset (cases in `corpus_strings.py`); `ground_truth` is the take really played in the target tuning (tiers B, I and their laptop copies) or, on tier G, the six hexaphonic string channels each shifted by their own offset with the default uniform shifter (a reference, not a real take). `oracle_*` methods use the true notes or the true per-string stems: upper bounds for mask-based methods, not candidates.

**string ok** = per-string pitch: for each annotated note, whether the output's harmonic salience (over the note's steady part) is higher at the note's own target (source pitch + its string's offset) than at every place another string's offset, or no shift, would have put it; scored only where the reference makes that call clearly. It is the mean of the landing rates of notes on moved strings and on unmoved strings, so doing nothing scores about 0.5. It adds (1 − string ok) / 0.1 to the penalty (capped at 10, like every component). Uniform cases have no wrong string, so only the no-shift alternative counts there.

Penalty = mean over items of fixed-scale components (pitch 20 ¢, per-note pitch 20 ¢, log-mel 3 dB, envelope 3 dB, onset 10 ms + misses, 1 − onset corr per 0.2, pre-echo 6 dB, loudness 2 LU, each capped at 10; +10 for an output of the wrong length). \* round-trip (−k then +k vs the input, no-GT items) is reported, never ranked: identity round-trips perfectly.

## k = cstd: items with ground truth or a hex reference (B, I, G and their laptop-mic copies)

| # | method | kind | penalty ↓ | string ok ↑ | moved notes ok | pitch vs GT ¢ | log-mel dB | MR-STFT dB | envelope dB | onset corr | onset ms | pre-echo dB | LUFS Δ | RTF | len | n |
|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|
| 1 | `ground_truth` | ceiling | 0.00 | 1.00 | 100% | +0 | 0.00 | 0.00 | 0.00 | 1.000 | 0.0 | +0.0 | +0.0 | 0.000 | ok | 4 |
| 2 | `oracle_notes` | oracle | 4.35 | 0.91 | 91% | -0 | 3.01 | 4.75 | 2.95 | 0.964 | 0.7 | +0.8 | -1.8 | 0.406 | ok | 4 |
| 3 | `bp_comb` | candidate | 6.42 | 0.66 | 66% | -1 | 2.96 | 4.72 | 2.79 | 0.974 | 0.0 | +1.0 | -0.9 | 0.516 | ok | 4 |
| 4 | `oracle_stems` | oracle | 6.54 | 0.95 | 95% | -1 | 4.53 | 6.53 | 4.97 | 0.974 | 1.5 | -2.1 | +5.1 | 0.182 | ok | 2 |
| 5 | `bp_ss` | candidate | 6.54 | 0.66 | 66% | +1 | 2.80 | 4.63 | 2.61 | 0.976 | 0.0 | +0.6 | -0.8 | 0.230 | ok | 4 |
| 6 | `comb_vit` | candidate | 6.92 | 0.66 | 66% | +0 | 3.11 | 4.81 | 3.01 | 0.960 | 0.0 | +0.3 | -1.6 | 0.788 | ok | 4 |
| 7 | `bp_split` | candidate | 6.93 | 0.64 | 64% | -0 | 3.24 | 5.11 | 3.52 | 0.963 | 0.0 | +0.7 | -0.5 | 0.488 | ok | 4 |
| 8 | `wrong_string` | control | 7.03 | 0.64 | 64% | +0 | 3.13 | 4.84 | 2.89 | 0.962 | 0.0 | +1.1 | -1.1 | 0.713 | ok | 4 |
| 9 | `uniform_mean` | control | 7.07 | 0.72 | 72% | +33 | 3.14 | 5.47 | 2.53 | 0.976 | 0.0 | +0.9 | +0.1 | 0.112 | ok | 4 |
| 10 | `comb` | candidate | 8.05 | 0.69 | 69% | +0 | 3.11 | 4.82 | 2.94 | 0.807 | 4.4 | +2.1 | -1.5 | 0.651 | ok | 4 |
| 11 | `bp_raw` | candidate | 8.19 | 0.66 | 66% | -1 | 2.96 | 4.74 | 2.75 | 0.928 | 3.6 | +2.2 | -0.8 | 0.508 | ok | 4 |
| 12 | `bp_bass_ss` | candidate | 10.31 | 0.53 | 53% | +51 | 2.87 | 4.69 | 2.73 | 0.966 | 0.0 | -0.1 | -1.3 | 0.530 | ok | 4 |
| 13 | `bp_bass` | candidate | 10.34 | 0.57 | 57% | +49 | 3.05 | 4.79 | 2.92 | 0.962 | 0.0 | +0.9 | -1.3 | 0.865 | ok | 4 |
| 14 | `bp_fix` | candidate | 10.34 | 0.57 | 57% | +49 | 3.05 | 4.79 | 2.92 | 0.962 | 0.0 | +0.9 | -1.3 | 0.723 | ok | 4 |
| 15 | `bp_low` | candidate | 10.98 | 0.45 | 45% | +49 | 2.96 | 4.70 | 2.84 | 0.974 | 0.0 | +0.7 | -1.4 | 0.464 | ok | 4 |
| 16 | `uniform_low` | control | 20.65 | 0.28 | 28% | +200 | 2.89 | 5.32 | 2.34 | 0.975 | 0.0 | +0.7 | +0.1 | 0.084 | ok | 4 |
| 17 | `none` | control | 22.71 | 0.00 | 0% | +299 | 2.65 | 4.55 | 2.36 | 0.979 | 0.0 | +0.7 | +0.2 | 0.000 | ok | 4 |

## k = dadgad: items with ground truth or a hex reference (B, I, G and their laptop-mic copies)

| # | method | kind | penalty ↓ | string ok ↑ | moved notes ok | still notes ok | pitch vs GT ¢ | note ¢ | log-mel dB | MR-STFT dB | envelope dB | onset corr | onset ms | pre-echo dB | LUFS Δ | RTF | len | n |
|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|
| 1 | `ground_truth` | ceiling | 0.00 | 1.00 | 100% | 100% | +0 | 0 | 0.00 | 0.00 | 0.00 | 1.000 | 0.0 | +0.0 | +0.0 | 0.000 | ok | 18 |
| 2 | `oracle_stems` | oracle | 2.10 | 1.00 | 100% | 100% | -0 | 0 | 1.69 | 2.76 | 2.50 | 0.986 | 0.0 | -0.1 | +0.2 | 0.198 | ok | 9 |
| 3 | `oracle_notes` | oracle | 3.39 | 0.98 | 98% | 98% | -0 | 0 | 3.41 | 3.93 | 2.89 | 0.969 | 0.3 | -0.1 | -0.5 | 0.537 | ok | 18 |
| 4 | `bp_comb` | candidate | 6.11 | 0.79 | 84% | 75% | -11 | 0 | 3.67 | 4.22 | 3.01 | 0.972 | 0.2 | -0.1 | -0.5 | 0.412 | ok | 18 |
| 5 | `bp_ss` | candidate | 6.29 | 0.79 | 85% | 76% | -11 | 0 | 3.67 | 4.24 | 3.01 | 0.971 | 0.2 | +0.0 | -0.6 | 0.185 | ok | 18 |
| 6 | `bp_split` | candidate | 6.40 | 0.79 | 85% | 75% | -11 | 0 | 3.74 | 4.35 | 3.42 | 0.969 | 0.0 | -0.2 | -0.4 | 0.314 | ok | 18 |
| 7 | `bp_raw` | candidate | 6.54 | 0.79 | 84% | 75% | -11 | 0 | 3.66 | 4.21 | 2.99 | 0.961 | 0.8 | +1.7 | -0.5 | 0.392 | ok | 18 |
| 8 | `bp_fix` | candidate | 8.55 | 0.69 | 85% | 56% | -11 | 5 | 3.83 | 4.39 | 3.08 | 0.961 | 1.0 | +0.1 | -0.5 | 0.558 | ok | 18 |
| 9 | `bp_bass` | candidate | 8.58 | 0.68 | 84% | 55% | -11 | 5 | 3.87 | 4.42 | 3.11 | 0.961 | 0.3 | +0.1 | -0.5 | 0.509 | ok | 18 |
| 10 | `bp_bass_ss` | candidate | 8.71 | 0.68 | 87% | 54% | -11 | 5 | 3.85 | 4.43 | 3.12 | 0.961 | 0.2 | +0.3 | -0.6 | 0.370 | ok | 18 |
| 11 | `comb_vit` | candidate | 9.36 | 0.66 | 76% | 59% | -11 | 100 | 4.07 | 4.45 | 3.08 | 0.962 | 1.0 | +0.3 | -0.5 | 0.518 | ok | 18 |
| 12 | `comb` | candidate | 9.96 | 0.68 | 85% | 56% | -33 | 5 | 4.37 | 4.66 | 3.10 | 0.917 | 3.4 | +5.4 | -0.6 | 0.444 | ok | 18 |
| 13 | `wrong_string` | control | 10.71 | 0.63 | 66% | 61% | -45 | 0 | 4.22 | 4.67 | 3.14 | 0.961 | 0.6 | -0.1 | -0.4 | 0.466 | ok | 18 |
| 14 | `none` | control | 10.93 | 0.56 | 3% | 99% | +44 | 195 | 4.71 | 4.78 | 2.74 | 0.979 | 0.0 | -0.3 | +0.4 | 0.000 | ok | 18 |
| 15 | `bp_low` | candidate | 11.69 | 0.52 | 29% | 71% | +44 | 195 | 5.22 | 5.17 | 2.89 | 0.970 | 0.0 | -0.2 | -0.4 | 0.348 | ok | 18 |
| 16 | `uniform_mean` | control | 14.77 | 0.49 | 52% | 46% | -56 | 100 | 5.96 | 7.30 | 2.83 | 0.969 | 0.0 | -0.6 | +0.4 | 0.106 | ok | 18 |
| 17 | `uniform_low` | control | 16.81 | 0.47 | 100% | 4% | -156 | 5 | 5.02 | 5.70 | 2.98 | 0.969 | 0.0 | -0.9 | +0.4 | 0.086 | ok | 18 |

## k = dadgad: GuitarSet microphone takes (no ground truth; per-string pitch against annotations)

| # | method | kind | penalty ↓ | string ok ↑ | moved notes ok | still notes ok | onset corr | onset ms | pre-echo dB | LUFS Δ | RTF | len | n |
|---|---|---|---|---|---|---|---|---|---|---|---|---|---|
| 1 | `oracle_notes` | oracle | 0.36 | 0.99 | 98% | 100% | 0.997 | 0.0 | +0.5 | -0.3 | 0.153 | ok | 3 |
| 2 | `wrong_string` | control | 2.96 | 0.76 | 98% | 54% | 0.985 | 0.0 | +0.2 | -0.8 | 0.536 | ok | 3 |
| 3 | `bp_ss` | candidate | 3.07 | 0.72 | 62% | 83% | 0.996 | 0.0 | +0.7 | -0.3 | 0.172 | ok | 3 |
| 4 | `bp_comb` | candidate | 3.28 | 0.70 | 57% | 83% | 0.996 | 0.0 | +0.5 | -0.4 | 0.261 | ok | 3 |
| 5 | `bp_raw` | candidate | 3.33 | 0.70 | 57% | 83% | 0.991 | 0.0 | +0.6 | -0.3 | 0.373 | ok | 3 |
| 6 | `bp_split` | candidate | 3.39 | 0.69 | 60% | 78% | 0.995 | 0.0 | +0.4 | -0.4 | 0.312 | ok | 3 |
| 7 | `bp_bass` | candidate | 3.43 | 0.73 | 90% | 56% | 0.984 | 0.0 | +1.3 | -0.9 | 0.586 | ok | 3 |
| 8 | `bp_fix` | candidate | 3.50 | 0.73 | 90% | 55% | 0.984 | 0.0 | +1.3 | -0.9 | 0.579 | ok | 3 |
| 9 | `bp_bass_ss` | candidate | 3.68 | 0.71 | 88% | 55% | 0.982 | 0.0 | +1.8 | -0.9 | 0.340 | ok | 3 |
| 10 | `uniform_mean` | control | 4.23 | 0.60 | 71% | 48% | 0.990 | 0.0 | -0.9 | +0.0 | 0.095 | ok | 3 |
| 11 | `comb_vit` | candidate | 4.78 | 0.60 | 60% | 60% | 0.988 | 0.0 | +1.1 | -1.0 | 0.429 | ok | 3 |
| 12 | `comb` | candidate | 4.89 | 0.61 | 60% | 63% | 0.982 | 0.0 | +2.7 | -1.0 | 0.375 | ok | 3 |
| 13 | `none` | control | 5.00 | 0.50 | 0% | 100% | 1.000 | 0.0 | +0.0 | +0.0 | 0.000 | ok | 3 |
| 14 | `uniform_low` | control | 5.05 | 0.51 | 100% | 2% | 0.991 | 0.0 | -1.3 | +0.0 | 0.077 | ok | 3 |
| 15 | `bp_low` | candidate | 5.59 | 0.49 | 14% | 84% | 0.992 | 0.0 | +0.1 | -0.7 | 0.358 | ok | 3 |

## k = dropD: items with ground truth or a hex reference (B, I, G and their laptop-mic copies)

| # | method | kind | penalty ↓ | string ok ↑ | moved notes ok | still notes ok | pitch vs GT ¢ | note ¢ | log-mel dB | MR-STFT dB | envelope dB | onset corr | onset ms | pre-echo dB | LUFS Δ | RTF | len | n |
|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|
| 1 | `ground_truth` | ceiling | 0.00 | 1.00 | 100% | 100% | +0 | 0 | 0.00 | 0.00 | 0.00 | 1.000 | 0.0 | +0.0 | +0.0 | 0.000 | ok | 34 |
| 2 | `oracle_stems` | oracle | 1.86 | 1.00 | 99% | 100% | -0 | 7 | 1.25 | 2.19 | 2.26 | 0.991 | 0.2 | -0.4 | +0.3 | 0.091 | ok | 17 |
| 3 | `oracle_notes` | oracle | 2.33 | 0.97 | 93% | 99% | -0 | 18 | 1.65 | 2.25 | 2.06 | 0.981 | 0.0 | +0.1 | -0.7 | 0.384 | ok | 34 |
| 4 | `bp_comb` | candidate | 3.84 | 0.83 | 53% | 98% | +0 | 165 | 1.51 | 2.16 | 2.00 | 0.986 | 0.0 | +0.0 | -0.4 | 0.361 | ok | 34 |
| 5 | `bp_ss` | candidate | 3.87 | 0.83 | 53% | 98% | +0 | 172 | 1.48 | 2.15 | 1.95 | 0.986 | 0.1 | +0.1 | -0.4 | 0.185 | ok | 34 |
| 6 | `bp_split` | candidate | 4.02 | 0.83 | 54% | 98% | +0 | 160 | 1.61 | 2.26 | 2.18 | 0.985 | 0.0 | +0.0 | -0.5 | 0.312 | ok | 34 |
| 7 | `bp_raw` | candidate | 4.30 | 0.83 | 53% | 98% | +0 | 165 | 1.51 | 2.17 | 2.00 | 0.965 | 1.1 | +1.5 | -0.4 | 0.378 | ok | 34 |
| 8 | `none` | control | 5.67 | 0.69 | 9% | 100% | +12 | 220 | 1.17 | 1.87 | 1.84 | 0.989 | 0.0 | +0.0 | +0.0 | 0.000 | ok | 34 |
| 9 | `wrong_string` | control | 6.03 | 0.65 | 17% | 91% | +0 | 212 | 1.74 | 2.38 | 2.10 | 0.983 | 0.1 | -0.2 | -0.6 | 0.460 | ok | 34 |
| 10 | `comb` | candidate | 6.20 | 0.78 | 51% | 92% | +6 | 160 | 2.13 | 2.75 | 2.31 | 0.940 | 1.5 | +3.4 | -0.8 | 0.464 | ok | 34 |
| 11 | `bp_low` | candidate | 6.36 | 0.70 | 71% | 67% | -0 | 78 | 2.56 | 3.11 | 2.44 | 0.979 | 0.0 | +0.0 | -0.9 | 0.378 | ok | 34 |
| 12 | `comb_vit` | candidate | 6.51 | 0.74 | 58% | 83% | -6 | 170 | 2.35 | 2.98 | 2.42 | 0.975 | 0.3 | +0.1 | -0.8 | 0.530 | ok | 34 |
| 13 | `bp_fix` | candidate | 7.17 | 0.72 | 68% | 71% | -29 | 78 | 2.65 | 3.29 | 2.37 | 0.973 | 0.0 | +0.1 | -0.9 | 0.544 | ok | 34 |
| 14 | `bp_bass_ss` | candidate | 7.30 | 0.72 | 69% | 71% | -35 | 64 | 2.51 | 3.26 | 2.31 | 0.971 | 0.0 | +0.1 | -0.9 | 0.357 | ok | 34 |
| 15 | `bp_bass` | candidate | 7.44 | 0.72 | 70% | 70% | -35 | 78 | 2.69 | 3.32 | 2.39 | 0.973 | 0.1 | +0.0 | -0.9 | 0.505 | ok | 34 |
| 16 | `uniform_mean` | control | 8.08 | 0.69 | 9% | 100% | -22 | 180 | 2.80 | 5.49 | 2.34 | 0.979 | 0.3 | -0.5 | +0.0 | 0.119 | ok | 34 |
| 17 | `uniform_low` | control | 19.33 | 0.36 | 100% | 4% | -189 | 30 | 5.53 | 6.32 | 2.71 | 0.979 | 0.0 | -0.5 | +0.0 | 0.089 | ok | 34 |

## k = dropD: GuitarSet microphone takes (no ground truth; per-string pitch against annotations)

| # | method | kind | penalty ↓ | string ok ↑ | moved notes ok | still notes ok | onset corr | onset ms | pre-echo dB | LUFS Δ | RTF | len | n |
|---|---|---|---|---|---|---|---|---|---|---|---|---|---|
| 1 | `oracle_notes` | oracle | 0.02 | 1.00 | 100% | 100% | 0.999 | 0.0 | +0.0 | -0.0 | 0.093 | ok | 5 |
| 2 | `bp_split` | candidate | 0.03 | 1.00 | 100% | 100% | 1.000 | 0.0 | -0.0 | -0.1 | 0.235 | ok | 5 |
| 3 | `bp_comb` | candidate | 0.03 | 1.00 | 100% | 100% | 0.999 | 0.0 | +0.0 | -0.1 | 0.232 | ok | 5 |
| 4 | `bp_ss` | candidate | 0.03 | 1.00 | 100% | 100% | 0.999 | 0.0 | +0.0 | -0.1 | 0.139 | ok | 5 |
| 5 | `bp_raw` | candidate | 0.03 | 1.00 | 100% | 100% | 0.999 | 0.0 | +0.0 | -0.1 | 0.276 | ok | 5 |
| 6 | `comb` | candidate | 0.72 | 0.96 | 100% | 96% | 0.991 | 0.0 | +0.6 | -0.3 | 0.370 | ok | 5 |
| 7 | `none` | control | 1.00 | 0.90 | 0% | 100% | 1.000 | 0.0 | +0.0 | +0.0 | 0.000 | ok | 5 |
| 8 | `uniform_mean` | control | 1.34 | 0.89 | 0% | 99% | 0.993 | 0.0 | -0.8 | +0.0 | 0.098 | ok | 5 |
| 9 | `comb_vit` | candidate | 1.52 | 0.89 | 100% | 89% | 0.991 | 0.0 | +0.5 | -0.3 | 0.383 | ok | 5 |
| 10 | `wrong_string` | control | 2.17 | 0.80 | 0% | 86% | 0.997 | 0.0 | +0.1 | -0.2 | 0.479 | ok | 5 |
| 11 | `bp_fix` | candidate | 2.48 | 0.83 | 100% | 79% | 0.984 | 0.0 | +1.8 | -0.6 | 0.515 | ok | 5 |
| 12 | `bp_bass` | candidate | 2.48 | 0.83 | 100% | 79% | 0.984 | 0.0 | +1.8 | -0.6 | 0.486 | ok | 5 |
| 13 | `bp_bass_ss` | candidate | 2.53 | 0.83 | 100% | 79% | 0.983 | 0.0 | +2.1 | -0.6 | 0.277 | ok | 5 |
| 14 | `bp_low` | candidate | 2.62 | 0.79 | 100% | 76% | 0.990 | 0.0 | +0.4 | -0.5 | 0.339 | ok | 5 |
| 15 | `uniform_low` | control | 9.20 | 0.11 | 100% | 1% | 0.992 | 0.0 | -0.8 | -0.0 | 0.087 | ok | 5 |

## k = mixed: items with ground truth or a hex reference (B, I, G and their laptop-mic copies)

| # | method | kind | penalty ↓ | string ok ↑ | moved notes ok | still notes ok | pitch vs GT ¢ | note ¢ | log-mel dB | MR-STFT dB | envelope dB | onset corr | onset ms | pre-echo dB | LUFS Δ | RTF | len | n |
|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|
| 1 | `ground_truth` | ceiling | 0.00 | 1.00 | 100% | 100% | +0 | 0 | 0.00 | 0.00 | 0.00 | 1.000 | 0.0 | +0.0 | +0.0 | 0.000 | ok | 18 |
| 2 | `oracle_stems` | oracle | 1.74 | 1.00 | 100% | 100% | -0 | 4 | 1.60 | 2.69 | 2.90 | 0.988 | 0.0 | +0.0 | -0.0 | 0.208 | ok | 9 |
| 3 | `oracle_notes` | oracle | 4.09 | 0.91 | 83% | 97% | -0 | 10 | 2.82 | 3.48 | 3.04 | 0.969 | 0.5 | +0.3 | -0.9 | 0.482 | ok | 18 |
| 4 | `bp_comb` | candidate | 7.08 | 0.71 | 53% | 89% | +5 | 69 | 3.16 | 3.85 | 3.14 | 0.976 | 0.0 | +0.2 | -1.0 | 0.449 | ok | 18 |
| 5 | `bp_ss` | candidate | 7.12 | 0.70 | 53% | 89% | +5 | 61 | 3.11 | 3.81 | 2.90 | 0.974 | 0.6 | +0.1 | -1.1 | 0.218 | ok | 18 |
| 6 | `bp_split` | candidate | 7.31 | 0.70 | 54% | 87% | +5 | 66 | 3.34 | 4.11 | 3.49 | 0.968 | 0.3 | +0.3 | -1.0 | 0.380 | ok | 18 |
| 7 | `bp_raw` | candidate | 7.91 | 0.70 | 53% | 89% | +5 | 69 | 3.15 | 3.85 | 3.11 | 0.934 | 2.3 | +2.9 | -1.0 | 0.548 | ok | 18 |
| 8 | `bp_bass_ss` | candidate | 9.67 | 0.55 | 48% | 56% | -17 | 27 | 3.78 | 4.50 | 3.22 | 0.963 | 0.2 | +0.2 | -1.2 | 0.397 | ok | 18 |
| 9 | `bp_bass` | candidate | 9.86 | 0.52 | 45% | 54% | -17 | 16 | 3.92 | 4.56 | 3.45 | 0.966 | 0.6 | +0.2 | -1.1 | 0.576 | ok | 18 |
| 10 | `bp_fix` | candidate | 9.94 | 0.51 | 43% | 54% | -17 | 19 | 3.92 | 4.56 | 3.44 | 0.966 | 0.5 | +0.2 | -1.1 | 0.651 | ok | 18 |
| 11 | `none` | control | 10.31 | 0.50 | 1% | 98% | +38 | 110 | 2.80 | 3.61 | 2.46 | 0.983 | 0.0 | +0.1 | +0.1 | 0.000 | ok | 18 |
| 12 | `comb_vit` | candidate | 11.00 | 0.45 | 26% | 60% | -1 | 72 | 3.63 | 4.26 | 3.21 | 0.962 | 0.3 | +0.5 | -1.1 | 0.658 | ok | 18 |
| 13 | `comb` | candidate | 11.46 | 0.54 | 37% | 68% | +22 | 47 | 3.76 | 4.40 | 3.28 | 0.894 | 4.4 | +5.6 | -1.2 | 0.656 | ok | 18 |
| 14 | `wrong_string` | control | 12.36 | 0.42 | 24% | 56% | +27 | 125 | 3.91 | 4.66 | 3.29 | 0.963 | 0.3 | +0.0 | -1.1 | 0.545 | ok | 18 |
| 15 | `uniform_mean` | control | 12.61 | 0.45 | 2% | 90% | +4 | 110 | 4.28 | 6.53 | 2.87 | 0.973 | 0.3 | -0.4 | +0.1 | 0.117 | ok | 18 |
| 16 | `bp_low` | candidate | 12.76 | 0.42 | 31% | 55% | -45 | 78 | 4.54 | 5.11 | 3.13 | 0.969 | 0.0 | +0.5 | -1.1 | 0.475 | ok | 18 |
| 17 | `uniform_low` | control | 22.08 | 0.17 | 27% | 2% | -162 | 115 | 7.00 | 7.17 | 3.21 | 0.972 | 0.0 | -0.2 | +0.1 | 0.089 | ok | 18 |

## k = mixed: GuitarSet microphone takes (no ground truth; per-string pitch against annotations)

| # | method | kind | penalty ↓ | string ok ↑ | moved notes ok | still notes ok | onset corr | onset ms | pre-echo dB | LUFS Δ | RTF | len | n |
|---|---|---|---|---|---|---|---|---|---|---|---|---|---|
| 1 | `oracle_notes` | oracle | 0.70 | 0.98 | 94% | 100% | 0.995 | 0.0 | +1.0 | -0.6 | 0.178 | ok | 3 |
| 2 | `bp_comb` | candidate | 2.42 | 0.80 | 51% | 93% | 0.997 | 0.0 | +0.2 | -0.7 | 0.362 | ok | 3 |
| 3 | `bp_ss` | candidate | 2.44 | 0.79 | 51% | 91% | 0.997 | 0.0 | +0.1 | -0.7 | 0.193 | ok | 3 |
| 4 | `bp_raw` | candidate | 2.46 | 0.80 | 51% | 93% | 0.993 | 0.0 | +0.3 | -0.7 | 0.541 | ok | 3 |
| 5 | `bp_split` | candidate | 2.50 | 0.79 | 51% | 91% | 0.995 | 0.0 | +0.2 | -0.7 | 0.385 | ok | 3 |
| 6 | `none` | control | 3.33 | 0.67 | 0% | 100% | 1.000 | 0.0 | +0.0 | +0.0 | 0.000 | ok | 3 |
| 7 | `comb` | candidate | 3.38 | 0.77 | 51% | 86% | 0.977 | 0.0 | +2.6 | -1.0 | 0.662 | ok | 3 |
| 8 | `uniform_mean` | control | 4.07 | 0.63 | 19% | 85% | 0.991 | 0.0 | -0.8 | -0.0 | 0.099 | ok | 3 |
| 9 | `comb_vit` | candidate | 5.00 | 0.60 | 38% | 72% | 0.987 | 0.0 | +2.3 | -0.8 | 0.616 | ok | 3 |
| 10 | `bp_bass` | candidate | 5.15 | 0.61 | 46% | 62% | 0.983 | 0.0 | +2.9 | -1.0 | 0.785 | ok | 3 |
| 11 | `bp_fix` | candidate | 5.33 | 0.58 | 40% | 62% | 0.983 | 0.0 | +2.6 | -1.0 | 0.732 | ok | 3 |
| 12 | `bp_bass_ss` | candidate | 5.43 | 0.58 | 40% | 62% | 0.982 | 0.0 | +3.1 | -1.1 | 0.323 | ok | 3 |
| 13 | `wrong_string` | control | 6.82 | 0.46 | 21% | 55% | 0.978 | 0.0 | +2.3 | -1.5 | 0.633 | ok | 3 |
| 14 | `bp_low` | candidate | 8.24 | 0.33 | 38% | 41% | 0.980 | 0.0 | +3.3 | -1.2 | 0.437 | ok | 3 |
| 15 | `uniform_low` | control | 9.36 | 0.08 | 25% | 0% | 0.991 | 0.0 | -0.5 | -0.0 | 0.078 | ok | 3 |

## k = openG: items with ground truth or a hex reference (B, I, G and their laptop-mic copies)

| # | method | kind | penalty ↓ | string ok ↑ | moved notes ok | still notes ok | pitch vs GT ¢ | log-mel dB | MR-STFT dB | envelope dB | onset corr | onset ms | pre-echo dB | LUFS Δ | RTF | len | n |
|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|
| 1 | `ground_truth` | ceiling | 0.00 | 1.00 | 100% | 100% | +0 | 0.00 | 0.00 | 0.00 | 1.000 | 0.0 | +0.0 | +0.0 | 0.000 | ok | 12 |
| 2 | `oracle_stems` | oracle | 2.84 | 1.00 | 100% | 100% | -0 | 2.07 | 3.19 | 3.61 | 0.979 | 0.0 | -0.3 | +0.1 | 0.193 | ok | 6 |
| 3 | `oracle_notes` | oracle | 4.13 | 0.95 | 95% | 96% | -0 | 3.42 | 4.00 | 3.38 | 0.955 | 0.5 | -0.5 | -0.9 | 0.731 | ok | 12 |
| 4 | `bp_ss` | candidate | 5.40 | 0.81 | 74% | 87% | +0 | 3.43 | 3.97 | 3.34 | 0.956 | 1.5 | -0.6 | -0.8 | 0.222 | ok | 12 |
| 5 | `bp_comb` | candidate | 5.54 | 0.80 | 71% | 89% | -0 | 3.46 | 3.95 | 3.45 | 0.960 | 0.5 | -0.3 | -0.8 | 0.531 | ok | 12 |
| 6 | `bp_split` | candidate | 5.61 | 0.81 | 76% | 86% | -0 | 3.70 | 4.22 | 3.78 | 0.955 | 0.2 | -0.1 | -0.8 | 0.378 | ok | 12 |
| 7 | `bp_raw` | candidate | 6.17 | 0.80 | 71% | 89% | -0 | 3.45 | 3.95 | 3.43 | 0.917 | 4.4 | +2.2 | -0.7 | 0.456 | ok | 12 |
| 8 | `comb_vit` | candidate | 7.37 | 0.67 | 80% | 54% | -0 | 4.04 | 4.52 | 3.74 | 0.949 | 1.2 | -0.2 | -0.5 | 0.579 | ok | 12 |
| 9 | `bp_bass_ss` | candidate | 7.77 | 0.68 | 85% | 51% | -17 | 3.84 | 4.49 | 3.40 | 0.947 | 1.5 | -0.5 | -0.5 | 0.435 | ok | 12 |
| 10 | `bp_fix` | candidate | 7.85 | 0.70 | 89% | 51% | -17 | 3.98 | 4.51 | 3.47 | 0.952 | 1.5 | -0.3 | -0.5 | 0.629 | ok | 12 |
| 11 | `bp_bass` | candidate | 7.87 | 0.70 | 89% | 51% | -17 | 3.99 | 4.52 | 3.45 | 0.952 | 1.5 | -0.3 | -0.5 | 0.544 | ok | 12 |
| 12 | `comb` | candidate | 8.80 | 0.59 | 63% | 56% | -0 | 4.10 | 4.49 | 3.68 | 0.876 | 3.4 | +3.8 | -0.6 | 0.493 | ok | 12 |
| 13 | `wrong_string` | control | 10.28 | 0.63 | 89% | 36% | -50 | 4.39 | 4.92 | 3.56 | 0.952 | 1.2 | -0.1 | -0.2 | 0.537 | ok | 12 |
| 14 | `none` | control | 10.63 | 0.51 | 3% | 99% | +50 | 2.99 | 3.56 | 3.29 | 0.973 | 0.0 | -0.2 | +0.4 | 0.000 | ok | 12 |
| 15 | `bp_low` | candidate | 11.49 | 0.68 | 85% | 50% | -83 | 4.42 | 4.81 | 3.68 | 0.957 | 0.5 | +0.1 | -0.6 | 0.426 | ok | 12 |
| 16 | `uniform_mean` | control | 14.49 | 0.45 | 48% | 42% | -50 | 5.04 | 6.61 | 3.42 | 0.962 | 0.0 | -0.4 | +0.4 | 0.105 | ok | 12 |
| 17 | `uniform_low` | control | 16.43 | 0.53 | 100% | 6% | -150 | 5.32 | 6.16 | 3.55 | 0.961 | 0.0 | -0.6 | +0.4 | 0.084 | ok | 12 |

## k = openG: GuitarSet microphone takes (no ground truth; per-string pitch against annotations)

| # | method | kind | penalty ↓ | string ok ↑ | moved notes ok | still notes ok | onset corr | onset ms | pre-echo dB | LUFS Δ | RTF | len | n |
|---|---|---|---|---|---|---|---|---|---|---|---|---|---|
| 1 | `oracle_notes` | oracle | 0.69 | 0.95 | 91% | 100% | 0.988 | 0.0 | -0.2 | -0.3 | 0.147 | ok | 1 |
| 2 | `comb_vit` | candidate | 2.94 | 0.73 | 55% | 92% | 0.988 | 0.0 | -0.9 | -0.4 | 0.499 | ok | 1 |
| 3 | `bp_low` | candidate | 3.16 | 0.75 | 100% | 50% | 0.981 | 0.0 | +1.4 | -0.7 | 0.345 | ok | 1 |
| 4 | `bp_comb` | candidate | 3.31 | 0.68 | 36% | 100% | 0.994 | 0.0 | +0.0 | -0.2 | 0.214 | ok | 1 |
| 5 | `bp_raw` | candidate | 3.35 | 0.68 | 36% | 100% | 0.986 | 0.0 | +0.0 | -0.2 | 0.362 | ok | 1 |
| 6 | `comb` | candidate | 3.46 | 0.69 | 45% | 92% | 0.979 | 0.0 | -0.8 | -0.4 | 0.404 | ok | 1 |
| 7 | `bp_split` | candidate | 3.69 | 0.64 | 36% | 92% | 0.998 | 0.0 | -0.0 | -0.2 | 0.308 | ok | 1 |
| 8 | `bp_ss` | candidate | 3.71 | 0.64 | 36% | 92% | 0.995 | 0.0 | +0.0 | -0.2 | 0.174 | ok | 1 |
| 9 | `wrong_string` | control | 4.12 | 0.67 | 100% | 33% | 0.980 | 0.0 | +2.4 | -0.6 | 0.500 | ok | 1 |
| 10 | `none` | control | 5.00 | 0.50 | 0% | 100% | 1.000 | 0.0 | +0.0 | +0.0 | 0.000 | ok | 1 |
| 11 | `uniform_low` | control | 5.37 | 0.50 | 100% | 0% | 0.994 | 0.0 | -0.4 | +0.0 | 0.066 | ok | 1 |
| 12 | `bp_bass` | candidate | 5.48 | 0.53 | 73% | 33% | 0.983 | 0.0 | +2.4 | -0.6 | 0.521 | ok | 1 |
| 13 | `bp_fix` | candidate | 5.48 | 0.53 | 73% | 33% | 0.983 | 0.0 | +2.4 | -0.6 | 0.541 | ok | 1 |
| 14 | `uniform_mean` | control | 5.60 | 0.44 | 64% | 25% | 0.996 | 0.0 | -0.9 | +0.0 | 0.100 | ok | 1 |
| 15 | `bp_bass_ss` | candidate | 5.69 | 0.53 | 73% | 33% | 0.983 | 0.0 | +3.5 | -0.7 | 0.287 | ok | 1 |

## k = uniform: items with ground truth or a hex reference (B, I, G and their laptop-mic copies)

| # | method | kind | penalty ↓ | string ok ↑ | moved notes ok | pitch vs GT ¢ | log-mel dB | MR-STFT dB | envelope dB | onset corr | onset ms | pre-echo dB | LUFS Δ | RTF | len | n |
|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|
| 1 | `ground_truth` | ceiling | 0.00 | 1.00 | 100% | +0 | 0.00 | 0.00 | 0.00 | 1.000 | 0.0 | +0.0 | +0.0 | 0.000 | ok | 6 |
| 2 | `bp_bass` | candidate | 4.52 | 1.00 | 100% | -1 | 3.70 | 5.39 | 4.32 | 0.948 | 0.0 | -0.5 | +1.0 | 0.103 | ok | 6 |
| 3 | `bp_fix` | candidate | 4.52 | 1.00 | 100% | -1 | 3.70 | 5.39 | 4.32 | 0.948 | 0.0 | -0.5 | +1.0 | 0.113 | ok | 6 |
| 4 | `bp_comb` | candidate | 4.52 | 1.00 | 100% | -1 | 3.70 | 5.39 | 4.32 | 0.948 | 0.0 | -0.5 | +1.0 | 0.092 | ok | 6 |
| 5 | `bp_low` | candidate | 4.52 | 1.00 | 100% | -1 | 3.70 | 5.39 | 4.32 | 0.948 | 0.0 | -0.5 | +1.0 | 0.105 | ok | 6 |
| 6 | `bp_raw` | candidate | 4.52 | 1.00 | 100% | -1 | 3.70 | 5.39 | 4.32 | 0.948 | 0.0 | -0.5 | +1.0 | 0.113 | ok | 6 |
| 7 | `bp_split` | candidate | 4.52 | 1.00 | 100% | -1 | 3.70 | 5.39 | 4.32 | 0.948 | 0.0 | -0.5 | +1.0 | 0.098 | ok | 6 |
| 8 | `comb` | candidate | 4.52 | 1.00 | 100% | -1 | 3.70 | 5.39 | 4.32 | 0.948 | 0.0 | -0.5 | +1.0 | 0.082 | ok | 6 |
| 9 | `comb_vit` | candidate | 4.52 | 1.00 | 100% | -1 | 3.70 | 5.39 | 4.32 | 0.948 | 0.0 | -0.5 | +1.0 | 0.112 | ok | 6 |
| 10 | `oracle_notes` | oracle | 4.52 | 1.00 | 100% | -1 | 3.70 | 5.39 | 4.32 | 0.948 | 0.0 | -0.5 | +1.0 | 0.080 | ok | 6 |
| 11 | `uniform_low` | control | 4.52 | 1.00 | 100% | -1 | 3.70 | 5.39 | 4.32 | 0.948 | 0.0 | -0.5 | +1.0 | 0.082 | ok | 6 |
| 12 | `uniform_mean` | control | 4.52 | 1.00 | 100% | -1 | 3.70 | 5.39 | 4.32 | 0.948 | 0.0 | -0.5 | +1.0 | 0.102 | ok | 6 |
| 13 | `bp_ss` | candidate | 4.74 | 1.00 | 100% | -1 | 3.78 | 5.46 | 4.53 | 0.946 | 1.0 | -0.0 | +1.0 | 0.032 | ok | 6 |
| 14 | `bp_bass_ss` | candidate | 4.74 | 1.00 | 100% | -1 | 3.78 | 5.46 | 4.53 | 0.945 | 1.0 | -0.0 | +1.0 | 0.043 | ok | 6 |
| 15 | `oracle_stems` | oracle | 5.45 | 1.00 | 100% | -1 | 3.89 | 6.22 | 6.22 | 0.967 | 0.0 | +0.2 | +0.1 | 0.373 | ok | 3 |
| 16 | `wrong_string` | control | 12.87 | 0.83 | 83% | +265 | 4.34 | 5.54 | 4.91 | 0.925 | 0.5 | +0.0 | -0.3 | 0.801 | ok | 6 |
| 17 | `none` | control | 24.18 | 0.05 | 5% | +199 | 4.85 | 5.86 | 4.84 | 0.961 | 0.0 | -0.1 | +1.0 | 0.000 | ok | 6 |

## k = up: items with ground truth or a hex reference (B, I, G and their laptop-mic copies)

| # | method | kind | penalty ↓ | string ok ↑ | moved notes ok | still notes ok | pitch vs GT ¢ | note ¢ | log-mel dB | MR-STFT dB | envelope dB | onset corr | onset ms | pre-echo dB | LUFS Δ | RTF | len | n |
|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|
| 1 | `ground_truth` | ceiling | 0.00 | 1.00 | 100% | 100% | +0 | 0 | 0.00 | 0.00 | 0.00 | 1.000 | 0.0 | +0.0 | +0.0 | 0.000 | ok | 12 |
| 2 | `oracle_stems` | oracle | 1.86 | 0.99 | 100% | 98% | +0 | 0 | 1.70 | 3.26 | 2.03 | 0.988 | 0.0 | -0.5 | +0.5 | 0.082 | ok | 6 |
| 3 | `oracle_notes` | oracle | 2.72 | 0.98 | 95% | 100% | +0 | 15 | 2.32 | 3.32 | 2.39 | 0.973 | 0.0 | +0.6 | -0.8 | 0.278 | ok | 12 |
| 4 | `bp_ss` | candidate | 5.00 | 0.78 | 48% | 99% | +0 | 102 | 1.98 | 2.99 | 2.09 | 0.980 | 0.0 | +0.4 | -0.5 | 0.196 | ok | 12 |
| 5 | `bp_split` | candidate | 5.23 | 0.78 | 48% | 99% | +0 | 98 | 2.14 | 3.14 | 2.33 | 0.978 | 0.0 | +0.7 | -0.7 | 0.320 | ok | 12 |
| 6 | `bp_comb` | candidate | 5.26 | 0.77 | 46% | 99% | +0 | 122 | 2.03 | 3.03 | 2.09 | 0.980 | 0.0 | +0.5 | -0.6 | 0.405 | ok | 12 |
| 7 | `bp_raw` | candidate | 5.97 | 0.77 | 45% | 99% | +0 | 130 | 2.04 | 3.05 | 2.11 | 0.956 | 1.7 | +2.3 | -0.6 | 0.410 | ok | 12 |
| 8 | `bp_bass_ss` | candidate | 7.06 | 0.69 | 80% | 61% | +18 | 5 | 2.93 | 4.03 | 2.75 | 0.968 | 0.0 | +0.8 | -0.8 | 0.380 | ok | 12 |
| 9 | `bp_bass` | candidate | 7.13 | 0.68 | 79% | 61% | +17 | 10 | 3.13 | 4.14 | 2.68 | 0.965 | 0.2 | +0.6 | -0.8 | 0.592 | ok | 12 |
| 10 | `bp_fix` | candidate | 7.17 | 0.67 | 76% | 60% | +17 | 10 | 3.12 | 4.13 | 2.68 | 0.965 | 0.2 | +0.7 | -0.8 | 0.593 | ok | 12 |
| 11 | `comb_vit` | candidate | 7.49 | 0.68 | 58% | 80% | +17 | 55 | 2.85 | 3.82 | 2.58 | 0.968 | 0.0 | +0.9 | -1.1 | 0.593 | ok | 12 |
| 12 | `comb` | candidate | 7.75 | 0.74 | 52% | 89% | +0 | 130 | 2.63 | 3.60 | 2.46 | 0.896 | 3.1 | +5.3 | -1.1 | 0.497 | ok | 12 |
| 13 | `wrong_string` | control | 8.24 | 0.61 | 22% | 89% | -16 | 208 | 2.05 | 3.11 | 2.12 | 0.984 | 0.0 | +0.4 | -0.4 | 0.486 | ok | 12 |
| 14 | `none` | control | 8.75 | 0.61 | 6% | 100% | -32 | 220 | 1.70 | 2.82 | 1.93 | 0.987 | 0.0 | +0.3 | +0.0 | 0.000 | ok | 12 |
| 15 | `bp_low` | candidate | 8.85 | 0.63 | 60% | 62% | +33 | 155 | 2.62 | 3.52 | 2.31 | 0.976 | 0.0 | +0.4 | -1.1 | 0.368 | ok | 12 |
| 16 | `uniform_mean` | control | 10.16 | 0.60 | 6% | 99% | +1 | 165 | 2.95 | 5.66 | 2.26 | 0.980 | 0.0 | +0.0 | +0.0 | 0.122 | ok | 12 |
| 17 | `uniform_low` | control | 17.34 | 0.44 | 100% | 4% | +167 | 8 | 5.29 | 6.39 | 2.59 | 0.974 | 0.0 | -0.0 | -0.0 | 0.094 | ok | 12 |

## k = all: items with ground truth or a hex reference (B, I, G and their laptop-mic copies)

| # | method | kind | penalty ↓ | string ok ↑ | moved notes ok | still notes ok | pitch vs GT ¢ | note ¢ | log-mel dB | MR-STFT dB | envelope dB | onset corr | onset ms | pre-echo dB | LUFS Δ | RTF | len | n |
|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|
| 1 | `ground_truth` | ceiling | 0.00 | 1.00 | 100% | 100% | +0 | 0 | 0.00 | 0.00 | 0.00 | 1.000 | 0.0 | +0.0 | +0.0 | 0.000 | ok | 104 |
| 2 | `oracle_stems` | oracle | 2.38 | 1.00 | 100% | 100% | -0 | 3 | 1.81 | 3.02 | 2.87 | 0.986 | 0.1 | -0.3 | +0.4 | 0.160 | ok | 52 |
| 3 | `oracle_notes` | oracle | 3.27 | 0.96 | 93% | 98% | -0 | 10 | 2.61 | 3.36 | 2.73 | 0.970 | 0.2 | +0.1 | -0.7 | 0.439 | ok | 104 |
| 4 | `bp_comb` | candidate | 5.29 | 0.79 | 64% | 91% | -1 | 85 | 2.64 | 3.40 | 2.71 | 0.976 | 0.1 | +0.1 | -0.5 | 0.400 | ok | 104 |
| 5 | `bp_ss` | candidate | 5.31 | 0.80 | 65% | 91% | -1 | 79 | 2.61 | 3.39 | 2.65 | 0.974 | 0.4 | +0.0 | -0.6 | 0.189 | ok | 104 |
| 6 | `bp_split` | candidate | 5.47 | 0.80 | 66% | 90% | -1 | 78 | 2.76 | 3.56 | 3.00 | 0.972 | 0.1 | +0.1 | -0.5 | 0.327 | ok | 104 |
| 7 | `bp_raw` | candidate | 5.88 | 0.79 | 64% | 91% | -1 | 86 | 2.63 | 3.41 | 2.71 | 0.950 | 1.7 | +1.8 | -0.5 | 0.412 | ok | 104 |
| 8 | `comb_vit` | candidate | 7.90 | 0.67 | 62% | 70% | -2 | 94 | 3.23 | 3.94 | 2.97 | 0.964 | 0.5 | +0.2 | -0.7 | 0.549 | ok | 104 |
| 9 | `bp_fix` | candidate | 7.94 | 0.68 | 72% | 61% | -13 | 26 | 3.36 | 4.12 | 2.98 | 0.965 | 0.4 | +0.1 | -0.7 | 0.563 | ok | 104 |
| 10 | `bp_bass_ss` | candidate | 7.95 | 0.69 | 73% | 61% | -14 | 26 | 3.25 | 4.09 | 2.93 | 0.963 | 0.3 | +0.1 | -0.8 | 0.366 | ok | 104 |
| 11 | `bp_bass` | candidate | 8.01 | 0.68 | 73% | 61% | -15 | 25 | 3.38 | 4.13 | 2.98 | 0.964 | 0.4 | +0.1 | -0.7 | 0.523 | ok | 104 |
| 12 | `comb` | candidate | 8.21 | 0.70 | 61% | 76% | -0 | 78 | 3.21 | 3.89 | 2.93 | 0.911 | 2.7 | +4.1 | -0.8 | 0.486 | ok | 104 |
| 13 | `wrong_string` | control | 9.11 | 0.61 | 45% | 72% | +5 | 134 | 3.09 | 3.83 | 2.85 | 0.968 | 0.4 | +0.0 | -0.6 | 0.517 | ok | 104 |
| 14 | `bp_low` | candidate | 9.34 | 0.62 | 57% | 63% | -4 | 116 | 3.67 | 4.25 | 2.89 | 0.971 | 0.1 | +0.1 | -0.7 | 0.381 | ok | 104 |
| 15 | `none` | control | 10.03 | 0.54 | 5% | 100% | +43 | 171 | 2.61 | 3.31 | 2.47 | 0.982 | 0.0 | +0.0 | +0.2 | 0.000 | ok | 104 |
| 16 | `uniform_mean` | control | 10.76 | 0.60 | 30% | 80% | -21 | 133 | 3.94 | 6.12 | 2.76 | 0.973 | 0.1 | -0.4 | +0.2 | 0.114 | ok | 104 |
| 17 | `uniform_low` | control | 18.00 | 0.41 | 83% | 4% | -107 | 54 | 5.44 | 6.26 | 3.00 | 0.972 | 0.0 | -0.4 | +0.2 | 0.088 | ok | 104 |

## k = all: GuitarSet microphone takes (no ground truth; per-string pitch against annotations)

| # | method | kind | penalty ↓ | string ok ↑ | moved notes ok | still notes ok | onset corr | onset ms | pre-echo dB | LUFS Δ | RTF | len | n |
|---|---|---|---|---|---|---|---|---|---|---|---|---|---|
| 1 | `oracle_notes` | oracle | 0.33 | 0.99 | 96% | 100% | 0.997 | 0.0 | +0.3 | -0.3 | 0.134 | ok | 12 |
| 2 | `bp_ss` | candidate | 1.70 | 0.85 | 61% | 93% | 0.998 | 0.0 | +0.2 | -0.3 | 0.164 | ok | 12 |
| 3 | `bp_comb` | candidate | 1.72 | 0.85 | 59% | 94% | 0.998 | 0.0 | +0.2 | -0.3 | 0.270 | ok | 12 |
| 4 | `bp_raw` | candidate | 1.74 | 0.85 | 59% | 94% | 0.994 | 0.0 | +0.2 | -0.3 | 0.374 | ok | 12 |
| 5 | `bp_split` | candidate | 1.79 | 0.84 | 60% | 92% | 0.997 | 0.0 | +0.1 | -0.3 | 0.298 | ok | 12 |
| 6 | `comb` | candidate | 2.66 | 0.80 | 61% | 85% | 0.984 | 0.0 | +1.5 | -0.7 | 0.447 | ok | 12 |
| 7 | `none` | control | 2.92 | 0.71 | 0% | 100% | 1.000 | 0.0 | +0.0 | +0.0 | 0.000 | ok | 12 |
| 8 | `uniform_mean` | control | 3.10 | 0.71 | 45% | 77% | 0.992 | 0.0 | -0.8 | +0.0 | 0.098 | ok | 12 |
| 9 | `comb_vit` | candidate | 3.32 | 0.73 | 59% | 78% | 0.989 | 0.0 | +1.0 | -0.6 | 0.462 | ok | 12 |
| 10 | `bp_bass` | candidate | 3.64 | 0.72 | 77% | 65% | 0.984 | 0.0 | +2.0 | -0.8 | 0.589 | ok | 12 |
| 11 | `wrong_string` | control | 3.69 | 0.69 | 62% | 66% | 0.988 | 0.0 | +0.9 | -0.7 | 0.533 | ok | 12 |
| 12 | `bp_fix` | candidate | 3.70 | 0.72 | 75% | 65% | 0.984 | 0.0 | +1.9 | -0.8 | 0.588 | ok | 12 |
| 13 | `bp_bass_ss` | candidate | 3.81 | 0.71 | 74% | 65% | 0.983 | 0.0 | +2.4 | -0.8 | 0.305 | ok | 12 |
| 14 | `bp_low` | candidate | 4.81 | 0.60 | 45% | 67% | 0.987 | 0.0 | +1.1 | -0.7 | 0.369 | ok | 12 |
| 15 | `uniform_low` | control | 7.88 | 0.23 | 79% | 1% | 0.992 | 0.0 | -0.8 | -0.0 | 0.081 | ok | 12 |

## Penalty by tier (k = all)

| method | B | D | G | I | M |
|---|---|---|---|---|---|
| `ground_truth` | 0.00 | 0.00 | 0.00 | 0.00 | – |
| `oracle_stems` | 2.46 | – | 0.35 | 3.57 | – |
| `oracle_notes` | 3.52 | 3.10 | 1.37 | 4.68 | 0.33 |
| `bp_comb` | 5.03 | 5.44 | 2.68 | 6.82 | 1.72 |
| `bp_ss` | 5.02 | 5.49 | 2.75 | 6.76 | 1.70 |
| `bp_split` | 5.21 | 5.59 | 2.85 | 7.07 | 1.79 |
| `bp_raw` | 6.94 | 5.54 | 2.68 | 7.67 | 1.74 |
| `comb_vit` | 5.98 | 8.86 | 4.27 | 9.67 | 3.32 |
| `bp_fix` | 8.05 | 6.89 | 8.73 | 10.16 | 3.70 |
| `bp_bass_ss` | 7.94 | 7.03 | 8.76 | 9.95 | 3.81 |
| `bp_bass` | 8.62 | 6.87 | 8.55 | 10.12 | 3.64 |
| `comb` | 7.78 | 7.64 | 5.29 | 12.11 | 2.66 |
| `wrong_string` | 10.12 | 8.39 | 6.93 | 11.35 | 3.69 |
| `bp_low` | 7.73 | 10.42 | 8.83 | 8.50 | 4.81 |
| `none` | 14.28 | 9.39 | 4.49 | 10.60 | 2.92 |
| `uniform_mean` | 11.75 | 10.29 | 8.46 | 12.39 | 3.10 |
| `uniform_low` | 14.73 | 17.99 | 21.10 | 19.69 | 7.88 |

## Uncertainty: 95% cluster-bootstrap intervals

Resampling unit: a passage, with all its cases and its laptop-mic copy (they are not independent). The same draws are used for every method, so differences are paired. A method is *tied with the best* when the 95% interval of its paired difference to the best reaches 0; ‡ marks it. Candidates only (no controls); – means not among that column's best eight.

| method | all items (n=116, 28 passages) | with GT (n=104, 22 passages) | no GT (mic) (n=12, 6 passages) | B model (n=21, 7 passages) | I IDMT (n=19, 9 passages) | G hex (n=12, 6 passages) | M mic (n=12, 6 passages) | D laptop (n=52, 22 passages) |
|---|---|---|---|---|---|---|---|---|
| `bp_comb` | 4.92 [3.94, 6.17] **best** | 5.29 [4.28, 6.67] **best** | 1.72 [0.95, 2.37] ‡ | 5.03 [3.47, 7.42] ‡ | 6.82 [6.03, 7.65] ‡ | 2.68 [1.80, 3.42] **best** | 1.72 [1.00, 2.37] ‡ | 5.44 [4.12, 7.37] **best** |
| `bp_ss` | 4.94 [3.94, 6.13] ‡ | 5.31 [4.30, 6.64] ‡ | 1.70 [0.96, 2.36] **best** | 5.02 [3.64, 7.06] **best** | 6.76 [5.98, 7.61] **best** | 2.75 [1.85, 3.49] | 1.70 [0.99, 2.35] **best** | 5.49 [4.08, 7.52] ‡ |
| `bp_split` | 5.09 [4.11, 6.28] | 5.47 [4.47, 6.80] | 1.79 [1.00, 2.44] | 5.21 [3.74, 7.35] ‡ | 7.07 [6.24, 7.98] | 2.85 [1.88, 3.63] | 1.79 [1.06, 2.43] | 5.59 [4.28, 7.50] ‡ |
| `bp_raw` | 5.46 [4.36, 6.79] | 5.88 [4.73, 7.34] | 1.74 [0.97, 2.40] ‡ | 6.94 [4.95, 9.94] | 7.67 [6.69, 8.85] | 2.68 [1.80, 3.43] ‡ | 1.74 [1.02, 2.40] ‡ | 5.54 [4.15, 7.53] ‡ |
| `comb_vit` | 7.42 [6.02, 8.86] | 7.90 [6.41, 9.55] | 3.32 [2.33, 4.28] | 5.98 [4.61, 8.01] | 9.67 [8.08, 11.95] | 4.27 [2.84, 5.60] | 3.32 [2.33, 4.28] | – |
| `bp_fix` | 7.50 [6.22, 8.69] | 7.94 [6.67, 9.17] | 3.70 [2.25, 5.16] | – | – | 8.73 [3.01, 15.11] | 3.70 [2.25, 5.17] | 6.89 [5.56, 8.32] ‡ |
| `bp_bass_ss` | 7.52 [6.30, 8.64] | 7.95 [6.74, 9.12] | – | 7.94 [5.81, 9.97] | 9.95 [7.73, 12.20] | – | – | 7.03 [5.69, 8.39] ‡ |
| `bp_bass` | 7.56 [6.25, 8.72] | 8.01 [6.72, 9.29] | 3.64 [2.25, 4.95] | – | 10.12 [7.90, 12.32] | 8.55 [2.90, 14.89] | 3.64 [2.26, 4.96] | 6.87 [5.52, 8.30] ‡ |
| `comb` | – | – | 2.66 [1.84, 3.50] | 7.78 [5.80, 10.70] | – | 5.29 [3.40, 7.74] | 2.66 [1.84, 3.50] | 7.64 [6.03, 9.95] |
| `bp_low` | – | – | – | 7.73 [4.26, 13.42] ‡ | 8.50 [7.30, 9.88] | – | – | – |

- **all items**: best `bp_comb`; statistically tied: `bp_ss` (+0.01, Δ CI [-0.08, +0.12]); really worse: `bp_split` (+0.16), `bp_raw` (+0.53), `comb_vit` (+2.50), `bp_fix` (+2.58), `bp_bass_ss` (+2.60), `bp_bass` (+2.64)
- **with GT**: best `bp_comb`; statistically tied: `bp_ss` (+0.02, Δ CI [-0.09, +0.13]); really worse: `bp_split` (+0.17), `bp_raw` (+0.59), `comb_vit` (+2.60), `bp_fix` (+2.64), `bp_bass_ss` (+2.65), `bp_bass` (+2.72)
- **no GT (mic)**: best `bp_ss`; statistically tied: `bp_comb` (+0.02, Δ CI [-0.09, +0.15]), `bp_raw` (+0.04, Δ CI [-0.07, +0.18]); really worse: `bp_split` (+0.09), `comb` (+0.96), `comb_vit` (+1.62), `bp_bass` (+1.94), `bp_fix` (+2.00)
- **B model**: best `bp_ss`; statistically tied: `bp_comb` (+0.01, Δ CI [-0.35, +0.54]), `bp_split` (+0.19, Δ CI [-0.41, +0.86]), `bp_low` (+2.70, Δ CI [-0.04, +7.15]); really worse: `comb_vit` (+0.96), `bp_raw` (+1.91), `comb` (+2.75), `bp_bass_ss` (+2.92)
- **I IDMT**: best `bp_ss`; statistically tied: `bp_comb` (+0.06, Δ CI [-0.08, +0.21]); really worse: `bp_split` (+0.31), `bp_raw` (+0.91), `bp_low` (+1.74), `comb_vit` (+2.91), `bp_bass_ss` (+3.18), `bp_bass` (+3.35)
- **G hex**: best `bp_comb`; statistically tied: `bp_raw` (+0.01, Δ CI [-0.02, +0.04]); really worse: `bp_ss` (+0.07), `bp_split` (+0.17), `comb_vit` (+1.59), `comb` (+2.61), `bp_bass` (+5.88), `bp_fix` (+6.05)
- **M mic**: best `bp_ss`; statistically tied: `bp_comb` (+0.02, Δ CI [-0.10, +0.15]), `bp_raw` (+0.04, Δ CI [-0.08, +0.18]); really worse: `bp_split` (+0.09), `comb` (+0.96), `comb_vit` (+1.62), `bp_bass` (+1.94), `bp_fix` (+2.00)
- **D laptop**: best `bp_comb`; statistically tied: `bp_ss` (+0.04, Δ CI [-0.10, +0.21]), `bp_raw` (+0.10, Δ CI [-0.01, +0.27]), `bp_split` (+0.14, Δ CI [-0.00, +0.27]), `bp_bass` (+1.43, Δ CI [-0.27, +2.93]), `bp_fix` (+1.45, Δ CI [-0.34, +2.96]), `bp_bass_ss` (+1.59, Δ CI [-0.24, +3.10]); really worse: `comb` (+2.20)

## Compute (forward shift only; as measured when each output was produced)

| method | kind | total s | items | mean RTF | worst RTF |
|---|---|---|---|---|---|
| `none` | control | 0.0 | 116 | 0.000 | 0.000 |
| `oracle_stems` | oracle | 51.3 | 52 | 0.160 | 0.442 |
| `uniform_low` | control | 62.3 | 116 | 0.087 | 0.124 |
| `uniform_mean` | control | 79.6 | 116 | 0.112 | 0.209 |
| `bp_ss` | candidate | 131.4 | 116 | 0.186 | 0.422 |
| `bp_split` | candidate | 227.5 | 116 | 0.324 | 0.891 |
| `bp_bass_ss` | candidate | 253.3 | 116 | 0.360 | 0.905 |
| `bp_comb` | candidate | 267.3 | 116 | 0.386 | 1.886 |
| `bp_low` | candidate | 269.2 | 116 | 0.380 | 0.912 |
| `oracle_notes` | oracle | 277.6 | 116 | 0.407 | 2.937 |
| `bp_raw` | candidate | 288.4 | 116 | 0.408 | 0.919 |
| `comb` | candidate | 343.1 | 116 | 0.482 | 0.868 |
| `wrong_string` | control | 368.1 | 116 | 0.519 | 1.202 |
| `bp_bass` | candidate | 371.4 | 116 | 0.530 | 1.535 |
| `comb_vit` | candidate | 382.4 | 116 | 0.540 | 0.886 |
| `bp_fix` | candidate | 400.6 | 116 | 0.565 | 1.218 |

## Negative controls

14/14 checks pass.

- PASS: ground truth beats the best candidate `bp_comb` (GT items) (0.00 < 5.29)
- PASS: `bp_comb` beats control `none` (GT items) (5.29 < 10.03)
- PASS: `bp_comb` beats control `none` (all items) (4.92 < 9.30)
- PASS: `bp_comb` puts more notes on their own string's pitch than `none` (0.80 > 0.56)
- PASS: `bp_comb` beats control `uniform_low` (GT items) (5.29 < 18.00)
- PASS: `bp_comb` beats control `uniform_low` (all items) (4.92 < 16.96)
- PASS: `bp_comb` puts more notes on their own string's pitch than `uniform_low` (0.80 > 0.39)
- PASS: `bp_comb` beats control `uniform_mean` (GT items) (5.29 < 10.76)
- PASS: `bp_comb` beats control `uniform_mean` (all items) (4.92 < 9.96)
- PASS: `bp_comb` puts more notes on their own string's pitch than `uniform_mean` (0.80 > 0.61)
- PASS: `bp_comb` beats control `wrong_string` (GT items) (5.29 < 9.11)
- PASS: `bp_comb` beats control `wrong_string` (all items) (4.92 < 8.55)
- PASS: `bp_comb` puts more notes on their own string's pitch than `wrong_string` (0.80 > 0.62)
- PASS: ground truth's notes land (string_ok ≈ 1: the metric agrees with its own reference) (1.000)
