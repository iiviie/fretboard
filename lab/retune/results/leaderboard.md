# Retune leaderboard

Corpus v3: 86 items (A: 22, B: 10, C: 14, D: 40), k = [2, 4]. Generated 2026-11-24 00:00 by `python -m retune_lab.run`. Lower penalty is better; ground truth is the ceiling.

Penalty = mean over items of fixed-scale components (pitch 20 ¢, per-note pitch 20 ¢, log-mel 3 dB, envelope 3 dB, onset 10 ms + misses, 1 − onset corr per 0.2, pre-echo 6 dB, loudness 2 LU, each capped at 10; +10 for an output of the wrong length). \* round-trip (−k then +k vs the input, no-GT items) is reported, never ranked: identity round-trips perfectly.

## k = 2: items with ground truth (A, B and their laptop-mic copies)

| # | method | kind | penalty ↓ | pitch vs GT ¢ | shift err ¢ | note ¢ | log-mel dB | MR-STFT dB | envelope dB | onset corr | onset ms | pre-echo dB | LUFS Δ | ViSQOL | RTF | len | n |
|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|
| 1 | `ground_truth` | ceiling | 0.00 | -0 | -0 | 0 | 0.00 | 0.00 | 0.00 | 1.000 | 0.0 | +0.0 | +0.0 | 4.73 | 0.000 | ok | 32 |
| 2 | `rb_r3_formant` | candidate | 5.90 | +1 | -0 | 5 | 4.55 | 5.34 | 4.91 | 0.938 | 1.0 | +9.2 | +0.2 | 3.29 | 0.270 | ok | 32 |
| 3 | `rb_r3` | candidate | 6.30 | +0 | -0 | 5 | 5.01 | 5.62 | 6.00 | 0.934 | 0.9 | +9.1 | -0.2 | 3.22 | 0.225 | ok | 32 |
| 4 | `signalsmith` | candidate | 6.59 | +1 | +1 | 5 | 4.95 | 5.58 | 5.43 | 0.897 | 2.8 | +11.4 | -0.2 | 3.44 | 0.046 | ok | 32 |
| 5 | `rb_r3_pedalboard` | candidate | 6.80 | +0 | -0 | 5 | 5.06 | 5.66 | 6.09 | 0.867 | 2.1 | +9.2 | -0.2 | 3.35 | 0.120 | ok | 32 |
| 6 | `rb_r3_short` | candidate | 7.00 | +0 | -0 | 5 | 5.06 | 5.68 | 6.16 | 0.884 | 2.2 | +12.8 | -0.3 | 3.18 | 0.073 | ok | 32 |
| 7 | `rb_r2` | candidate | 8.54 | +0 | -0 | 5 | 5.40 | 5.83 | 6.41 | 0.858 | 6.3 | +14.2 | -1.0 | 3.19 | 0.094 | ok | 32 |
| 8 | `librosa_pv` | candidate | 12.76 | +0 | -0 | 5 | 6.62 | 6.63 | 7.94 | 0.666 | 13.4 | +20.6 | -3.1 | 3.16 | 0.020 | ok | 32 |
| 9 | `wrong_less` | control | 19.98 | +100 | +100 | 101 | 7.65 | 7.85 | 7.22 | 0.682 | 12.6 | +20.6 | -2.8 | 3.48 | 0.010 | ok | 32 |
| 10 | `identity` | control | 20.13 | +200 | +200 | 200 | 7.12 | 6.80 | 5.16 | 0.951 | 0.7 | +0.1 | +0.0 | 3.92 | 0.000 | ok | 32 |
| 11 | `wrong_more` | control | 21.12 | -100 | -100 | 101 | 8.53 | 8.45 | 8.90 | 0.668 | 13.8 | +20.8 | -3.1 | 2.95 | 0.012 | ok | 32 |
| 12 | `resample` | control | 41.58 | +14 | +13 | 131 | 10.98 | 9.59 | 22.34 | 0.010 | 36.5 | +30.8 | +0.0 | 3.34 | 0.007 | **wrong** | 32 |

## k = 2: real recordings without ground truth (C and its laptop-mic copies)

| # | method | kind | penalty ↓ | shift err ¢ | note ¢ | onset corr | onset ms | pre-echo dB | LUFS Δ | round-trip dB* | RTF | len | n |
|---|---|---|---|---|---|---|---|---|---|---|---|---|---|
| 1 | `signalsmith` | candidate | 0.32 | +1 | 0 | 0.991 | 0.0 | +0.3 | -0.2 | 0.92 | 0.043 | ok | 11 |
| 2 | `rb_r3` | candidate | 0.35 | +0 | 0 | 0.992 | 0.0 | -0.4 | -0.2 | 0.99 | 0.213 | ok | 11 |
| 3 | `rb_r3_short` | candidate | 0.37 | +0 | 0 | 0.986 | 0.0 | -0.1 | -0.3 | 1.06 | 0.079 | ok | 11 |
| 4 | `rb_r3_formant` | candidate | 0.56 | +0 | 0 | 0.990 | 0.0 | +0.4 | -0.1 | 1.36 | 0.236 | ok | 11 |
| 5 | `rb_r3_pedalboard` | candidate | 1.41 | +0 | 0 | 0.896 | 5.3 | -1.5 | -0.2 | 1.38 | 0.106 | ok | 11 |
| 6 | `rb_r2` | candidate | 2.61 | -0 | 0 | 0.932 | 4.7 | +2.4 | -1.0 | 2.60 | 0.090 | ok | 11 |
| 7 | `librosa_pv` | candidate | 5.26 | +0 | 0 | 0.799 | 10.8 | +5.2 | -3.4 | 6.53 | 0.014 | ok | 11 |
| 8 | `wrong_less` | control | 10.59 | +100 | 100 | 0.809 | 10.0 | +5.4 | -2.7 | 6.32 | 0.011 | ok | 11 |
| 9 | `wrong_more` | control | 11.08 | -100 | 100 | 0.783 | 11.1 | +5.7 | -3.2 | 6.58 | 0.014 | ok | 11 |
| 10 | `identity` | control | 11.82 | +200 | 200 | 1.000 | 0.0 | +0.0 | +0.0 | 0.00 | 0.000 | ok | 11 |
| 11 | `resample` | control | 26.13 | +1 | 14 | 0.021 | 28.2 | +14.0 | -0.1 | 2.81 | 0.010 | **wrong** | 11 |

## k = 4: items with ground truth (A, B and their laptop-mic copies)

| # | method | kind | penalty ↓ | pitch vs GT ¢ | shift err ¢ | note ¢ | log-mel dB | MR-STFT dB | envelope dB | onset corr | onset ms | pre-echo dB | LUFS Δ | ViSQOL | RTF | len | n |
|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|
| 1 | `ground_truth` | ceiling | 0.00 | -0 | -0 | 0 | 0.00 | 0.00 | 0.00 | 1.000 | 0.0 | +0.0 | +0.0 | 4.73 | 0.000 | ok | 32 |
| 2 | `rb_r3_formant` | candidate | 6.68 | +0 | -0 | 6 | 5.09 | 5.89 | 5.60 | 0.915 | 1.8 | +8.1 | +0.7 | 2.83 | 0.297 | ok | 32 |
| 3 | `rb_r3` | candidate | 7.77 | +0 | +0 | 5 | 6.45 | 6.76 | 8.66 | 0.907 | 1.5 | +7.7 | -0.2 | 2.74 | 0.259 | ok | 32 |
| 4 | `rb_r3_pedalboard` | candidate | 8.44 | +0 | +0 | 6 | 6.47 | 6.78 | 8.78 | 0.876 | 3.6 | +10.2 | -0.2 | 2.90 | 0.126 | ok | 32 |
| 5 | `signalsmith` | candidate | 8.52 | +1 | +1 | 7 | 6.38 | 6.69 | 7.91 | 0.841 | 5.6 | +11.4 | -0.3 | 3.00 | 0.039 | ok | 32 |
| 6 | `rb_r3_short` | candidate | 8.65 | -0 | -0 | 5 | 6.51 | 6.82 | 8.79 | 0.855 | 4.5 | +11.3 | -0.3 | 2.72 | 0.087 | ok | 32 |
| 7 | `rb_r2` | candidate | 10.87 | -0 | -0 | 5 | 6.94 | 7.05 | 9.14 | 0.772 | 9.7 | +14.1 | -1.4 | 2.71 | 0.097 | ok | 32 |
| 8 | `librosa_pv` | candidate | 14.52 | +0 | +0 | 4 | 8.11 | 7.79 | 10.55 | 0.608 | 14.5 | +18.0 | -3.5 | 2.77 | 0.021 | ok | 32 |
| 9 | `identity` | control | 20.38 | +400 | +400 | 398 | 6.63 | 6.68 | 6.13 | 0.935 | 0.7 | -0.8 | +0.1 | 3.93 | 0.000 | ok | 32 |
| 10 | `wrong_less` | control | 20.88 | +100 | +100 | 97 | 8.45 | 8.40 | 9.40 | 0.662 | 13.5 | +18.4 | -3.0 | 2.96 | 0.012 | ok | 32 |
| 11 | `wrong_more` | control | 22.58 | -100 | -100 | 103 | 9.45 | 9.04 | 11.59 | 0.628 | 14.0 | +18.5 | -3.4 | 2.52 | 0.011 | ok | 32 |
| 12 | `resample` | control | 49.89 | -39 | -30 | 231 | 13.01 | 10.99 | 26.96 | 0.011 | 23.2 | +27.2 | +0.1 | 2.86 | 0.008 | **wrong** | 32 |

## k = 4: real recordings without ground truth (C and its laptop-mic copies)

| # | method | kind | penalty ↓ | shift err ¢ | note ¢ | onset corr | onset ms | pre-echo dB | LUFS Δ | round-trip dB* | RTF | len | n |
|---|---|---|---|---|---|---|---|---|---|---|---|---|---|
| 1 | `rb_r3` | candidate | 0.43 | +0 | 0 | 0.989 | 0.0 | -0.2 | -0.4 | 1.22 | 0.167 | ok | 11 |
| 2 | `rb_r3_short` | candidate | 0.53 | +0 | 0 | 0.981 | 0.0 | -0.3 | -0.4 | 1.41 | 0.073 | ok | 11 |
| 3 | `rb_r3_formant` | candidate | 0.65 | +0 | 0 | 0.985 | 0.0 | +1.0 | +0.2 | 1.87 | 0.227 | ok | 11 |
| 4 | `signalsmith` | candidate | 0.74 | +1 | 0 | 0.976 | 1.3 | +1.0 | -0.4 | 1.27 | 0.046 | ok | 11 |
| 5 | `rb_r3_pedalboard` | candidate | 1.70 | +0 | 0 | 0.909 | 4.2 | +2.8 | -0.4 | 1.22 | 0.088 | ok | 11 |
| 6 | `rb_r2` | candidate | 3.81 | -0 | 0 | 0.835 | 6.3 | +4.7 | -1.7 | 3.31 | 0.094 | ok | 11 |
| 7 | `librosa_pv` | candidate | 5.38 | +0 | 0 | 0.765 | 11.6 | +6.0 | -3.3 | 6.64 | 0.017 | ok | 11 |
| 8 | `wrong_less` | control | 11.09 | +100 | 100 | 0.783 | 11.1 | +5.7 | -3.2 | 6.58 | 0.020 | ok | 11 |
| 9 | `wrong_more` | control | 11.77 | -100 | 100 | 0.761 | 12.9 | +6.0 | -3.2 | 6.62 | 0.019 | ok | 11 |
| 10 | `identity` | control | 11.82 | +400 | 400 | 1.000 | 0.0 | +0.0 | +0.0 | 0.00 | 0.000 | ok | 11 |
| 11 | `resample` | control | 28.50 | +1 | 300 | 0.009 | 28.0 | +15.4 | -0.2 | 5.28 | 0.008 | **wrong** | 11 |

## k = all: items with ground truth (A, B and their laptop-mic copies)

| # | method | kind | penalty ↓ | pitch vs GT ¢ | shift err ¢ | note ¢ | log-mel dB | MR-STFT dB | envelope dB | onset corr | onset ms | pre-echo dB | LUFS Δ | ViSQOL | RTF | len | n |
|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|---|
| 1 | `ground_truth` | ceiling | 0.00 | -0 | -0 | 0 | 0.00 | 0.00 | 0.00 | 1.000 | 0.0 | +0.0 | +0.0 | 4.73 | 0.000 | ok | 64 |
| 2 | `rb_r3_formant` | candidate | 6.29 | +0 | -0 | 6 | 4.82 | 5.61 | 5.26 | 0.927 | 1.4 | +8.7 | +0.4 | 3.06 | 0.283 | ok | 64 |
| 3 | `rb_r3` | candidate | 7.04 | +0 | -0 | 5 | 5.73 | 6.19 | 7.33 | 0.921 | 1.2 | +8.4 | -0.2 | 2.98 | 0.242 | ok | 64 |
| 4 | `signalsmith` | candidate | 7.55 | +1 | +1 | 6 | 5.67 | 6.14 | 6.67 | 0.869 | 4.2 | +11.4 | -0.3 | 3.22 | 0.042 | ok | 64 |
| 5 | `rb_r3_pedalboard` | candidate | 7.62 | +0 | +0 | 5 | 5.77 | 6.22 | 7.43 | 0.872 | 2.9 | +9.7 | -0.2 | 3.13 | 0.123 | ok | 64 |
| 6 | `rb_r3_short` | candidate | 7.83 | +0 | -0 | 5 | 5.78 | 6.25 | 7.48 | 0.869 | 3.4 | +12.0 | -0.3 | 2.95 | 0.080 | ok | 64 |
| 7 | `rb_r2` | candidate | 9.70 | -0 | -0 | 5 | 6.17 | 6.44 | 7.78 | 0.815 | 8.0 | +14.2 | -1.2 | 2.95 | 0.095 | ok | 64 |
| 8 | `librosa_pv` | candidate | 13.64 | +0 | +0 | 5 | 7.36 | 7.21 | 9.25 | 0.637 | 14.0 | +19.3 | -3.3 | 2.97 | 0.021 | ok | 64 |
| 9 | `identity` | control | 20.26 | +300 | +300 | 299 | 6.87 | 6.74 | 5.65 | 0.943 | 0.7 | -0.3 | +0.1 | 3.92 | 0.000 | ok | 64 |
| 10 | `wrong_less` | control | 20.43 | +100 | +100 | 99 | 8.05 | 8.12 | 8.31 | 0.672 | 13.1 | +19.5 | -2.9 | 3.22 | 0.011 | ok | 64 |
| 11 | `wrong_more` | control | 21.85 | -100 | -100 | 102 | 8.99 | 8.75 | 10.24 | 0.648 | 13.9 | +19.7 | -3.2 | 2.73 | 0.012 | ok | 64 |
| 12 | `resample` | control | 45.73 | -13 | -8 | 181 | 12.00 | 10.29 | 24.65 | 0.010 | 30.4 | +29.0 | +0.1 | 3.10 | 0.007 | **wrong** | 64 |

## k = all: real recordings without ground truth (C and its laptop-mic copies)

| # | method | kind | penalty ↓ | shift err ¢ | note ¢ | onset corr | onset ms | pre-echo dB | LUFS Δ | round-trip dB* | RTF | len | n |
|---|---|---|---|---|---|---|---|---|---|---|---|---|---|
| 1 | `rb_r3` | candidate | 0.39 | +0 | 0 | 0.990 | 0.0 | -0.3 | -0.3 | 1.10 | 0.190 | ok | 22 |
| 2 | `rb_r3_short` | candidate | 0.45 | +0 | 0 | 0.983 | 0.0 | -0.2 | -0.3 | 1.23 | 0.076 | ok | 22 |
| 3 | `signalsmith` | candidate | 0.53 | +1 | 0 | 0.983 | 0.7 | +0.6 | -0.3 | 1.09 | 0.045 | ok | 22 |
| 4 | `rb_r3_formant` | candidate | 0.60 | +0 | 0 | 0.987 | 0.0 | +0.7 | +0.0 | 1.62 | 0.231 | ok | 22 |
| 5 | `rb_r3_pedalboard` | candidate | 1.56 | +0 | 0 | 0.902 | 4.7 | +0.6 | -0.3 | 1.30 | 0.097 | ok | 22 |
| 6 | `rb_r2` | candidate | 3.21 | -0 | 0 | 0.884 | 5.5 | +3.6 | -1.4 | 2.96 | 0.092 | ok | 22 |
| 7 | `librosa_pv` | candidate | 5.32 | +0 | 0 | 0.782 | 11.2 | +5.6 | -3.4 | 6.58 | 0.015 | ok | 22 |
| 8 | `wrong_less` | control | 10.84 | +100 | 100 | 0.796 | 10.6 | +5.6 | -3.0 | 6.45 | 0.016 | ok | 22 |
| 9 | `wrong_more` | control | 11.42 | -100 | 100 | 0.772 | 12.0 | +5.9 | -3.2 | 6.60 | 0.017 | ok | 22 |
| 10 | `identity` | control | 11.82 | +300 | 300 | 1.000 | 0.0 | +0.0 | +0.0 | 0.00 | 0.000 | ok | 22 |
| 11 | `resample` | control | 27.31 | +1 | 157 | 0.015 | 28.1 | +14.7 | -0.2 | 4.05 | 0.009 | **wrong** | 22 |

## Penalty by tier (k = all)

| method | A | B | C | D |
|---|---|---|---|---|
| `ground_truth` | 0.00 | 0.00 | – | 0.00 |
| `rb_r3_formant` | 9.38 | 5.39 | 0.52 | 3.71 |
| `rb_r3` | 10.21 | 6.03 | 0.47 | 4.19 |
| `signalsmith` | 10.66 | 7.53 | 0.53 | 4.45 |
| `rb_r3_short` | 11.38 | 7.87 | 0.46 | 4.38 |
| `rb_r3_pedalboard` | 11.01 | 6.63 | 1.59 | 4.78 |
| `rb_r2` | 12.32 | 9.65 | 3.06 | 7.02 |
| `librosa_pv` | 17.64 | 13.50 | 5.21 | 9.85 |
| `wrong_less` | 25.13 | 19.56 | 10.42 | 16.29 |
| `identity` | 22.71 | 17.89 | 11.43 | 17.95 |
| `wrong_more` | 26.04 | 22.39 | 10.99 | 17.47 |
| `resample` | 52.87 | 47.43 | 26.64 | 37.94 |

## Negative controls

36/36 checks pass.

- PASS: k=2: ground truth beats librosa_pv (GT tiers) (0.00 < 12.76)
- PASS: k=2: librosa_pv beats identity (GT tiers) (12.76 < 20.13)
- PASS: k=2: librosa_pv beats wrong_less (GT tiers) (12.76 < 19.98)
- PASS: k=2: librosa_pv beats wrong_more (GT tiers) (12.76 < 21.12)
- PASS: k=2: librosa_pv beats resample (GT tiers) (12.76 < 41.58)
- PASS: k=2: librosa_pv beats identity (no-GT tier) (5.26 < 11.82)
- PASS: k=2: librosa_pv beats wrong_less (no-GT tier) (5.26 < 10.59)
- PASS: k=2: librosa_pv beats wrong_more (no-GT tier) (5.26 < 11.08)
- PASS: k=2: librosa_pv beats resample (no-GT tier) (5.26 < 26.13)
- PASS: k=2: librosa_pv beats identity (all tiers) (10.84 < 18.00)
- PASS: k=2: librosa_pv beats wrong_less (all tiers) (10.84 < 17.57)
- PASS: k=2: librosa_pv beats wrong_more (all tiers) (10.84 < 18.55)
- PASS: k=2: librosa_pv beats resample (all tiers) (10.84 < 37.63)
- PASS: k=2: wrong_less pitch vs GT reads ≈ +100 (+100 ¢)
- PASS: k=2: wrong_more pitch vs GT reads ≈ -100 (-100 ¢)
- PASS: k=2: identity pitch vs GT reads ≈ +200 (+200 ¢)
- PASS: k=2: resample's wrong length is flagged (length contract broken)
- PASS: k=2: resample's late notes are seen (onset envelope and onsets missed) (corr 0.01 vs 0.70, missed 63% vs 6%)
- PASS: k=4: ground truth beats librosa_pv (GT tiers) (0.00 < 14.52)
- PASS: k=4: librosa_pv beats identity (GT tiers) (14.52 < 20.38)
- PASS: k=4: librosa_pv beats wrong_less (GT tiers) (14.52 < 20.88)
- PASS: k=4: librosa_pv beats wrong_more (GT tiers) (14.52 < 22.58)
- PASS: k=4: librosa_pv beats resample (GT tiers) (14.52 < 49.89)
- PASS: k=4: librosa_pv beats identity (no-GT tier) (5.38 < 11.82)
- PASS: k=4: librosa_pv beats wrong_less (no-GT tier) (5.38 < 11.09)
- PASS: k=4: librosa_pv beats wrong_more (no-GT tier) (5.38 < 11.77)
- PASS: k=4: librosa_pv beats resample (no-GT tier) (5.38 < 28.50)
- PASS: k=4: librosa_pv beats identity (all tiers) (12.18 < 18.19)
- PASS: k=4: librosa_pv beats wrong_less (all tiers) (12.18 < 18.37)
- PASS: k=4: librosa_pv beats wrong_more (all tiers) (12.18 < 19.81)
- PASS: k=4: librosa_pv beats resample (all tiers) (12.18 < 44.42)
- PASS: k=4: wrong_less pitch vs GT reads ≈ +100 (+100 ¢)
- PASS: k=4: wrong_more pitch vs GT reads ≈ -100 (-100 ¢)
- PASS: k=4: identity pitch vs GT reads ≈ +400 (+400 ¢)
- PASS: k=4: resample's wrong length is flagged (length contract broken)
- PASS: k=4: resample's late notes are seen (onset envelope and onsets missed) (corr 0.01 vs 0.65, missed 70% vs 7%)
